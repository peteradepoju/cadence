import { beforeEach, describe, expect, it } from "vitest";
import { applyRestart, clearImported, hubPaused, undoRestart } from "./restart";
import { configFor, pull, setConfig, waiting } from "./hub";
import { planHubNow } from "./auto";
import { SOURCES } from "./sources";
import { _reset, all, get, settings, setSettings } from "../store";
import { addTask, completeTask } from "../actions";
import { addDays, today } from "../dates";

const JAN = "2027-01-01";

describe("holding the apps off", () => {
  beforeEach(() => { _reset(); setSettings({ hubPausedUntil: JAN, hubRestartOn: JAN, hubRestart: null }); });

  it("is paused before the day and not on or after it", () => {
    expect(hubPaused("2026-12-25")).toBe(true);
    expect(hubPaused("2026-12-31")).toBe(true);
    expect(hubPaused(JAN)).toBe(false);          // the day itself is the fresh start
    expect(hubPaused("2027-03-01")).toBe(false);
  });

  it("is not paused at all once the date is cleared", () => {
    setSettings({ hubPausedUntil: "" });
    expect(hubPaused("2020-01-01")).toBe(false);
  });

  it("reads nothing from any app while paused", async () => {
    setConfig("python-atlas", { on: true, week: 1, day: 1, anchorDate: "2026-11-23" });
    const r = await pull("2026-12-25", "2026-12-31");
    expect(r).toEqual({ added: 0, updated: 0, removed: 0, placed: 0 });
    expect(waiting().length).toBe(0);
    expect(all("tasks").length).toBe(0);
  });

  it("plans nothing, and says why rather than pretending there was nothing to do", async () => {
    setConfig("python-atlas", { on: true, week: 1, day: 1, anchorDate: "2026-11-23" });
    const run = await planHubNow();
    expect(run.added).toEqual([]);
    expect(run.note).toContain("Paused until");
    expect(all("tasks").length).toBe(0);
  });

  it("reads again once the day comes", async () => {
    setConfig("python-atlas", { on: true, week: 1, day: 1, anchorDate: JAN });
    const r = await pull(JAN, addDays(JAN, 3));
    expect(r.added).toBeGreaterThan(0);
  });
});

describe("clearing your apps' work off your days", () => {
  beforeEach(() => { _reset(); setSettings({ hubPausedUntil: JAN, hubRestartOn: JAN, hubRestart: null }); });

  const imported = (over: Partial<Parameters<typeof addTask>[0]> = {}) =>
    addTask({ title: "Week 7 lesson", source: "python-atlas", externalId: "w7d1", due: today(), ...over });

  it("takes imported work off, and leaves your own alone", () => {
    const mine = addTask({ title: "Call the MD", due: today() });
    const theirs = imported();
    const cleared = clearImported();
    expect(cleared).toEqual([theirs.id]);
    expect(get("tasks", mine.id)).toBeTruthy();
    expect(get("tasks", theirs.id)).toBeUndefined();
  });

  it("leaves what you already finished, because that record is not the hub's to clear", () => {
    const done = imported({ title: "Already read" });
    completeTask(done.id);
    clearImported();
    expect(get("tasks", done.id)?.done).toBe(true);
  });

  it("leaves a task that merely looks imported", () => {
    const noId = addTask({ title: "Typed by hand", source: "python-atlas", due: today() });   // no externalId
    const unknown = addTask({ title: "From nowhere", source: "not-an-app", externalId: "x", due: today() });
    clearImported();
    expect(get("tasks", noId.id)).toBeTruthy();
    expect(get("tasks", unknown.id)).toBeTruthy();
  });

  it("empties the shelf of anything undecided", async () => {
    setSettings({ hubPausedUntil: "" });
    setConfig("python-atlas", { on: true, week: 1, day: 1, anchorDate: today() });
    await pull(today(), addDays(today(), 3));
    expect(waiting().length).toBeGreaterThan(0);
    clearImported();
    expect(waiting().length).toBe(0);
  });
});

describe("beginning again", () => {
  // The restart only runs on or after its own day, so these use a day that has come.
  const NOW = today();
  beforeEach(() => { _reset(); setSettings({ hubPausedUntil: "", hubRestartOn: NOW, hubRestart: null }); });

  it("puts every switched-on app back to its own first day", () => {
    setConfig("python-atlas", { on: true, week: 9, day: 4, anchorDate: "2026-11-23" });
    setConfig("stackway", { on: true, week: 3, day: 2, anchorDate: "2026-11-23" });
    setConfig("bible", { on: true, planId: "bible-year", startedAt: "2026-11-20" });
    setConfig("engram", { on: true, startedAt: "2026-11-16" });

    applyRestart();

    expect(configFor("python-atlas")).toMatchObject({ week: 1, day: 1, anchorDate: NOW });
    expect(configFor("stackway")).toMatchObject({ week: 1, day: 1, anchorDate: NOW });
    expect(configFor("bible")).toMatchObject({ planId: "bible-year", startedAt: NOW });
    expect(configFor("engram")).toMatchObject({ startedAt: NOW });
  });

  it("leaves an app you switched off where it was", () => {
    setConfig("tracesmith", { on: false, week: 5, day: 3, anchorDate: "2026-11-23" });
    applyRestart();
    expect(configFor("tracesmith")).toMatchObject({ week: 5, day: 3 });
  });

  it("clears your apps' work at the same time", () => {
    setConfig("python-atlas", { on: true, week: 9, day: 1, anchorDate: "2026-11-23" });
    addTask({ title: "Week 9 lesson", source: "python-atlas", externalId: "w9d1", due: today() });
    const mine = addTask({ title: "Mine", due: today() });
    const r = applyRestart();
    expect(r?.cleared).toBe(1);
    expect(get("tasks", mine.id)).toBeTruthy();
  });

  it("happens once, however many times Cadence opens", () => {
    setConfig("python-atlas", { on: true, week: 9, day: 1, anchorDate: "2026-11-23" });
    expect(applyRestart()).not.toBeNull();
    // Afterwards you move on with week 1; opening again must not drag you back.
    setConfig("python-atlas", { week: 2, day: 3 });
    expect(applyRestart()).toBeNull();
    expect(configFor("python-atlas")).toMatchObject({ week: 2, day: 3 });
  });

  it("happens again if you choose another date", () => {
    applyRestart();
    const earlier = addDays(NOW, -1);
    setSettings({ hubRestartOn: earlier });
    expect(applyRestart()).not.toBeNull();
    expect(settings().hubRestart?.on).toBe(earlier);
  });

  it("can put back what it cleared", () => {
    setConfig("python-atlas", { on: true, week: 9, day: 1, anchorDate: "2026-11-23" });
    const t = addTask({ title: "Week 9 lesson", source: "python-atlas", externalId: "w9d1", due: today() });
    applyRestart();
    expect(get("tasks", t.id)).toBeUndefined();
    expect(undoRestart()).toBe(1);
    expect(get("tasks", t.id)).toBeTruthy();
    expect(undoRestart()).toBe(0);           // and only once
  });

  it("does not fire before the day, and does not mark itself done either", () => {
    // The bug this guards: run early, it found nothing to do, marked itself done, and the first of
    // January then came and went with every course still mid-way.
    setSettings({ hubPausedUntil: JAN, hubRestartOn: JAN });
    setConfig("python-atlas", { on: true, week: 9, day: 1, anchorDate: "2026-11-23" });
    expect(hubPaused()).toBe(true);           // today is before the restart
    expect(applyRestart()).toBeNull();
    expect(settings().hubRestart).toBeNull(); // nothing recorded, so the day still works
    expect(configFor("python-atlas")).toMatchObject({ week: 9 });
  });

  it("does nothing when no date is set", () => {
    setSettings({ hubRestartOn: "" });
    expect(applyRestart()).toBeNull();
  });
});

describe("every source that has a position knows its own beginning", () => {
  it("restarts to week 1 day 1, or to day one of a plan", () => {
    for (const s of SOURCES) {
      if (s.needs === "url" || s.needs === "none") continue;   // sent dated work; nothing to restart
      expect(s.restart, `${s.id} should know how to begin again`).toBeTruthy();
      const cfg = s.restart!(JAN);
      if ("week" in cfg) expect(cfg).toMatchObject({ week: 1, day: 1, anchorDate: JAN });
      else expect(cfg).toMatchObject({ startedAt: JAN });
    }
  });
});

describe("a pause that holds on every device", () => {
  beforeEach(() => { _reset(); setSettings({ hubPausedUntil: JAN, hubRestartOn: JAN, hubRestart: null }); });

  it("takes off your apps' work that arrives from elsewhere while paused", async () => {
    // As if another device had put it on your days before the pause, and Drive delivered it now.
    const late = addTask({ title: "Week 9 lesson", source: "python-atlas", externalId: "w9d1", due: today() });
    const mine = addTask({ title: "Mine", due: today() });
    await pull("2026-12-26", "2026-12-31");
    expect(get("tasks", late.id)).toBeUndefined();
    expect(get("tasks", mine.id)).toBeTruthy();
  });

  it("keeps what it swept in the undo list", async () => {
    setSettings({ hubRestart: { on: JAN, at: new Date().toISOString(), cleared: [] } });
    const late = addTask({ title: "Week 9 lesson", source: "python-atlas", externalId: "w9d1", due: today() });
    await pull("2026-12-26", "2026-12-31");
    expect(settings().hubRestart?.cleared).toContain(late.id);
    expect(undoRestart()).toBe(1);
  });

  it("does nothing once the pause is over", async () => {
    setSettings({ hubPausedUntil: "" });
    const t = addTask({ title: "Week 9 lesson", source: "python-atlas", externalId: "w9d1", due: today() });
    await pull(today(), today());
    expect(get("tasks", t.id)).toBeTruthy();
  });
});

describe("the day's reading waits with everything else", () => {
  beforeEach(() => { _reset(); setSettings({ hubPausedUntil: JAN, hubRestartOn: JAN, hubRestart: null }); });

  // Selah sends the day's Bible reading marked as not-a-suggestion, so it normally goes straight
  // onto the day without being asked about. A pause has to hold it too: it was asked for.
  const reading = () => ({
    id: "selah", name: "Selah", blurb: "", needs: "url" as const,
    fields: [{ key: "url" as const, label: "Feed", type: "text" as const }],
    problem: () => null,
    items: () => ([{
      sourceId: "selah", externalId: "bible:plan:today", title: "Bible: Psalms 6-10",
      due: today(), duration: 30, priority: 1 as const, project: "Bible", auto: true, streak: true, kind: "reading" as const,
    }] as never),
  });

  it("does not arrive while paused, even though it never waits to be accepted", async () => {
    SOURCES.push(reading());
    try {
      setConfig("selah", { on: true, url: "https://example.test/feed" });
      const r = await pull("2026-12-26", "2026-12-31");
      expect(r.placed).toBe(0);
      expect(all("tasks").length).toBe(0);
      expect(waiting().length).toBe(0);
    } finally { SOURCES.pop(); }
  });

  it("is taken off the days it already reached", async () => {
    SOURCES.push(reading());
    try {
      const t = addTask({ title: "Bible: Psalms 6-10", source: "selah", externalId: "bible:plan:today", due: today(), priority: 1 });
      await pull("2026-12-26", "2026-12-31");
      expect(get("tasks", t.id)).toBeUndefined();
    } finally { SOURCES.pop(); }
  });

  it("comes back by itself once the pause is over", async () => {
    SOURCES.push(reading());
    try {
      setSettings({ hubPausedUntil: "" });
      setConfig("selah", { on: true, url: "https://example.test/feed" });
      const r = await pull(today(), today());
      expect(r.placed).toBe(1);
      expect(all("tasks")[0].title).toContain("Psalms");
    } finally { SOURCES.pop(); }
  });
});
