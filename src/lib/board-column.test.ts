import { beforeEach, describe, expect, it } from "vitest";
import { addProject, addTask, startingColumn } from "./actions";
import { _reset, get, put } from "./store";
import { addDays, today } from "./dates";
import { uid } from "./model";

/** A board like the TGIPay one: a backlog things wait in, then what's lined up for now. */
function board() {
  const p = addProject({ name: "TGIPay" });
  put("projects", p.id, {
    columns: [
      { id: "backlog", name: "Backlogs", kind: "todo" },
      { id: "todo", name: "To Do", kind: "todo" },
      { id: "doing", name: "In Progress", kind: "doing" },
      { id: "done", name: "Done", kind: "done" },
    ],
  });
  return get("projects", p.id)!;
}

describe("where a new task lands on a board", () => {
  beforeEach(() => _reset());

  it("puts a task due today in To Do, not at the bottom of the backlog", () => {
    const p = board();
    const t = addTask({ title: "Test cases for USD Card payment", projectId: p.id, due: today() });
    expect(t.column).toBe("todo");
  });

  it("does the same for a task merely planned for today", () => {
    const p = board();
    expect(addTask({ title: "Planned", projectId: p.id, plannedFor: today() }).column).toBe("todo");
  });

  it("and for something already overdue, which is no less lined up", () => {
    const p = board();
    expect(addTask({ title: "Late", projectId: p.id, due: addDays(today(), -2) }).column).toBe("todo");
  });

  it("leaves an undated task in the backlog", () => {
    const p = board();
    expect(addTask({ title: "Someday", projectId: p.id }).column).toBe("backlog");
  });

  it("leaves a task due later in the backlog", () => {
    const p = board();
    expect(addTask({ title: "Next week", projectId: p.id, due: addDays(today(), 7) }).column).toBe("backlog");
  });

  it("never overrides a column you picked yourself", () => {
    const p = board();
    expect(addTask({ title: "Straight to doing", projectId: p.id, due: today(), column: "doing" }).column).toBe("doing");
  });

  it("changes nothing on a board with the default columns", () => {
    // There, the first not-started column IS "To do", so today's task lands where it always did.
    const p = addProject({ name: "Personal" });
    const t = addTask({ title: "Buy bread", projectId: p.id, due: today() });
    expect(t.column).toBe(get("projects", p.id)!.columns.find(c => c.kind === "todo")!.id);
    expect(startingColumn(get("projects", p.id)!, { due: today() }).why).toBe("default");
  });

  it("falls back sensibly when a board has no column called To Do", () => {
    const p = addProject({ name: "Odd" });
    put("projects", p.id, { columns: [{ id: uid(), name: "Ideas", kind: "todo" }, { id: "d", name: "Shipped", kind: "done" }] });
    const proj = get("projects", p.id)!;
    expect(startingColumn(proj, { due: today() }).id).toBe(proj.columns[0].id);
  });

  it("matches the usual spellings", () => {
    for (const name of ["To Do", "To do", "todo", "To-do", " TODO "]) {
      const p = addProject({ name: `P${name}` });
      put("projects", p.id, { columns: [{ id: "b", name: "Backlog", kind: "todo" }, { id: "t", name, kind: "todo" }] });
      expect(startingColumn(get("projects", p.id)!, { due: today() }).id).toBe("t");
    }
  });

  it("a task with no project has no column at all", () => {
    expect(addTask({ title: "Unsorted", due: today() }).column).toBeNull();
  });
});
