"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import {
  Activity, Box, ChartLine, Cog, Copy, CopyPlus, Database, Download, Gauge, GaugeCircle, Globe2, Keyboard,
  Ellipsis, GraduationCap, ListEnd, Loader2, Monitor, Moon, Network, PackageOpen, PanelBottom,
  PanelLeft, PanelRight, Pause, Play, Plus, Redo2, RotateCcw, Search, Server, ShieldAlert, Sun, Trash2, Undo2, Volume2, VolumeX, Waypoints,
  Workflow, X, Zap, Scaling, Earth, Grid3x3, Share2, Snowflake, Sparkles, Radio, Cable, Container,
  Clock, Columns3, RotateCw, Film, Cloud, PenLine, TrendingDown, Fingerprint, BrainCircuit, Binary, ListOrdered, Route, UserCheck, type LucideIcon,
  Layers, HardDrive, Minimize, Router, Gamepad, Cpu, Award, Medal, Inbox, Flame, Users, Table, TrendingUp, Sword, Settings,
  Scissors, GitBranch, CheckCircle2, Target, History, ShieldCheck, PlayCircle, Upload,
} from "lucide-react";
import type { BuildsysEdge, BuildsysNode, ComponentDefinition, WorkspaceDocument } from "../../lib/domain";
import { componentCategories } from "../../lib/domain";
import { componentRegistry, getComponentDefinition } from "../../lib/registry";
import { getConnectionGuide, resolveConnectionNames } from "../../lib/component-connections";
import { createBrowserWorkspaceStorage, type WorkspaceStorageAdapter } from "../../lib/storage";
import { createBuildsysEdge, createNodeFromRegistry, duplicateSelectedNodes, isValidConnection } from "../../lib/workspace-actions";
import { createExampleArchitecture } from "../../lib/example";
import { spreadOverlappingCards } from "../../lib/spread-cards";
import { parseWorkspaceImport } from "../../lib/workspace-import";
import { track } from "../../lib/analytics";
import { useWorkspaceStore } from "../../store/workspace";
import { SimAdapter, ourTypeForTheirKind, theirKindFor, type SimHandle } from "../canvas/SimAdapter";
import { LiveDockSummary, LiveRunLabel, LiveRunPanel, LiveTransportMetrics } from "../canvas/LiveReadouts";
import { defaultConfig } from "../../vendor/sim/sim/presets";
import { clampLoad, loadToPos, posToLoad, workloadProfile } from "../../lib/sim/workload";
import type { LearnHost } from "../../vendor/sim/learn/interview/useLearn";
import { LATENCY_KINDS, carriedClientLoad, clampGroupFrame, documentFromTopology, sectionsForGroups, supportsReplicas } from "../../lib/sim/topology";
import { LessonLayer } from "../learn/LessonLayer";
import { FindProblem } from "../learn/FindProblem";
import { WhatHappenedPanel, WhatHappenedStatus } from "../learn/WhatHappened";
import { SolutionsPanel } from "../learn/SolutionsPanel";
import { useWhatHappened } from "../learn/useWhatHappened";
import type { Finding } from "../../vendor/sim/learn/finding";
import type { NodeKind } from "../../vendor/sim/sim/types";
import {
  AccordionSection, Button, DialogBackdrop, DialogClose, DialogDescription, DialogPopup,
  DialogPortal, DialogRoot, DialogTitle, IconButton, MenuItem, MenuPopup, MenuPortal, MenuPositioner,
  MenuRoot, MenuSeparator, MenuTrigger, NumberField, SegmentedControl, SelectField, SurfaceLabel,
  Badge, TextField, ToolbarButton, TooltipPopup, TooltipPortal, TooltipPositioner, TooltipProvider,
  TooltipRoot, TooltipTrigger, TabsIndicator, TabsList, TabsPanel, TabsRoot, TabsTab,
} from "../../components/ui/primitives";
import { BrandMark } from "../../components/brand/BrandMark";
import { notify } from "../../components/ui/toasts";
import { applyTheme, getServerThemeSnapshot, getThemeSnapshot, subscribeTheme } from "../../lib/theme";
import { getServerSoundSnapshot, getSoundSnapshot, isSoundKind, playSound, setSoundEnabled, subscribeSound } from "../../lib/sound";
import { CanvasErrorBoundary } from "../../components/ui/canvas-boundary";
import type { NodeSimStats, SimFault, SimResult } from "../../lib/sim/engine";

/** Drag image shaped like the canvas card it will become, instead of the browser's translucent tile ghost. */
function setLibraryDragImage(e: DragEvent<HTMLElement>, name: string, kind: string) {
  const preview = document.createElement("div");
  preview.className = "library-drag-preview";
  const chip = document.createElement("span");
  chip.className = "library-drag-preview-chip";
  const glyph = e.currentTarget.querySelector(".library-item-icon svg");
  if (glyph) chip.append(glyph.cloneNode(true));
  const text = document.createElement("span");
  text.className = "library-drag-preview-text";
  const title = document.createElement("span");
  title.className = "library-drag-preview-name";
  title.textContent = name;
  const label = document.createElement("span");
  label.className = "library-drag-preview-kind";
  label.textContent = kind;
  text.append(title, label);
  preview.append(chip, text);
  document.body.append(preview);
  e.dataTransfer.setDragImage(preview, 22, 22);
  requestAnimationFrame(() => preview.remove());
}

const ICONS: Record<string, LucideIcon> = {
  Monitor, Network, Waypoints, Server, Cog, Zap, Database, Copy, Gauge,
  ListEnd, Workflow, PackageOpen, Globe2, GaugeCircle, ShieldAlert, Box,
  Scaling, Earth, Grid3x3, Activity, ChartLine, Share2, Snowflake, Sparkles, Radio, Cable, Container,
  Clock, Columns3, RotateCw, Film, Cloud, PenLine, TrendingDown, Search, Fingerprint, BrainCircuit, Binary, ListOrdered, Route, UserCheck, GraduationCap,
  Layers, HardDrive, Minimize, Router, Gamepad, Cpu, Award, Medal, Inbox, Flame, Users, Table, TrendingUp, Sword, Settings,
  Scissors, GitBranch, CheckCircle2, Target, History, ShieldCheck, PlayCircle,
};

export function componentIcon(type: string): LucideIcon {
  return ICONS[getComponentDefinition(type)?.icon ?? "Box"] ?? Box;
}

function ComponentGlyph({ type, size = 16 }: { type: string; size?: number }) {
  const Glyph = ICONS[getComponentDefinition(type)?.icon ?? "Box"] ?? Box;
  return <Glyph size={size} strokeWidth={1.75} aria-hidden="true" />;
}

function uid(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e9).toString(36)}`;
}

/** Wait for a background simulation the server started instead of answering inline. */
async function pollSimulation(jobId: string): Promise<SimResult> {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const response = await fetch(`/api/simulate?job=${encodeURIComponent(jobId)}`);
    const json = (await response.json()) as { status?: string; result?: SimResult; error?: string };
    if (json.status === "done" && json.result) return json.result;
    if (!response.ok && response.status !== 202) throw new Error(json.error ?? "Simulation failed.");
    if (json.status === "error") throw new Error(json.error ?? "Simulation failed.");
  }
}

function formatTime(ts: number) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(ts);
}

/* Resizable floating panels: sizes persist locally and drive the shell CSS
   variables every other floating element already reads (--lib-w/--insp-w/--dock-h). */
const PANEL_SIZES_KEY = "buildsys.panel-sizes.v1";
const LEGACY_PANEL_SIZES_KEY = "archflow.panel-sizes.v1";
const PANEL_DEFAULTS = { library: 264, inspector: 300, dock: 192, lesson: 300 } as const;
const PANEL_LIMITS = { library: [200, 380], inspector: [240, 440], dock: [150, 480], lesson: [180, 640] } as const;
type PanelKind = keyof typeof PANEL_DEFAULTS;

function clampPanelSize(kind: PanelKind, value: number) {
  const [min, max] = PANEL_LIMITS[kind];
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readPanelSizes(): Partial<Record<PanelKind, number>> {
  try {
    const raw =
      window.localStorage.getItem(PANEL_SIZES_KEY) ??
      window.localStorage.getItem(LEGACY_PANEL_SIZES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Record<PanelKind, number>> = {};
    (Object.keys(PANEL_DEFAULTS) as PanelKind[]).forEach((kind) => {
      const v = parsed[kind];
      if (typeof v === "number" && Number.isFinite(v)) out[kind] = clampPanelSize(kind, v);
    });
    return out;
  } catch {
    return {};
  }
}

function LearningList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="learning-group">
      <SurfaceLabel>{title}</SurfaceLabel>
      <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>
  );
}

export default function Workspace() {
  const documentState = useWorkspaceStore((s) => s.document);
  const hydrated = useWorkspaceStore((s) => s.hydrated);
  const saveStatus = useWorkspaceStore((s) => s.saveStatus);
  const saveError = useWorkspaceStore((s) => s.saveError);
  const activity = useWorkspaceStore((s) => s.activity);
  const pastLen = useWorkspaceStore((s) => s.past.length);
  const futureLen = useWorkspaceStore((s) => s.future.length);

  const storageRef = useRef<WorkspaceStorageAdapter | null>(null);
  const adapterRef = useRef<SimHandle | null>(null);
  const canvasSafeRef = useRef<HTMLDivElement | null>(null);
  const dragBaselineRef = useRef<WorkspaceDocument | null>(null);
  const saveErrorNotifiedRef = useRef(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const pendingGroupFrames = useRef<Record<string, { x: number; y: number; width: number; height: number }>>({});
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);
  const nothingSelected = selectedIds.length === 0 && selectedEdgeIds.length === 0 && !selectedGroupId;
  const [search, setSearch] = useState("");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | { kind: "clear" }>(null);
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const inspectorHidden = inspectorCollapsed || nothingSelected;
  const [bottomCollapsed, setBottomCollapsed] = useState(true);
  const [panelSizes, setPanelSizes] = useState<Record<PanelKind, number>>({ ...PANEL_DEFAULTS });
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [saveNonce, setSaveNonce] = useState(0);
  const [bottomTab, setBottomTab] = useState("activity");
  const bottomHeadRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A narrow dock scrolls its tabs; a tab selected for the user must not land out of view.
    bottomHeadRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [bottomTab]);
  const [requestedRps, setSimRps] = useState(100);
  const [followLessonLoad, setFollowLessonLoad] = useState(false);
  const [loadDraft, setLoadDraft] = useState<string | null>(null);
  const loadCancelRef = useRef(false);
  const [simDuration, setSimDuration] = useState(30);
  const [simSeed, setSimSeed] = useState(42);
  const simSeedRef = useRef(42);
  useEffect(() => {
    simSeedRef.current = simSeed;
  }, [simSeed]);
  // Publish the dock height on <html> so the (portal) toasts can anchor just
  // above the dock; mirrors the shell's --dock-h below.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--workspace-dock-h", bottomCollapsed ? "52px" : `${panelSizes.dock + 12}px`);
    return () => {
      root.style.removeProperty("--workspace-dock-h");
    };
  }, [bottomCollapsed, panelSizes.dock]);
  // Lessons are verified against fixed seeds (appliedAi.test runs 11/42/7);
  // the workspace seed the user picked for batch runs must not silently
  // change lesson thresholds, so installs pin the seed and exit restores it.
  const lessonSeedStash = useRef<number | null>(null);
  const [simTimeoutMs, setSimTimeoutMs] = useState(0);
  const [simRetries, setSimRetries] = useState(0);
  const [faultNodeId, setFaultNodeId] = useState("");
  const [faultType, setFaultType] = useState<SimFault["type"]>("crash");
  const [faultFrom, setFaultFrom] = useState(5);
  const [faultTo, setFaultTo] = useState(15);
  const [simResult, setSimResult] = useState<SimResult | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<"idle" | "running" | "paused">("idle");
  const workloadNodes = useMemo(
    () => documentState.nodes.map((n) => ({ id: n.id, kind: theirKindFor(n.data.registryType) ?? "service" })),
    [documentState.nodes],
  );
  const workload = useMemo(
    () => workloadProfile(workloadNodes, documentState.edges.map((e) => ({ from: e.source, to: e.target }))),
    [workloadNodes, documentState.edges],
  );
  const loadRange = workload.range;
  // A lesson runs at its own clients' total until the learner moves the load;
  // otherwise the requested load is held inside this workload's range, so a
  // canvas that changes workload keeps its load whenever it still fits.
  const lessonLoad = useMemo(() => carriedClientLoad(documentState), [documentState]);
  const simRps = followLessonLoad && lessonLoad > 0 ? lessonLoad : clampLoad(loadRange, requestedRps);
  const chooseLoad = useCallback((value: number) => {
    setFollowLessonLoad(false);
    setSimRps(value);
  }, []);
  const [fitSignal, setFitSignal] = useState(0);
  const [liveSpeed, setLiveSpeed] = useState(1);
  const [canvasResetKey, setCanvasResetKey] = useState(0);

  const importedUrlRef = useRef<string | null>(null);

  const loadSharedDesignUrl = useCallback(async (raw: string, signal?: AbortSignal) => {
    let url: URL;
    try {
      // Published designs ship with the app and use a short same-origin path.
      url = /^\/designs\/[a-z0-9-]+\.json$/.test(raw) ? new URL(raw, window.location.origin) : new URL(raw);
    } catch {
      notify({ title: "Could not open the shared design", description: "The link is not a valid URL.", tone: "error" });
      return;
    }
    const host = url.hostname;
    const trusted = host === "buildsys.xyz" || host.endsWith(".buildsys.xyz") || host === "localhost" || host === "127.0.0.1";
    if (!trusted || (url.protocol !== "https:" && url.protocol !== "http:")) {
      notify({ title: "Could not open the shared design", description: `Designs can only be opened from Buildsys links, not ${host}.`, tone: "error" });
      return;
    }
    try {
      const res = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal });
      if (!res.ok) throw new Error(res.status === 404 ? (raw.startsWith("/designs/") ? "This published design could not be found." : "The design has expired. Ask the assistant to create it again.") : `The server answered ${res.status}.`);
      const text = await res.text();
      if (signal?.aborted) return;
      const result = parseWorkspaceImport(text);
      if (!result.ok) {
        notify({ title: "Could not open the shared link", description: result.message, tone: "error" });
        return;
      }
      const s = useWorkspaceStore.getState();
      s.replaceDocument({ ...result.document, nodes: spreadOverlappingCards(result.document.nodes) });
      setSelectedIds([]);
      setSelectedEdgeIds([]);
      setFitSignal((n) => n + 1);
      s.setSaveStatus("idle");
      s.addActivity({ kind: "loaded", message: `Opened "${result.document.name}" from the shared link.` });
      track("shared-link-opened", { components: result.document.nodes.length });
      notify({
        title: `Opened ${result.document.name}`,
        description: `${result.document.nodes.length} components, ${result.document.edges.length} connections.`,
        tone: "success",
      });
    } catch (err: unknown) {
      if (signal?.aborted) return;
      notify({ title: "Could not open the shared design", description: err instanceof Error ? err.message : String(err), tone: "error" });
    }
  }, []);

  /* ---------- persistence ---------- */
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const storage = createBrowserWorkspaceStorage();
    storageRef.current = storage;
    const importParam = new URLSearchParams(window.location.search).get("import");
    if (importParam) {
      importedUrlRef.current = importParam;
      useWorkspaceStore.getState().setSaveStatus("loading");
      void Promise.resolve()
        .then(() => loadSharedDesignUrl(importParam, controller.signal))
        .finally(() => {
          if (cancelled) return;
          useWorkspaceStore.getState().setHydrated(true);
        });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }
    useWorkspaceStore.getState().setSaveStatus("loading");
    void storage.load().then((result) => {
      if (cancelled) return;
      if (result.status === "ok") {
        useWorkspaceStore.getState().replaceDocument({ ...result.document, nodes: spreadOverlappingCards(result.document.nodes) });
        setSelectedIds(result.document.selectedNodeId ? [result.document.selectedNodeId] : []);
        useWorkspaceStore.getState().addActivity({ kind: "loaded", message: `Workspace "${result.document.name}" loaded from this browser.` });
        useWorkspaceStore.getState().setSaveStatus("saved");
        notify({ title: "Welcome back", description: `"${result.document.name}" was saved locally in this browser.`, tone: "success" });
      } else if (result.status === "empty") {
        useWorkspaceStore.getState().setSaveStatus("idle");
        useWorkspaceStore.getState().addActivity({ kind: "loaded", message: "New workspace started. Changes save automatically in this browser." });
      } else {
        useWorkspaceStore.getState().setSaveStatus("error", result.message);
        useWorkspaceStore.getState().addActivity({ kind: "error", message: result.message });
      }
      useWorkspaceStore.getState().setHydrated(true);
    });
    return () => { cancelled = true; };
  }, [loadSharedDesignUrl]);

  useEffect(() => {
    if (!hydrated) return;
    // Shared `?import=` tabs stay isolated from localStorage so opening a
    // canvas link never overwrites the user's saved workspace or other tabs.
    if (new URLSearchParams(window.location.search).has("import")) return;
    const handle = window.setTimeout(() => {
      const storage = storageRef.current;
      if (!storage) return;
      useWorkspaceStore.getState().setSaveStatus("saving");
      void storage.save(useWorkspaceStore.getState().document).then((result) => {
        if (result.status === "ok") {
          useWorkspaceStore.getState().setSaveStatus("saved");
          saveErrorNotifiedRef.current = false;
        } else {
          useWorkspaceStore.getState().setSaveStatus("error", result.message);
          useWorkspaceStore.getState().addActivity({ kind: "error", message: result.message });
          if (!saveErrorNotifiedRef.current) {
            saveErrorNotifiedRef.current = true;
            notify({ title: result.message, description: "Your latest changes are held in memory. Retry from the canvas menu if this persists.", tone: "error" });
          }
        }
      });
    }, 500);
    return () => window.clearTimeout(handle);
  }, [documentState, hydrated, saveNonce]);

  /* Narrow screens: collapse side panels on load and when the viewport
     crosses below 900px. Crossing back up leaves the user's choice alone. */
  useEffect(() => {
    if (!hydrated) return;
    let wasNarrow = window.innerWidth < 900;
    let refit = 0;
    const collapseSides = () => {
      setLibraryCollapsed(true);
      setInspectorCollapsed(true);
      /* A phone keeps the canvas: the activity log folds to its bar, and the
         diagram is re-framed once the panels have left (the first fit ran
         with them still covering the canvas). */
      if (window.innerWidth < 600) setBottomCollapsed(true);
      window.clearTimeout(refit);
      refit = window.setTimeout(() => setFitSignal((n) => n + 1), 320);
    };
    let raf = 0;
    if (wasNarrow) raf = requestAnimationFrame(collapseSides);
    const onResize = () => {
      const narrow = window.innerWidth < 900;
      if (narrow && !wasNarrow) collapseSides();
      wasNarrow = narrow;
    };
    window.addEventListener("resize", onResize);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(refit);
      window.removeEventListener("resize", onResize);
    };
  }, [hydrated]);

  /* ---------- theme (pre-paint script in app/layout.tsx sets data-theme) ---------- */
  const toggleTheme = useCallback(() => {
    applyTheme(theme === "light" ? "dark" : "light");
  }, [theme]);

  /* ---------- interface sounds: delegated so every button/menu/node answers ---------- */
  const soundEnabled = useSyncExternalStore(subscribeSound, getSoundSnapshot, getServerSoundSnapshot);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest) return;
      const labelled = target.closest<HTMLElement>("[data-sound]");
      if (labelled) {
        const kind = labelled.dataset.sound;
        if (kind === "none") return;
        if (isSoundKind(kind)) {
          playSound(kind);
          return;
        }
      }
      if (target.closest("button, [role='menuitem'], .library-item, .entity-row, .cv-node")) {
        playSound("click");
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  /* ---------- resizable panels ---------- */
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const saved = readPanelSizes();
      if (Object.keys(saved).length > 0) setPanelSizes((prev) => ({ ...prev, ...saved }));
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const applyPanelSize = useCallback((kind: PanelKind, value: number) => {
    setPanelSizes((prev) => {
      const next = { ...prev, [kind]: clampPanelSize(kind, value) };
      try {
        window.localStorage.setItem(PANEL_SIZES_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable: size still applies for this session */
      }
      return next;
    });
  }, []);

  const startPanelResize = (kind: PanelKind) => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    const startX = event.clientX;
    const startY = event.clientY;
    const start = panelSizes[kind];
    const shell = shellRef.current;
    const varName = kind === "library" ? "--lib-w" : kind === "inspector" ? "--insp-w" : kind === "lesson" ? "--lesson-size" : "--dock-h";
    let last = start;
    let finished = false;
    // Capture on the handle itself: without it, releasing outside the window
    // loses pointerup and the panel keeps following the mouse (stuck drag).
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* synthetic or already-released pointer: window listeners still apply */
    }
    const finish = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      applyPanelSize(kind, last);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.buttons === 0) {
        finish();
        return;
      }
      let value = start;
      if (kind === "library") value = start + (ev.clientX - startX);
      else if (kind === "inspector") value = start - (ev.clientX - startX);
      else value = start - (ev.clientY - startY);
      last = clampPanelSize(kind, value);
      shell?.style.setProperty(varName, `${kind === "dock" ? last + 12 : last}px`);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const panelResizeKey = (kind: PanelKind) => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 16;
    const current = panelSizes[kind];
    let next: number | undefined;
    if (event.key === "Home") next = PANEL_DEFAULTS[kind];
    else if (kind === "library") {
      if (event.key === "ArrowRight") next = current + step;
      else if (event.key === "ArrowLeft") next = current - step;
    } else if (kind === "inspector") {
      if (event.key === "ArrowLeft") next = current + step;
      else if (event.key === "ArrowRight") next = current - step;
    } else {
      if (event.key === "ArrowUp") next = current + step;
      else if (event.key === "ArrowDown") next = current - step;
    }
    if (next === undefined) return;
    event.preventDefault();
    applyPanelSize(kind, next);
  };

  const panelHandle = (kind: PanelKind, className: string, label: string, orientation: "vertical" | "horizontal") => (
    <div
      className={`panel-resize-handle ${className}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={PANEL_LIMITS[kind][0]}
      aria-valuemax={PANEL_LIMITS[kind][1]}
      aria-valuenow={panelSizes[kind]}
      aria-valuetext={`${panelSizes[kind]} pixels. Double-click to reset.`}
      title="Drag to resize. Double-click to reset."
      onPointerDown={startPanelResize(kind)}
      onKeyDown={panelResizeKey(kind)}
      onDoubleClick={() => applyPanelSize(kind, PANEL_DEFAULTS[kind])}
    />
  );

  /* Re-fit when a floating panel opens: the safe rect just shrank and graph
     nodes would otherwise hide underneath the card. Closing never refits.
     The inspector also opens implicitly on selection (inspectorHidden flips),
     which the collapsed flag alone misses - nodes would sit under the card.
     A refit landing mid-gesture (grabbing a node selects it, opening the
     inspector) jumps the view under the cursor, so while the pointer is
     down the fit is deferred to pointerup. */
  const prevCollapsedRef = useRef<Record<string, boolean> | null>(null);
  const pointerDownRef = useRef(false);
  const pendingFitRef = useRef(false);
  useEffect(() => {
    const down = () => {
      pointerDownRef.current = true;
    };
    const up = () => {
      pointerDownRef.current = false;
      if (pendingFitRef.current) {
        pendingFitRef.current = false;
        setFitSignal((n) => n + 1);
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  useEffect(() => {
    const current = { library: libraryCollapsed, inspector: inspectorCollapsed || inspectorHidden, bottom: bottomCollapsed };
    const prev = prevCollapsedRef.current;
    prevCollapsedRef.current = current;
    if (!prev) return;
    const opened =
      (prev.library && !current.library) ||
      (prev.inspector && !current.inspector) ||
      (prev.bottom && !current.bottom);
    if (!opened) return;
    if (pointerDownRef.current) pendingFitRef.current = true;
    else setFitSignal((n) => n + 1);
  }, [libraryCollapsed, inspectorCollapsed, inspectorHidden, bottomCollapsed]);

  const selectedNode = useMemo(() => {
    if (selectedIds.length !== 1) return undefined;
    return documentState.nodes.find((n) => n.id === selectedIds[0]);
  }, [documentState.nodes, selectedIds]);

  const selectedEdge = useMemo(() => {
    if (selectedEdgeIds.length !== 1) return undefined;
    return documentState.edges.find((e) => e.id === selectedEdgeIds[0]);
  }, [documentState.edges, selectedEdgeIds]);

  /* ---------- actions ---------- */
  const addNode = useCallback((type: string, position: { x: number; y: number }) => {
    const node = createNodeFromRegistry(type, uid("node"), position);
    if (!node) {
      notify({ title: `"${type}" is not available in the registry yet`, tone: "error" });
      return;
    }
    const s = useWorkspaceStore.getState();
    s.setDocument({ ...s.document, nodes: [...s.document.nodes, node], selectedNodeId: node.id, onboardingDismissed: true });
    setSelectedIds([node.id]);
    setSelectedEdgeIds([]);
    s.addActivity({ kind: "node-added", message: `${node.data.label} added to the canvas.` });
    track("component-added", { type });
  }, []);

  const addNodeAtCenter = useCallback((type: string) => {
    const offset = (documentState.nodes.length % 7) * 28;
    const center = adapterRef.current?.viewCenter();
    if (center) addNode(type, { x: center.x + offset - 100, y: center.y + offset - 44 });
    else addNode(type, { x: 120 + offset, y: 120 + offset });
  }, [addNode, documentState.nodes.length]);

  const deleteNodes = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const s = useWorkspaceStore.getState();
    const labels = ids.map((id) => documentState.nodes.find((n) => n.id === id)?.data.label ?? "Component").filter(Boolean);
    ids.forEach((id) => s.removeNode(id));
    setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
    s.addActivity({ kind: "node-removed", message: `${labels.join(", ")} removed.` });
    notify({
      title: ids.length === 1 ? `${labels[0]} removed` : `${ids.length} components removed`,
      tone: "neutral",
      action: { label: "Undo", onClick: () => { useWorkspaceStore.getState().undo(); } },
    });
  }, [documentState.nodes]);

  const deleteSelected = useCallback(() => {
    if (selectedEdgeIds.length > 0) {
      const s = useWorkspaceStore.getState();
      selectedEdgeIds.forEach((id) => s.removeEdge(id));
      s.addActivity({ kind: "edge-removed", message: `${selectedEdgeIds.length} connection${selectedEdgeIds.length === 1 ? "" : "s"} removed.` });
      notify({ title: "Connection removed", action: { label: "Undo", onClick: () => useWorkspaceStore.getState().undo() } });
      setSelectedEdgeIds([]);
      return;
    }
    if (selectedIds.length > 0) deleteNodes(selectedIds);
  }, [deleteNodes, selectedEdgeIds, selectedIds]);

  const duplicateSelection = useCallback(() => {
    if (selectedIds.length === 0) return;
    const s = useWorkspaceStore.getState();
    const next = duplicateSelectedNodes(s.document, selectedIds, (i) => uid(`node-copy-${i}`));
    s.setDocument(next);
    const added = next.nodes.filter((n) => !documentState.nodes.some((o) => o.id === n.id));
    if (added.length > 0) {
      setSelectedIds(added.map((n) => n.id));
      setSelectedEdgeIds([]);
    }
    s.addActivity({ kind: "node-added", message: `${added.length} component${added.length === 1 ? "" : "s"} duplicated.` });
  }, [documentState.nodes, selectedIds]);

  const [runKey, setRunKey] = useState(0);
  const [lessonPickerSignal, setLessonPickerSignal] = useState(0);
  const [lessonActive, setLessonActive] = useState(false);
  /** Inspector takes the lesson panel's place in the right column (menu swap). */
  const [inspectorInPlaceOfLesson, setInspectorInPlaceOfLesson] = useState(false);
  // A new lesson always starts in the lesson's own place (render-phase reset).
  const [prevLessonActive, setPrevLessonActive] = useState(lessonActive);
  if (lessonActive !== prevLessonActive) {
    setPrevLessonActive(lessonActive);
    if (!lessonActive) setInspectorInPlaceOfLesson(false);
  }
  const effectiveInspectorHidden = inspectorInPlaceOfLesson ? false : inspectorHidden;
  /** "Find the problem" answer, read once per press from the live snapshot. */
  const [finding, setFinding] = useState<Finding | null>(null);
  // "What happened" dock tab: loud lines surface the tab by themselves
  // (the dock equivalent of the panel opening), unless a lesson is running.
  const handleWhatHappenedAttention = useCallback(() => {
    // Solutions already lists the same problems with their fixes; the tab's
    // unread dot still marks the new lines.
    setBottomTab((tab) => (tab === "solutions" ? tab : "what-happened"));
    /* On a phone the folded pill shows the newest line instead. */
    if (window.innerWidth >= 600) setBottomCollapsed(false);
  }, []);
  const whatHappened = useWhatHappened({
    active: bottomTab === "what-happened" && !bottomCollapsed,
    suppressed: lessonActive,
    onAttention: handleWhatHappenedAttention,
  });
  const latestLine = whatHappened.lines.at(-1);
  // The dock tab bar scrolls horizontally; bring the active tab into view
  // (attention switches land here by themselves).
  useEffect(() => {
    if (bottomCollapsed) return;
    document.querySelector(`.bottom-panel-head .ui-tabs-tab[data-value="${bottomTab}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [bottomTab, bottomCollapsed]);
  // The learner's own canvas, stashed on first lesson install and restored
  // when the lesson closes — lessons borrow the canvas, they do not keep it.
  const lessonDocStash = useRef<WorkspaceDocument | null>(null);
  const learnHost = useMemo<LearnHost>(() => ({
    install: (t) => {
      const store = useWorkspaceStore.getState();
      if (!lessonDocStash.current) lessonDocStash.current = store.document;
      if (lessonSeedStash.current === null) lessonSeedStash.current = simSeedRef.current;
      if (simSeedRef.current !== 42) setSimSeed(42);
      store.replaceDocument(documentFromTopology(t, "Lesson design"));
      setFollowLessonLoad(true);
      setSelectedIds([]);
      setSelectedEdgeIds([]);
      setRunKey((k) => k + 1);
      setLiveStatus("running");
      setFitSignal((n) => n + 1);
    },
    config: (nodeId, patch) => {
      if ("rps" in patch) setFollowLessonLoad(true);
      useWorkspaceStore.getState().updateNode(nodeId, (n) => ({
        ...n,
        data: {
          ...n.data,
          config: {
            ...n.data.config,
            bsConfig: { ...((n.data.config.bsConfig as Record<string, unknown> | undefined) ?? {}), ...patch },
          },
        },
      }));
    },
    inject: (nodeId, kind, opts) => adapterRef.current?.injectFailure(nodeId, kind, opts),
  }), []);

  useEffect(() => {
    if (lessonActive) return;
    if (lessonSeedStash.current !== null) {
      setSimSeed(lessonSeedStash.current);
      lessonSeedStash.current = null;
    }
    const stash = lessonDocStash.current;
    if (!stash) return;
    lessonDocStash.current = null;
    useWorkspaceStore.getState().replaceDocument(stash);
    setSelectedIds([]);
    setSelectedEdgeIds([]);
  }, [lessonActive]);

  const clearCanvas = useCallback(() => {
    const s = useWorkspaceStore.getState();
    s.setDocument({ ...s.document, nodes: [], edges: [], selectedNodeId: null });
    setSelectedIds([]);
    setSelectedEdgeIds([]);
    s.addActivity({ kind: "node-removed", message: "Canvas cleared." });
    notify({ title: "Canvas cleared", action: { label: "Undo", onClick: () => useWorkspaceStore.getState().undo() } });
  }, []);

  const runSimulation = useCallback(async () => {
    setSimLoading(true);
    setSimError(null);
    setBottomTab("simulation");
    setBottomCollapsed(false);
    const faults: SimFault[] = faultNodeId && faultTo > faultFrom
      ? [{ nodeId: faultNodeId, type: faultType, fromSec: Math.max(0, faultFrom), toSec: Math.min(faultTo, simDuration) }]
      : [];
    try {
      const response = await fetch("/api/simulate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          document: useWorkspaceStore.getState().document,
          trafficRps: simRps,
          durationSec: simDuration,
          seed: simSeed,
          timeoutMs: simTimeoutMs,
          maxRetries: simRetries,
          faults,
        }),
      });
      let json = (await response.json()) as SimResult & { error?: string; details?: string[]; jobId?: string };
      if (!response.ok) {
        throw new Error(json.details?.length ? `${json.error} ${json.details.join("; ")}` : (json.error ?? "Simulation failed."));
      }
      if (response.status === 202 && json.jobId) json = await pollSimulation(json.jobId);
      playSound("success");
      setSimResult(json);
      track("simulation-run", { components: useWorkspaceStore.getState().document.nodes.length });
      useWorkspaceStore.getState().addActivity({
        kind: "simulation",
        message: `Simulated ${json.summary.offered.toLocaleString()} requests: ${json.summary.completed.toLocaleString()} completed, ${(json.summary.successRate * 100).toFixed(1)}% success, p95 ${Math.round(json.summary.p95Ms)}ms.`,
      });
      notify({
        title: "Simulation complete",
        description: `${json.summary.completed.toLocaleString()} completed · p95 ${Math.round(json.summary.p95Ms)}ms${json.summary.bottleneckLabel ? ` · bottleneck: ${json.summary.bottleneckLabel}` : ""}`,
        tone: json.summary.successRate >= 0.9 ? "success" : "neutral",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Simulation failed. Check the canvas and try again.";
      playSound("error");
      setSimError(message);
      useWorkspaceStore.getState().addActivity({ kind: "error", message });
      notify({ title: message, tone: "error" });
    } finally {
      setSimLoading(false);
    }
  }, [faultFrom, faultNodeId, faultTo, faultType, simDuration, simRetries, simRps, simSeed, simTimeoutMs]);

  const startLive = useCallback((opts?: { keepTab?: boolean }) => {
    if (liveStatus === "paused") {
      setLiveStatus("running");
      return;
    }
    /* Restart the engine via runKey, not a canvas remount: remounting made
       the fresh canvas auto-fit (up to 150%), so Play jumped the camera.
       The view now stays exactly where the user left it. */
    setRunKey((k) => k + 1);
    setLiveStatus("running");
    if (!opts?.keepTab) setBottomTab("simulation");
    /* A phone already shows the live numbers under the Load slider; opening
       the log there would cover half the canvas it is meant to watch. */
    if (window.innerWidth >= 600) setBottomCollapsed(false);
    useWorkspaceStore.getState().addActivity({ kind: "simulation", message: `Live simulation started at ${simRps} ${workload.unit} (seed ${simSeed}).` });
    track("live-simulation-started", { components: useWorkspaceStore.getState().document.nodes.length });
  }, [liveStatus, simRps, simSeed, workload.unit]);

  const resetLive = useCallback(() => {
    setLiveStatus("idle");
    setRunKey((k) => k + 1);
  }, []);

  const injectLiveFault = useCallback((type: "crash" | "slow") => {
    if (!selectedNode) {
      notify({ title: "Select a component on the canvas first, then inject the fault.", tone: "error" });
      return;
    }
    adapterRef.current?.injectFault(selectedNode.id, type);
    track("fault-injected", { fault: type });
    useWorkspaceStore.getState().addActivity({
      kind: "simulation",
      message: `${type === "crash" ? "Crashed" : "Slowed"} ${selectedNode.data.label}.`,
    });
    notify({ title: `${selectedNode.data.label}: ${type} injected`, tone: "neutral" });
  }, [selectedNode]);

  const healLiveFaults = useCallback(() => {
    adapterRef.current?.healAll();
    notify({ title: "Active faults cleared", tone: "neutral" });
  }, []);

  /* ---------- the vendored engine canvas callbacks ---------- */
  const handleSimSelection = useCallback((ids: ReadonlySet<string>) => {
    const doc = useWorkspaceStore.getState().document;
    setSelectedIds(doc.nodes.filter((n) => ids.has(n.id)).map((n) => n.id));
    setSelectedEdgeIds(doc.edges.filter((e) => ids.has(e.id)).map((e) => e.id));
    const group = (doc.groups ?? []).find((item) => ids.has(item.id));
    setSelectedGroupId(group && !doc.nodes.some((n) => ids.has(n.id)) ? group.id : null);
  }, []);

  const handleSimMoveStart = useCallback(() => {
    dragBaselineRef.current = useWorkspaceStore.getState().document;
    useWorkspaceStore.setState({ dragPositions: {} });
  }, []);

  const handleSimMove = useCallback((id: string, x: number, y: number) => {
    /* During a drag gesture, positions go to the transient slice (only
       SimAdapter subscribes, so the preview tracks at full rate without
       re-rendering the workspace tree or rebuilding the engine topology
       per pointermove). Outside a gesture (keyboard nudges) commit
       directly as before. */
    if (dragBaselineRef.current) {
      useWorkspaceStore.setState((state) => ({
        dragPositions: { ...state.dragPositions, [id]: { x, y } },
      }));
      return;
    }
    useWorkspaceStore.setState((state) => ({
      document: {
        ...state.document,
        nodes: state.document.nodes.map((n) => (n.id === id ? { ...n, position: { x, y } } : n)),
      },
    }));
  }, []);

  const handleBsResize = useCallback((id: string, w: number, h: number) => {
    useWorkspaceStore.getState().updateNode(id, (n) => ({ ...n, width: w, height: h }));
  }, []);

  const handleSimMoveEnd = useCallback(() => {
    const base = dragBaselineRef.current;
    dragBaselineRef.current = null;
    const transient = useWorkspaceStore.getState().dragPositions;
    useWorkspaceStore.setState({ dragPositions: {} });
    const frames = pendingGroupFrames.current;
    pendingGroupFrames.current = {};
    if (!base || (!Object.keys(transient).length && Object.keys(frames).length === 0)) return;
    /* Commit the whole gesture as one history entry: restore the baseline,
       then apply the final transient positions. */
    const moved = {
      ...base,
      nodes: base.nodes.map((n) => {
        const p = transient[n.id];
        return p ? { ...n, position: p } : n;
      }),
    };
    const finalDoc = {
      ...moved,
      groups: moved.groups?.map((group) => {
        const frame = frames[group.id];
        if (!frame) return group;
        const clamped = clampGroupFrame(moved, group.nodeIds, frame);
        return { ...group, ...clamped };
      }),
    };
    if (JSON.stringify(base) === JSON.stringify(finalDoc)) return;
    useWorkspaceStore.getState().replaceDocument(base);
    useWorkspaceStore.getState().setDocument(finalDoc);
  }, []);

  const handleSimConnect = useCallback((fromId: string, toId: string) => {
    const store = useWorkspaceStore.getState();
    const doc = store.document;
    const from = doc.nodes.find((n) => n.id === fromId);
    const to = doc.nodes.find((n) => n.id === toId);
    if (!from || !to) return;
    if (!isValidConnection(from.data.registryType, to.data.registryType)) {
      notify({ title: `${from.data.label} cannot connect to ${to.data.label}.`, tone: "error" });
      return;
    }
    if (doc.edges.some((e) => e.source === fromId && e.target === toId)) {
      notify({ title: "That connection already exists.", tone: "error" });
      return;
    }
    const edge = createBuildsysEdge(fromId, toId, `edge-${Date.now()}-${Math.round(Math.random() * 1e6)}`);
    playSound("connect");
    store.setEdges([...doc.edges, edge]);
    setSelectedIds([]);
    setSelectedEdgeIds([edge.id]);
    store.addActivity({ kind: "edge-added", message: `Connected ${from.data.label} to ${to.data.label}.` });
    track("connection-added");
  }, []);

  const handleSimDelete = useCallback((nodeIds: readonly string[], edgeIds: readonly string[]) => {
    if (edgeIds.length > 0) {
      const store = useWorkspaceStore.getState();
      edgeIds.forEach((id) => store.removeEdge(id));
      store.addActivity({ kind: "edge-removed", message: `${edgeIds.length} connection${edgeIds.length === 1 ? "" : "s"} removed.` });
      setSelectedEdgeIds([]);
    }
    if (nodeIds.length > 0) deleteNodes([...nodeIds]);
  }, [deleteNodes]);

  const exportJson = useCallback(() => {
    const blob = new Blob([JSON.stringify(documentState, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${documentState.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "architecture"}.json`;
    a.click();
    URL.revokeObjectURL(url);
    useWorkspaceStore.getState().addActivity({ kind: "saved", message: "Workspace exported as JSON." });
    track("design-exported");
  }, [documentState]);

  const importDesign = useCallback((text: string, origin: string) => {
    if (lessonActive) {
      notify({ title: "Close the lesson to open a design", tone: "error" });
      return;
    }
    const result = parseWorkspaceImport(text);
    if (!result.ok) {
      notify({ title: `Could not open ${origin}`, description: result.message, tone: "error" });
      return;
    }
    const s = useWorkspaceStore.getState();
    s.setDocument({ ...result.document, nodes: spreadOverlappingCards(result.document.nodes) });
    setSelectedIds([]);
    setSelectedEdgeIds([]);
    setFitSignal((n) => n + 1);
    s.addActivity({ kind: "loaded", message: `Opened "${result.document.name}" from ${origin}.` });
    track("design-imported", { components: result.document.nodes.length });
    notify({
      title: `Opened ${result.document.name}`,
      description: `${result.document.nodes.length} components, ${result.document.edges.length} connections.`,
      tone: "success",
      action: { label: "Undo", onClick: () => useWorkspaceStore.getState().undo() },
    });
  }, [lessonActive]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileDragDepth = useRef(0);
  const [fileDragActive, setFileDragActive] = useState(false);

  const importFile = useCallback((file: File | undefined) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      notify({ title: `Could not open ${file.name}`, description: "Design files are limited to 4 MB.", tone: "error" });
      return;
    }
    void file.text().then((text) => importDesign(text, file.name));
  }, [importDesign]);

  const isFileDrag = (e: DragEvent<HTMLElement>) => e.dataTransfer.types.includes("Files");

  /* Handle browser back/forward between shared `?import=` links in the same tab. */
  useEffect(() => {
    const onPopState = () => {
      const raw = new URLSearchParams(window.location.search).get("import");
      if (!raw || raw === importedUrlRef.current) return;
      importedUrlRef.current = raw;
      void loadSharedDesignUrl(raw);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [loadSharedDesignUrl]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const text = e.clipboardData?.getData("text/plain");
      if (!text || !text.includes("{")) return;
      if (!parseWorkspaceImport(text).ok) return;
      e.preventDefault();
      importDesign(text, "the clipboard");
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [importDesign]);

  const updateSelectedNode = useCallback((updater: (node: BuildsysNode) => BuildsysNode) => {
    if (!selectedNode) return;
    useWorkspaceStore.getState().updateNode(selectedNode.id, updater);
  }, [selectedNode]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (typing || shortcutsOpen || confirm) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "z") { event.preventDefault(); playSound("history"); if (event.shiftKey) useWorkspaceStore.getState().redo(); else useWorkspaceStore.getState().undo(); }
      else if (mod && event.key.toLowerCase() === "y") { event.preventDefault(); playSound("history"); useWorkspaceStore.getState().redo(); }
      else if (mod && event.key.toLowerCase() === "d") { event.preventDefault(); playSound("add"); duplicateSelection(); }
      else if (mod && event.key.toLowerCase() === "s") { event.preventDefault(); setSaveNonce((n) => n + 1); notify({ title: "Saving workspace", tone: "neutral" }); }
      else if (mod && event.key === "/") { event.preventDefault(); setShortcutsOpen(true); }
      else if (event.key.toLowerCase() === "f") { setFitSignal((n) => n + 1); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirm, deleteSelected, duplicateSelection, shortcutsOpen]);

  const filteredRegistry = useMemo(() => {
    const q = search.trim().toLowerCase();
    return componentRegistry.filter((c) => !q || `${c.name} ${c.category} ${c.description}`.toLowerCase().includes(q));
  }, [search]);

  const selectionSet = useMemo(
    () => new Set([...selectedIds, ...selectedEdgeIds, ...(selectedGroupId ? [selectedGroupId] : [])]),
    [selectedIds, selectedEdgeIds, selectedGroupId],
  );
  const selectedGroup = selectedGroupId ? documentState.groups?.find((group) => group.id === selectedGroupId) : undefined;
  const selectedGroupSection = selectedGroup ? sectionsForGroups(documentState).find((section) => section.id === selectedGroup.id) : undefined;

  if (!hydrated) {
    return (
      <div className="workspace-loading" role="status">
        <Loader2 size={18} aria-hidden="true" /> <span>Loading workspace...</span>
      </div>
    );
  }

  const definition = selectedNode ? getComponentDefinition(selectedNode.data.registryType) : undefined;

  return (
    <TooltipProvider delay={500} closeDelay={0}>
      <div ref={shellRef} className="workspace-shell" data-dock-collapsed={bottomCollapsed || undefined} data-onboarding={(documentState.nodes.length === 0 && !documentState.onboardingDismissed) || undefined} style={{ "--lib-w": libraryCollapsed ? "0px" : `${panelSizes.library}px`, "--insp-w": inspectorHidden && !lessonActive ? "0px" : `${panelSizes.inspector}px`, "--insp-size": `${panelSizes.inspector}px`, "--lesson-size": `${panelSizes.lesson}px`, "--lesson-h": lessonActive && !inspectorInPlaceOfLesson ? "calc(min(var(--lesson-size), 100% - 244px) + 8px)" : "0px", "--dock-h": bottomCollapsed ? "52px" : `${panelSizes.dock + 12}px` } as CSSProperties}>
        <a className="skip-link" href="#canvas-region">Skip to canvas</a>


        {/* ---------- full-bleed canvas with floating panels ---------- */}
<main
          id="canvas-region"
          className="canvas-region canvas-region-full"
          aria-label="Architecture canvas"
          onDragEnter={(e) => {
            if (!isFileDrag(e)) return;
            fileDragDepth.current += 1;
            setFileDragActive(true);
          }}
          onDragOver={(e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(e) => {
            if (!isFileDrag(e)) return;
            fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
            if (fileDragDepth.current === 0) setFileDragActive(false);
          }}
          onDrop={(e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            fileDragDepth.current = 0;
            setFileDragActive(false);
            importFile(e.dataTransfer.files[0]);
          }}
        >
                  <h1 className="sr-only">Architecture canvas</h1>
                  <div ref={canvasSafeRef} className="canvas-safe-sentinel" aria-hidden="true" />
                  <CanvasErrorBoundary resetKey={canvasResetKey} onReset={() => setCanvasResetKey((k) => k + 1)}>
                  <SimAdapter
                    ref={adapterRef}
                    key={canvasResetKey}
                    document={documentState}
                    selection={selectionSet}
                    running={liveStatus === "running"}
                    speed={liveSpeed}
                    trafficRps={simRps}
                    seed={simSeed}
                    timeoutMs={simTimeoutMs}
                    retries={simRetries}
                    fitSignal={fitSignal}
                    resetKey={canvasResetKey}
                    runKey={runKey}
                    onSelectionChange={handleSimSelection}
                    onMoveNode={handleSimMove}
                    onResizeNode={handleBsResize}
                    onMoveStart={handleSimMoveStart}
                    onMoveEnd={handleSimMoveEnd}
                    onGroupFrames={(frames) => { pendingGroupFrames.current = frames; }}
                    onRenameGroup={(id, label) => {
                      const groups = (useWorkspaceStore.getState().document.groups ?? []).map((group) => group.id === id ? { ...group, label: label.slice(0, 80) || group.label } : group);
                      useWorkspaceStore.getState().setGroups(groups);
                    }}
                    onConnect={handleSimConnect}
                    onDeleteSelection={handleSimDelete}
                    onAddNodeByKind={(kind, x, y) => {
                      const type = ourTypeForTheirKind(kind);
                      if (!type) {
                        notify({ title: `"${kind}" is not available in the Buildsys registry yet.`, tone: "error" });
                        return;
                      }
                      playSound("add");
                      addNode(type, { x, y });
                    }}
                    onRenameNode={(id, label) => {
                      useWorkspaceStore.getState().updateNode(id, (n) => ({ ...n, data: { ...n.data, label } }));
                    }}
                    visibleRef={canvasSafeRef}
                    finding={finding}
                    zoomLeadingActions={(
                      <>
                        <button type="button" className="btn btn-ghost cv-history-btn" data-sound="history" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={pastLen === 0} onClick={() => useWorkspaceStore.getState().undo()}><Undo2 size={14} aria-hidden="true" /></button>
                        <button type="button" className="btn btn-ghost cv-history-btn" data-sound="history" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={futureLen === 0} onClick={() => useWorkspaceStore.getState().redo()}><Redo2 size={14} aria-hidden="true" /></button>
                        <span className="cv-zoom-separator" aria-hidden="true" />
                      </>
                    )}
                  />
                  </CanvasErrorBoundary>
                  <LessonLayer host={learnHost} pickerSignal={lessonPickerSignal} onActiveChange={setLessonActive} alone={effectiveInspectorHidden} hidden={inspectorInPlaceOfLesson} heightHandle={panelHandle("lesson", "panel-resize-embedded-h", "Resize split between inspector and lesson", "horizontal")} />
                  <WhatHappenedStatus announcement={whatHappened.announcement} />
                  <div className="canvas-topbar">
                    <div className="canvas-topbar-group brand-group">
                      <Link href="/" className="brand-home" aria-label="Buildsys home">
                        <span className="brand-mark" aria-hidden="true"><BrandMark size={26} /></span>
                        <span className="brand-name">Buildsys</span>
                      </Link>
                      <Link href="/docs" className="ui-button ui-button--ghost topbar-docs-link">Docs</Link>
                      {saveStatus === "error" ? (
                        <span className="save-error-text">
                          {saveError} <button type="button" className="save-retry" onClick={() => setSaveNonce((n) => n + 1)}>Retry</button>
                        </span>
                      ) : null}
                    </div>
                  <div className="live-transport" aria-label="Live simulation transport">
                    <div className="transport-load-cluster">
                    <div className="transport-load">
                      <span className="transport-label">Load</span>
                      {loadDraft !== null ? (
                        <input
                          className="transport-load-input code-value"
                          type="text"
                          inputMode="numeric"
                          aria-label={`Offered load in ${workload.noun} per second`}
                          value={loadDraft}
                          autoFocus
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => setLoadDraft(e.currentTarget.value)}
                          onBlur={() => {
                            if (loadCancelRef.current) {
                              loadCancelRef.current = false;
                              setLoadDraft(null);
                              return;
                            }
                            const parsed = Number(loadDraft.replace(/,/g, "").trim());
                            if (Number.isFinite(parsed) && parsed > 0) {
                              chooseLoad(clampLoad(loadRange, parsed));
                            }
                            setLoadDraft(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                            else if (e.key === "Escape") { loadCancelRef.current = true; e.currentTarget.blur(); }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="transport-load-button"
                          title="Click to type a value"
                          aria-label={`Offered load ${simRps.toLocaleString()} ${workload.noun} per second. Activate to type a value.`}
                          onClick={() => setLoadDraft(String(simRps))}
                        >
                          <span className="transport-load-value">
                            <strong className="code-value">{simRps.toLocaleString()}</strong>
                            <span>{workload.unit}</span>
                          </span>
                        </button>
                      )}
                    </div>
                    <div className="transport-slider-wrap">
                      <input
                        className="transport-slider"
                        type="range"
                        aria-label={`Offered load in ${workload.noun} per second`}
                        aria-valuetext={`${simRps.toLocaleString()} ${workload.noun} per second`}
                        min={0}
                        max={1000}
                        step={1}
                        value={Math.round(loadToPos(loadRange, simRps) * 1000)}
                        style={{ "--load-pct": `${loadToPos(loadRange, simRps) * 100}%` } as React.CSSProperties}
                        onChange={(e) => {
                          chooseLoad(posToLoad(loadRange, Number(e.currentTarget.value) / 1000));
                        }}
                      />
                      <div className="transport-ticks" aria-hidden="true">
                        {loadRange.ticks.map((tick) => (
                          <span
                            key={tick}
                            className="transport-tick"
                            style={{ left: `${loadToPos(loadRange, tick) * 100}%` }}
                          >
                            {tick >= 1000 ? `${tick / 1000}k` : tick}
                          </span>
                        ))}
                      </div>
                    </div>
                    </div>
                    <span className="transport-divider" aria-hidden="true" />
                    <LiveTransportMetrics workload={workload} nodes={workloadNodes} />
                    <span className="transport-divider" aria-hidden="true" />
                    <div className="transport-controls">
                      {liveStatus === "running" ? (
                        <IconButton data-sound="pause" aria-label="Pause live simulation" onClick={() => setLiveStatus("paused")} className="transport-play"><Pause size={16} aria-hidden="true" /></IconButton>
                      ) : (
                        <IconButton data-sound="play" aria-label={liveStatus === "paused" ? "Resume live simulation" : "Play live simulation"} onClick={() => { if (liveStatus === "paused") setLiveStatus("running"); else startLive(); }} className="transport-play"><Play size={16} aria-hidden="true" /></IconButton>
                      )}
                      <IconButton aria-label="Reset live simulation" disabled={liveStatus === "idle"} onClick={resetLive}><RotateCcw size={16} aria-hidden="true" /></IconButton>
                    </div>
                  </div>
                    <div className="canvas-topbar-group">
                      <FindProblem
                        finding={finding}
                        onFindingChange={setFinding}
                        onSelect={(id) => handleSimSelection(new Set([id]))}
                        onHeal={healLiveFaults}
                        suppressed={lessonActive}
                      />
                      <button type="button" className="ui-button ui-button--ghost" aria-label="Open guided lessons" onClick={() => setLessonPickerSignal((n) => n + 1)}><GraduationCap size={16} aria-hidden="true" /> <span className="topbar-action-label">Lessons</span></button>
            <MenuRoot>
              <MenuTrigger render={<ToolbarButton aria-label="More workspace actions" />}><Ellipsis size={16} aria-hidden="true" /></MenuTrigger>
              <MenuPortal>
                <MenuPositioner sideOffset={6} align="end">
                  <MenuPopup>
                    <MenuItem onClick={() => duplicateSelection()} disabled={selectedIds.length === 0}><CopyPlus size={16} aria-hidden="true" /> Duplicate selected</MenuItem>
                    <MenuItem data-sound="delete" onClick={() => deleteSelected()} disabled={selectedIds.length === 0 && selectedEdgeIds.length === 0}><Trash2 size={16} aria-hidden="true" /> Delete selected</MenuItem>
                    <MenuSeparator />
                    <MenuItem onClick={() => fileInputRef.current?.click()}><Upload size={16} aria-hidden="true" /> Import workspace JSON</MenuItem>
                    <MenuItem onClick={() => exportJson()}><Download size={16} aria-hidden="true" /> Export workspace JSON</MenuItem>
                    <MenuItem onClick={() => void runSimulation()} disabled={simLoading}><Play size={16} aria-hidden="true" /> Run batch simulation</MenuItem>
                    <MenuItem onClick={() => setConfirm({ kind: "clear" })} disabled={documentState.nodes.length === 0}><Trash2 size={16} aria-hidden="true" /> Clear canvas</MenuItem>
                    <MenuSeparator />
                    <MenuItem data-sound="toggle" onClick={() => setLibraryCollapsed((v) => {
                      const next = !v;
                      if (!next && typeof window !== "undefined" && window.innerWidth < 600) setInspectorCollapsed(true);
                      return next;
                    })}><PanelLeft size={16} aria-hidden="true" /> {libraryCollapsed ? "Show component library" : "Hide component library"}</MenuItem>
                    <MenuItem data-sound="toggle" onClick={() => setInspectorCollapsed((v) => {
                      const next = !v;
                      if (!next && typeof window !== "undefined" && window.innerWidth < 600) setLibraryCollapsed(true);
                      return next;
                    })}><PanelRight size={16} aria-hidden="true" /> {inspectorCollapsed ? "Show inspector" : "Hide inspector"}</MenuItem>
                    <MenuItem data-sound="toggle" onClick={() => setBottomCollapsed((v) => !v)}><PanelBottom size={16} aria-hidden="true" /> {bottomCollapsed ? "Show activity panel" : "Hide activity panel"}</MenuItem>
                    <MenuItem data-sound="toggle" onClick={() => toggleTheme()}>{theme === "light" ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />} {theme === "light" ? "Switch to dark mode" : "Switch to light mode"}</MenuItem>
                    <MenuItem data-sound="toggle" onClick={() => setSoundEnabled(!soundEnabled)}>{soundEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />} {soundEnabled ? "Turn sound off" : "Turn sound on"}</MenuItem>
                  </MenuPopup>
                </MenuPositioner>
              </MenuPortal>
            </MenuRoot>
                      <TooltipRoot>
              <TooltipTrigger render={<ToolbarButton aria-label="Keyboard shortcuts" onClick={() => setShortcutsOpen(true)}><Keyboard size={16} aria-hidden="true" /></ToolbarButton>} />
              <TooltipPortal><TooltipPositioner><TooltipPopup>Shortcuts (Ctrl+/)</TooltipPopup></TooltipPositioner></TooltipPortal>
            </TooltipRoot>
                    </div>
                  </div>

                  {documentState.nodes.length === 0 && !documentState.onboardingDismissed ? (
                    <div className="canvas-onboarding">
                      <span className="onboarding-icon" aria-hidden="true"><Workflow size={18} /></span>
                      <h2>Start with a component</h2>
                      <p>Open the example to press play right away, or add components from the library and drag from a handle to connect two. To open a saved or MCP design, drop or paste its JSON here.</p>
                      <div className="onboarding-actions">
                        <Button variant="primary" onClick={() => {
                          const example = createExampleArchitecture();
                          useWorkspaceStore.getState().setDocument({ ...documentState, name: example.name, nodes: example.nodes, edges: example.edges, onboardingDismissed: true });
                          useWorkspaceStore.getState().addActivity({ kind: "loaded", message: "Opened the example web architecture. Press play to run it." });
                        }}>Open the example</Button>
                        {libraryCollapsed ? (
                          <Button variant="secondary" onClick={() => {
                            setLibraryCollapsed(false);
                            if (typeof window !== "undefined" && window.innerWidth < 600) setInspectorCollapsed(true);
                          }}>Add components</Button>
                        ) : null}
                        <Button variant="ghost" onClick={() => useWorkspaceStore.getState().setOnboardingDismissed(true)}>Dismiss</Button>
                      </div>
                      <p className="onboarding-keys">Press <kbd>Ctrl</kbd>+<kbd>/</kbd> for shortcuts. <kbd>F</kbd> fits the view.</p>
                    </div>
                  ) : null}
                  {fileDragActive ? (
                    <div className="canvas-file-drop" aria-hidden="true">
                      <Upload size={18} />
                      <p>Drop a design JSON to open it</p>
                    </div>
                  ) : null}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(e) => {
                      importFile(e.currentTarget.files?.[0]);
                      e.currentTarget.value = "";
                    }}
                  />
                </main>

        {/* Phone sheet dismiss: tapping the dimmed canvas closes library/inspector. Hidden on desktop via CSS. */}
        {!libraryCollapsed || !effectiveInspectorHidden ? (
          <button
            type="button"
            className="panel-sheet-scrim"
            aria-label="Close side panel"
            onClick={() => {
              setLibraryCollapsed(true);
              setInspectorCollapsed(true);
            }}
          />
        ) : null}

        <aside className={`side-panel library-panel floating-card library-card${libraryCollapsed ? " is-collapsed" : ""}`} aria-label="Component library" aria-hidden={!libraryCollapsed ? undefined : true}>
              <div className="panel-heading">
                <SurfaceLabel>Components</SurfaceLabel>
                <IconButton aria-label="Hide component library" onClick={() => setLibraryCollapsed(true)}><PanelLeft size={16} aria-hidden="true" /></IconButton>
              </div>
              <div className="library-search">
                <label className="sr-only" htmlFor="library-search">Search components</label>
                <div className="search-wrap">
                  <Search size={16} aria-hidden="true" />
                  <input
                    id="library-search"
                    className="ui-input search-input"
                    type="search"
                    aria-label="Search components"
                    placeholder="Search components"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {search ? <button type="button" className="search-clear" aria-label="Clear component search" onClick={() => setSearch("")}><X size={14} aria-hidden="true" /></button> : null}
                </div>
              </div>
              {!libraryCollapsed ? panelHandle("library", "panel-resize-embedded-v panel-resize-at-end", "Resize component library", "vertical") : null}
          <div className="library-scroll">
                {componentCategories.map((category) => {
                  const items = filteredRegistry.filter((c) => c.category === category);
                  if (search && items.length === 0) return null;
                  return (
                    <section key={category} className="library-category" aria-label={category}>
                      <SurfaceLabel className="library-category-title">{category}</SurfaceLabel>
                      {items.length === 0 ? (
                        <p className="library-empty-category">{category} components are planned. No components are available in this category yet.</p>
                      ) : items.map((item) => {
                        const Icon = componentIcon(item.type);
                        return (
                          <button
                            key={item.type}
                            type="button"
                            data-sound="add"
                            className="library-item"
                            draggable
                            aria-label={`${item.name}. ${item.description}. Activate to add to canvas, or drag onto the canvas.`}
                            title={`${item.name} - ${item.description}`}
                            onClick={() => addNodeAtCenter(item.type)}
                            onDragStart={(e: DragEvent<HTMLButtonElement>) => {
                              e.dataTransfer.setData("application/buildsys-component", item.type);
                              e.dataTransfer.setData("application/x-sim-node", theirKindFor(item.type) ?? item.type);
                              e.dataTransfer.setData("text/plain", item.type);
                              e.dataTransfer.effectAllowed = "copy";
                              setLibraryDragImage(e, item.name, category);
                              e.currentTarget.classList.add("is-dragging");
                            }}
                            onDragEnd={(e: DragEvent<HTMLButtonElement>) => e.currentTarget.classList.remove("is-dragging")}
                          >
                            <span className="library-item-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.75} /></span>
                            <span className="library-item-text">
                              <span className="library-item-name">
                                {item.name}
                                {item.stage === "advanced" ? (
                                  <span className="ui-label library-item-stage">ADVANCED</span>
                                ) : null}
                              </span>
                              <span className="library-item-desc">{item.description}</span>
                            </span>
                            <span className="library-add-indicator" aria-hidden="true"><Plus size={14} strokeWidth={2} /></span>
                          </button>
                        );
                      })}
                    </section>
                  );
                })}
                {search && filteredRegistry.length === 0 ? (
                  <div className="library-no-results">
                    <p>No components match &ldquo;{search}&rdquo;.</p>
                    <Button variant="ghost" onClick={() => setSearch("")}>Clear search</Button>
                  </div>
                ) : null}
              </div>
            </aside>

        <div className={`floating-card inspector-card${effectiveInspectorHidden ? " is-collapsed" : ""}`} aria-hidden={effectiveInspectorHidden || undefined} inert={effectiveInspectorHidden || undefined}>
          <Inspector
              node={selectedNode}
              edge={selectedEdge}
              multipleCount={selectedIds.length > 1 ? selectedIds.length : undefined}
              nodeCount={documentState.nodes.length}
              edgeCount={documentState.edges.length}
              definition={definition}
              onChange={updateSelectedNode}
              onRename={() => selectedNode && useWorkspaceStore.getState().addActivity({ kind: "node-updated", message: `${selectedNode.data.label} updated.` })}
              onDelete={() => selectedNode && deleteNodes([selectedNode.id])}
              onDeleteEdge={() => selectedEdge && useWorkspaceStore.getState().removeEdge(selectedEdge.id)}
              onEdgeMode={(mode) => selectedEdge && useWorkspaceStore.getState().updateEdge(selectedEdge.id, (edge) => ({
                ...edge,
                data: {
                  protocol: edge.data?.protocol ?? "HTTP",
                  ...(edge.data?.weight ? { weight: edge.data.weight } : {}),
                  ...(mode === "request" ? {} : { mode }),
                  ...(mode === "batch" ? { batchSize: edge.data?.batchSize ?? 16, barrierMode: edge.data?.barrierMode ?? "count", ...(edge.data?.zeroVarianceDropPct ? { zeroVarianceDropPct: edge.data.zeroVarianceDropPct } : {}) } : {}),
                },
              }))}
              onEdgePatch={(patch) => selectedEdge && useWorkspaceStore.getState().updateEdge(selectedEdge.id, (edge) => ({
                ...edge,
                data: { protocol: edge.data?.protocol ?? "HTTP", ...(edge.data?.weight ? { weight: edge.data.weight } : {}), mode: "batch", batchSize: patch.batchSize ?? edge.data?.batchSize ?? 16, barrierMode: patch.barrierMode ?? edge.data?.barrierMode ?? "count", zeroVarianceDropPct: patch.zeroVarianceDropPct ?? edge.data?.zeroVarianceDropPct ?? 0 },
              }))}
              selectedIds={selectedIds}
              groups={documentState.groups}
              group={selectedGroup}
              groupSection={selectedGroupSection}
              onResizeGroup={(frame) => {
                if (!selectedGroup) return;
                const groups = (useWorkspaceStore.getState().document.groups ?? []).map((group) => group.id === selectedGroup.id ? { ...group, ...clampGroupFrame(documentState, group.nodeIds, frame) } : group);
                useWorkspaceStore.getState().setGroups(groups);
              }}
              onRenameGroup={(label) => {
                if (!selectedGroup) return;
                const groups = (useWorkspaceStore.getState().document.groups ?? []).map((group) => group.id === selectedGroup.id ? { ...group, label: label.slice(0, 80) || group.label } : group);
                useWorkspaceStore.getState().setGroups(groups);
              }}
              onGroupSelected={() => {
                if (selectedIds.length < 2) return;
                const groups = [...(useWorkspaceStore.getState().document.groups ?? [])];
                groups.push({ id: `group-${Date.now()}`, label: "Serving Engine", nodeIds: [...selectedIds] });
                useWorkspaceStore.getState().setGroups(groups);
              }}
              onUngroup={(groupId) => {
                const groups = (useWorkspaceStore.getState().document.groups ?? []).filter((group) => group.id !== groupId);
                useWorkspaceStore.getState().setGroups(groups.length > 0 ? groups : undefined);
                setSelectedGroupId(null);
              }}
              onDuplicate={duplicateSelection}
              onClearSelection={() => { setSelectedIds([]); setSelectedEdgeIds([]); setSelectedGroupId(null); }}
              simNode={simResult?.nodes.find((n) => n.id === selectedNode?.id)}
            />
        </div>

        {/* One vertical slider for the whole right column: the inspector and
            lesson panels stack in it, so the width separator is rendered
            once at shell level spanning both instead of one per panel. */}
        {!effectiveInspectorHidden || lessonActive ? panelHandle("inspector", "panel-resize-embedded-v panel-resize-at-start right-column-handle", "Resize right panels", "vertical") : null}

        {bottomCollapsed ? (
          <div className="bottom-dock-pill" data-has-latest={latestLine && liveStatus !== "idle" ? true : undefined}>
            <LiveDockSummary nodeCount={documentState.nodes.length} edgeCount={documentState.edges.length} />
            {latestLine && liveStatus !== "idle" ? <span className="dock-pill-latest" data-tone={latestLine.tone} aria-hidden="true">{latestLine.text}</span> : null}
            <button type="button" className="ui-button ui-button--ghost" onClick={() => setBottomCollapsed(false)}>Show activity panel</button>
          </div>
        ) : (
          <>
          <section className="bottom-panel bottom-dock" aria-label="Workspace activity">
                  {panelHandle("dock", "panel-resize-embedded-h", "Resize activity panel", "horizontal")}
                  <TabsRoot className="bottom-tabs-root" value={bottomTab} onValueChange={(v) => setBottomTab(String(v))}>
                    <div className="bottom-panel-head" ref={bottomHeadRef}>
                      <TabsList aria-label="Workspace panels">
                        <TabsTab value="activity">Activity</TabsTab>
                        <TabsTab value="components">Components ({documentState.nodes.length})</TabsTab>
                        <TabsTab value="connections">Connections ({documentState.edges.length})</TabsTab>
                        <TabsTab value="simulation">Simulation</TabsTab>
                        <TabsTab value="what-happened">
                          What happened
                          {whatHappened.unseen ? <span className="wh2-badge" data-level={whatHappened.level ?? undefined} aria-hidden="true" /> : null}
                          {whatHappened.unseen ? <span className="sr-only">, new lines</span> : null}
                        </TabsTab>
                        <TabsTab value="solutions">Solutions</TabsTab>
                        <TabsIndicator />
                      </TabsList>
                      <LiveDockSummary nodeCount={documentState.nodes.length} edgeCount={documentState.edges.length} detailed />
                      <IconButton aria-label="Hide activity panel" data-sound="toggle" onClick={() => setBottomCollapsed(true)}><PanelBottom size={16} aria-hidden="true" /></IconButton>
                    </div>
                    <TabsPanel value="activity" className="bottom-tab-panel">
                      {activity.length === 0 ? (
                        <div className="bottom-empty"><Activity size={20} aria-hidden="true" /><p>No activity yet. Add a component and your actions will appear here.</p></div>
                      ) : (
                        <ul className="activity-list" role="log" aria-label="Recent workspace activity">
                          {activity.map((event) => (
                            <li key={event.id} className="activity-row">
                              <span className="activity-kind" data-kind={event.kind}>{event.kind.replace("-", " ")}</span>
                              <span className="activity-message">{event.message}</span>
                              <time className="activity-time code-value" dateTime={new Date(event.timestamp).toISOString()}>{formatTime(event.timestamp)}</time>
                            </li>
                          ))}
                        </ul>
                      )}
                    </TabsPanel>
                    <TabsPanel value="components" className="bottom-tab-panel">
                      {documentState.nodes.length === 0 ? <div className="bottom-empty"><PackageOpen size={20} aria-hidden="true" /><p>No components on the canvas yet. Add one from the library.</p></div> : (
                        <ul className="entity-list">
                          {documentState.nodes.map((node) => {
                            const Icon = componentIcon(node.data.registryType);
                            return (
                              <li key={node.id}>
                                <button type="button" className="entity-row" data-selected={selectedIds.includes(node.id) || undefined} onClick={() => { setSelectedIds([node.id]); setSelectedEdgeIds([]); }}>
                                  <Icon size={16} aria-hidden="true" /> <span className="entity-label">{node.data.label}</span>
                                  <span className="entity-meta">{getComponentDefinition(node.data.registryType)?.category}</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </TabsPanel>
                    <TabsPanel value="connections" className="bottom-tab-panel">
                      {documentState.edges.length === 0 ? <div className="bottom-empty"><Waypoints size={20} aria-hidden="true" /><p>No connections yet. Drag from a component handle to connect two components.</p></div> : (
                        <ul className="entity-list">
                          {documentState.edges.map((edge) => (
                            <li key={edge.id} className="entity-row-static">
                              <span className="entity-label">
                                {documentState.nodes.find((n) => n.id === edge.source)?.data.label ?? "Component"} → {documentState.nodes.find((n) => n.id === edge.target)?.data.label ?? "Component"}
                              </span>
                              <span className="entity-meta">{edge.data?.protocol ?? "HTTP"}</span>
                              <button type="button" className="ui-icon-button" aria-label={`Delete connection from ${documentState.nodes.find((n) => n.id === edge.source)?.data.label ?? "component"} to ${documentState.nodes.find((n) => n.id === edge.target)?.data.label ?? "component"}`} onClick={() => { useWorkspaceStore.getState().removeEdge(edge.id); useWorkspaceStore.getState().addActivity({ kind: "edge-removed", message: "Connection removed." }); }}>
                                <Trash2 size={16} aria-hidden="true" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </TabsPanel>
                    <TabsPanel value="simulation" className="bottom-tab-panel">
                      <div className="sim-panel">
                        <div className="sim-live" aria-label="Live simulation controls">
                          <div className="sim-live-head">
                            <SurfaceLabel>Live run</SurfaceLabel>
                            <span className="sim-status-pill" data-status={liveStatus}>
                              <span className="sim-status-dot" aria-hidden="true" />
                              {liveStatus === "running" ? "Running" : liveStatus === "paused" ? "Paused" : "Idle"}
                            </span>
                          </div>
                          <div className="sim-live-row">
                            {liveStatus === "running" ? (
                              <Button variant="primary" data-sound="pause" onClick={() => setLiveStatus("paused")}><Pause size={16} aria-hidden="true" /> Pause</Button>
                            ) : (
                              <Button variant="primary" data-sound="play" onClick={() => { if (liveStatus === "paused") setLiveStatus("running"); else startLive(); }}><Play size={16} aria-hidden="true" /> <LiveRunLabel paused={liveStatus === "paused"} /></Button>
                            )}
                            <Button variant="ghost" disabled={liveStatus === "idle"} onClick={resetLive}><RotateCcw size={16} aria-hidden="true" /> Reset</Button>
                            <SegmentedControl
                              label="Playback speed"
                              value={String(liveSpeed)}
                              options={[{ label: "0.5×", value: "0.5" }, { label: "1×", value: "1" }, { label: "2×", value: "2" }, { label: "4×", value: "4" }]}
                              onValueChange={(v) => setLiveSpeed(Number(v))}
                            />
                          </div>
                          <div className="sim-live-row" aria-label="Fault injection">
                            <span className="sim-live-label">Fault injection</span>
                            <Button variant="secondary" disabled={liveStatus === "idle"} onClick={() => injectLiveFault("crash")}>Crash selected</Button>
                            <Button variant="secondary" disabled={liveStatus === "idle"} onClick={() => injectLiveFault("slow")}>Slow selected</Button>
                            <Button variant="ghost" disabled={liveStatus === "idle"} onClick={healLiveFaults}>Heal faults</Button>
                          </div>
                          <LiveRunPanel
                            nodes={documentState.nodes.map((n) => ({ id: n.id, label: n.data.label, registryType: n.data.registryType }))}
                            liveSpeed={liveSpeed}
                            onSelect={(id) => { setSelectedIds([id]); setSelectedEdgeIds([]); }}
                          />
                        </div>
                        <div className="sim-batch">
                          <SurfaceLabel>Batch run on server</SurfaceLabel>
                        <div className="sim-controls">
                          <NumberField label="Traffic" suffix={workload.unit} value={simRps} min={loadRange.min} max={loadRange.max} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) chooseLoad(clampLoad(loadRange, v)); }} />
                          <NumberField label="Duration" suffix="s" value={simDuration} min={1} max={3600} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setSimDuration(Math.max(0, Math.round(v))); }} />
                          <NumberField label="Seed" value={simSeed} min={0} max={2147483647} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setSimSeed(Math.max(0, Math.round(v))); }} />
                          <NumberField label="Timeout" suffix="ms" value={simTimeoutMs} min={0} max={600000} hint="0 means no timeout." onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setSimTimeoutMs(Math.max(0, Math.round(v))); }} />
                          <NumberField label="Max retries" value={simRetries} min={0} max={10} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setSimRetries(Math.max(0, Math.round(v))); }} />
                          <SelectField
                            label="Fault target"
                            value={faultNodeId || "none"}
                            options={[{ label: "No fault", value: "none" }, ...documentState.nodes.map((n) => ({ label: n.data.label, value: n.id }))]}
                            onValueChange={(v) => setFaultNodeId(v === "none" ? "" : v)}
                          />
                          <SelectField
                            label="Fault type"
                            value={faultType}
                            options={[{ label: "Crash (node down)", value: "crash" }, { label: "Slow (5x service)", value: "slow" }, { label: "Stall (20x service)", value: "stall" }]}
                            onValueChange={(v) => setFaultType(v as SimFault["type"])}
                          />
                          <NumberField label="Fault from" suffix="s" value={faultFrom} min={0} max={3600} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setFaultFrom(Math.max(0, Math.round(v))); }} />
                          <NumberField label="Fault to" suffix="s" value={faultTo} min={0} max={3600} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setFaultTo(Math.max(0, Math.round(v))); }} />
                        </div>
                        <div className="sim-run-row">
                          <Button variant="primary" loading={simLoading} onClick={() => void runSimulation()}><Play size={16} aria-hidden="true" /> {simLoading ? "Running simulation" : "Run simulation"}</Button>
                          <span className="sim-run-hint">Runs on the server with a seeded discrete-event model. The same seed replays the same run.</span>
                        </div>
                        {simError ? <p className="sim-error" role="alert">{simError}</p> : null}
                        {simResult ? (
                          <div className="sim-results">
                            <div className="sim-stats">
                              <div className="sim-stat"><span>Offered</span><strong className="code-value">{simResult.summary.offered.toLocaleString()}</strong></div>
                              <div className="sim-stat"><span>Completed</span><strong className="code-value">{simResult.summary.completed.toLocaleString()}</strong></div>
                              <div className="sim-stat"><span>Failed</span><strong className="code-value">{simResult.summary.failed.toLocaleString()}</strong></div>
                              <div className="sim-stat"><span>Success rate</span><strong className="code-value">{(simResult.summary.successRate * 100).toFixed(1)}%</strong></div>
                              <div className="sim-stat"><span>p50 latency</span><strong className="code-value">{Math.round(simResult.summary.p50Ms)} ms</strong></div>
                              <div className="sim-stat"><span>p95 latency</span><strong className="code-value">{Math.round(simResult.summary.p95Ms)} ms</strong></div>
                              <div className="sim-stat"><span>p99 latency</span><strong className="code-value">{Math.round(simResult.summary.p99Ms)} ms</strong></div>
                            </div>
                            {simResult.summary.jobsCompleted > 0 || simResult.summary.acceptedAsync > 0 ? (
                              <p className="sim-note">Async work: {simResult.summary.acceptedAsync.toLocaleString()} accepted into queues, {simResult.summary.jobsCompleted.toLocaleString()} jobs completed by workers.</p>
                            ) : null}
                            {Object.keys(simResult.summary.failureReasons).length > 0 ? (
                              <p className="sim-note">Failures: {Object.entries(simResult.summary.failureReasons).map(([reason, count]) => `${reason} ${count.toLocaleString()}`).join(" · ")}</p>
                            ) : null}
                            <ul className="sim-explanations">
                              {simResult.summary.explanations.map((line) => <li key={line}>{line}</li>)}
                            </ul>
                            <div className="sim-chart" aria-label="Completions per second during the run">
                              <SurfaceLabel>Completions per second</SurfaceLabel>
                              <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="sim-sparkline" aria-hidden="true">
                                <polyline
                                  fill="none"
                                  points={simResult.series.map((p, i) => {
                                    const max = Math.max(1, ...simResult.series.map((s) => s.completed));
                                    const x = simResult.series.length <= 1 ? 0 : (i / (simResult.series.length - 1)) * 100;
                                    const y = 27 - (p.completed / max) * 25;
                                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                                  }).join(" ")}
                                />
                              </svg>
                            </div>
                            <div className="sim-node-table-wrap">
                              <table className="sim-node-table">
                                <thead>
                                  <tr><th scope="col">Component</th><th scope="col">Utilization</th><th scope="col">Processed</th><th scope="col">Failed</th><th scope="col" title="Mean over every request it completed, including the downstream calls it waited on">Mean latency</th><th scope="col" title="Deepest queue, sampled once per simulated second">Peak queue</th></tr>
                                </thead>
                                <tbody>
                                  {simResult.nodes.map((n) => (
                                    <tr key={n.id} data-bottleneck={simResult.summary.bottleneckNodeId === n.id || undefined}>
                                      <th scope="row">
                                        <button type="button" className="sim-node-link" onClick={() => { setSelectedIds([n.id]); setSelectedEdgeIds([]); }}>
                                          {n.label} <span className="entity-meta">{n.type}</span>
                                        </button>
                                      </th>
                                      <td className="code-value">{(n.utilization * 100).toFixed(1)}%</td>
                                      <td className="code-value">{n.processed.toLocaleString()}</td>
                                      <td className="code-value">{n.failed.toLocaleString()}</td>
                                      <td className="code-value">{n.processed > 0 ? `${Math.round(n.avgLatencyMs).toLocaleString()}ms` : "–"}</td>
                                      <td className="code-value">{Math.round(n.maxQueueDepth).toLocaleString()}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        ) : (
                          <p className="sim-note">No simulation run yet. Set traffic, optionally add a fault, then run. Raise traffic until something saturates and watch queues, failures, and p95 latency respond.</p>
                        )}
                        </div>
                      </div>
                    </TabsPanel>
                    <TabsPanel value="what-happened" className="bottom-tab-panel">
                      <WhatHappenedPanel lines={whatHappened.lines} dropped={whatHappened.dropped} />
                    </TabsPanel>
                    <TabsPanel value="solutions" className="bottom-tab-panel">
                      <SolutionsPanel
                        status={liveStatus}
                        onPlay={() => startLive({ keepTab: true })}
                        onHeal={healLiveFaults}
                        onSelect={(id) => handleSimSelection(new Set([id]))}
                        onDeleteWire={(fromId, toId) => {
                          const s = useWorkspaceStore.getState();
                          const edge = s.document.edges.find((e) => e.source === fromId && e.target === toId);
                          if (!edge) return;
                          s.removeEdge(edge.id);
                          s.addActivity({ kind: "edge-removed", message: "Connection removed." });
                          notify({ title: "Connection removed", action: { label: "Undo", onClick: () => useWorkspaceStore.getState().undo() } });
                        }}
                      />
                    </TabsPanel>
                  </TabsRoot>
                </section>
          </>
        )}


        {/* ---------- shortcuts dialog ---------- */}
        <DialogRoot open={shortcutsOpen} onOpenChange={(open) => setShortcutsOpen(open)}>
          <DialogPortal>
            <DialogBackdrop />
            <DialogPopup>
              <DialogTitle>Keyboard shortcuts</DialogTitle>
              <DialogDescription>Canvas shortcuts work when you are not typing in a field.</DialogDescription>
              <table className="shortcut-table">
                <tbody>
                  {[
                    ["Undo", "Ctrl+Z"], ["Redo", "Ctrl+Shift+Z or Ctrl+Y"], ["Duplicate selected", "Ctrl+D"],
                    ["Delete selected", "Delete or Backspace"], ["Save now", "Ctrl+S"], ["Fit view", "F"],
                    ["Shortcuts", "Ctrl+/"], ["Box select", "Hold Shift and drag"], ["Pan canvas", "Drag with middle / right mouse, or Space"],
                  ].map(([action, keys]) => (
                    <tr key={action}><th scope="row">{action}</th><td><kbd>{keys}</kbd></td></tr>
                  ))}
                </tbody>
              </table>
              <div className="ui-dialog-actions">
                <DialogClose render={<Button variant="secondary">Close shortcuts</Button>} />
              </div>
            </DialogPopup>
          </DialogPortal>
        </DialogRoot>

        {/* ---------- confirm dialog ---------- */}
        <DialogRoot open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
          <DialogPortal>
            <DialogBackdrop />
            <DialogPopup>
              <DialogTitle>Clear this canvas?</DialogTitle>
              <DialogDescription>
                {`This removes all ${documentState.nodes.length} components and ${documentState.edges.length} connections from the workspace. You can undo immediately after clearing.`}
              </DialogDescription>
              <div className="ui-dialog-actions">
                <DialogClose render={<Button variant="secondary">Cancel</Button>} />
                <Button
                  variant="danger"
                  onClick={() => { setConfirm(null); clearCanvas(); }}
                >
                  Clear canvas
                </Button>
              </div>
            </DialogPopup>
          </DialogPortal>
        </DialogRoot>
      </div>
    </TooltipProvider>
  );
}

function Inspector(props: {
  node?: BuildsysNode;
  edge?: BuildsysEdge;
  multipleCount?: number;
  nodeCount: number;
  edgeCount: number;
  definition?: ComponentDefinition;
  onChange: (updater: (node: BuildsysNode) => BuildsysNode) => void;
  onRename: () => void;
  onDelete: () => void;
  onDeleteEdge: () => void;
  onEdgeMode: (mode: "request" | "tap" | "parallel" | "fallback" | "weight-sync" | "batch") => void;
  onEdgePatch: (patch: { batchSize?: number; barrierMode?: "count" | "group"; zeroVarianceDropPct?: number }) => void;
  selectedIds: readonly string[];
  groups?: WorkspaceDocument["groups"];
  group?: NonNullable<WorkspaceDocument["groups"]>[number];
  groupSection?: { x: number; y: number; width: number; height: number };
  onResizeGroup?: (frame: { x: number; y: number; width: number; height: number }) => void;
  onRenameGroup?: (label: string) => void;
  onGroupSelected: () => void;
  onUngroup: (groupId: string) => void;
  onDuplicate: () => void;
  onClearSelection: () => void;
  simNode?: NodeSimStats;
}) {
  const { node, edge, definition } = props;

  if (props.multipleCount) {
    return (
      <aside className="side-panel inspector-panel" aria-label="Inspector">
        <div className="panel-heading"><SurfaceLabel>Inspector</SurfaceLabel></div>
        <div className="inspector-empty">
          <h2>{props.multipleCount} components selected</h2>
          <p>Group them to draw one box around the selection. The group is visual only and adds no network hop.</p>
          <div className="inspector-actions">
            <Button variant="secondary" onClick={props.onGroupSelected}>Group selected</Button>
            <Button variant="secondary" onClick={props.onDuplicate}><CopyPlus size={16} aria-hidden="true" /> Duplicate selected</Button>
            <Button variant="ghost" onClick={props.onClearSelection}>Clear selection</Button>
          </div>
        </div>
      </aside>
    );
  }

  if (edge && !node) {
    const label = `${edge.source} to ${edge.target}`;
    void label;
    const mode = edge.data?.mode ?? "request";
    return (
      <aside className="side-panel inspector-panel" aria-label="Inspector">
        <div className="panel-heading"><SurfaceLabel>Inspector</SurfaceLabel></div>
        <div className="inspector-empty">
          <h2>Connection selected</h2>
          <p>Protocol: <strong>{edge.data?.protocol ?? "HTTP"}</strong></p>
          <SelectField
            label="Call mode"
            value={mode}
            options={[
              { label: "Request", value: "request" },
              { label: "Tap (fire and forget)", value: "tap" },
              { label: "Parallel call", value: "parallel" },
              { label: "Fallback", value: "fallback" },
              { label: "Weight sync", value: "weight-sync" },
              { label: "Batch barrier", value: "batch" },
            ]}
            onValueChange={(v) => props.onEdgeMode(v as "request" | "tap" | "parallel" | "fallback" | "weight-sync" | "batch")}
            hint="Request is the ordinary path. Tap copies the request and never waits. Parallel is always called. Fallback is used only when a circuit breaker is open. Weight sync publishes trainer weights and never sends a prompt. Batch waits for N completions, then emits one job."
          />
          {mode === "batch" ? (
            <>
              <SelectField
                label="Barrier"
                value={edge.data?.barrierMode ?? "count"}
                options={[{ label: "Count", value: "count" }, { label: "Group", value: "group" }]}
                onValueChange={(v) => props.onEdgePatch({ barrierMode: v === "group" ? "group" : "count" })}
                hint="Count fires every N arrivals. Group waits for N rollouts that share a prompt, then the slowest one sets the wait."
              />
              <NumberField
                label="Batch size"
                value={edge.data?.batchSize ?? 16}
                min={1}
                max={10000}
                onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) props.onEdgePatch({ batchSize: Math.max(1, Math.min(10000, Math.round(v))) }); }}
                hint="Default 16. Range 1 to 10000."
              />
              <NumberField
                label="Zero-variance drop"
                suffix="%"
                value={edge.data?.zeroVarianceDropPct ?? 0}
                min={0}
                max={100}
                onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) props.onEdgePatch({ zeroVarianceDropPct: Math.max(0, Math.min(100, v)) }); }}
                hint="Group mode only. Share of all-pass or all-fail groups dropped before the trainer. 20–40% is a common GRPO assumption."
              />
            </>
          ) : null}
          <div className="inspector-actions">
            <Button variant="danger" onClick={props.onDeleteEdge}><Trash2 size={16} aria-hidden="true" /> Delete connection</Button>
            <Button variant="ghost" onClick={props.onClearSelection}>Clear selection</Button>
          </div>
        </div>
      </aside>
    );
  }

  if (props.group && props.groupSection && !node) {
    const section = props.groupSection;
    return (
      <aside className="side-panel inspector-panel" aria-label="Inspector">
        <div className="panel-heading"><SurfaceLabel>Inspector</SurfaceLabel></div>
        <div className="inspector-empty">
          <h2>{props.group.label}</h2>
          <p>Drag the group box handles to resize it. The box stays large enough for every component inside it.</p>
          <TextField label="Name" value={props.group.label} maxLength={80} onChange={(e) => props.onRenameGroup?.(e.currentTarget.value)} />
          <NumberField label="Width" suffix="px" value={Math.round(section.width)} min={80} max={8000} onChange={(e) => { const width = Number(e.currentTarget.value); if (Number.isFinite(width)) props.onResizeGroup?.({ ...section, width }); }} />
          <NumberField label="Height" suffix="px" value={Math.round(section.height)} min={80} max={8000} onChange={(e) => { const height = Number(e.currentTarget.value); if (Number.isFinite(height)) props.onResizeGroup?.({ ...section, height }); }} />
          <div className="inspector-actions">
            <Button variant="ghost" onClick={() => props.onUngroup(props.group!.id)}>Ungroup</Button>
            <Button variant="ghost" onClick={props.onClearSelection}>Clear selection</Button>
          </div>
        </div>
      </aside>
    );
  }

  if (!node || !definition) {
    return (
      <aside className="side-panel inspector-panel" aria-label="Inspector">
        <div className="panel-heading"><SurfaceLabel>Inspector</SurfaceLabel></div>
        <div className="inspector-empty">
          <h2>Nothing selected</h2>
          <p>Select a component on the canvas and its learning notes will open here.</p>
          <ol className="inspector-steps">
            <li>Add components from the library on the left.</li>
            <li>Connect them by dragging from a component&rsquo;s edge handle.</li>
            <li>Click a component to learn what it does, then press play up top to watch traffic flow.</li>
          </ol>
          <p className="inspector-counts">{props.nodeCount} components · {props.edgeCount} connections</p>
        </div>
      </aside>
    );
  }

  const setConfig = (key: string, value: unknown) => {
    props.onChange((current) => ({ ...current, data: { ...current.data, config: { ...current.data.config, [key]: value } } }));
  };
  const setResource = (key: "capacity" | "latencyMs" | "replicas", value: string | number) => {
    props.onChange((current) => {
      const nextConfig = key === "replicas" && "replicas" in current.data.config
        ? { ...current.data.config, replicas: value }
        : current.data.config;
      return { ...current, data: { ...current.data, config: nextConfig, resources: { ...current.data.resources, [key]: value } } };
    });
  };

  return (
    <aside className="side-panel inspector-panel" aria-label="Inspector">
      <div className="panel-heading">
        <SurfaceLabel>Inspector</SurfaceLabel>
        <span className="inspector-heading-actions">
          <IconButton aria-label={`Duplicate ${node.data.label}`} onClick={props.onDuplicate}><CopyPlus size={16} aria-hidden="true" /></IconButton>
          <IconButton data-sound="delete" aria-label={`Delete ${node.data.label}`} onClick={props.onDelete}><Trash2 size={16} aria-hidden="true" /></IconButton>
        </span>
      </div>
      <div className="inspector-scroll">
        <div className="inspector-identity">
          <span className="library-item-icon" aria-hidden="true"><ComponentGlyph type={node.data.registryType} /></span>
          <div className="inspector-identity-text">
            <h2>{node.data.label}</h2>
            <p>{definition.category} · {definition.name}</p>
          </div>
        </div>
        <p className="inspector-description">{node.data.description || definition.description}</p>
        {(props.groups ?? []).filter((group) => group.nodeIds.includes(node.id)).map((group) => (
          <p key={group.id} className="inspector-description">
            In group {group.label}.{" "}
            <Button variant="ghost" onClick={() => props.onUngroup(group.id)}>Ungroup</Button>
          </p>
        ))}

        <AccordionSection title="Learning">
          <div className="learning-content">
            <div className="learning-group"><SurfaceLabel>What it is</SurfaceLabel><p>{definition.learning.what}</p></div>
            <div className="learning-group"><SurfaceLabel>Why use it</SurfaceLabel><p>{definition.learning.why}</p></div>
            <div className="learning-group"><SurfaceLabel>How it behaves</SurfaceLabel><p>{definition.learning.behavior}</p></div>
            <LearningList title="Use cases" items={definition.learning.useCases} />
            <LearningList title="Strengths" items={definition.learning.pros} />
            <LearningList title="Trade-offs" items={definition.learning.cons} />
            <div className="learning-group"><SurfaceLabel>Performance</SurfaceLabel><p>{definition.learning.performance}</p></div>
            <LearningList title="Failure modes" items={definition.learning.failureScenarios} />
            <LearningList title="Real examples" items={definition.learning.realExamples} />
          </div>
        </AccordionSection>

        <TypicalConnectionsSection type={node.data.registryType} />

        <AccordionSection title="Configuration">
          <ConfigFields schemaKey={definition.configSchema} config={node.data.config} onChange={setConfig} kind={theirKindFor(node.data.registryType)} registryType={node.data.registryType} unlimitedRate={node.data.registryType === "ai-gateway" || node.data.registryType === "load-shedder"} />
        </AccordionSection>

        <AccordionSection title="Resources">
          <div className="inspector-fields">
            <TextField label="Capacity note" hint="Display note only - simulation concurrency is set in Configuration above." value={node.data.resources.capacity} placeholder="e.g. 4k requests per second" onChange={(e) => setResource("capacity", e.currentTarget.value)} />
            <NumberField label="Typical latency" suffix="ms" value={node.data.resources.latencyMs} min={0} max={100000} disabled={!(theirKindFor(node.data.registryType) && LATENCY_KINDS.has(theirKindFor(node.data.registryType)!))} hint={theirKindFor(node.data.registryType) && LATENCY_KINDS.has(theirKindFor(node.data.registryType)!) ? undefined : "Not used by this component - its timing comes from Configuration above."} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setResource("latencyMs", Math.round(v)); }} />
            <NumberField label="Replicas" value={node.data.resources.replicas} min={1} max={100} disabled={!(theirKindFor(node.data.registryType) && supportsReplicas(theirKindFor(node.data.registryType)!))} hint={theirKindFor(node.data.registryType) && supportsReplicas(theirKindFor(node.data.registryType)!) ? undefined : "Not used by this component - it does not scale by replicas."} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) setResource("replicas", Math.max(1, Math.round(v))); }} />
          </div>
        </AccordionSection>

        <AccordionSection title="Identity">
          <div className="inspector-fields">
            <TextField
              label="Name"
              value={node.data.label}
              maxLength={160}
              onChange={(e) => props.onChange((c) => ({ ...c, data: { ...c.data, label: e.currentTarget.value } }))}
              onBlur={props.onRename}
            />
            <div className="ui-field">
              <span>Type</span>
              <span className="identity-type-value">{definition.name}</span>
            </div>
          </div>
        </AccordionSection>

        {props.simNode ? (
          <AccordionSection title="Last simulation">
            <div className="learning-content">
              <p className="inspector-copy">
                Utilization {(props.simNode.utilization * 100).toFixed(1)}% · processed {props.simNode.processed.toLocaleString()} · failed {props.simNode.failed.toLocaleString()} · queued at end {props.simNode.queueBuffered.toLocaleString()}
                {props.simNode.cacheHitRate > 0 ? ` · recent hit rate ${(props.simNode.cacheHitRate * 100).toFixed(0)}%` : ""}
                {props.simNode.jobsCompleted > 0 ? ` · jobs completed ${props.simNode.jobsCompleted.toLocaleString()}` : ""}
                {props.simNode.queueBuffered > 0 ? ` · jobs still queued ${props.simNode.queueBuffered.toLocaleString()}` : ""}
                {props.simNode.stepTimeMs !== undefined ? ` · step ${props.simNode.stepTimeMs.toFixed(0)} ms` : ""}
                {props.simNode.stragglerWaitMs !== undefined ? ` · straggler ${props.simNode.stragglerWaitMs.toFixed(0)} ms` : ""}
                {props.simNode.weightSyncOverheadPct !== undefined ? ` · sync ${props.simNode.weightSyncOverheadPct.toFixed(1)}%` : ""}
                {props.simNode.policyStaleness !== undefined ? ` · staleness ${props.simNode.policyStaleness.toFixed(0)}` : ""}
                {props.simNode.gpuIdleBubblePct !== undefined ? ` · GPU bubble ${props.simNode.gpuIdleBubblePct.toFixed(1)}%` : ""}
                {props.simNode.refModelKlMs !== undefined && props.simNode.refModelKlMs > 0 ? ` · KL ${props.simNode.refModelKlMs.toFixed(0)} ms` : ""}
                {props.simNode.timeoutsPerS !== undefined ? ` · timeouts ${props.simNode.timeoutsPerS.toFixed(2)}/s` : ""}
                {props.simNode.oomsPerS !== undefined ? ` · OOM ${props.simNode.oomsPerS.toFixed(2)}/s` : ""}
              </p>
            </div>
          </AccordionSection>
        ) : null}

        <div className="inspector-danger">
          <Button variant="danger" data-sound="delete" onClick={props.onDelete}><Trash2 size={16} aria-hidden="true" /> Delete {node.data.label}</Button>
        </div>
      </div>
    </aside>
  );
}

function TypicalConnectionsSection({ type }: { type: string }) {
  const guide = getConnectionGuide(type);
  if (!guide) return null;
  const from = resolveConnectionNames(guide.from);
  const to = resolveConnectionNames(guide.to);
  return (
    <AccordionSection title="Typical connections">
      <div className="learning-content">
        <div className="learning-group">
          <p>{guide.hint}</p>
        </div>
        {from.length > 0 ? (
          <div className="learning-group">
            <SurfaceLabel>Usually receives from</SurfaceLabel>
            <div className="connection-chips">
              {from.map((item) => (
                <Badge key={item.type}>
                  <ComponentGlyph type={item.type} size={16} />
                  {item.name}
                </Badge>
              ))}
            </div>
          </div>
        ) : null}
        {to.length > 0 ? (
          <div className="learning-group">
            <SurfaceLabel>Usually connects to</SurfaceLabel>
            <div className="connection-chips">
              {to.map((item) => (
                <Badge key={item.type}>
                  <ComponentGlyph type={item.type} size={16} />
                  {item.name}
                </Badge>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </AccordionSection>
  );
}

/** Kinds whose behaviour computes its own service time, so the engine never reads serviceCv. */
const OWN_TIMING_KINDS = new Set<NodeKind>([
  "redactor", "inference", "embedding", "retriever", "reranker", "specdecode", "compress", "modelrouter",
  "env", "agent", "rewardmodel", "menv", "venv", "selfplay", "rewardshaper",
]);

function ConfigFields({ schemaKey, config, onChange, kind, registryType, unlimitedRate = false }: { schemaKey: string; config: Record<string, unknown>; onChange: (key: string, value: unknown) => void; kind?: NodeKind; registryType?: string; unlimitedRate?: boolean }) {
  // Effective values: inspector cfg wins, then carried vendor config
  // (lesson-installed nodes have no cfg fields — without this the panel
  // would display defaults that are not what the engine is running).
  const bs = (config.bsConfig && typeof config.bsConfig === "object" ? config.bsConfig : {}) as Record<string, unknown>;
  // Percent/seconds inspector fields map to fraction/ms vendor keys, so a
  // lesson node's carried value must be read back scaled (hitRatePct shows
  // bs.hitRate x100, cacheTtlSec shows bs.cacheTtlMs /1000). Without this the
  // panel displays the fallback while the engine runs something else.
  const num = (key: string, fallback: number) => {
    if (typeof config[key] === "number") return config[key] as number;
    if (typeof bs[key] === "number") return bs[key] as number;
    if (key.endsWith("Pct")) {
      const v = bs[key.slice(0, -3)];
      if (typeof v === "number") return v * 100;
    }
    if (key.endsWith("Sec")) {
      const v = bs[`${key.slice(0, -3)}Ms`];
      if (typeof v === "number") return v / 1000;
    }
    if (key === "cooldownSec" && typeof bs.openMs === "number") return bs.openMs / 1000;
    if (key === "scaleStepSharePct" && typeof bs.scaleStepPct === "number") return bs.scaleStepPct * 100;
    if (key === "hotKeyPct" && typeof bs.hotKeyFraction === "number") return bs.hotKeyFraction * 100;
    return fallback;
  };
  const str = (key: string, fallback: string) =>
    typeof config[key] === "string" ? (config[key] as string) : typeof bs[key] === "string" ? (bs[key] as string) : fallback;
  const boolOf = (key: string) => (typeof config[key] === "boolean" ? (config[key] as boolean) : typeof bs[key] === "boolean" ? (bs[key] as boolean) : undefined);
  const preset = kind ? defaultConfig(kind) : undefined;
  const fb = (key: string, fallback: number) => {
    const v = preset?.[key as keyof typeof preset];
    return typeof v === "number" ? v : fallback;
  };
  const numField = (key: string, label: string, suffix: string | undefined, min: number, max: number, fallback: number, hint?: string) => (
    <NumberField
      key={key}
      label={label}
      suffix={suffix}
      hint={hint}
      value={num(key, fallback)}
      min={min}
      max={max}
      step="any"
      onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange(key, v); }}
    />
  );
  // Shared performance knobs (upstream FIELDS_BY_KIND subsets).
  const capacityFields = (withCv: boolean) => (
    <>
      {numField("capacity", "Slots per instance", undefined, 1, 4096, fb("capacity", 8), "Requests one instance works on at once. Total slots = replicas × this.")}
      {withCv && !(kind && OWN_TIMING_KINDS.has(kind)) ? numField("serviceCv", "Work variation", undefined, 0, 5, fb("serviceCv", 0.6), "0 is perfectly steady, 1 is very uneven.") : null}
    </>
  );
  const queueField = () => numField("queueLimit", "Most that can wait in line", undefined, 0, 20000, fb("queueLimit", 64));
  const errorField = () => numField("errorRatePct", "Random errors", "%", 0, 100, Math.round(fb("errorRate", 0) * 100), "Share of requests that fail on their own (bad deploy, bug).");
  const timeoutFields = () => (
    <>
      {numField("timeoutMs", "Timeout", "ms", 0, 5000, fb("timeoutMs", 0), "0 means no timeout on downstream calls.")}
      {numField("retries", "Retries", "extra tries", 0, 10, fb("retries", 0))}
    </>
  );

  if (schemaKey === "client") {
    const shape = str("traffic", "steady");
    return (
      <div className="inspector-fields">
        <SelectField label="Traffic pattern" value={shape} options={["steady", "ramp", "spike", "diurnal", "bursty", "herd"].map((v) => ({ label: v[0].toUpperCase() + v.slice(1), value: v }))} onValueChange={(v) => onChange("traffic", v)} hint="Steady is flat; spike/bursty/herd concentrate the same average into bursts; diurnal follows a day cycle; ramp climbs then holds." />
        <NumberField label="Pattern period" suffix="s" value={num("trafficPeriodS", fb("trafficPeriodS", 60))} min={1} max={86400} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("trafficPeriodS", Math.max(1, Math.round(v))); }} />
        {shape === "bursty" ? numField("burstSize", "Burst size", undefined, 1, 50, fb("burstSize", 10), "Average clump size; the average rate stays the same.") : null}
        {shape === "herd" ? (
          <>
            {numField("herdSize", "Herd size", undefined, 0, 5000, fb("herdSize", 500), "Extra callers that fire together once per period, on top of the steady rate.")}
            {numField("herdSpreadMs", "Herd spread", "ms", 0, 10000, fb("herdSpreadMs", 0), "Window the herd is spread over; 0 is all at once.")}
          </>
        ) : null}
        {numField("keySkew", "Key spread", undefined, 0, 2, fb("keySkew", 0), "0 is even: every key equally likely. Higher concentrates traffic on hot keys.")}
        {timeoutFields()}
      </div>
    );
  }
  if (schemaKey === "cache") {
    return (
      <div className="inspector-fields">
        <NumberField label="Hit rate" suffix="%" value={num("hitRatePct", Math.round(fb("hitRate", 0.8) * 100))} min={0} max={100} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("hitRatePct", Math.min(100, Math.max(0, Math.round(v)))); }} hint="Chance each request hits. With Keys held set, the hit rate is measured from traffic instead." />
        <SelectField label="On a hit" value={str("lookupMode", typeof bs.lookupMode === "string" ? bs.lookupMode : "answer")} options={[{ label: "Answer and stop", value: "answer" }, { label: "Look up, then continue", value: "context" }]} onValueChange={(v) => onChange("lookupMode", v)} hint="Answer and stop is a normal cache. Look up, then continue always forwards, for a context store in front of inference." />
        {numField("cacheKeys", "Keys held", "of 64", 0, 64, config.cacheKeys === undefined ? 0 : num("cacheKeys", 0), "0 = probabilistic hit rate above. Above 0 the cache remembers keys (LRU), so hot keys hit more.")}
        {numField("cacheTtlSec", "Forget a key after", "s", 0, 60, fb("cacheTtlMs", 0) / 1000, "Only with Keys held above 0. Every key expiring at once is a stampede.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (schemaKey === "ratelimit") {
    return (
      <div className="inspector-fields">
        <NumberField label="Allowed rate" suffix="rps" value={num("rateLimitRps", 100)} min={1} max={1000000} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("rateLimitRps", Math.round(v)); }} />
        <NumberField label="Burst allowance" value={num("burst", 100)} min={1} max={100000} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("burst", Math.round(v)); }} hint="Tokens in the bucket: the largest burst admitted instantly after an idle spell." />
      </div>
    );
  }
  if (schemaKey === "breaker") {
    return (
      <div className="inspector-fields">
        <NumberField label="Error threshold" suffix="%" value={num("errorThresholdPct", 50)} min={0} max={100} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("errorThresholdPct", Math.min(100, Math.max(0, Math.round(v)))); }} hint="Downstream error share over the window that trips the breaker open." />
        <NumberField label="Window" suffix="s" value={num("windowSec", 5)} min={1} max={3600} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("windowSec", Math.max(1, Math.round(v))); }} />
        <NumberField label="Open duration" suffix="s" value={num("cooldownSec", 3)} min={1} max={3600} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("cooldownSec", Math.max(1, Math.round(v))); }} hint="How long calls fail fast before probe requests test the downstream again." />
        <NumberField label="Half-open probes" value={num("halfOpenProbes", 3)} min={1} max={100} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("halfOpenProbes", Math.max(1, Math.round(v))); }} />
        <p className="field-hint">Draw a Fallback connection to the backup lane. While the breaker is open, calls take that edge instead of failing fast.</p>
      </div>
    );
  }
  if (schemaKey === "replicas") {
    return (
      <div className="inspector-fields">
        <NumberField label="Replicas" value={num("replicas", 2)} min={1} max={100} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("replicas", Math.max(1, Math.round(v))); }} />
        {kind === "lb" && (<>{capacityFields(false)}{queueField()}</>)}
        {registryType === "kv-router" ? numField("prefixResidencyTtlSec", "Prefix residency", "s", 0, 3600, fb("prefixResidencyTtlSec", 300), "How long a key stays pinned to the replica that last served it. 300s matches the KV-cache residency default.") : null}
        {kind === "worker" && (<>{capacityFields(true)}{errorField()}</>)}
        {kind === "replica" && (
          <>
            {numField("readFractionPct", "Reads", "% of traffic", 0, 100, Math.round(fb("readFraction", 0.9) * 100), "The rest are writes, which always go through the one primary.")}
            {numField("replicationLagMs", "Replication lag", "ms", 0, 5000, fb("replicationLagMs", 50), "0 is synchronous replicas.")}
            <SelectField label="Read your own writes" value={boolOf("freshReads") === true || bs.freshReads === 1 ? "on" : "off"} options={[{ label: "On", value: "on" }, { label: "Off", value: "off" }]} onValueChange={(v) => onChange("freshReads", v === "on")} hint="On sends a read the replicas have not caught up on to the primary, using one of its write slots." />
            {capacityFields(true)}
            {queueField()}
            {numField("flushEveryMs", "Write to disk after", "ms", 0, 60000, fb("flushEveryMs", 0), "0 saves each write to disk before answering. Above 0, a crash of the set loses writes from this window.")}
            {errorField()}
          </>
        )}
      </div>
    );
  }
  // Generic-schema kinds: the vendor knobs for this kind (upstream
  // FIELDS_BY_KIND), minus instances/service-time which live in Resources.
  if (kind === "service") {
    return <div className="inspector-fields">{capacityFields(true)}{queueField()}{errorField()}{timeoutFields()}</div>;
  }
  if (kind === "db") {
    return (
      <div className="inspector-fields">
        {numField("readFractionPct", "Reads", "% of traffic", 0, 100, Math.round(fb("readFraction", 0.9) * 100))}
        {capacityFields(true)}
        {queueField()}
        {numField("lockMs", "Write lock wait", "ms", 0, 2000, fb("lockMs", 15), "Per concurrent writer, on top of service time. Instances do not fix lock contention.")}
        {numField("flushEveryMs", "Write to disk after", "ms", 0, 60000, fb("flushEveryMs", 0), "0 saves each write to disk before answering. Above 0, a crash loses writes from this window.")}
        {errorField()}
      </div>
    );
  }
  if (kind === "queue") {
    return <div className="inspector-fields">{queueField()}{numField("serviceMs", "Ack cost", "ms", 0, 500, fb("serviceMs", 1))}</div>;
  }
  if (kind === "streambroker") {
    return (
      <div className="inspector-fields">
        {numField("partitions", "Partitions", undefined, 1, 256, fb("partitions", 4), "Parallelism ceiling for every consumer group. Queue limit below is retention in messages.")}
        {queueField()}
        {numField("serviceMs", "Publish ack cost", "ms", 0, 500, fb("serviceMs", 1))}
      </div>
    );
  }
  if (kind === "objectstore") {
    return (
      <div className="inspector-fields">
        {numField("prefixRps", "Per-prefix rate", "rps", 1, 100000, fb("prefixRps", 150), "Each key prefix sustains this rate; beyond it requests are refused (SlowDown).")}
        {capacityFields(true)}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "lambda") {
    return (
      <div className="inspector-fields">
        {numField("coldStartMs", "Cold start", "ms", 0, 10000, fb("coldStartMs", 350), "Extra latency while a fresh instance provisions.")}
        {numField("keepWarmMs", "Keep warm", "ms", 0, 600000, fb("keepWarmMs", 12000))}
        {numField("maxConcurrency", "Max concurrency", undefined, 1, 10000, fb("maxConcurrency", 40), "Beyond this the platform throttles; there is no queue.")}
        {numField("serviceCv", "Work variation", undefined, 0, 5, fb("serviceCv", 0.5))}
        {errorField()}
      </div>
    );
  }
  if (kind === "finetune") {
    return (
      <div className="inspector-fields">
        {numField("trainingTokens", "Training tokens", undefined, 1, 1e12, 10000000)}
        {numField("epochs", "Epochs", undefined, 1, 100, 3)}
        {numField("tokPerSecPerGpu", "Tokens/s/GPU", undefined, 1, 1e7, 20000, "Assumption - set from your trainer.")}
        {numField("pricePer1M", "Price", "$/1M tok", 0, 100, 0, "0 = unpriced. Historical fine-tune list $3–25/1M, closed to new users.")}
        {numField("checkpointEveryFrac", "Checkpoint every", "frac", 0.01, 1, 0.25, "0.25 emits 4 checkpoints per job.")}
        {numField("inferencePremiumPct", "Inference premium", "%", 0, 1000, 50, "Assumption. Shown on the card; it does not change the run.")}
        {capacityFields(false)}
        {queueField()}
      </div>
    );
  }
  if (kind === "reviewqueue") {
    return (
      <div className="inspector-fields">
        {numField("reviewSec", "Review time", "s", 1, 3600, 120, "Assumption - no sourced human review time. Deterministic.")}
        {numField("escalateAfterSec", "Escalate after", "s", 0, 86400, 0, "0 = never. Counted from when the item was queued, so queue wait uses up the deadline.")}
        {numField("accuracyPct", "Accuracy", "%", 0, 100, 98, "Assumption. Display only.")}
        {capacityFields(false)}
        {queueField()}
      </div>
    );
  }
  if (kind === "reranker") {
    return (
      <div className="inspector-fields">
        {numField("candidates", "Candidates", undefined, 1, 1000, 150)}
        {numField("keepTopK", "Keep top K", undefined, 1, 200, 20, "Display only in this phase.")}
        {numField("tokensPerPair", "Tokens per pair", undefined, 1, 8000, 500, "Assumption - query + document.")}
        {numField("msPerToken", "Time per token", "ms", 0, 1, 0.002, "Unmeasured - no sourced ms/pair; set from your benchmark.")}
        {numField("pricePer1M", "Price", "$/1M tok", 0, 10, 0.05, "Voyage rerank-3 measured list.")}
        {numField("inputFailurePct", "Input failure", "%", 0, 100, 2.9, "From Retriever Anthropic ladder.")}
        {numField("rerankFactor", "Rerank factor", undefined, 0, 1, 0.655, "Measured ratio 1.9/2.9.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "retriever") {
    return (
      <div className="inspector-fields">
        <SelectField label="Mode" value={str("retrieverMode", "hybrid")} options={[{ label: "Dense", value: "dense" }, { label: "Hybrid", value: "hybrid" }]} onValueChange={(v) => onChange("retrieverMode", v)} />
        <SelectField label="Contextual embeddings" value={boolOf("contextualEmbeddings") === false ? "off" : "on"} options={[{ label: "On", value: "on" }, { label: "Off", value: "off" }]} onValueChange={(v) => onChange("contextualEmbeddings", v === "on")} />
        {numField("baseFailurePct", "Base failure", "%", 0, 100, 5.7, "Anthropic setup measured baseline.")}
        {numField("denseQueryMs", "Dense query", "ms", 0, 5000, 50, "Derived from vectordb preset at 1M / 0.9.")}
        {numField("bm25QueryMs", "BM25 query", "ms", 0, 5000, 5, "Assumption.")}
        {numField("fusionMs", "Fusion", "ms", 0, 1000, 1, "Assumption.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "vectordb") {
    const tier = str("quantizationTier", "float32");
    const factor = tier === "binary" ? 32 : tier === "scalar8" ? 4 : 1;
    const memGb = (num("indexSizeK", 1000) * 1000 * num("vectorDims", 1536) * 4) / factor / 1e9;
    return (
      <div className="inspector-fields">
        {numField("indexSizeK", "Index size", "k vectors", 1, 100000, 1000, "Corpus size in thousands of vectors.")}
        {numField("recallTargetPct", "Recall target", "%", 50, 99, 90, "Clamped ≤0.99. Cost is hyperbolic in 1/(1−recall).")}
        <SelectField label="Vector dims" value={String(num("vectorDims", 1536))} options={["384", "768", "1024", "1536", "3072"].map((v) => ({ label: v, value: v }))} onValueChange={(v) => onChange("vectorDims", Number(v))} hint="Feeds the memory estimate below. No latency effect." />
        <SelectField label="Quantization" value={tier} options={[{ label: "float32 (1×)", value: "float32" }, { label: "scalar8 (4×)", value: "scalar8" }, { label: "binary (32×)", value: "binary" }]} onValueChange={(v) => onChange("quantizationTier", v)} hint="Display-only compression 1× / 4× / 32× (Qdrant vendor claims). No latency effect." />
        <p className="inspector-copy">Memory ≈ {memGb.toFixed(2)} GB. Below ~200,000 tokens of knowledge, in-prompt context + prompt caching usually beats building this at all. At small scale, pgvector in Postgres is the honest default.</p>
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "embedding") {
    return (
      <div className="inspector-fields">
        {numField("tokensPerRequest", "Tokens per request", undefined, 1, 100000, 500, "Query ≈ tens; chunk ≈ 500.")}
        {numField("msPerToken", "Time per token", "ms", 0, 10, 0.01, "Assumption/unmeasured - no published p95.")}
        <SelectField label="Dimensions" value={String(num("dims", 1536))} options={["384", "768", "1024", "1536", "3072"].map((v) => ({ label: v, value: v }))} onValueChange={(v) => onChange("dims", Number(v))} hint="Informational - must match Vector DB. Zero engine effect." />
        {numField("pricePer1M", "Price", "$/1M tok", 0, 10, 0.02, "OpenAI text-embedding-3-small measured list; Voyager range $0.02–0.12.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "inference") {
    return (
      <div className="inspector-fields">
        <SelectField label="Mode" value={str("inferenceMode", "selfHosted")} options={[{ label: "Self-hosted", value: "selfHosted" }, { label: "Hosted", value: "hosted" }]} onValueChange={(v) => onChange("inferenceMode", v)} hint="Hosted ignores KV and batch limits." />
        <SelectField label="Model" value={str("modelCard", "llama31-8b")} options={[{ label: "Llama 3.1 8B", value: "llama31-8b" }, { label: "Llama 3.1 70B", value: "llama31-70b" }, { label: "Llama 2 7B", value: "llama2-7b" }]} onValueChange={(v) => onChange("modelCard", v)} />
        <SelectField label="Precision" value={str("precision", "fp16")} options={[{ label: "fp16", value: "fp16" }, { label: "fp8", value: "fp8" }, { label: "int4", value: "int4" }]} onValueChange={(v) => onChange("precision", v)} />
        <SelectField label="GPU" value={str("gpuTier", "h100")} options={[{ label: "A100", value: "a100" }, { label: "H100", value: "h100" }]} onValueChange={(v) => onChange("gpuTier", v)} />
        {numField("promptTokens", "Prompt tokens", undefined, 1, 200000, 1000)}
        {numField("outputTokens", "Output tokens", undefined, 0, 200000, 500)}
        {numField("kvPoolGiB", "KV pool", "GiB", 1, 640, 60, "60 GiB pool, 8B, 4k ≈ 120 sequences.")}
        {numField("maxBatchSeqs", "Max batch", "seqs", 0, 4096, 0, "0 = KV-only limit. Phase A freezes the batch at start.")}
        {numField("mfuPct", "MFU", "%", 1, 100, 40, "Assumption - measure yours.")}
        <SelectField label="Speculative draft" value={(() => { const draft = str("speculativeDraft", "off"); return draft === "on" ? "1b" : draft; })()} options={[{ label: "Off", value: "off" }, { label: "1B (3.55×)", value: "1b" }, { label: "3B (3.16×)", value: "3b" }, { label: "8B (2.63×)", value: "8b" }]} onValueChange={(v) => onChange("speculativeDraft", v)} hint="Batch-1 gain on 70B fp8/H200; shrinks when compute-saturated. Overstates at large batch. The value on is treated as 1B." />
        {numField("hostedLatencyMs", "Hosted latency", "ms", 0, 60000, 800, "Placeholder - set from your provider's TTFT table (not yet sourced).")}
        {numField("inputPricePer1M", "Input price", "$/1M", 0, 1000, 0, "0 = unpriced.")}
        {numField("outputPricePer1M", "Output price", "$/1M", 0, 1000, 0, "0 = unpriced.")}
        {numField("gpuHourUsd", "GPU hour", "$", 0, 100, 0, "0 = unpriced. Snapshots live in learning, not as defaults.")}
        {numField("promptFetchMs", "Prompt fetch", "ms", 0, 5000, 39, "Measured Langfuse uncached fetch mean 39 ms / p99 69 ms.")}
        {numField("promptCacheTtlSec", "Prompt cache TTL", "s", 0, 3600, 60, "Langfuse vendor-stated default 60 s.")}
        <TextField label="Prompt version" value={str("promptVersion", "@latest")} onChange={(e) => onChange("promptVersion", e.currentTarget.value)} hint="Changing it empties the prompt cache, so the next calls pay the prompt fetch." />
        {numField("prefixCacheHitPct", "Prefix cache hit", "%", 0, 100, 0, "Prefill term × (1 − hit). Provider-named list mechanics.")}
        {numField("cacheReadMultiplier", "Cache read ×", undefined, 0, 2, 0.1, "Anthropic list: cached read 0.1×.")}
        {numField("cacheWriteMultiplier", "Cache write ×", undefined, 0, 3, 1.25, "Anthropic list: 5-min write 1.25×.")}
        {numField("minCacheableTokens", "Min cacheable", "tok", 0, 100000, 0, "Provider minimum, unmeasured here.")}
        <SelectField label="Scheduler" value={str("stepScheduler", "steps")} options={[{ label: "Steps", value: "steps" }, { label: "Formula", value: "formula" }]} onValueChange={(v) => onChange("stepScheduler", v)} hint="Steps wake each decode step. Formula is the Phase A duration." />
        {numField("chunkedPrefillTokens", "Prefill chunk", "tok", 0, 200000, 0, "0 = whole prompt in one step. Chunked-prefill gains are unmeasured.")}
        {numField("fanoutCount", "Fan-out copies", undefined, 0, 32, 0, "0 = no detached copies. Parent result stays independent of the copies.")}
        <SelectField label="Self-RAG" value={boolOf("selfRag") === true ? "on" : "off"} options={[{ label: "Off", value: "off" }, { label: "On", value: "on" }]} onValueChange={(v) => onChange("selfRag", v === "on")} hint="Adds a branch surcharge only. Threshold 0.2 and top-k 5 are Self-RAG config labels, not measured gains." />
        {numField("selfRagMs", "Self-RAG branch", "ms", 0, 5000, 25, "Unmeasured surcharge for the retrieve-or-not branch.")}
        {numField("selfRagThreshold", "Retrieve threshold", undefined, 0, 1, 0.2, "Self-RAG measured config value, not a result.")}
        {numField("selfRagTopK", "Self-RAG top K", undefined, 1, 50, 5, "Self-RAG measured config value.")}
        <SelectField label="Phase" value={str("phase", "colocated")} options={[{ label: "Colocated", value: "colocated" }, { label: "Prefill", value: "prefill" }, { label: "Decode", value: "decode" }]} onValueChange={(v) => onChange("phase", v)} hint="Decode adds KV transfer. Mirror card and prompt tokens on both nodes." />
        <SelectField label="GPUs per replica" value={String(num("gpusPerReplica", 1))} options={[{ label: "1", value: "1" }, { label: "2", value: "2" }, { label: "4", value: "4" }, { label: "8", value: "8" }]} onValueChange={(v) => onChange("gpusPerReplica", Number(v))} hint="Fit is weight bytes versus 80 GiB × GPUs. Tensor parallel splits KV per rank." />
        {numField("interconnectGBs", "Interconnect", "GB/s", 1, 1000, 100, "Assumption. 8B 4k KV ≈ 5.4 ms at 100 GB/s.")}
        {numField("imageCount", "Images", undefined, 0, 20, 0, "Visual tokens use a 28 px patch grid, long edge capped at 1568, tokens capped at 4784.")}
        {numField("imageWidthPx", "Image width", "px", 1, 8000, 1000)}
        {numField("imageHeightPx", "Image height", "px", 1, 8000, 1000)}
        {numField("audioSecPerReq", "Audio", "s", 0, 3600, 0, "STT list $0.003–0.006/min batch, $0.017 live. Real-time factor unmeasured.")}
        {numField("sttMsPerSec", "STT time", "ms/s", 0, 1000, 0, "Unmeasured slider.")}
        {numField("sttUsdPerMin", "STT price", "$/min", 0, 1, 0, "Measured list. 0 = unpriced.")}
        {numField("charsPerReq", "Speech chars", undefined, 0, 100000, 0, "TTS list $15/$30 per 1M chars. Speaking rate unmeasured.")}
        {numField("ttsMsPerChar", "TTS time", "ms/char", 0, 10, 0, "Unmeasured slider.")}
        {numField("rolloutsPerPrompt", "Rollouts per prompt", "G", 1, 16, 1, "GRPO group size. One prompt fans out G completions.")}
        <SelectField label="Output tail" value={str("outputTokenTail", "normal")} options={[{ label: "Normal", value: "normal" }, { label: "Heavy CoT", value: "heavy" }]} onValueChange={(v) => onChange("outputTokenTail", v)} hint="Heavy draws a log-normal length tail, sigma 1.15 (assumption), clipped at 8192 tokens." />
        {numField("maxStalenessSteps", "Max staleness", "steps", 0, 64, 4, "Warn when the loaded policy lags the trainer by more than this.")}
        {numField("ttsUsdPer1MChars", "TTS price", "$/1M", 0, 100, 0, "Measured list. 0 = unpriced.")}
        <SelectField label="Pricing" value={str("pricingMode", "interactive")} options={[{ label: "Interactive", value: "interactive" }, { label: "Batch ×0.5", value: "batch" }]} onValueChange={(v) => onChange("pricingMode", v)} hint="Batch multiplies cost counters ×0.5 (OpenAI + Anthropic docs)." />
        {numField("deadlineHours", "Batch deadline", "h", 1, 72, 24, "Measured 24 h expiry.")}
        <SelectField label="Stream output" value={boolOf("streamOutput") === true ? "on" : "off"} options={[{ label: "Off", value: "off" }, { label: "On", value: "on" }]} onValueChange={(v) => onChange("streamOutput", v === "on")} hint="On: card primary becomes TTFT. Overhead 0, unmeasured." />
        <SelectField label="Enforce schema" value={boolOf("enforceSchema") === true ? "on" : "off"} options={[{ label: "Off", value: "off" }, { label: "On", value: "on" }]} onValueChange={(v) => onChange("enforceSchema", v === "on")} hint="Zero duration delta - compile latency unmeasured. Citations + schema can 400 at Anthropic." />
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "redactor") {
    return (
      <div className="inspector-fields">
        {numField("entitiesPerRequest", "Entities per request", undefined, 0, 50, 2, "Assumption - set from your corpus density.")}
        {numField("detectionRecallPct", "Detection recall", "%", 0, 100, 90, "Assumption - no published Presidio recall. Leak share = 1 − recall^entities (each entity detected independently).")}
        {numField("overRedactPct", "Over-redact", "%", 0, 100, 5, "Assumption - benign tokens masked by mistake.")}
        {numField("tokensApprox", "Tokens", undefined, 0, 100000, 500, "Tokens the redactor scans per request.")}
        {numField("msPerToken", "Time per token", "ms", 0, 10, 0.01, "Unmeasured - set from your redactor.")}
        <SelectField label="Vault" value={boolOf("vaultEnabled") === true || str("vaultEnabled", "off") === "on" ? "on" : "off"} options={[{ label: "Off (mask)", value: "off" }, { label: "On (pseudonym)", value: "on" }]} onValueChange={(v) => onChange("vaultEnabled", v)} hint="On stores a reversible token; off masks. Learning only - no latency change." />
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "guardrail") {
    return (
      <div className="inspector-fields">
        {numField("attackSharePct", "Attack share", "%", 0, 100, 1, "Assumption - your traffic's abuse share.")}
        {numField("detectionPct", "Detection", "%", 0, 100, 95, "Assumption - set from your screen.")}
        {numField("falsePositivePct", "False positives", "%", 0, 100, 4, "Llama Guard 3 EN-response FPR 4.0% measured; search 17.4% / code 12.5%.")}
        {numField("serviceMs", "Screen time", "ms", 0, 5000, 0, "Unmeasured - no sourced guardrail latency; set from your provider.")}
      </div>
    );
  }
  if (kind === "evals") {
    return (
      <div className="inspector-fields">
        {numField("sampleRatePct", "Sample rate", "%", 0, 100, 10)}
        {numField("tokensPerEval", "Tokens per eval", undefined, 0, 100000, 1000, "Assumption - judge prompt plus answer.")}
        {numField("judgeMsPerEval", "Judge time", "ms", 0, 60000, 0, "Unmeasured - set from your judge.")}
        {numField("judgePricePer1M", "Judge price", "$/1M tok", 0, 1000, 8, "Pinecone eval list: $8 in / $15 out - blended knob.")}
        <SelectField label="Mode" value={str("evalMode", "inline")} options={[{ label: "Inline", value: "inline" }, { label: "Deferred", value: "deferred" }]} onValueChange={(v) => onChange("evalMode", v)} hint="Deferred samples nothing inline. Judge cost: traces × sample × $/eval. 100k × 1% × $0.05 = $50/day." />
        {numField("driftScore", "Drift score", undefined, 0, 1, 0, "Display only. Evidently library defaults: KS p<0.05, Wasserstein/JS ≥0.1, drift when ≥50% columns drift.")}
        {capacityFields(false)}
        {queueField()}
      </div>
    );
  }
  if (kind === "observability") {
    return (
      <div className="inspector-fields">
        {numField("sampleRatePct", "Sample rate", "%", 0, 100, 100, "Share of requests that book a trace.")}
        {numField("overheadMs", "Trace overhead", "ms", 0, 10000, 0, "Unmeasured - set from your trace pipeline. LiteLLM logging-callback overhead was ≈0 on a mock backend.")}
        {capacityFields(false)}
        {queueField()}
      </div>
    );
  }
  if (kind === "apigateway") {
    return (
      <div className="inspector-fields">
        <NumberField label="Allowed rate" suffix="rps" value={num("rateLimitRps", unlimitedRate ? 0 : fb("rateLimitRps", 300))} min={0} max={1000000} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("rateLimitRps", Math.max(0, Math.round(v))); }} hint="The gateway's own token bucket, in front of every route. 0 = no limit." />
        <NumberField label="Burst allowance" value={num("burst", unlimitedRate ? 0 : fb("burst", 300))} min={0} max={100000} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("burst", Math.max(0, Math.round(v))); }} hint="0 = one second of the allowed rate." />
        {numField("authFailRatePct", "Bad auth", "%", 0, 100, Math.round(fb("authFailRate", 0) * 100), "Share of requests rejected for failed authentication.")}
        {numField("budgetUsdPerWindow", "Spend cap", "$", 0, 1e9, fb("budgetUsdPerWindow", 0), "0 = off. Inert when request cost is 0.")}
        {numField("budgetWindowSec", "Budget window", "s", 1, 86400, fb("budgetWindowSec", 3600))}
        {numField("flushIntervalSec", "Flush interval", "s", 1, 3600, fb("flushIntervalSec", 60), "LiteLLM vendor-stated 60 s. Overshoot ≈ rps × flush × $/request.")}
        {numField("requestCostUsd", "Cost per request", "$", 0, 100, fb("requestCostUsd", 0), "0 = unpriced. Deducted once per request.")}
        {numField("abuseBlockAbovePct", "Block above", "score", 0, 100, fb("abuseBlockAbovePct", 90), "reCAPTCHA-shaped bands; score roll is uniform (unmeasured).")}
        {numField("abuseChallengeAbovePct", "Challenge above", "score", 0, 100, fb("abuseChallengeAbovePct", 50), "reCAPTCHA default threshold 0.5 vendor-stated.")}
        {numField("challengeMs", "Challenge delay", "ms", 0, 10000, fb("challengeMs", 0), "Unmeasured.")}
        {capacityFields(false)}
        {queueField()}
      </div>
    );
  }
  if (kind === "batch") {
    return (
      <div className="inspector-fields">
        {numField("maxBatchSize", "Max batch size", "reqs", 1, 512, 16, "Maximum requests grouped per GPU batch.")}
        {numField("maxWaitMs", "Max wait", "ms", 0, 5000, 50, "Flush timer cap before releasing a partial batch.")}
        {numField("minBatchSize", "Min batch size", "reqs", 1, 512, 1, "Display only - no engine effect. Batches leave at max size or max wait.")}
        {numField("formMs", "Form overhead", "ms", 0, 1000, 1, "Assumption - scheduler batch-formation overhead.")}
        {queueField()}
      </div>
    );
  }
  if (kind === "kvcache") {
    return (
      <div className="inspector-fields">
        <SelectField label="Model" value={str("modelCard", "llama31-8b")} options={[{ label: "Llama 3.1 8B", value: "llama31-8b" }, { label: "Llama 3.1 70B", value: "llama31-70b" }, { label: "Llama 2 7B", value: "llama2-7b" }]} onValueChange={(v) => onChange("modelCard", v)} hint="Sets KV bytes per token, so how many blocks fit the pool." />
        {numField("poolGiB", "KV pool", "GiB", 1, 640, 60, "Total GPU memory allocated to paged KV blocks.")}
        {numField("blockTokens", "Block size", "tok", 1, 256, 16, "Tokens per paged KV block (vLLM default 16).")}
        {numField("promptTokens", "Prompt tokens", undefined, 0, 200000, 1000, "A prompt compressor upstream overrides this per request.")}
        {numField("outputTokens", "Output tokens", undefined, 0, 200000, 500)}
        <SelectField label="Eviction policy" value={str("evictionPolicy", "lru")} options={[{ label: "LRU", value: "lru" }, { label: "FIFO", value: "fifo" }]} onValueChange={(v) => onChange("evictionPolicy", v)} hint="Display only - eviction count is the same either way." />
        {numField("prefixResidencyTtlSec", "Prefix TTL", "s", 0, 86400, 300, "Prefix cache residency before expiry.")}
        {numField("maxBlocks", "Max blocks", undefined, 0, 1000000, 0, "0 = derived from poolGiB and blockTokens.")}
      </div>
    );
  }
  if (kind === "specdecode") {
    return (
      <div className="inspector-fields">
        {numField("draftTokensPerStep", "Draft tokens/step", "tok", 1, 16, 4, "Tokens proposed by the draft model per verify step.")}
        {numField("acceptanceRatePct", "Acceptance rate", "%", 0, 100, 75, "Chance each draft token is accepted. Drafting stops at the first rejection, so fewer drafts are kept on average.")}
        {numField("draftLatencyMs", "Draft latency", "ms", 0, 1000, 5, "Assumption - one draft pass, run once per draft token.")}
        {numField("targetLatencyMs", "Target verify", "ms", 0, 1000, 20, "Assumption - target model verification pass.")}
        {numField("rollbackCostMs", "Rollback cost", "ms", 0, 1000, 2, "Assumption - KV rollback overhead on rejection.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "compress") {
    return (
      <div className="inspector-fields">
        {numField("promptTokens", "Prompt tokens", undefined, 0, 200000, 1000, "Prompt size arriving here. Downstream inference sees the compressed size.")}
        {numField("compressionRatio", "Keep ratio", undefined, 0.05, 1, 0.5, "Fraction of prompt tokens retained after compression.")}
        {numField("compressMsPerTok", "Compress time", "ms/tok", 0, 10, 0.005, "Assumption - compressor cost per input token.")}
        {numField("minPromptTokens", "Min prompt", "tok", 0, 100000, 64, "Floor below which prompts are not compressed.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "modelrouter") {
    return (
      <div className="inspector-fields">
        {numField("easyThresholdPct", "Easy share", "%", 0, 100, 60, "Assumption - share of requests classed easy (difficulty roll only).")}
        <SelectField label="Route by" value={str("routeBy", "difficultyRoll")} options={[{ label: "Weight", value: "weight" }, { label: "Difficulty roll", value: "difficultyRoll" }]} onValueChange={(v) => onChange("routeBy", v)} hint="Weight follows edge weights. Difficulty roll sends easy requests to the first wired model and hard ones to the last. Each model sets its own latency." />
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "env") {
    return (
      <div className="inspector-fields">
        {numField("stepMs", "Step time", "ms", 0, 10000, 5, "Assumption - simulator time per environment step.")}
        {numField("maxEpisodeSteps", "Max episode steps", undefined, 1, 100000, 500, "Episode horizon before reset. A curriculum upstream shortens it to this × difficulty.")}
        <SelectField label="Reset policy" value={str("resetPolicy", "auto")} options={[{ label: "Auto", value: "auto" }, { label: "Reject", value: "reject" }]} onValueChange={(v) => onChange("resetPolicy", v)} />
        <SelectField label="Sparse reward" value={str("rewardSparse", "off")} options={[{ label: "Off (dense)", value: "off" }, { label: "On (terminal)", value: "on" }]} onValueChange={(v) => onChange("rewardSparse", v)} />
        {numField("rewardMean", "Reward mean", undefined, -100, 100, 1)}
        {numField("rewardStd", "Reward std", undefined, 0, 100, 0.5)}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "agent") {
    return (
      <div className="inspector-fields">
        {numField("policyMs", "Policy time", "ms", 0, 10000, 5, "Assumption - forward pass to pick an action.")}
        {numField("explorationPct", "Exploration", "%", 0, 100, 10, "Epsilon-greedy exploration share.")}
        <SelectField label="Action space" value={str("actionSpace", "discrete")} options={[{ label: "Discrete", value: "discrete" }, { label: "Continuous", value: "continuous" }]} onValueChange={(v) => onChange("actionSpace", v)} hint="Display only - policy time does not depend on it." />
        {numField("actionsN", "Actions", undefined, 1, 1000, 6, "Display only - policy time does not depend on it.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "rewardmodel") {
    return (
      <div className="inspector-fields">
        {numField("scoreMs", "Score time", "ms", 0, 10000, 2, "Assumption - reward model scoring latency.")}
        <SelectField label="Pairwise mode" value={str("pairMode", "off")} options={[{ label: "Off (scalar)", value: "off" }, { label: "On (pairwise)", value: "on" }]} onValueChange={(v) => onChange("pairMode", v)} />
        {numField("rewardBias", "Reward bias", undefined, -10, 10, 0, "Systematic additive bias in reward scores.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "replay") {
    return (
      <div className="inspector-fields">
        {numField("sampleBatchSize", "Sample batch", "items", 1, 4096, 32, "Transitions sampled per minibatch.")}
        {numField("sampleMs", "Sample time", "ms", 0, 1000, 1, "Assumption - sampling overhead per minibatch.")}
        {numField("queueLimit", "Buffer capacity", "items", 1, 1000000, fb("queueLimit", 100000), "When full, the oldest transition is overwritten. Sampling never removes any.")}
      </div>
    );
  }
  if (kind === "rltrainer") {
    return (
      <div className="inspector-fields">
        {numField("gpuSlots", "GPU slots", undefined, 1, 64, 2, "Concurrent training slots.")}
        {numField("batchSize", "Batch size", "samples", 1, 4096, 32)}
        {numField("tokensPerSample", "Tokens/sample", "tok", 1, 100000, 512)}
        {numField("epochsPerBatch", "Epochs/batch", undefined, 1, 32, 4, "PPO update epochs per minibatch.")}
        {numField("tokPerSecPerGpu", "Throughput", "tok/s/GPU", 1, 1000000, 20000, "Step time = batch × tokens × epochs / (tok/s × slots) × 1000.")}
        {numField("pricePer1M", "Train price", "$/1M", 0, 1000, 0, "0 = unpriced.")}
        {numField("checkpointEveryFrac", "Checkpoint every", "frac", 0.05, 1, 0.25)}
        <SelectField label="Algorithm" value={str("algorithm", "grpo")} options={[{ label: "GRPO", value: "grpo" }, { label: "PPO", value: "ppo" }, { label: "DPO", value: "dpo" }]} onValueChange={(v) => onChange("algorithm", v)} hint="Assumption: PPO step ×1.25, DPO ×0.8, GRPO ×1, before the KL term." />
        <SelectField label="Reference KL" value={boolOf("refModelKl") === false ? "off" : "on"} options={[{ label: "On", value: "on" }, { label: "Off", value: "off" }]} onValueChange={(v) => onChange("refModelKl", v === "on")} hint="Assumption: reference-policy forward and KL add 30% of the base step." />
        <SelectField label="GPU mode" value={str("gpuMode", "disaggregated")} options={[{ label: "Disaggregated", value: "disaggregated" }, { label: "Colocated", value: "colocated" }]} onValueChange={(v) => onChange("gpuMode", v)} hint="Colocated pauses rollouts for the step. Disaggregated syncs weights over a weight-sync edge." />
        <SelectField label="Sync mode" value={str("syncMode", "blocking")} options={[{ label: "Blocking", value: "blocking" }, { label: "Async", value: "async" }]} onValueChange={(v) => onChange("syncMode", v)} hint="Blocking pauses rollout admission for the sync. Async keeps sampling a stale policy." />
        {numField("syncPauseMs", "Sync pause", "ms", 0, 10000, 500, "Assumption: NCCL broadcast or vLLM wake-sleep reload, typically 200–2000 ms.")}
        {numField("syncEverySteps", "Sync every", "steps", 1, 1000, 1)}
        {numField("maxStalenessSteps", "Max staleness", "steps", 0, 64, 4, "Warn when async rollouts lag the trainer by more than this.")}
      </div>
    );
  }
  if (kind === "sandbox") {
    return (
      <div className="inspector-fields">
        {numField("replicas", "Containers", undefined, 1, 512, 8, "Containers or microVMs in the pool.")}
        {numField("coldStartMs", "Cold start", "ms", 0, 10000, 150, "Paid when the pool has been idle.")}
        {numField("execMeanMs", "Mean execution", "ms", 1, 60000, 800, "Mean test runtime. The tail is log-normal, sigma 0.7 (assumption).")}
        {numField("timeoutMs", "Timeout", "ms", 1, 120000, 10000)}
        {numField("timeoutRatePct", "Timeout rate", "%", 0, 100, 2)}
        {numField("oomRatePct", "OOM rate", "%", 0, 100, 0.5)}
        {numField("testFailPct", "Test fail share", "%", 0, 100, 30, "Assumption. A failed test is a verdict, not a sandbox failure.")}
        {queueField()}
      </div>
    );
  }
  if (kind === "menv") {
    return (
      <div className="inspector-fields">
        {numField("nAgents", "Agents", undefined, 1, 64, 2, "Agents sharing the environment.")}
        {numField("stepMs", "Step time", "ms", 0, 10000, 5, "Assumption - environment step latency.")}
        {numField("maxEpisodeSteps", "Max episode steps", undefined, 1, 100000, 500)}
        <SelectField label="Reward mode" value={str("rewardMode", "shared")} options={[{ label: "Shared", value: "shared" }, { label: "Competitive", value: "competitive" }, { label: "Independent", value: "independent" }]} onValueChange={(v) => onChange("rewardMode", v)} />
        <SelectField label="Step order" value={str("stepOrder", "simultaneous")} options={[{ label: "Simultaneous", value: "simultaneous" }, { label: "Round-robin", value: "roundRobin" }]} onValueChange={(v) => onChange("stepOrder", v)} />
        <SelectField label="Reset policy" value={str("resetPolicy", "auto")} options={[{ label: "Auto", value: "auto" }, { label: "Reject", value: "reject" }]} onValueChange={(v) => onChange("resetPolicy", v)} hint="What happens to a step after its episode is done." />
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "venv") {
    return (
      <div className="inspector-fields">
        {numField("nEnvs", "Parallel envs", undefined, 1, 256, 8, "Independent environment copies stepped together.")}
        {numField("stepMs", "Step time", "ms", 0, 10000, 5, "Assumption - step latency.")}
        {numField("maxEpisodeSteps", "Max episode steps", undefined, 1, 100000, 500)}
        <SelectField label="Batch step" value={str("batchStep", "on")} options={[{ label: "On (parallel)", value: "on" }, { label: "Off (single)", value: "off" }]} onValueChange={(v) => onChange("batchStep", v)} />
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "curriculum") {
    return (
      <div className="inspector-fields">
        {numField("startDifficultyPct", "Start difficulty", "%", 0, 100, 0)}
        {numField("endDifficultyPct", "End difficulty", "%", 0, 100, 100)}
        {numField("curriculumEpisodes", "Ramp episodes", undefined, 1, 1000000, 1000, "Finished episodes (reported by the environment downstream) to ramp from start to end. Difficulty sets the environment's episode length.")}
      </div>
    );
  }
  if (kind === "selfplay") {
    return (
      <div className="inspector-fields">
        {numField("matchMs", "Match time", "ms", 0, 60000, 200, "Assumption - simulated match duration.")}
        {numField("opponentPoolSize", "Opponent pool", undefined, 1, 100, 5, "Display only - every match is against a fixed opponent rated at start ELO.")}
        {numField("winReward", "Win reward", undefined, -10, 10, 1)}
        {numField("drawReward", "Draw reward", undefined, -10, 10, 0)}
        {numField("eloStart", "Start ELO", undefined, 100, 4000, 1500)}
        {numField("winProbPct", "Win probability", "%", 0, 100, 50, "Assumption - win rate against pool.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "rewardshaper") {
    return (
      <div className="inspector-fields">
        <SelectField label="Shaping mode" value={str("shapingMode", "potential")} options={[{ label: "Off", value: "off" }, { label: "Potential-based", value: "potential" }, { label: "Count-based", value: "countBased" }]} onValueChange={(v) => onChange("shapingMode", v)} />
        {numField("potentialScale", "Potential scale", undefined, 0, 100, 1, "Potential: multiplier on Φ(s') − Φ(s), Φ = share of the episode done. Count-based: bonus scale / √visits.")}
        {numField("stepPenalty", "Step penalty", undefined, 0, 10, 0.01, "Per-step cost to discourage stalling.")}
        {numField("sparseReward", "Sparse reward", undefined, -100, 100, 1, "Used only when no environment is upstream to supply the reward.")}
        {capacityFields(true)}
        {queueField()}
      </div>
    );
  }
  if (kind === "chunker") {
    return (
      <div className="inspector-fields">
        {numField("promptTokens", "Document size", "tok", 1, 10000000, 1000, "Tokens per incoming document.")}
        {numField("chunkSize", "Chunk size", "tok", 1, 100000, 512, "Max tokens per chunk.")}
        {numField("overlapPct", "Overlap", "%", 0, 100, 10, "Overlap between adjacent chunks.")}
        {numField("fanoutCount", "Fan-out copies", undefined, 1, 256, 32, "Max chunks emitted per doc.")}
      </div>
    );
  }
  if (kind === "decomposer") {
    return (
      <div className="inspector-fields">
        {numField("promptTokens", "Query size", "tok", 1, 100000, 300, "Sub-queries = min(max, ⌈size ÷ 100⌉). 300 tokens (three hops) is an assumption; at 100 tokens every query split into one.")}
        {numField("maxSubQueries", "Max sub-queries", undefined, 1, 20, 3, "Most sub-queries per query.")}
        {numField("decompositionLatencyMs", "Decomposition time", "ms", 0, 10000, 50, "Assumption - no sourced latency.")}
      </div>
    );
  }
  if (kind === "citation") {
    return (
      <div className="inspector-fields">
        {numField("verificationLatencyMs", "Verify time", "ms", 0, 10000, 100, "Assumption - no sourced latency.")}
        {numField("groundingThresholdPct", "Grounding threshold", "%", 0, 100, 70, "Min citation coverage to pass.")}
        <SelectField label="Strict mode" value={boolOf("strictMode") === true ? "on" : "off"} options={[{ label: "Off (flag only)", value: "off" }, { label: "On (reject ungrounded)", value: "on" }]} onValueChange={(v) => onChange("strictMode", v === "on")} />
      </div>
    );
  }
  if (kind === "intent") {
    return (
      <div className="inspector-fields">
        {numField("classificationLatencyMs", "Classify time", "ms", 0, 10000, 10, "Assumption - no sourced latency.")}
        {numField("retrievalSharePct", "Retrieval share", "%", 0, 100, 60, "Share needing retrieval.")}
        {numField("generalSharePct", "General share", "%", 0, 100, 30, "Share answerable without retrieval.")}
        {numField("calcSharePct", "Calc share", "%", 0, 100, 10, "Share needing calculation.")}
      </div>
    );
  }
  if (kind === "decay") {
    return (
      <div className="inspector-fields">
        {numField("ttlSec", "TTL", "s", 0, 86400, 3600, "Max chunk age before stale.")}
        {numField("decayRatePct", "Decay rate", "%/hr", 0, 100, 5, "Display only - no engine effect.")}
      </div>
    );
  }
  if (kind === "guard") {
    return (
      <div className="inspector-fields">
        {numField("contextLimit", "Context limit", "tok", 1, 200000, 4096, "Model context window.")}
        {numField("reserveForOutput", "Reserve for output", "tok", 0, 100000, 512, "Tokens reserved for generation.")}
        {numField("promptTokens", "Prompt", "tok", 0, 200000, 1000, "System prompt plus question.")}
        {numField("outputTokens", "Retrieved context", "tok", 0, 200000, 500, "Fits when context ≤ limit − reserve − prompt.")}
        <SelectField label="Truncate oldest" value={boolOf("truncateOldest") === false ? "off" : "on"} options={[{ label: "On (truncate)", value: "on" }, { label: "Off (reject)", value: "off" }]} onValueChange={(v) => onChange("truncateOldest", v === "on")} />
      </div>
    );
  }
  if (kind === "ragtrace") {
    return (
      <div className="inspector-fields">
        <SelectField label="Trace embedding" value={boolOf("traceEmbedding") === false ? "off" : "on"} options={[{ label: "On", value: "on" }, { label: "Off", value: "off" }]} onValueChange={(v) => onChange("traceEmbedding", v === "on")} />
        <SelectField label="Trace retrieve" value={boolOf("traceRetrieve") === false ? "off" : "on"} options={[{ label: "On", value: "on" }, { label: "Off", value: "off" }]} onValueChange={(v) => onChange("traceRetrieve", v === "on")} />
        <SelectField label="Trace rerank" value={boolOf("traceRerank") === false ? "off" : "on"} options={[{ label: "On", value: "on" }, { label: "Off", value: "off" }]} onValueChange={(v) => onChange("traceRerank", v === "on")} />
        <SelectField label="Trace generate" value={boolOf("traceGenerate") === false ? "off" : "on"} options={[{ label: "On", value: "on" }, { label: "Off", value: "off" }]} onValueChange={(v) => onChange("traceGenerate", v === "on")} />
        {numField("overheadMsPerStage", "Overhead per stage", "ms", 0, 1000, 1, "Assumption - no sourced overhead.")}
      </div>
    );
  }
  if (kind === "lb") {
    return <div className="inspector-fields">{capacityFields(false)}{queueField()}</div>;
  }
  if (kind === "autoscaler") {
    return (
      <div className="inspector-fields">
        {numField("targetUtilPct", "Target utilisation", "%", 1, 100, Math.round(fb("targetUtil", 0.7) * 100), "Adds instances above this, removes them below it.")}
        {numField("minCapacity", "Fewest instances", undefined, 1, 100, fb("minCapacity", 1))}
        {numField("maxCapacity", "Most instances", undefined, 1, 100, fb("maxCapacity", 12))}
        {numField("warmupMs", "Boot time", "ms", 0, 120000, fb("warmupMs", 4000), "Before a new instance serves traffic. Removing instances is immediate.")}
        {numField("cooldownMs", "Wait between decisions", "ms", 0, 120000, fb("cooldownMs", 3000), "Shorter than boot time makes the fleet hunt around the target.")}
        {numField("scaleStepSharePct", "Step size", "% of fleet", 1, 100, Math.round(fb("scaleStepPct", 0.5) * 100), "Each step moves at least one instance.")}
      </div>
    );
  }
  if (kind === "region") {
    return (
      <div className="inspector-fields">
        {numField("regions", "Regions", undefined, 1, 16, fb("regions", 2), "Its first outgoing wires are the regions, in the order they were wired.")}
        {numField("activeRegion", "Serving region", undefined, 0, 15, fb("activeRegion", 0), "0 is the first wire. Failover moves it on by itself.")}
        {numField("failoverMs", "Failover time", "ms", 0, 60000, fb("failoverMs", 5000), "Requests arriving during the switch fail.")}
      </div>
    );
  }
  if (kind === "shard") {
    return (
      <div className="inspector-fields">
        {numField("shardCount", "Shards", undefined, 1, 256, fb("shardCount", 4), "A request goes to shard key mod shards.")}
        {numField("shardCapacity", "Slots per shard", undefined, 1, 4096, fb("shardCapacity", 4), "A shard can only use its own slots, which is why one hot key melts one shard.")}
        {numField("hotKeyPct", "Hot key share", "%", 0, 100, Math.round(fb("hotKeyFraction", 0) * 100), "Traffic forced onto shard 0 whatever its key.")}
        {numField("serviceMs", "Work time", "ms", 0, 10000, fb("serviceMs", 25))}
        {numField("serviceCv", "Work variation", undefined, 0, 5, fb("serviceCv", 0.6), "0 is perfectly steady, 1 is very uneven.")}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "searchindex") {
    return (
      <div className="inspector-fields">
        {numField("readFractionPct", "Searches", "% of traffic", 0, 100, Math.round(fb("readFraction", 0.9) * 100), "The rest are writes, which pay the indexing time.")}
        {numField("serviceMs", "Search time", "ms", 0, 10000, fb("serviceMs", 8))}
        {numField("indexMs", "Indexing time per write", "ms", 0, 10000, fb("indexMs", 60), "On top of search time.")}
        {numField("indexLagMs", "Searchable after", "ms", 0, 60000, fb("indexLagMs", 1500), "A search inside this window sees the old index.")}
        {capacityFields(true)}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "timeseriesdb") {
    return (
      <div className="inspector-fields">
        {numField("rangeQueryFractionPct", "Range queries", "% of traffic", 0, 100, Math.round(fb("rangeQueryFraction", 0.05) * 100), "The rest are appends.")}
        {numField("serviceMs", "Append time", "ms", 0, 10000, fb("serviceMs", 1.5))}
        {numField("rangeQueryMs", "Range query time", "ms", 0, 60000, fb("rangeQueryMs", 120), "On top of append time.")}
        {capacityFields(true)}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "graphdb") {
    return (
      <div className="inspector-fields">
        {numField("traversalDepth", "Traversal depth", "hops", 1, 10, fb("traversalDepth", 2), "Each extra hop costs about 3× the one before.")}
        {numField("serviceMs", "One-hop time", "ms", 0, 10000, fb("serviceMs", 6))}
        {capacityFields(true)}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "coldstorage") {
    return (
      <div className="inspector-fields">
        {numField("capacity", "Concurrent restores", undefined, 1, 4096, fb("capacity", 24), "Restores beyond this are refused, not queued.")}
        {numField("serviceMs", "Restore time", "ms", 0, 600000, fb("serviceMs", 2800), "Callers need a timeout longer than this.")}
        {numField("serviceCv", "Work variation", undefined, 0, 5, fb("serviceCv", 0.3), "0 is perfectly steady, 1 is very uneven.")}
        {errorField()}
      </div>
    );
  }
  if (kind === "pubsub") {
    return (
      <div className="inspector-fields">
        {numField("serviceMs", "Publish ack time", "ms", 0, 500, fb("serviceMs", 0.5), "Every wire out of it is a subscriber that gets its own copy.")}
        {errorField()}
      </div>
    );
  }
  if (kind === "websocket") {
    return (
      <div className="inspector-fields">
        {numField("capacity", "Connections per instance", undefined, 1, 100000, fb("capacity", 400))}
        {numField("connectionSec", "Connection lifetime", "s", 0, 86400, fb("connectionMs", 30000) / 1000, "Open connections settle at new connections per second × this.")}
        {numField("messagesPerConnection", "Messages per connection", undefined, 1, 100000, 1, "Assumption: 1 = every request opens a connection. Higher values send the rest over open sessions, so only rps ÷ this opens connections.")}
        {numField("serviceMs", "Handshake / message time", "ms", 0, 5000, fb("serviceMs", 5))}
        {errorField()}
      </div>
    );
  }
  if (kind === "sidecar") {
    return (
      <div className="inspector-fields">
        {numField("serviceMs", "Proxy time", "ms", 0, 1000, fb("serviceMs", 2), "Added to every request.")}
        {numField("outlierAfter", "Eject after", "failures in a row", 1, 100, fb("outlierAfter", 5))}
        {numField("openSec", "Ejected for", "s", 0, 3600, fb("openMs", 3000) / 1000, "Calls fail fast while ejected.")}
        {capacityFields(false)}
        {queueField()}
        {timeoutFields()}
      </div>
    );
  }
  if (kind === "cron") {
    return (
      <div className="inspector-fields">
        {numField("intervalSec", "Runs every", "s", 1, 86400, fb("intervalMs", 20000) / 1000)}
        {numField("batchSize", "Requests per run", "per wire", 1, 100000, fb("batchSize", 50), "Sent all at once down every outgoing wire.")}
      </div>
    );
  }
  if (kind === "bulkhead") {
    const mode = str("bulkheadMode", "reject");
    return (
      <div className="inspector-fields">
        {numField("bulkheadMax", "Pool size", "calls at once", 1, 10000, fb("bulkheadMax", 8))}
        <SelectField label="When full" value={mode} options={[{ label: "Refuse at once", value: "reject" }, { label: "Wait for a slot", value: "wait" }]} onValueChange={(v) => onChange("bulkheadMode", v)} />
        {mode === "wait" ? (
          <>
            {numField("acquireQueueMax", "Most waiting", undefined, 0, 100000, fb("acquireQueueMax", 100), "Beyond this, new calls are refused.")}
            {numField("acquireTimeoutMs", "Longest wait", "ms", 0, 600000, fb("acquireTimeoutMs", 1000))}
          </>
        ) : null}
      </div>
    );
  }
  if (kind === "retryqueue") {
    return (
      <div className="inspector-fields">
        {numField("capacity", "Deliveries at once", undefined, 1, 4096, fb("capacity", 8))}
        {numField("serviceMs", "Dispatch time", "ms", 0, 1000, fb("serviceMs", 3))}
        {queueField()}
        {numField("timeoutMs", "Delivery deadline", "ms", 0, 600000, fb("timeoutMs", 1000), "Per attempt. 0 means no deadline.")}
        {numField("retries", "Redeliveries", "before dead letter", 0, 100, fb("retries", 2))}
      </div>
    );
  }
  if (kind === "transcoder") {
    return (
      <div className="inspector-fields">
        {numField("serviceMs", "Time per job", "ms", 0, 600000, fb("serviceMs", 1200))}
        {numField("renditions", "Renditions per job", "per wire", 1, 20, fb("renditions", 3), "Storage behind it sees this many writes per finished job.")}
        {capacityFields(true)}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "edgecompute") {
    return (
      <div className="inspector-fields">
        {numField("edgeSharePct", "Answered at the edge", "%", 0, 100, Math.round(fb("edgeShare", 0.3) * 100), "The rest pass through to the origin.")}
        {numField("cpuMsCap", "CPU budget", "ms", 0, 1000, fb("cpuMsCap", 2), "Runs past this are passed to the origin. 0 means no budget.")}
        {numField("serviceMs", "Work time", "ms", 0, 1000, fb("serviceMs", 1))}
        {capacityFields(true)}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "writebehind") {
    return (
      <div className="inspector-fields">
        {numField("capacity", "Dirty writes held", undefined, 1, 100000, fb("capacity", 256), "Every one of them is lost if this node crashes.")}
        {numField("flushDelayMs", "Flush after", "ms", 0, 60000, fb("flushDelayMs", 200), "0 flushes immediately.")}
        {numField("serviceMs", "Write ack time", "ms", 0, 1000, fb("serviceMs", 1))}
        {queueField()}
        {errorField()}
      </div>
    );
  }
  if (kind === "loadshedder") {
    return (
      <div className="inspector-fields">
        <NumberField label="Allowed rate" suffix="rps" value={num("rateLimitRps", unlimitedRate ? 0 : fb("rateLimitRps", 300))} min={0} max={1000000} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) onChange("rateLimitRps", Math.max(0, Math.round(v))); }} hint="0 = no limit: everything passes." />
        {numField("burst", "Burst allowance", undefined, 0, 100000, unlimitedRate ? 0 : fb("burst", 300), "0 = one second of the allowed rate.")}
        {numField("lowPrioritySharePct", "Low-priority traffic", "%", 0, 100, Math.round(fb("lowPriorityShare", 0.3) * 100), "Dropped first under load.")}
        {numField("priorityReservePct", "Reserved for high priority", "% of bucket", 0, 100, Math.round(fb("priorityReserve", 0.3) * 100))}
      </div>
    );
  }
  return <p className="inspector-copy">This component has no additional configuration options yet.</p>;
}


