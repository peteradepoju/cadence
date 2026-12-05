import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Sun, Inbox as InboxIcon, Sparkles, Loader2, MoonStar, Hash, CheckCircle2, Plus, Archive as ArchiveIcon, History, ArrowRight, Undo2 } from "lucide-react";
import { Page } from "../components/shell";
import { TaskList } from "../components/task-list";
import { TaskRow } from "../components/task-row";
import { Button, Empty, PageHeader, Section, toast, cx, Dot } from "../components/ui";
import { MiniMonth } from "../components/pickers";
import { byDue, byOrder, byPriority, carryForward } from "../lib/actions";
import { backlog, keepAfterTidy, tidyBacklog, undoTidy } from "../lib/backlog";
import { addDays, DAY_LONG, dayOfWeek, longDate, niceDate, today, niceTime } from "../lib/dates";
import { useColl, useSettings, put, all, create } from "../lib/store";
import { aiReady, planDay } from "../lib/ai";
import { aiProblem } from "../lib/gemini";
import { uid, type Task } from "../lib/model";
import { occurrences } from "../lib/recurrence";

function greeting(name: string) {
  const h = new Date().getHours();
  const part = h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name.split(" ")[0]}` : part;
}

export function Today() {
  const tasks = useColl("tasks");
  const blocks = useColl("blocks");
  const s = useSettings();
  const nav = useNavigate();
  const t = today();
  const [planning, setPlanning] = useState(false);
  const waiting = backlog(tasks, t).length;
  const todays = tasks.filter(x => !x.parentId && !x.done && ((x.due === t) || (!x.due && x.plannedFor && x.plannedFor <= t) || (x.due && x.due > t && x.plannedFor && x.plannedFor <= t))).sort(byDue);
  const doneToday = tasks.filter(x => x.done && x.doneAt && x.doneAt.slice(0, 10) === t && !x.parentId);
  const todayBlocks = blocks.filter(b => b.date === t).sort((a, b) => a.start.localeCompare(b.start));
  const suggestions = useMemo(() => tasks.filter(x => !x.done && !x.parentId && !x.due && !x.plannedFor).sort(byPriority).slice(0, 5), [tasks]);
  const room = Math.max(0, s.dailyLimit - todays.length);

  const doPlan = async () => {
    setPlanning(true);
    try {
      const list = todays;
      const r = await planDay({ date: t, tasks: list, busy: todayBlocks.map(b => ({ start: b.start, end: b.end, title: b.title })) });
      for (const b of r.blocks) {
        const task = list.find(x => x.id === b.taskId);
        create("blocks", { id: uid(), date: t, start: b.start, end: b.end, title: task?.title ?? "Focus", taskId: b.taskId, color: "", calPushed: null });
      }
      toast(r.blocks.length ? `Planned ${r.blocks.length} blocks` : "Nothing to plan", { sub: r.note });
      if (r.blocks.length) nav("/calendar?view=day");
    } catch (e) { toast(aiProblem(e), { tone: "error" }); }
    setPlanning(false);
  };

  return (
    <Page>
      <PageHeader eyebrow={longDate(t)} title={greeting(s.name)} sub={todays.length === 0 ? (doneToday.length ? `${doneToday.length} done today. Nicely done.` : "A clear day.") : `${todays.length} to do${doneToday.length ? ` · ${doneToday.length} done` : ""}`}>
        {aiReady() && todays.length > 0 && <Button size="sm" variant="soft" onClick={doPlan} disabled={planning}>{planning ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Plan my day</Button>}
        <Button size="sm" onClick={() => nav("/review")}><MoonStar size={14} /> End the day</Button>
      </PageHeader>

      {todayBlocks.length > 0 && (
        <Section title="Time blocks" right={<button className="text-xs text-muted hover:text-fg" onClick={() => nav("/calendar?view=day")}>Open day</button>}>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
            {todayBlocks.map(b => (
              <button key={b.id} onClick={() => nav("/calendar?view=day")} className="flex-none rounded-xl border border-border bg-surface px-3 py-2 text-left min-w-[150px]">
                <div className="text-xs text-muted tabular">{niceTime(b.start)}–{niceTime(b.end)}</div>
                <div className="text-sm truncate max-w-[180px]">{b.title}</div>
              </button>
            ))}
          </div>
        </Section>
      )}

      {waiting > 0 && (
        <button onClick={() => nav("/backlogs")} className="mb-5 flex w-full items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left text-sm hover:bg-surface-2">
          <History size={16} className="text-muted" />
          <span className="flex-1">{waiting} {waiting === 1 ? "task is" : "tasks are"} waiting in Backlogs</span>
          <ArrowRight size={15} className="text-muted" />
        </button>
      )}

      <Section title="Today">
        <TaskList tasks={todays} sortable={false} addDefaults={{ due: t }} empty={<Empty icon={<Sun size={28} />} title="Nothing due today">Add something, or pick from below.</Empty>} />
      </Section>

      {room > 0 && suggestions.length > 0 && (
        <Section title="Could do today" right={<span className="text-xs text-faint">from No project and projects</span>}>
          {suggestions.slice(0, room + 1).map(x => (
            <div key={x.id} className="flex items-center">
              <div className="flex-1 min-w-0"><TaskRow task={x} /></div>
              <Button size="sm" variant="ghost" onClick={() => put("tasks", x.id, { plannedFor: t })} title="Plan for today"><Plus size={14} /> Today</Button>
            </div>
          ))}
        </Section>
      )}

      {doneToday.length > 0 && (
        <Section title={`Done today · ${doneToday.length}`}>
          {doneToday.map(x => <TaskRow key={x.id} task={x} />)}
        </Section>
      )}
    </Page>
  );
}

/** Tasks whose day has passed. You can pick one up any time; when there are too many, Cadence moves some on. */
export function Backlogs() {
  const tasks = useColl("tasks");
  const s = useSettings();
  const t = today();
  const items = backlog(tasks, t);
  const [busy, setBusy] = useState(false);
  const last = s.backlogLast;
  const recent = last && last.moved.length > 0 && last.day >= addDays(t, -3) ? last : null;
  const tidy = async () => {
    setBusy(true);
    try {
      const run = await tidyBacklog({ keep: keepAfterTidy(s.backlogLimit) });
      toast(run?.moved.length ? `Moved ${run.moved.length} to later days` : "Nothing to move", { sub: run?.note });
    } catch (e) { toast(aiProblem(e), { tone: "error" }); }
    setBusy(false);
  };
  return (
    <Page>
      <PageHeader title="Backlogs" sub={items.length ? `${items.length} waiting. Their day passed; do one now, or give it a new day.${s.backlogAuto ? ` Over ${s.backlogLimit}, Cadence moves some to later days for you.` : ""}` : "Tasks whose day has passed wait here."}>
        {items.length > keepAfterTidy(s.backlogLimit) && <Button size="sm" variant="soft" onClick={tidy} disabled={busy}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Reschedule for me</Button>}
        {items.length > 0 && <Button size="sm" onClick={() => { const ids = items.map(x => x.id); const was = items.map(x => [x.id, x.due] as const); carryForward(ids, t); toast(`Moved ${ids.length} to today`, { action: { label: "Undo", run: () => was.forEach(([id, due]) => put("tasks", id, { due })) } }); }}>Move all to today</Button>}
      </PageHeader>
      {recent && (
        <div className="card p-4 mb-5">
          <div className="flex items-start gap-2">
            <Sparkles size={16} className="mt-0.5 text-accent" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium">{recent.by === "ai" ? "Your AI" : "Cadence"} moved {recent.moved.length} {recent.moved.length === 1 ? "task" : "tasks"} to later days{recent.day === t ? " today" : ` on ${niceDate(recent.day)}`}</div>
              {recent.note && <p className="text-xs text-muted mt-0.5">{recent.note}</p>}
            </div>
            <Button size="sm" variant="ghost" onClick={() => { const n = undoTidy(); toast(n ? `Put ${n} back in Backlogs` : "Nothing to put back"); }}><Undo2 size={14} /> Undo</Button>
          </div>
          <div className="mt-2 pl-6 space-y-0.5">
            {recent.moved.slice(0, 30).map(m => <div key={m.id} className="flex items-center gap-2 text-xs"><span className="flex-1 truncate">{m.title}</span><span className="text-muted tabular">{niceDate(m.to)}</span></div>)}
            {recent.moved.length > 30 && <div className="text-xs text-faint">and {recent.moved.length - 30} more</div>}
          </div>
        </div>
      )}
      <TaskList tasks={items} sortable={false} empty={<Empty icon={<History size={28} />} title="Nothing waiting">When a task's day passes before it's done, it waits here.</Empty>} />
    </Page>
  );
}

/** Tasks that aren't in any project. */
export function NoProject() {
  const tasks = useColl("tasks");
  const open = tasks.filter(t => !t.projectId && !t.parentId && !t.done).sort(byOrder);
  const done = tasks.filter(t => !t.projectId && !t.parentId && t.done);
  return (
    <Page>
      <PageHeader title="No project" sub="Tasks that aren’t in a project yet. Give one a project, a date, or just do it." />
      <TaskList tasks={open} addDefaults={{}} completed={done} hideProject empty={<Empty icon={<InboxIcon size={28} />} title="Nothing here">Press Q anywhere to capture a thought.</Empty>} />
    </Page>
  );
}

export function Upcoming() {
  const tasks = useColl("tasks");
  const s = useSettings();
  const t = today();
  const [days, setDays] = useState(14);
  const nav = useNavigate();
  const dated = tasks.filter(x => !x.done && !x.parentId && x.due);
  const marks = new Set(dated.map(x => x.due!));
  const list = Array.from({ length: days }, (_, i) => addDays(t, i));
  // Repeating tasks also show their later dates (as previews), so the week looks like it will.
  const previews = (d: string) => dated.filter(x => x.recurrence && x.due! < d && occurrences(x.recurrence, x.due!, d, d).includes(d));
  return (
    <Page>
      <PageHeader title="Upcoming" sub="The next two weeks, day by day.">
        <Button size="sm" variant="soft" onClick={() => nav("/plan")}><Sparkles size={14} /> Plan the week</Button>
      </PageHeader>
      {dated.some(x => x.due! < t) && (
        <button onClick={() => nav("/backlogs")} className="mb-5 flex w-full items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left text-sm hover:bg-surface-2">
          <History size={16} className="text-muted" /><span className="flex-1">{dated.filter(x => x.due! < t).length} overdue, waiting in Backlogs</span><ArrowRight size={15} className="text-muted" />
        </button>
      )}
      <div className="hidden md:block float-right ml-6 w-[260px] card p-1 sticky top-6">
        <MiniMonth value={null} marks={marks} onPick={d => document.getElementById(`day-${d}`)?.scrollIntoView({ behavior: "smooth", block: "start" }) ?? nav(`/calendar?date=${d}`)} />
      </div>
      {list.map(d => {
        const items = [...dated.filter(x => x.due === d), ...tasks.filter(x => !x.done && !x.parentId && !x.due && x.plannedFor === d && d !== t)].sort(byDue);
        const pre = previews(d);
        const dow = dayOfWeek(d);
        return (
          <section key={d} id={`day-${d}`} className="mb-4 scroll-mt-4">
            <div className={cx("flex items-baseline gap-2 border-b border-border pb-1 mb-1", dow === s.weekStart && d !== t && "mt-6")}>
              <h2 className="font-display text-xl">{niceDate(d)}</h2>
              <span className="text-xs text-muted">{d === t || d === addDays(t, 1) ? DAY_LONG[dow] + " · " : ""}{longDate(d).split(", ")[1]}</span>
            </div>
            <TaskList tasks={items} sortable={false} hideDate addDefaults={{ due: d }} />
            {pre.map(x => <div key={x.id + d} className="flex items-center gap-3 px-2 py-1.5 text-sm text-faint"><span className="size-5 rounded-full border border-dashed border-faint" />{x.title} <span className="text-xs">repeats</span></div>)}
          </section>
        );
      })}
      <div className="text-center my-6"><Button size="sm" onClick={() => setDays(d => d + 14)}>Show two more weeks</Button></div>
      <Section title="No date">
        <TaskList tasks={tasks.filter(x => !x.done && !x.parentId && !x.due).sort(byPriority).slice(0, 50)} sortable={false} />
      </Section>
    </Page>
  );
}

export function TagPage() {
  const { tag = "" } = useParams();
  const tasks = useColl("tasks");
  const name = decodeURIComponent(tag);
  const list = tasks.filter(t => t.tags.includes(name) && !t.parentId);
  return (
    <Page>
      <PageHeader eyebrow="Tag" title={<span className="inline-flex items-center gap-2"><Hash size={30} className="text-muted" />{name}</span>} />
      <TaskList tasks={list.filter(t => !t.done).sort(byDue)} sortable={false} addDefaults={{ tags: [name] }} completed={list.filter(t => t.done)} />
    </Page>
  );
}

export function CompletedPage() {
  const tasks = useColl("tasks").filter(t => t.done).sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
  const [limit, setLimit] = useState(60);
  const groups = new Map<string, Task[]>();
  for (const t of tasks.slice(0, limit)) { const d = (t.doneAt ?? t.createdAt).slice(0, 10); groups.set(d, [...(groups.get(d) ?? []), t]); }
  return (
    <Page>
      <PageHeader title="Completed" sub={`${tasks.length} done in all`} />
      {!tasks.length && <Empty icon={<CheckCircle2 size={28} />} title="Nothing yet">Ticked-off tasks gather here.</Empty>}
      {[...groups].map(([d, list]) => (
        <Section key={d} title={niceDate(d)}>{list.map(t => <TaskRow key={t.id} task={t} />)}</Section>
      ))}
      {tasks.length > limit && <div className="text-center"><Button size="sm" onClick={() => setLimit(l => l + 100)}>Show more</Button></div>}
    </Page>
  );
}

export function ArchivePage() {
  const projects = useColl("projects").filter(p => p.archived);
  const nav = useNavigate();
  return (
    <Page>
      <PageHeader title="Archived projects" />
      {!projects.length && <Empty icon={<ArchiveIcon size={28} />} title="No archived projects" />}
      {projects.map(p => (
        <div key={p.id} className="flex items-center gap-3 py-2.5 border-b border-border">
          <Dot color={p.color} />
          <button className="flex-1 text-left" onClick={() => nav(`/project/${p.id}`)}>{p.name}</button>
          <Button size="sm" onClick={() => put("projects", p.id, { archived: false })}>Restore</Button>
        </div>
      ))}
    </Page>
  );
}

/** Rolls tasks that were planned for an earlier day forward (they stay visible on Today). */
export function rollPlanned() {
  const t = today();
  for (const x of all("tasks")) if (!x.done && x.plannedFor && x.plannedFor < t && !x.due) put("tasks", x.id, { plannedFor: t });
}

