import { beforeEach, describe, expect, it } from "vitest";
import { addTask, completeTask } from "./actions";
import { addDays, today } from "./dates";
import { autoTidy, backlog, spreadByRules, tidyBacklog, undoTidy } from "./backlog";
import { _reset, all, get, setSettings, settings } from "./store";

const t = today();
const overdue = (n: number, priority: 1 | 2 | 3 | 4 = 4) => Array.from({ length: n }, (_, i) => addTask({ title: `Old ${i}`, due: addDays(t, -1 - (i % 5)), priority }));

describe("Backlogs", () => {
  beforeEach(() => { _reset(); setSettings({ aiOn: false, aiKey: "" }); });

  it("holds open tasks whose day has passed, not today's or done ones", () => {
    overdue(2);
    addTask({ title: "Today", due: t });
    const done = addTask({ title: "Done", due: addDays(t, -2) });
    completeTask(done.id);
    addTask({ title: "Undated" });
    expect(backlog().map(x => x.title).sort()).toEqual(["Old 0", "Old 1"]);
  });

  it("spreads the extra tasks over the next days, never past the daily limit, urgent ones soon", () => {
    const items = [...overdue(12), ...overdue(2, 1)];
    const moves = spreadByRules(items, 5, all("tasks"), t, 3);
    expect(moves).toHaveLength(9);
    expect(moves.every(m => m.to > t && m.to <= addDays(t, 14))).toBe(true);
    const perDay = new Map<string, number>();
    for (const m of moves) perDay.set(m.to, (perDay.get(m.to) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(3);
    // the two urgent ones are kept (they rank first)
    expect(moves.some(m => get("tasks", m.id)!.priority === 1)).toBe(false);
  });

  it("tidies by itself once past the limit, and can be undone", async () => {
    overdue(14);
    await autoTidy();
    expect(backlog()).toHaveLength(5);
    const run = settings().backlogLast!;
    expect(run.moved).toHaveLength(9);
    expect(run.by).toBe("rules");
    await autoTidy(); // not twice in a day
    expect(settings().backlogLast!.at).toBe(run.at);
    expect(undoTidy()).toBe(9);
    expect(backlog()).toHaveLength(14);
  });

  it("leaves a backlog at or under the limit alone", async () => {
    overdue(10);
    await autoTidy();
    expect(backlog()).toHaveLength(10);
    expect(settings().backlogLast).toBeNull();
  });

  it("does nothing automatically when turned off, but still tidies on request", async () => {
    overdue(14);
    setSettings({ backlogAuto: false });
    await autoTidy();
    expect(backlog()).toHaveLength(14);
    await tidyBacklog({ keep: 0 });
    expect(backlog()).toHaveLength(0);
  });
});
