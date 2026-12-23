import { addTask, completeTask, isOpen, isOverdue, isToday, updateTask } from "./actions";
import { today } from "./dates";
import type { Task } from "./model";
import { all, get, settings } from "./store";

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

// ── What Cadence says about itself ─────────────────────────────────────────
//
// Pure, so it can be tested without a store: the twenty soonest open
// tasks, and the numbers a person would actually ask for.

export function summarise(tasks: Task[], ref = today()): Summary {
  const open = tasks.filter(isOpen);
  const due = open.filter(t => isToday(t, ref));
  const late = open.filter(t => isOverdue(t, ref));
  const doneToday = tasks.filter(t => t.done && (t.doneAt ?? "").slice(0, 10) === ref);
  const weekEnd = new Date(Date.parse(`${ref}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
  const week = open.filter(t => t.due && t.due > ref && t.due <= weekEnd);

  // Cadence's own "today" includes what is overdue, because that is what
  // its Today screen shows. Saying "of them" keeps Life OS from reading
  // the two numbers as one on top of the other.
  const headline = late.length
    ? `${due.length} for today, ${late.length} of them overdue`
    : due.length
      ? `${due.length} for today`
      : week.length
        ? `nothing for today, ${week.length} this week`
        : "nothing waiting";

  const soonest = [...open]
    .filter(t => t.due || t.plannedFor)
    .sort((a, b) => (a.due ?? a.plannedFor ?? "9999").localeCompare(b.due ?? b.plannedFor ?? "9999"))
    .slice(0, 20);

  return {
    headline,
    counts: {
      "for today": due.length,
      overdue: late.length,
      "this week": week.length,
      "done today": doneToday.length,
      open: open.length,
    },
    things: soonest.map(t => ({
      id: t.id,
      title: t.title,
      when: t.due ?? t.plannedFor ?? undefined,
      status: isOverdue(t, ref) ? "overdue" : t.done ? "done" : undefined,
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
      const made = addTask({
        title,
        due: str(ask.detail.when) || str(ask.detail.due) || null,
        notes: str(ask.detail.notes),
        source: "life-os",
      });
      return { id: ask.id, ok: true, result: { added: made.id } };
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

  const first = await say(token, { state: summarise(all("tasks")) });
  const asks = first.requests ?? [];
  if (!asks.length) return { said: true, carried: 0 };

  const done: Did[] = [];
  for (const ask of asks) {
    try { done.push(await carryOut(ask)); }
    catch (e) { done.push({ id: ask.id, ok: false, result: { why: (e as Error).message } }); }
  }
  // The summary goes again with the report, so Life OS shows the state
  // after the change rather than the one before it.
  await say(token, { state: summarise(all("tasks")), done });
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
  go();
}
