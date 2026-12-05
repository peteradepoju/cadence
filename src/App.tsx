import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from "react-router";
import { Shell } from "./components/shell";
import { ConfirmProvider, Toaster, toast } from "./components/ui";
import { TaskDrawer } from "./components/task-drawer";
import { QuickAddModal } from "./components/quick-add";
import { Palette } from "./components/palette";
import { autoTidy } from "./lib/backlog";
import { autoPlanHub } from "./lib/hub/auto";
import { Today, Backlogs, NoProject, Upcoming, TagPage, CompletedPage, ArchivePage, rollPlanned } from "./pages/lists";
import { HubPage } from "./pages/hub";
import { NotesPage } from "./pages/notes";
import { ProjectPage } from "./pages/project";
import { CalendarPage } from "./pages/calendar";
import { GoalsPage } from "./pages/goals";
import { FocusPage } from "./pages/focus";
import { ReviewPage } from "./pages/review";
import { PlanPage } from "./pages/plan";
import { SettingsPage } from "./pages/settings";
import { CapturePage } from "./pages/capture";
import { openPalette, openQuickAdd, showShortcuts } from "./lib/ui-state";
import { setToaster } from "./lib/notify";
import { setFocusFinishHandler } from "./lib/focus";

function TaskRedirect() {
  const { id } = useParams();
  return <Navigate to={`/today?task=${id}`} replace />;
}

function Keys() {
  const nav = useNavigate();
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("[role=dialog]")) return;
      const k = e.key.toLowerCase();
      if (Date.now() - g < 1200) {
        g = 0;
        const to = { t: "/today", b: "/backlogs", i: "/unsorted", u: "/upcoming", c: "/calendar", f: "/focus", g: "/goals", r: "/review", s: "/settings", p: "/plan", h: "/hub", n: "/notes" }[k];
        if (to) { e.preventDefault(); nav(to); }
        return;
      }
      if (k === "g") { g = Date.now(); return; }
      if (k === "q" || k === "n") { e.preventDefault(); openQuickAdd(); }
      else if (k === "/") { e.preventDefault(); openPalette(); }
      else if (e.key === "?") showShortcuts(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav]);
  return null;
}

function Wiring() {
  const nav = useNavigate();
  useEffect(() => {
    setToaster((title, body, url) => toast(title, { sub: body, action: url ? { label: "Open", run: () => nav(url) } : undefined, ms: 8000 }));
    setFocusFinishHandler(mode => {
      toast(mode === "focus" ? "Focus round done. Take a break." : "Break's over. Ready?");
      try { if (Notification.permission === "granted" && document.visibilityState !== "visible") new Notification(mode === "focus" ? "Focus round done" : "Break's over", { body: mode === "focus" ? "Take a short break." : "Time to focus." }); } catch {}
    });
    rollPlanned();
    // By itself: the hub plans your apps' work (every few hours at most), then, once a day, a backlog
    // grown past your limit is moved on. In that order, so the backlog sees the days the hub filled.
    let auto: Promise<void> | null = null;
    const autopilot = () => {
      auto ??= (async () => {
        await autoPlanHub(run => toast(`Planned ${run.added.length} from your apps`, { sub: run.note || undefined, action: { label: "See", run: () => nav("/hub") }, ms: 9000 }));
        await autoTidy(run => toast(`Backlogs was full: moved ${run.moved.length} to later days`, { sub: run.note, action: { label: "See", run: () => nav("/backlogs") }, ms: 9000 }));
      })().finally(() => { auto = null; });
    };
    const first = setTimeout(autopilot, 6000);
    const onVis = () => { if (document.visibilityState === "visible") autopilot(); };
    document.addEventListener("visibilitychange", onVis);
    // The installed app's "Add task" shortcut opens /today?add=1.
    if (new URLSearchParams(location.search).get("add") === "1") { openQuickAdd(); history.replaceState(null, "", location.pathname); }
    // From the service worker: a notification was tapped.
    const onMsg = (e: MessageEvent) => { if (e.data?.type === "open" && typeof e.data.url === "string") nav(e.data.url.replace(import.meta.env.BASE_URL, "/")); };
    navigator.serviceWorker?.addEventListener("message", onMsg);
    return () => { navigator.serviceWorker?.removeEventListener("message", onMsg); clearTimeout(first); document.removeEventListener("visibilitychange", onVis); };
  }, [nav]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "")}>
      <ConfirmProvider>
        <Keys />
        <Wiring />
        <Shell>
          <Routes>
            <Route path="/" element={<Navigate to="/today" replace />} />
            <Route path="/today" element={<Today />} />
            {/* /inbox is kept: older bookmarks and links from other apps still point at it. */}
            <Route path="/backlogs" element={<Backlogs />} />
            <Route path="/inbox" element={<Navigate to="/backlogs" replace />} />
            <Route path="/unsorted" element={<NoProject />} />
            <Route path="/hub" element={<HubPage />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/upcoming" element={<Upcoming />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/project/:id" element={<ProjectPage />} />
            <Route path="/tag/:tag" element={<TagPage />} />
            <Route path="/goals" element={<GoalsPage />} />
            <Route path="/focus" element={<FocusPage />} />
            <Route path="/review" element={<ReviewPage />} />
            <Route path="/plan" element={<PlanPage />} />
            <Route path="/completed" element={<CompletedPage />} />
            <Route path="/archive" element={<ArchivePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/add" element={<CapturePage />} />
            <Route path="/task/:id" element={<TaskRedirect />} />
            <Route path="*" element={<Navigate to="/today" replace />} />
          </Routes>
        </Shell>
        <TaskDrawer />
        <QuickAddModal />
        <Palette />
        <Toaster />
      </ConfirmProvider>
    </BrowserRouter>
  );
}
