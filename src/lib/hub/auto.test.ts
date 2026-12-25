import { beforeEach, describe, expect, it } from "vitest";
import { autoPlanHub, planHubNow, undoHubRun } from "./auto";
import { setConfig, waiting } from "./hub";
import { _reset, all, setSettings, settings } from "../store";
import { today } from "../dates";

describe("the hub on autopilot", () => {
  beforeEach(() => {
    _reset();
    setSettings({ hubPausedUntil: "" });
    setSettings({ aiOn: false, aiKey: "" });
    setConfig("python-atlas", { on: true, week: 1, day: 1, anchorDate: today() });
  });

  it("puts your apps' work straight onto your days, without asking", async () => {
    let told = 0;
    await autoPlanHub(r => { told = r.added.length; });
    const tasks = all("tasks").filter(t => t.source === "python-atlas");
    expect(tasks.length).toBeGreaterThan(0);
    expect(told).toBe(tasks.length);
    expect(tasks.every(t => !!t.due && t.due >= today())).toBe(true);
    expect(settings().hubLast!.added).toHaveLength(tasks.length);
  });

  it("doesn't run again within a few hours, and can be switched off", async () => {
    await autoPlanHub();
    const at = settings().hubLast!.at;
    await autoPlanHub();
    expect(settings().hubLast!.at).toBe(at);
    _reset();
    setSettings({ hubAuto: false });
    setConfig("python-atlas", { on: true, week: 1, day: 1, anchorDate: today() });
    await autoPlanHub();
    expect(all("tasks")).toHaveLength(0);
  });

  it("undo takes the plan back off and returns it to the hub", async () => {
    const run = await planHubNow();
    const before = waiting().length;
    expect(undoHubRun()).toBe(run.added.length);
    expect(all("tasks").filter(t => t.source === "python-atlas")).toHaveLength(0);
    expect(waiting().length).toBe(before + run.added.length);
  });
});
