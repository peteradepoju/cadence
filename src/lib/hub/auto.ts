import { deleteTask } from "../actions";
import { today } from "../dates";
import { get, put, settings, setSettings } from "../store";
import { accept, enabledSources, propose, pull, waiting } from "./hub";
import { aiPlan } from "./plan-ai";
import { hubPaused, pauseLine } from "./restart";

// The hub on autopilot: pull from your apps, let the AI choose the days (or the arithmetic planner
// when there's no AI), and write it all straight into your plan. Nothing waits for an "Accept".
// What it did is kept, so the Hub page can show it and undo it.

export interface HubRun {
  at: string;
  by: "ai" | "rules";
  note: string;
  added: { taskId: string; shelfId: string; title: string; date: string }[];
  notNow: { title: string; why: string }[];
}

/** Runs the whole thing once: pull, plan, add. */
export async function planHubNow(): Promise<HubRun> {
  if (hubPaused()) {
    // Say so rather than reporting an empty plan as though there were nothing to do.
    return { at: new Date().toISOString(), by: "rules", note: pauseLine(), added: [], notNow: [] };
  }
  await pull();
  let by: HubRun["by"] = "rules", note = "", notNow: HubRun["notNow"] = [];
  let placements = [] as ReturnType<typeof propose>;
  const s = settings();
  if (s.aiOn && s.aiKey && waiting().length) {
    const r = await aiPlan();
    placements = r.placements;
    if (!r.fellBack) { by = "ai"; note = r.note; notNow = r.dropped.map(d => ({ title: d.title, why: d.why })); }
  } else {
    placements = propose(today(), 14);
  }
  const added: HubRun["added"] = [];
  for (const p of placements) {
    const t = accept(p);
    if (t) added.push({ taskId: t.id, shelfId: p.shelfId, title: t.title, date: p.date });
  }
  const run: HubRun = { at: new Date().toISOString(), by, note, added, notNow: notNow.slice(0, 60) };
  setSettings({ hubLast: run });
  return run;
}

/** Takes the last run's tasks back off (any you haven't started or finished) and returns them to the hub. */
export function undoHubRun(): number {
  const run = settings().hubLast;
  if (!run) return 0;
  let n = 0;
  for (const a of run.added) {
    const t = get("tasks", a.taskId);
    if (!t || t.done) continue;
    deleteTask(a.taskId);
    put("shelf", a.shelfId, { decidedAt: null, outcome: null, taskId: null });
    n++;
  }
  setSettings({ hubLast: { ...run, added: [] } });
  return n;
}

let running = false;
/** On opening Cadence, and at most every three hours: plan whatever your apps are offering. */
export async function autoPlanHub(onDone?: (run: HubRun) => void) {
  const s = settings();
  if (running || !s.hubAuto || !enabledSources().length) return;
  if (s.hubLast && Date.now() - Date.parse(s.hubLast.at) < 3 * 3600_000) return;
  running = true;
  try { const run = await planHubNow(); if (run.added.length) onDone?.(run); }
  catch { /* an app or the AI was unreachable: try again next time */ }
  finally { running = false; }
}
