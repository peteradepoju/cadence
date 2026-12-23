import { addProject, addTask, completeTask, isOpen, isOverdue, updateTask } from "./actions";
import { today } from "./dates";
import type { Priority, Project, Task } from "./model";
import { all, get, onLocalChange, settings } from "./store";

/**
 * Life OS, the other way round.
 *
 * Cadence already pulls from Life OS: the hub reads its feed and shelves
 * what has a date (lib/hub/feeds.ts). This is the return leg. While
 * Cadence is open it tells Life OS what it is holding — a headline, a few
 * counts, the next twenty things — and takes away anything Life OS has
 * been asked to pass on, which Cadence then carries out with its own
 * actions, in its own rules, and reports back.
 *
 * Life OS never reaches into Cadence. It cannot: there is no server here
 * to reach. It leaves a request; this picks it up; `actions.ts` does the
 * work, exactly as a tap on the screen would. A request Cadence cannot
 * honour comes back refused, with the reason, rather than disappearing.
 *
 * The token comes from Life OS → Your apps and is pasted into Settings →
 * Connected apps → Life OS. Without one, none of this runs.
 */

const ENDPOINT = "https://peter-life-os.vercel.app/api/bridge";

export interface Ask {
  id: string;
  what: string;
  detail: Record<string, unknown>;
  says: string | null;
}
export interface Did { id: string; ok: boolean; result?: unknown }

export interface Summary {
  headline: string;
  counts: Record<string, number>;
  things: { id: string; title: string; when?: string; status?: string }[];
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const priorityOf = (v: unknown): Priority => (([1, 2, 3, 4] as const).find(p => p === v) ?? 3);

/**
 * The id a request becomes, worked out the same way on both sides.
 *
 * Life OS can write a task straight into Cadence's Drive folder when
 * Cadence is closed, and can also leave the same request here for when it
 * opens. Deriving the id from the request means the two meet as one
 * record and merge, instead of arriving as two tasks that say the same
 * thing.
 */
export const idFor = (externalId: string): string =>
  `los${externalId.replace(/[^a-z0-9]+/gi, "").slice(-24).toLowerCase()}`;

/**
 * Where work from Life OS belongs.
 *
 * A name is matched against the projects that exist, ignoring case and
 * spacing. Nothing is guessed from a partial match: filing a month of
 * work under the wrong project is worse than filing it under Life OS,
 * which is what everything unmatched gets, made once and reused.
 */
export function projectFor(wanted: string): string | null {
  const live = all("projects").filter(p => !p.archived && !p.deleted);
  const want = wanted.trim().toLowerCase();
  if (want) {
    const hit = live.find(p => p.name.trim().toLowerCase() === want)
      ?? live.find(p => p.name.trim().toLowerCase().replace(/\s+/g, "") === want.replace(/\s+/g, ""));
    if (hit) return hit.id;
  }
  const home = live.find(p => p.name.trim().toLowerCase() === "life os");
  return home ? home.id : addProject({ name: "Life OS" }).id;
}

// ── What Cadence says about itself ─────────────────────────────────────────
//
// Pure, so it can be tested without a store: the twenty soonest open
// tasks, and the numbers a person would actually ask for.

export function summarise(tasks: Task[], ref = today(), projects: Project[] = []): Summary {
  const open = tasks.filter(isOpen);
  const late = open.filter(t => isOverdue(t, ref));
  // Cadence's own isToday counts anything overdue as being for today,
  // which is right for its Today screen and wrong in a summary: it is how
  // a line ends up reading "9 for today, 9 of them overdue" when what you
  // have is nine things already missed and nothing due today at all. So
  // the two are counted apart here, and both are said.
  const due = open.filter(t => t.due === ref || (!t.due && t.plannedFor === ref));
  const doneToday = tasks.filter(t => t.done && (t.doneAt ?? "").slice(0, 10) === ref);
  const weekEnd = new Date(Date.parse(`${ref}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
  const week = open.filter(t => t.due && t.due > ref && t.due <= weekEnd);

  const bits: string[] = [];
  if (late.length) bits.push(`${late.length} overdue`);
  if (due.length) bits.push(`${due.length} due today`);
  if (!bits.length) bits.push(week.length ? "nothing due today" : "nothing waiting");
  if (week.length) bits.push(`${week.length} this week`);

  const name = new Map(projects.filter(p => !p.deleted).map(p => [p.id, p.name]));
  const soonest = [...late, ...due, ...week]
    .sort((a, b) => (a.due ?? a.plannedFor ?? "9999").localeCompare(b.due ?? b.plannedFor ?? "9999") || a.priority - b.priority)
    .slice(0, 20);

  return {
    headline: bits.join(" · "),
    counts: {
      overdue: late.length,
      "due today": due.length,
      "this week": week.length,
      "done today": doneToday.length,
      open: open.length,
    },
    things: soonest.map(t => ({
      id: t.id,
      title: t.title,
      when: t.due ?? t.plannedFor ?? undefined,
      status: isOverdue(t, ref)
        ? (t.projectId && name.get(t.projectId) ? `overdue · ${name.get(t.projectId)}` : "overdue")
        : (t.projectId ? name.get(t.projectId) : undefined),
    })),
  };
}

// ── What Cadence does about a request ──────────────────────────────────────

/**
 * Which task a request means. An id is taken as an id first, because that
 * is what Life OS was given; a title is matched only when it matches one
 * open task and no more, since closing the wrong task is worse than
 * refusing to guess.
 */
export function findTask(detail: Record<string, unknown>, tasks: Task[]): Task | { refused: string } {
  const id = str(detail.id);
  if (id) {
    const byId = tasks.find(t => t.id === id);
    if (byId) return byId;
  }
  const title = str(detail.title).toLowerCase();
  if (title) {
    const hits = tasks.filter(t => isOpen(t) && t.title.toLowerCase() === title);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return { refused: `There are ${hits.length} open tasks called "${str(detail.title)}".` };
  }
  return { refused: id ? `Nothing here with the id ${id}.` : "Which task? Neither an id nor a title matched." };
}

async function carryOut(ask: Ask): Promise<Did> {
  const tasks = all("tasks");
  switch (ask.what) {
    case "close": {
      const found = findTask(ask.detail, tasks);
      if ("refused" in found) return { id: ask.id, ok: false, result: { why: found.refused } };
      if (found.done) return { id: ask.id, ok: true, result: { already: true, task: found.id } };
      completeTask(found.id);
      return { id: ask.id, ok: true, result: { closed: found.id, title: found.title } };
    }
    case "add": {
      const title = str(ask.detail.title);
      if (!title) return { id: ask.id, ok: false, result: { why: "A task needs a title." } };

      // Life OS may file the same work twice: once into the Drive folder
      // while Cadence was closed, once here. Both routes derive the task's
      // id from the request, so the second one is a no-op rather than a
      // duplicate — and this says so instead of pretending it added one.
      const externalId = `req:${ask.id}`;
      const id = idFor(externalId);
      const already = tasks.find(t => t.id === id || t.externalId === externalId);
      if (already) return { id: ask.id, ok: true, result: { already: true, task: already.id, title: already.title } };

      const made = addTask({
        id,
        title,
        due: str(ask.detail.due) || str(ask.detail.when) || null,
        time: str(ask.detail.time) || null,
        duration: num(ask.detail.duration),
        notes: str(ask.detail.notes),
        priority: priorityOf(ask.detail.priority),
        tags: Array.isArray(ask.detail.tags) ? (ask.detail.tags as unknown[]).filter((t): t is string => typeof t === "string") : [],
        projectId: projectFor(str(ask.detail.project)),
        source: "life-os",
        externalId,
        sourceUrl: str(ask.detail.url) || null,
      });
      const where = made.projectId ? get("projects", made.projectId)?.name ?? null : null;
      return { id: ask.id, ok: true, result: { added: made.id, title: made.title, project: where, due: made.due } };
    }
    case "update": {
      const found = findTask(ask.detail, tasks);
      if ("refused" in found) return { id: ask.id, ok: false, result: { why: found.refused } };
      const patch: Partial<Task> = {};
      const when = str(ask.detail.when) || str(ask.detail.due);
      if (when) patch.due = when;
      const notes = str(ask.detail.notes);
      if (notes) patch.notes = notes;
      if (!Object.keys(patch).length) {
        return { id: ask.id, ok: false, result: { why: "Nothing in that request Cadence can change." } };
      }
      updateTask(found.id, patch);
      return { id: ask.id, ok: true, result: { updated: found.id, ...patch } };
    }
    case "note": {
      const found = findTask(ask.detail, tasks);
      const note = str(ask.detail.notes) || str(ask.says);
      if ("refused" in found || !note) {
        return { id: ask.id, ok: false, result: { why: "A note needs a task and something to say." } };
      }
      const was = get("tasks", found.id)?.notes ?? "";
      updateTask(found.id, { notes: was ? `${was}\n\n${note}` : note });
      return { id: ask.id, ok: true, result: { noted: found.id } };
    }
    default:
      return { id: ask.id, ok: false, result: { why: `Cadence does not know how to "${ask.what}".` } };
  }
}

// ── The conversation ───────────────────────────────────────────────────────

export const lifeOsToken = (): string => str(settings().hub?.["life-os"]?.push);

async function say(token: string, body: unknown): Promise<{ requests?: Ask[] }> {
  const r = await fetch(ENDPOINT, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Life OS said ${r.status}`);
  return await r.json() as { requests?: Ask[] };
}

/** One exchange: here is what I hold, what have you got, here is what I did. */
export async function talkToLifeOs(): Promise<{ said: boolean; carried: number }> {
  const token = lifeOsToken();
  if (!token || !navigator.onLine) return { said: false, carried: 0 };

  const first = await say(token, { state: summarise(all("tasks"), today(), all("projects")) });
  const asks = first.requests ?? [];
  if (!asks.length) return { said: true, carried: 0 };

  const done: Did[] = [];
  for (const ask of asks) {
    try { done.push(await carryOut(ask)); }
    catch (e) { done.push({ id: ask.id, ok: false, result: { why: (e as Error).message } }); }
  }
  // The summary goes again with the report, so Life OS shows the state
  // after the change rather than the one before it.
  await say(token, { state: summarise(all("tasks"), today(), all("projects")), done });
  return { said: true, carried: done.length };
}

let started = false;
let last = 0;

/**
 * When Cadence talks: on opening, when it comes back to the front, and
 * every five minutes it is in front of you — never in the background, and
 * never more than once a minute.
 */
export function startLifeOs() {
  if (started) return;
  started = true;
  const go = () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - last < 60_000) return;
    last = Date.now();
    void talkToLifeOs().catch(() => { /* Life OS being down is not Cadence's problem */ });
  };
  document.addEventListener("visibilitychange", go);
  window.addEventListener("online", go);
  setInterval(go, 5 * 60_000);

  // A task closed here should show as closed over there, not in five
  // minutes' time. Edits arrive in bursts, so this waits for the burst to
  // end, and `go` still refuses to talk more than once a minute.
  let soon: ReturnType<typeof setTimeout> | null = null;
  onLocalChange(() => {
    if (!lifeOsToken()) return;
    if (soon) clearTimeout(soon);
    soon = setTimeout(go, 4000);
  });

  go();
}
