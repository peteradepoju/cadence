import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Blocks, Check, Loader2, Plus, Settings2, Sparkles, Undo2 } from "lucide-react";
import { Page } from "../components/shell";
import { Button, Empty, PageHeader, Section, Toggle, cx, toast } from "../components/ui";
import { configFor, dailyBudget, setConfig, waiting } from "../lib/hub/hub";
import { planHubNow, undoHubRun } from "../lib/hub/auto";
import { SOURCES, sourceById } from "../lib/hub/sources";
import { aiReady } from "../lib/ai";
import { aiProblem } from "../lib/gemini";
import { plans } from "../lib/hub/bible";
import { hubPaused, pauseLine, undoRestart } from "../lib/hub/restart";
import type { HubConfig, HubField, HubSource } from "../lib/hub/types";
import { DAY_LONG, minutesLabel, niceDate, today } from "../lib/dates";
import { setSettings, useColl, useSettings } from "../lib/store";

/** The hub plans by itself; this page shows what it added, and lets you run it again or undo it. */
export function HubPage() {
  const shelf = useColl("shelf");
  const tasks = useColl("tasks");
  const s = useSettings();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);

  const on = SOURCES.filter(x => configFor(x.id).on);
  const ready = on.filter(x => !x.problem(configFor(x.id)));
  const open = useMemo(() => waiting(), [shelf]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = s.hubLast;

  const planNow = async () => {
    setBusy(true);
    try {
      const r = await planHubNow();
      toast(r.added.length ? `Planned ${r.added.length} into your days` : "Nothing new to plan", { sub: r.note || undefined });
    } catch (e) { toast(aiProblem(e), { tone: "error" }); }
    setBusy(false);
  };

  // What the last run added, still open, by day.
  const byDate = useMemo(() => {
    const m = new Map<string, { taskId: string; title: string; source: string; minutes: number | null; done: boolean }[]>();
    for (const a of run?.added ?? []) {
      const t = tasks.find(x => x.id === a.taskId);
      if (!t || t.deleted) continue;
      const d = t.due ?? a.date;
      m.set(d, [...(m.get(d) ?? []), { taskId: t.id, title: t.title, source: t.source ?? "", minutes: t.duration, done: t.done }]);
    }
    return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0]));
  }, [run, tasks]);

  if (!on.length) {
    return (
      <Page>
        <PageHeader title="Hub" sub="Your other apps, planned into your days." />
        <Empty icon={<Blocks size={28} />} title="No apps connected yet">
          Cadence can work out what your courses and reading plan ask of you each day, and put it on your days for you.
          <div className="mt-4"><Button variant="primary" onClick={() => nav("/settings#hub")}><Settings2 size={15} /> Connect your apps</Button></div>
        </Empty>
      </Page>
    );
  }

  return (
    <Page wide>
      <PageHeader title="Hub" eyebrow={`${ready.length} app${ready.length === 1 ? "" : "s"} connected`}
        sub={hubPaused()
          ? `${pauseLine()}. Every app then begins again at week 1, day 1, up to ${minutesLabel(dailyBudget())} a day.`
          : s.hubAuto
          ? `Planned for you${aiReady() ? " by your AI" : ""}, at up to ${minutesLabel(dailyBudget())} a day.${run ? ` Last planned ${timeAgo(run.at)}.` : ""}`
          : "Automatic planning is off. Plan now to add your apps' work to your days."}>
        <Button size="sm" variant="soft" onClick={() => void planNow()} disabled={busy}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Plan now</Button>
        {run && run.added.length > 0 && <Button size="sm" onClick={() => { const n = undoHubRun(); toast(n ? `Took ${n} back off your days` : "Nothing to take back"); }}><Undo2 size={14} /> Undo last plan</Button>}
        <Button size="sm" onClick={() => nav("/settings#hub")}><Settings2 size={14} /> Apps</Button>
      </PageHeader>

      {ready.length < on.length && (
        <p className="mb-4 text-sm text-warning">
          {on.length - ready.length} app{on.length - ready.length === 1 ? " still needs" : "s still need"} setting up in Settings before {on.length - ready.length === 1 ? "it" : "they"} can offer anything.
        </p>
      )}

      {run?.note && <p className="mb-4 rounded-xl bg-accent-soft/60 px-4 py-3 text-sm">{run.note}</p>}

      {!byDate.length && !busy && (
        <Empty icon={<Check size={28} />} title="All caught up">{open.length ? `${open.length} from your apps didn't fit the fortnight; they'll be planned as room opens up.` : "Your apps have nothing new. When they do, it's planned in for you."}</Empty>
      )}

      {byDate.map(([date, items]) => {
        const mins = items.reduce((n, p) => n + (p.minutes ?? 0), 0);
        return (
          <Section key={date}
            title={<span>{niceDate(date)}{/^(Today|Tomorrow)$/.test(niceDate(date)) && <span className="text-faint font-normal"> · {DAY_LONG[new Date(date + "T00:00").getDay()]}</span>}</span>}
            right={<span className="text-xs text-faint tabular">{minutesLabel(mins)}</span>}>
            {items.map(p => (
              <div key={p.taskId} className="flex items-baseline gap-3 py-2 border-b border-border/70 last:border-b-0">
                <span className={cx("min-w-0 flex-1 text-[15px]", p.done && "striked text-muted")}>{p.title}</span>
                <span className="flex-none text-xs text-muted">{sourceById(p.source)?.name ?? p.source}{p.minutes ? ` · ${minutesLabel(p.minutes)}` : ""}</span>
              </div>
            ))}
          </Section>
        );
      })}

      {run && run.notNow.length > 0 && (
        <Section title="Not this fortnight" right={<span className="text-xs text-faint">{run.notNow.length}</span>}>
          <p className="mb-2 text-xs text-muted">Said plainly rather than quietly dropped. These stay with the hub and are planned when there's room.</p>
          {run.notNow.slice(0, 40).map((d, i) => (
            <div key={i} className="flex items-baseline gap-3 py-1.5 border-b border-border/50 last:border-b-0">
              <span className="min-w-0 flex-1 truncate text-sm text-muted">{d.title}</span>
              <span className="flex-none text-xs text-faint">{d.why}</span>
            </div>
          ))}
        </Section>
      )}
    </Page>
  );
}

function timeAgo(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 2 ? "just now" : m < 60 ? `${m} minutes ago` : m < 1440 ? `${Math.round(m / 60)} hours ago` : `on ${niceDate(iso.slice(0, 10))}`;
}

// ── Settings: the apps Cadence pulls from ──────────────────────────────────

export function ConnectedApps() {
  const s = useSettings();
  return (
    <div className="space-y-3">
      <div className="rounded-xl bg-surface-2 p-3">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[15px]">Plan it for me, automatically</div>
            <div className="text-xs text-muted">Every few hours, Cadence (with your AI, if it's on) puts what your apps offer straight onto your days. You can undo the last plan from the Hub.</div>
          </div>
          <Toggle on={s.hubAuto} onChange={v => setSettings({ hubAuto: v })} label="Plan automatically" />
        </div>
      </div>
      <div className="rounded-xl bg-surface-2 p-3">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[15px]">Time a day for imported work</div>
            <div className="text-xs text-muted">Your courses alone ask for about fourteen hours a day. The hub claims no more than this and moves the rest to another day, so your own work still has room.</div>
          </div>
          <div className="flex-none flex items-center gap-1.5">
            <input type="number" min={30} max={720} step={30} className="field h-9 py-0 w-20 text-sm"
              value={s.hubDaily ?? 240} onChange={e => setSettings({ hubDaily: Math.max(30, Math.min(720, Number(e.target.value) || 240)) })} />
            <span className="text-xs text-muted">min</span>
          </div>
        </div>
      </div>
      <PauseCard />
      {SOURCES.map(source => <SourceCard key={source.id} source={source} />)}
      <FeedFormat />
    </div>
  );
}

/** What any other app has to serve to join the hub. */
function FeedFormat() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-dashed border-border p-3">
      <button className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setOpen(v => !v)}>
        <span className="min-w-0">
          <span className="block text-[15px]">Add another app</span>
          <span className="block text-xs text-muted">Any app that serves this small JSON document can join the hub.</span>
        </span>
        <Plus size={16} className={cx("flex-none text-muted transition-transform", open && "rotate-45")} />
      </button>
      {open && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted">Serve it at any address, allow other sites to read it (an <code>access-control-allow-origin</code> header), then paste the address into Selah, Life OS or a new card. Only <code>id</code> and <code>title</code> are required.</p>
          <pre className="overflow-x-auto rounded-lg bg-surface-2 p-3 text-[11px] leading-relaxed">{`[
  {
    "id": "loan-7",            // stable: this is what stops duplicates
    "title": "Repay the tailor",
    "due": "2026-11-28",       // optional
    "minutes": 20,             // optional, but the planner needs it to weigh the day
    "url": "https://…",        // optional: opens it back in your app
    "dayLock": 6,              // optional, 0-6: defers a week, not a day
    "streak": false,           // optional: shrink rather than push
    "gate": false,             // optional: blocks the rest of that app
    "priority": 2,             // optional, 1-4
    "project": "Selah",        // optional
    "tags": ["money"],         // optional
    "kind": "payment",         // lesson | review | reading | project | deadline | payment | application
    "done": false              // optional: already finished over there
  }
]`}</pre>
        </div>
      )}
    </div>
  );
}

/** Selah picks the day's reading itself, so Cadence's own plan would be a second one. */
const selahSendsReading = () => { const c = configFor("selah"); return !!c.on && !!c.url; };

/** Holding the hub off, and the day everything begins again. */
function PauseCard() {
  const s = useSettings();
  const paused = hubPaused();
  const done = s.hubRestart;
  return (
    <div className="rounded-xl bg-surface-2 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px]">Hold your apps off until</div>
          <div className="text-xs text-muted">
            Nothing from your apps reaches your days before this. On that day every app begins again
            at its own week 1, day 1, and what is waiting now is cleared.
          </div>
        </div>
        <div className="flex flex-none items-center gap-1.5">
          <input type="date" className="field h-9 w-[150px] py-0 text-sm" value={s.hubPausedUntil ?? ""}
            onChange={e => setSettings({ hubPausedUntil: e.target.value, hubRestartOn: e.target.value })} />
          {paused && <Button size="sm" onClick={() => setSettings({ hubPausedUntil: "" })}>Resume now</Button>}
        </div>
      </div>
      <p className="mt-2 text-xs text-faint">
        {paused
          ? `${pauseLine()}. From then: week 1, day 1, up to ${minutesLabel(dailyBudget())} a day.`
          : "Not paused. Your apps' work is being planned into your days."}
        {done?.cleared?.length ? ` · ${done.cleared.length} cleared when it was set` : ""}
      </p>
      {!!done?.cleared?.length && (
        <Button size="sm" className="mt-2" onClick={() => { const n = undoRestart(); toast(n ? `Put ${n} back on your days` : "Nothing left to put back"); }}>
          <Undo2 size={14} /> Put back what was cleared
        </Button>
      )}
    </div>
  );
}

function SourceCard({ source }: { source: HubSource }) {
  const cfg = configFor(source.id);
  const problem = source.problem(cfg);
  const set = (patch: Partial<HubConfig>) => setConfig(source.id, patch);
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[15px]">{source.name}</div>
          <div className="text-xs text-muted">{source.blurb}</div>
        </div>
        <Toggle on={!!cfg.on} onChange={v => set({ on: v, ...(v && !cfg.anchorDate && source.needs === "position" ? { anchorDate: today(), week: 1, day: 1 } : {}), ...(v && !cfg.startedAt && source.needs === "plan" ? { startedAt: today() } : {}) })} label={source.name} />
      </div>
      {cfg.on && (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {source.fields.map(f => <Field key={String(f.key)} f={f} cfg={cfg} onChange={set} />)}
          </div>
          {problem
            ? <p className="mt-2 text-xs text-warning">{problem}</p>
            : <p className="mt-2 text-xs text-faint">Ready. Its work shows on the Hub.</p>}
          {source.id === "bible" && selahSendsReading() && (
            <p className="mt-2 text-xs text-warning">
              Selah is connected and already sends its own reading for the day, straight onto your plan.
              Leave this on and you will get two. Turn it off unless you want a second plan.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Field({ f, cfg, onChange }: { f: HubField; cfg: HubConfig; onChange: (p: Partial<HubConfig>) => void }) {
  const v = cfg[f.key];
  if (f.type === "plan") {
    return (
      <label className="text-xs text-muted">
        <span className="block mb-1">{f.label}</span>
        <select className="field h-9 py-0 text-sm" value={String(v ?? "")} onChange={e => onChange({ planId: e.target.value })}>
          <option value="">Choose…</option>
          {plans().map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
    );
  }
  return (
    <label className="text-xs text-muted">
      <span className="block mb-1">{f.label}</span>
      <input
        className={cx("field h-9 py-0 text-sm", f.type === "number" ? "w-20" : "w-[160px]")}
        type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
        min={f.type === "number" ? 1 : undefined}
        value={String(v ?? "")}
        placeholder={f.hint}
        onChange={e => onChange({ [f.key]: f.type === "number" ? Number(e.target.value) || undefined : e.target.value } as Partial<HubConfig>)}
      />
      {f.hint && <span className="block mt-0.5 text-[11px] text-faint max-w-[160px]">{f.hint}</span>}
    </label>
  );
}
