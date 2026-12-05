import { addDays, DAY_LONG, dayOfWeek, today } from "./dates";
import { generateJson } from "./gemini";
import type { Task } from "./model";
import { all, get, put, settings, setSettings } from "./store";

// Backlogs: tasks whose day has passed wait here instead of crowding Today. When there are more than
// your limit, Cadence moves the extra ones to later days by itself (with your AI if it's set up,
// otherwise by spreading them over the quietest days), and keeps a note so you can undo it.

export interface BacklogMove { id: string; title: string; from: string; to: string }
export interface BacklogRun { day: string; at: string; by: "ai" | "rules"; note: string; moved: BacklogMove[] }

/** In the backlog: not done, and its date has passed. */
export const inBacklog = (t: Task, ref = today()) => !t.done && !t.deleted && !t.parentId && !!t.due && t.due < ref;

export function backlog(tasks: Task[] = all("tasks"), ref = today()): Task[] {
  return tasks.filter(t => inBacklog(t, ref)).sort((a, b) => a.due!.localeCompare(b.due!) || a.priority - b.priority);
}

/** How many to leave in the backlog after tidying: about half the limit. */
export const keepAfterTidy = (limit: number) => Math.max(1, Math.round(limit / 2));

/** How busy each of the next days already is (tasks due or planned that day). */
function load(tasks: Task[], from: string, days: number): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < days; i++) m.set(addDays(from, i), 0);
  for (const t of tasks) {
    if (t.done || t.deleted || t.parentId) continue;
    const d = t.due ?? t.plannedFor;
    if (d && m.has(d)) m.set(d, m.get(d)! + 1);
  }
  return m;
}

/**
 * Without AI: keep the most urgent `keep` tasks, and spread the rest over the next two weeks, each on
 * the least busy day (urgent ones within the first few days), never more than the daily limit.
 */
export function spreadByRules(items: Task[], keep: number, tasks: Task[] = all("tasks"), ref = today(), dailyLimit = settings().dailyLimit): BacklogMove[] {
  const ranked = [...items].sort((a, b) => a.priority - b.priority || b.due!.localeCompare(a.due!));
  const moving = ranked.slice(keep);
  const start = addDays(ref, 1);
  const busy = load(tasks, start, 14);
  const out: BacklogMove[] = [];
  for (const t of moving) {
    const window = t.priority <= 2 ? 3 : 14;
    let best = start, bestN = Infinity;
    for (let i = 0; i < window; i++) {
      const d = addDays(start, i), n = busy.get(d) ?? 0;
      if (n < bestN && (n < dailyLimit || bestN === Infinity)) { best = d; bestN = n; }
    }
    busy.set(best, (busy.get(best) ?? 0) + 1);
    out.push({ id: t.id, title: t.title, from: t.due!, to: best });
  }
  return out;
}

/** With AI: it chooses which to keep in the backlog and when to do the rest. Checked before use. */
async function spreadByAi(items: Task[], keep: number, ref: string): Promise<{ moves: BacklogMove[]; note: string }> {
  const s = settings();
  const start = addDays(ref, 1), end = addDays(ref, 21);
  const busy = Object.fromEntries(load(all("tasks"), start, 21));
  const projects = new Map(all("projects").map(p => [p.id, p.name]));
  const prompt = `You help a person whose list of overdue tasks has grown too long. Today is ${DAY_LONG[dayOfWeek(ref)]} ${ref}.
Choose the ${keep} tasks that matter most right now to stay in their backlog (to do soon), and give every other task a realistic new date between ${start} and ${end}.
Spread them out: at most ${s.dailyLimit} tasks on any day counting what is already there, urgent and important ones sooner, small or someday ones later. Keep related tasks near each other when it makes sense.
Tasks already on each coming day: ${JSON.stringify(busy)}
Overdue tasks: ${JSON.stringify(items.slice(0, 150).map(t => ({ id: t.id, title: t.title, wasDue: t.due, priority: t.priority, project: t.projectId ? projects.get(t.projectId) ?? null : null, minutes: t.duration })))}
Return JSON only: {"keep":["id"],"moves":[{"id":"id","date":"YYYY-MM-DD"}],"note":"one short sentence on what you did"}`;
  const r = await generateJson<{ keep?: string[]; moves?: { id: string; date: string }[]; note?: string }>(s.aiKey, prompt, { model: s.aiModel || undefined });
  const byId = new Map(items.map(t => [t.id, t]));
  const seen = new Set<string>();
  const moves: BacklogMove[] = [];
  for (const m of r.moves ?? []) {
    const t = byId.get(m?.id);
    if (!t || seen.has(t.id) || !/^\d{4}-\d{2}-\d{2}$/.test(m.date ?? "") || m.date < start || m.date > end) continue;
    seen.add(t.id);
    moves.push({ id: t.id, title: t.title, from: t.due!, to: m.date });
  }
  // The AI must leave no more than `keep` behind; anything it skipped is placed by the rules.
  const left = items.filter(t => !seen.has(t.id));
  if (left.length > keep) moves.push(...spreadByRules(left, keep, all("tasks"), ref));
  return { moves, note: (r.note ?? "").slice(0, 240) };
}

/** Moves tasks out of the backlog to later days and remembers what moved, for undo. */
export async function tidyBacklog(opts: { keep?: number; ref?: string } = {}): Promise<BacklogRun | null> {
  const ref = opts.ref ?? today();
  const items = backlog(all("tasks"), ref);
  const keep = opts.keep ?? keepAfterTidy(settings().backlogLimit);
  if (items.length <= keep) return null;
  const s = settings();
  let by: BacklogRun["by"] = "rules", note = "", moves: BacklogMove[] = [];
  if (s.aiOn && s.aiKey) {
    try { ({ moves, note } = await spreadByAi(items, keep, ref)); by = "ai"; } catch { moves = []; }
  }
  if (!moves.length) { moves = spreadByRules(items, keep, all("tasks"), ref); by = "rules"; note = "Spread over the quietest days in the next two weeks."; }
  for (const m of moves) {
    const t = get("tasks", m.id);
    if (!t || t.done || t.due !== m.from) continue; // changed meanwhile
    put("tasks", m.id, { due: m.to, plannedFor: null });
  }
  const run: BacklogRun = { day: ref, at: new Date().toISOString(), by, note, moved: moves };
  setSettings({ backlogLast: run });
  return run;
}

/** Puts the last tidy-up back where it was (only tasks nobody has touched since). */
export function undoTidy(): number {
  const run = settings().backlogLast;
  if (!run) return 0;
  let n = 0;
  for (const m of run.moved) {
    const t = get("tasks", m.id);
    if (t && !t.done && t.due === m.to) { put("tasks", m.id, { due: m.from }); n++; }
  }
  setSettings({ backlogLast: { ...run, moved: [] } });
  return n;
}

let running = false;
/** Once a day, if the backlog has grown past the limit, tidy it. */
export async function autoTidy(onDone?: (run: BacklogRun) => void) {
  const s = settings();
  if (running || !s.backlogAuto) return;
  const ref = today();
  if (s.backlogLast?.day === ref) return;
  if (backlog(all("tasks"), ref).length <= s.backlogLimit) return;
  running = true;
  try { const run = await tidyBacklog({ ref }); if (run?.moved.length) onDone?.(run); }
  finally { running = false; }
}
