import { describe, expect, it } from "vitest";
import { findTask, summarise } from "./lifeos";
import type { Task } from "./model";

const task = (p: Partial<Task> & { id: string; title: string }): Task => ({
  notes: "", projectId: null, column: null, parentId: null, order: 0, priority: 3, tags: [],
  due: null, time: null, duration: null, plannedFor: null, recurrence: null, doneCount: 0,
  reminders: [], attachments: [], goalId: null, energy: null, done: false, doneAt: null,
  createdAt: "2026-12-01T00:00:00.000Z", origin: "test", source: null, link: null,
  externalId: null, sourceUrl: null, dayLock: null, gId: null, gList: null, gSeen: null,
  gPushed: null, calPushed: null, ...p,
});

const REF = "2026-12-23";

describe("what Cadence tells Life OS", () => {
  it("counts the day the way a person would ask for it", () => {
    const s = summarise([
      task({ id: "a", title: "Pay rent", due: "2026-12-23" }),
      task({ id: "b", title: "Send the form", due: "2026-12-20" }),
      task({ id: "c", title: "Book the flight", due: "2026-12-27" }),
      task({ id: "d", title: "Done thing", done: true, doneAt: "2026-12-23T09:00:00.000Z" }),
      task({ id: "e", title: "Someday" }),
    ], REF);
    // Cadence's Today screen counts the overdue ones in, so the summary does too.
    expect(s.counts).toEqual({ "for today": 2, overdue: 1, "this week": 1, "done today": 1, open: 4 });
    expect(s.headline).toBe("2 for today, 1 of them overdue");
  });

  it("says so plainly when there is nothing", () => {
    expect(summarise([], REF).headline).toBe("nothing waiting");
    expect(summarise([task({ id: "a", title: "Later", due: "2026-12-26" })], REF).headline)
      .toBe("nothing for today, 1 this week");
  });

  it("sends the soonest first, and never more than twenty", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      task({ id: `t${i}`, title: `t${i}`, due: `2027-01-${String((i % 28) + 1).padStart(2, "0")}` }));
    const s = summarise(many, REF);
    expect(s.things).toHaveLength(20);
    expect(s.things[0].when! <= s.things[19].when!).toBe(true);
  });

  it("leaves out what has no date at all", () => {
    const s = summarise([task({ id: "a", title: "Someday" }), task({ id: "b", title: "Tomorrow", due: "2026-12-24" })], REF);
    expect(s.things.map(t => t.id)).toEqual(["b"]);
  });

  it("marks the overdue ones as overdue", () => {
    const s = summarise([task({ id: "a", title: "Late", due: "2026-12-01" })], REF);
    expect(s.things[0].status).toBe("overdue");
  });
});

describe("which task a request means", () => {
  const tasks = [
    task({ id: "t1", title: "Pay rent" }),
    task({ id: "t2", title: "Call the bank" }),
    task({ id: "t3", title: "Call the bank" }),
  ];

  it("takes an id as an id", () => {
    expect(findTask({ id: "t1" }, tasks)).toMatchObject({ id: "t1" });
  });

  it("matches a title when exactly one open task has it", () => {
    expect(findTask({ title: "pay RENT" }, tasks)).toMatchObject({ id: "t1" });
  });

  it("refuses to guess between two of the same name", () => {
    expect(findTask({ title: "Call the bank" }, tasks)).toEqual({ refused: 'There are 2 open tasks called "Call the bank".' });
  });

  it("refuses an id that is not here rather than falling back to a guess", () => {
    expect(findTask({ id: "nope", title: "Pay rent" }, tasks)).toMatchObject({ id: "t1" });
    expect(findTask({ id: "nope" }, tasks)).toEqual({ refused: "Nothing here with the id nope." });
    expect(findTask({}, tasks)).toEqual({ refused: "Which task? Neither an id nor a title matched." });
  });
});
