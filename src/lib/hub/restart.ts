import { deleteTask } from "../actions";
import { longDate, today } from "../dates";
import { all, getAny, put, restore, settings, setSettings } from "../store";
import { configFor, setConfig } from "./hub";
import { SOURCES } from "./sources";

// Putting the hub down for a while, and picking every app up again from its first day.
//
// Five courses, a reading plan and two apps between them want far more hours than a day holds, and
// a half-finished week of each is the worst place to be. So the hub can be paused — nothing from
// your apps reaches your days at all — and set to begin again on a date, with every app back at
// its own week 1, day 1.

/** True while the hub is holding off. */
export const hubPaused = (on = today()) => {
  const until = settings().hubPausedUntil;
  return !!until && on < until;
};

export const pausedUntil = () => settings().hubPausedUntil || "";

/** "Paused until Friday, 1 January" — what the Hub and Settings say. */
export const pauseLine = () => {
  const until = pausedUntil();
  return until ? `Paused until ${longDate(until)}` : "";
};

/** Work that came from one of your apps, as opposed to work you wrote yourself. */
const imported = (t: { source: string | null; externalId: string | null; done: boolean; deleted?: boolean }) =>
  !t.deleted && !t.done && !!t.externalId && !!t.source && SOURCES.some(s => s.id === t.source);

/**
 * Takes your apps' work back off your days and empties the shelf.
 *
 * Only work that came from an app and that you have neither finished nor are partway through is
 * touched: anything you wrote yourself stays, and so does anything already ticked off, because the
 * record of what you did is not the hub's to clear.
 */
export function clearImported(): string[] {
  const cleared: string[] = [];
  for (const t of all("tasks")) {
    if (!imported(t)) continue;
    deleteTask(t.id);
    cleared.push(t.id);
  }
  for (const item of all("shelf")) {
    if (!item.decidedAt) put("shelf", item.id, { deleted: true });
  }
  setSettings({ hubLast: null });   // nothing of the last run is on your days any more
  return cleared;
}

/**
 * While the hub is paused, takes off anything of your apps' that turns up anyway.
 *
 * Another device may have put work on your days before the pause, and Drive delivers it long after
 * this one has loaded. Without this, "paused" would quietly mean "paused on the device where you
 * set it", which is not what it says.
 */
export function sweepImported(): number {
  const found = all("tasks").filter(imported);
  if (!found.length) return 0;
  for (const t of found) deleteTask(t.id);
  const r = settings().hubRestart;
  if (r) setSettings({ hubRestart: { ...r, cleared: [...r.cleared, ...found.map(t => t.id)].slice(-500) } });
  return found.length;
}

/** Puts back what the last restart cleared, for as long as the record of it is kept. */
export function undoRestart(): number {
  const r = settings().hubRestart;
  if (!r) return 0;
  let n = 0;
  for (const id of r.cleared) {
    // getAny, not get: a cleared task is deleted, and get hides those by design.
    const t = getAny("tasks", id);
    if (!t?.deleted) continue;
    restore("tasks", id);
    n++;
  }
  setSettings({ hubRestart: { ...r, cleared: [] } });
  return n;
}

/**
 * Carries out the restart once, and never again for the same date.
 *
 * Runs when Cadence opens. It is deliberately not a button you have to find: the point of saying
 * "everything begins again on the first" is that it then does, on whichever device you open next.
 */
export function applyRestart(): { cleared: number } | null {
  const s = settings();
  const on = s.hubRestartOn;
  if (!on) return null;
  // Not before the day itself. Running early would start every course over months ahead of time
  // and, worse, mark the restart done — so the day would arrive and nothing would happen.
  if (today() < on) return null;
  if (s.hubRestart?.on === on) return null;   // already done for this date

  for (const source of SOURCES) {
    if (!source.restart) continue;            // a source with no position of its own
    const cfg = configFor(source.id);
    if (!cfg.on) continue;                    // leave an app you have switched off alone
    setConfig(source.id, source.restart(on));
  }

  const cleared = clearImported();
  setSettings({ hubRestart: { on, at: new Date().toISOString(), cleared: cleared.slice(0, 500) } });
  return { cleared: cleared.length };
}
