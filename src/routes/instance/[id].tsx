import { unwrap } from "../../utils";
import { getModCompatWarning, getModDisplay, getModMcVersion } from "../../utils/modMeta";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { useNavigate, useParams, useSearchParams } from "@solidjs/router";
import {
  IconAdjustmentsFilled,
  IconAlertTriangleFilled,
  IconArchiveFilled,
  IconCheckFilled,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconCircleXFilled,
  IconPhotoFilled,
  IconPlayerPlayFilled,
  IconPuzzleFilled,
  IconTrashFilled,
} from "@tabler/icons-solidjs";
import { commands } from "../../bindings";
import type { InstalledMod, InstanceDetail, MicrosoftAccount } from "../../bindings";
import { listen } from "@tauri-apps/api/event";
import { isPressed, useButton } from "../../input/gamepad";
import { prefersReducedMotion } from "../../motion/spring";
import { showToast } from "../../components/Toast";
import { Spinner } from "../../components/Spinner";
import { InstanceIcon } from "../../components/InstanceIcon";
import { IconPicker } from "../../components/IconPicker";
import { XmbClockBar } from "../../components/XmbClockBar";
import { instanceAccent, setBackdropAccent } from "../../components/XmbBackdrop";
import { AuthExpiredModal } from "../../components/AuthExpiredModal";

interface LogLine {
  stream: "Stdout" | "Stderr";
  text: string;
  level: string;
}

interface ResolvedModMeta {
  iconUrl: string | null;
  description: string | null;
}

type SubRow =
  | { kind: "play"; id: string; title: string; subtitle: string }
  | { kind: "mods-or-loader"; id: string; title: string; subtitle: string; isVanilla: boolean }
  | { kind: "edit"; id: string; title: string; subtitle: string }
  | { kind: "icon"; id: string; title: string; subtitle: string }
  | { kind: "delete"; id: string; title: string; subtitle: string }
  | { kind: "mods-header"; id: string; title: string; subtitle: string }
  | { kind: "mod"; id: string; mod: InstalledMod };

type ModInlineAction = {
  id: "toggle" | "remove" | "dismiss";
  label: string;
};

function loaderLabel(d: InstanceDetail): string {
  const l = d.summary.loader;
  if (l === "Vanilla") return "Vanilla";
  if ("Fabric" in l && l.Fabric) return `Fabric ${l.Fabric.loader_version}`;
  if ("Quilt" in l && l.Quilt) return `Quilt ${l.Quilt.loader_version}`;
  if ("NeoForge" in l && l.NeoForge) return `NeoForge ${l.NeoForge.loader_version}`;
  return "?";
}

function extractLoaderKindAndVersion(loader: InstanceDetail["summary"]["loader"]): {
  kind: "vanilla" | "fabric" | "quilt" | "neoforge";
  version: string;
} {
  if (loader === "Vanilla") return { kind: "vanilla", version: "" };
  if (typeof loader === "object" && "NeoForge" in loader && loader.NeoForge) {
    return { kind: "neoforge", version: loader.NeoForge.loader_version };
  }
  if (typeof loader === "object" && "Quilt" in loader && loader.Quilt) {
    return { kind: "quilt", version: loader.Quilt.loader_version };
  }
  if (typeof loader === "object" && "Fabric" in loader && loader.Fabric) {
    return { kind: "fabric", version: loader.Fabric.loader_version };
  }
  return { kind: "vanilla", version: "" };
}

function buildLoaderPreview(
  loader: string,
  version: string,
): InstanceDetail["summary"]["loader"] {
  if (loader === "fabric") return { Fabric: { loader_version: version || "0.16.0" } };
  if (loader === "quilt") return { Quilt: { loader_version: version || "0.27.0" } };
  if (loader === "neoforge") return { NeoForge: { loader_version: version || "21.1.0" } };
  return "Vanilla";
}

function getModrinthProjectId(mod: InstalledMod): string | null {
  if (mod.mod_id && mod.mod_id.trim().length > 0) return mod.mod_id.trim();
  if (
    mod.source &&
    typeof mod.source === "object" &&
    "Modrinth" in mod.source &&
    mod.source.Modrinth?.project_id
  ) {
    return mod.source.Modrinth.project_id.trim() || null;
  }
  return null;
}

function isTypingTarget(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
}

function loadDismissedCompat(instanceId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`aikido:dismissed-compat:${instanceId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissedCompat(instanceId: string, set: Set<string>) {
  try {
    localStorage.setItem(`aikido:dismissed-compat:${instanceId}`, JSON.stringify([...set]));
  } catch {}
}

export default function InstanceDetailPage() {
  const params = useParams<{ id: string }>();
  const [searchParams] = useSearchParams<{ edit?: string }>();
  const navigate = useNavigate();

  const [detail, setDetail] = createSignal<InstanceDetail | null>(null);
  const [accounts, setAccounts] = createSignal<MicrosoftAccount[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [launching, setLaunching] = createSignal(false);
  const [showAuthExpired, setShowAuthExpired] = createSignal(false);
  const [progress, setProgress] = createSignal<{ phase: string; percent: number; message: string } | null>(null);
  const [logs, setLogs] = createSignal<LogLine[]>([]);
  const [showLogs, setShowLogs] = createSignal(true);
  let logContainerRef: HTMLDivElement | undefined;

  // Sub-level XMB navigation state
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [modActionIdx, setModActionIdx] = createSignal(0);
  const [modsExpanded, setModsExpanded] = createSignal(true);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [dismissedCompat, setDismissedCompat] = createSignal<Set<string>>(loadDismissedCompat(params.id));
  const [resolvedMeta, setResolvedMeta] = createSignal<Record<string, ResolvedModMeta>>({});

  // Right-pane panels
  const [editing, setEditing] = createSignal(false);
  const [showIconPicker, setShowIconPicker] = createSignal(false);
  const [editName, setEditName] = createSignal("");
  const [editVersion, setEditVersion] = createSignal("");
  const [editMemory, setEditMemory] = createSignal(4096);
  const [editLoader, setEditLoader] = createSignal("vanilla");
  const [editFabricVer, setEditFabricVer] = createSignal("0.16.0");
  const [editIcon, setEditIcon] = createSignal<string | null>(null);
  const [editPreLaunch, setEditPreLaunch] = createSignal("");
  const [showEditIconPicker, setShowEditIconPicker] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [mcVersions, setMcVersions] = createSignal<{ id: string; version_type: string }[]>([]);
  const [fabricVersions, setFabricVersions] = createSignal<{ version: string; stable: boolean }[]>([]);
  const [requiredJava, setRequiredJava] = createSignal<{ majorVersion: number; component: string } | null>(null);

  let handledEditParam = false;
  let disposed = false;
  const fetchedProjects = new Set<string>();
  const unlistens: Array<() => void> = [];
  let lastMouseX = -1;
  let lastMouseY = -1;

  const defaultAccount = createMemo(
    () => accounts().find((a) => a.is_default) ?? accounts()[0] ?? null,
  );

  const accent = createMemo(() => {
    const d = detail();
    return d ? instanceAccent(d.summary.id, d.summary.loader) : "#60a5fa";
  });

  const isRunning = createMemo(() => launching() && logs().length > 0);

  const rows = createMemo<SubRow[]>(() => {
    const d = detail();
    if (!d) return [];
    const isVanilla = d.summary.loader === "Vanilla";
    const list: SubRow[] = [
      {
        kind: "play",
        id: "action-play",
        title: isRunning() ? "Running" : launching() ? "Launching…" : "Play",
        subtitle: launching() ? "Minecraft is active" : `Launch ${d.summary.minecraft_version}`,
      },
      {
        kind: "mods-or-loader",
        id: "action-mods-or-loader",
        title: isVanilla ? "Add Mod Loader" : "Browse Mods",
        subtitle: isVanilla ? "Switch to Fabric to install mods" : "Search Modrinth & CurseForge",
        isVanilla,
      },
      {
        kind: "edit",
        id: "action-edit",
        title: "Edit Settings",
        subtitle: `${d.memory_mb} MB · ${loaderLabel(d)}`,
      },
      {
        kind: "icon",
        id: "action-icon",
        title: "Change Icon",
        subtitle: "Minecraft or Tabler glyph",
      },
      {
        kind: "delete",
        id: "action-delete",
        title: confirmDelete() ? "Confirm Delete?" : "Delete Instance",
        subtitle: confirmDelete()
          ? "Press A / Enter to delete · B / Esc to cancel"
          : "Remove instance and files",
      },
      {
        kind: "mods-header",
        id: "mods-header",
        title: `Mods (${d.summary.mod_count})`,
        subtitle: modsExpanded()
          ? d.mods.length > 0
            ? "Collapse mod list"
            : "No mods installed"
          : "Expand mod list",
      },
    ];

    if (modsExpanded()) {
      for (const mod of d.mods) {
        list.push({
          kind: "mod",
          id: `mod-${mod.filename}`,
          mod,
        });
      }
    }

    return list;
  });

  const activeRow = createMemo<SubRow | null>(() => {
    const list = rows();
    if (list.length === 0) return null;
    const idx = Math.max(0, Math.min(list.length - 1, activeIdx()));
    return list[idx];
  });

  const focusedMod = createMemo<InstalledMod | null>(() => {
    const row = activeRow();
    return row?.kind === "mod" ? row.mod : null;
  });

  const showModHero = createMemo(
    () =>
      !launching() &&
      !editing() &&
      !showIconPicker() &&
      logs().length === 0 &&
      focusedMod() !== null,
  );

  function getResolvedModMeta(mod: InstalledMod): ResolvedModMeta | null {
    const pid = getModrinthProjectId(mod);
    if (!pid) return null;
    return resolvedMeta()[pid] ?? null;
  }

  function getModIconUrl(mod: InstalledMod): string | null {
    return mod.icon_url || getResolvedModMeta(mod)?.iconUrl || null;
  }

  function getModActions(mod: InstalledMod): ModInlineAction[] {
    const d = detail();
    const actions: ModInlineAction[] = [
      { id: "toggle", label: mod.disabled ? "Enable" : "Disable" },
      { id: "remove", label: "Remove" },
    ];
    if (d) {
      const warn = getModCompatWarning(mod, d.summary.minecraft_version);
      if (warn && !dismissedCompat().has(mod.filename)) {
        actions.push({ id: "dismiss", label: "Dismiss" });
      }
    }
    return actions;
  }

  // Clamp activeIdx & modActionIdx safely when list or mod actions change
  createEffect(() => {
    const len = rows().length;
    if (len > 0 && activeIdx() >= len) {
      setActiveIdx(len - 1);
    }
  });

  createEffect(() => {
    const mod = focusedMod();
    if (!mod) {
      if (modActionIdx() !== 0) setModActionIdx(0);
      return;
    }
    const maxIdx = Math.max(0, getModActions(mod).length - 1);
    if (modActionIdx() > maxIdx) {
      setModActionIdx(maxIdx);
    }
  });

  function moveRow(next: number) {
    const len = rows().length;
    if (len === 0) return;
    const clamped = Math.max(0, Math.min(len - 1, next));
    if (clamped !== activeIdx()) {
      setActiveIdx(clamped);
      setConfirmDelete(false);
      setModActionIdx(0);
    }
  }

  function handleBack() {
    if (confirmDelete()) {
      setConfirmDelete(false);
      return;
    }
    if (editing()) {
      setEditing(false);
      return;
    }
    if (showIconPicker()) {
      setShowIconPicker(false);
      return;
    }
    navigate("/");
  }

  function executeModAction(mod: InstalledMod, action: ModInlineAction) {
    if (action.id === "toggle") {
      toggleMod(mod.filename);
    } else if (action.id === "remove") {
      deleteMod(mod.filename);
    } else if (action.id === "dismiss") {
      dismissCompatWarning(mod.filename);
    }
  }

  function activateRow(row: SubRow | null) {
    if (!row) return;
    const d = detail();
    if (!d) return;

    switch (row.kind) {
      case "play":
        launch();
        break;
      case "mods-or-loader":
        if (row.isVanilla) {
          if (launching()) {
            showToast("Stop Minecraft before editing settings", "info");
            return;
          }
          startEdit(d, "fabric");
        } else {
          navigate(`/mods?instance=${params.id}`);
        }
        break;
      case "edit":
        if (launching()) {
          showToast("Stop Minecraft before editing settings", "info");
          return;
        }
        startEdit(d);
        break;
      case "icon":
        if (launching()) {
          showToast("Stop Minecraft before changing icon", "info");
          return;
        }
        setEditing(false);
        setShowIconPicker(!showIconPicker());
        break;
      case "delete":
        if (!confirmDelete()) {
          setConfirmDelete(true);
        } else {
          deleteCurrentInstance();
        }
        break;
      case "mods-header":
        setModsExpanded(!modsExpanded());
        break;
      case "mod": {
        const actions = getModActions(row.mod);
        const action = actions[modActionIdx()] ?? actions[0];
        if (action) executeModAction(row.mod, action);
        break;
      }
    }
  }

  onCleanup(() => {
    disposed = true;
    for (const u of unlistens) u();
  });

  onMount(async () => {
    setDismissedCompat(loadDismissedCompat(params.id));

    let lastNav = 0;
    const navInterval = window.setInterval(() => {
      if (showAuthExpired() || isTypingTarget()) return;
      const now = Date.now();
      if (now - lastNav < 165) return;

      const up = isPressed("DPadUp") || isPressed("LStickUp");
      const down = isPressed("DPadDown") || isPressed("LStickDown");
      const left = isPressed("DPadLeft") || isPressed("LStickLeft");
      const right = isPressed("DPadRight") || isPressed("LStickRight");

      if (up) {
        moveRow(activeIdx() - 1);
        lastNav = now;
      } else if (down) {
        moveRow(activeIdx() + 1);
        lastNav = now;
      } else if (left || right) {
        const row = activeRow();
        if (row?.kind === "mod") {
          const maxIdx = Math.max(0, getModActions(row.mod).length - 1);
          setModActionIdx((i) =>
            left ? Math.max(0, i - 1) : Math.min(maxIdx, i + 1),
          );
          lastNav = now;
        }
      }
    }, 80);
    unlistens.push(() => clearInterval(navInterval));

    const onKeyDown = (e: KeyboardEvent) => {
      if (showAuthExpired()) return;
      if (e.repeat && (e.key === "Enter" || e.key === "Escape")) return;
      if (isTypingTarget()) {
        if (e.key === "Escape") {
          (document.activeElement as HTMLElement)?.blur();
        }
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        moveRow(activeIdx() - 1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moveRow(activeIdx() + 1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const row = activeRow();
        if (row?.kind === "mod") {
          e.preventDefault();
          const maxIdx = Math.max(0, getModActions(row.mod).length - 1);
          setModActionIdx((i) =>
            e.key === "ArrowLeft" ? Math.max(0, i - 1) : Math.min(maxIdx, i + 1),
          );
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        activateRow(activeRow());
      } else if (e.key === "Escape" || e.key === "Backspace") {
        e.preventDefault();
        handleBack();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    unlistens.push(() => window.removeEventListener("keydown", onKeyDown));

    try {
      setAccounts(await unwrap(commands.listAccounts()));
    } catch {}

    try {
      await refresh();
    } finally {
      setLoading(false);
    }

    const iid = params.id;
    const reg = async <T,>(ev: string, fn: (p: T) => void) => {
      const u = await listen<T>(ev, (e) => fn(e.payload));
      if (disposed) u();
      else unlistens.push(u);
    };

    await reg<string>(`launch:${iid}:started`, () =>
      setProgress({ phase: "preparing", percent: 0, message: "Preparing..." }),
    );
    await reg<LogLine>(`launch:${iid}:log`, (p) => {
      setLogs((prev) => [...prev.slice(-199), p]);
      requestAnimationFrame(() => {
        if (logContainerRef) {
          logContainerRef.scrollTop = logContainerRef.scrollHeight;
        }
      });
    });
    await reg<{ phase: string; percent: number; message: string }>(
      `launch:${iid}:progress`,
      (p) => setProgress(p),
    );
    await reg<number>(`launch:${iid}:exited`, () => {
      setLaunching(false);
      setProgress(null);
      refresh();
    });
    await reg<string>(`launch:${iid}:failed`, (msg) => {
      showToast(msg || "Launch failed", "error");
      setLaunching(false);
      setProgress(null);
    });
    await reg<string>(`launch:${iid}:auth-expired`, () => {
      setLaunching(false);
      setProgress(null);
      setShowLogs(false);
      setShowAuthExpired(true);
    });
  });

  useButton("A", () => {
    if (showAuthExpired() || isTypingTarget()) return;
    activateRow(activeRow());
  });

  useButton("B", () => {
    if (showAuthExpired() || isTypingTarget()) return;
    handleBack();
  });

  let wheelLock = 0;
  function onWheel(e: WheelEvent) {
    if (showAuthExpired()) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest(".xmb-scroll-panel")) return;
    const now = performance.now();
    if (now - wheelLock < 95) return;
    if (Math.abs(e.deltaY) > 10) {
      wheelLock = now;
      moveRow(activeIdx() + (e.deltaY > 0 ? 1 : -1));
    }
  }

  async function resolveMissingModMeta(mods: InstalledMod[]) {
    for (const mod of mods) {
      if (disposed) return;
      if (mod.icon_url && mod.description) continue;
      const pid = getModrinthProjectId(mod);
      if (!pid || fetchedProjects.has(pid)) continue;
      fetchedProjects.add(pid);
      try {
        const project = await unwrap(commands.getModProject(pid));
        if (disposed) return;
        setResolvedMeta((prev) => ({
          ...prev,
          [pid]: {
            iconUrl: project.icon_url ?? null,
            description: project.description ?? null,
          },
        }));
      } catch {}
    }
  }

  async function refresh() {
    try {
      const d = await unwrap(commands.getInstance(params.id));
      setDetail(d);
      setBackdropAccent(instanceAccent(d.summary.id, d.summary.loader));
      void resolveMissingModMeta(d.mods);
      try {
        setRequiredJava(await unwrap(commands.getJavaVersion(d.summary.minecraft_version)));
      } catch {}

      if (!handledEditParam && searchParams.edit === "loader") {
        handledEditParam = true;
        setActiveIdx(2);
        await startEdit(d, "fabric");
      }
    } catch {}
  }

  async function launch(allowOffline = false) {
    if (launching()) return;
    setLaunching(true);
    setEditing(false);
    setShowIconPicker(false);
    setLogs([]);
    setShowLogs(true);
    setProgress({ phase: "preparing", percent: 0, message: "Preparing..." });
    try {
      await unwrap(commands.launchInstance(params.id, allowOffline));
    } catch (e) {
      showToast(String(e), "error");
      setLaunching(false);
      setProgress(null);
    }
  }

  async function deleteCurrentInstance() {
    try {
      await unwrap(commands.deleteInstance(params.id));
      showToast("Instance deleted", "info");
      navigate("/");
    } catch (e) {
      showToast(String(e), "error");
    }
  }

  async function toggleMod(f: string) {
    try {
      await unwrap(commands.toggleMod(params.id, f));
      await refresh();
    } catch (e) {
      showToast(String(e), "error");
    }
  }

  async function deleteMod(f: string) {
    try {
      await unwrap(commands.deleteMod(params.id, f));
      await refresh();
    } catch (e) {
      showToast(String(e), "error");
    }
  }

  function dismissCompatWarning(filename: string) {
    const next = new Set(dismissedCompat());
    next.add(filename);
    setDismissedCompat(next);
    saveDismissedCompat(params.id, next);
    showToast("Compatibility warning dismissed", "info");
  }

  async function updateIcon(nextIcon: string) {
    try {
      await unwrap(
        commands.updateInstance(params.id, {
          name: null,
          minecraft_version: null,
          memory_mb: null,
          loader: null,
          fabric_loader_version: null,
          icon_path: nextIcon,
          pre_launch_command: null,
        }),
      );
      setShowIconPicker(false);
      showToast("Icon updated", "success");
      await refresh();
    } catch (e) {
      showToast(String(e), "error");
    }
  }

  async function loadLoaderVersions(
    mcVer: string,
    loaderKind: string,
    preferredVer?: string,
  ) {
    if (loaderKind === "vanilla") {
      setFabricVersions([]);
      setEditFabricVer("");
      return;
    }
    try {
      const req =
        loaderKind === "neoforge"
          ? commands.listNeoforgeLoaders(mcVer)
          : loaderKind === "quilt"
            ? commands.listQuiltLoaders(mcVer)
            : commands.listFabricLoaders(mcVer);
      let list = await unwrap(req);
      if (preferredVer && !list.some((v) => v.version === preferredVer)) {
        list = [{ version: preferredVer, stable: true }, ...list];
      }
      setFabricVersions(list);
      if (preferredVer && list.some((v) => v.version === preferredVer)) {
        setEditFabricVer(preferredVer);
      } else {
        const stable = list.find((v) => v.stable) ?? list[0];
        setEditFabricVer(stable?.version ?? preferredVer ?? "");
      }
    } catch {
      setFabricVersions([]);
    }
  }

  async function startEdit(
    d: InstanceDetail,
    overrideLoader?: "vanilla" | "fabric" | "quilt" | "neoforge",
  ) {
    if (launching()) {
      showToast("Stop Minecraft before editing settings", "info");
      return;
    }
    setShowIconPicker(false);
    setEditName(d.summary.name);
    setEditMemory(d.memory_mb);
    setEditIcon(d.summary.icon_path);
    setEditPreLaunch(d.pre_launch_command ?? "");
    setShowEditIconPicker(false);
    const current = extractLoaderKindAndVersion(d.summary.loader);
    const initialLoader = overrideLoader ?? current.kind;
    const preferredVer =
      initialLoader === current.kind ? current.version : undefined;
    setEditLoader(initialLoader);
    setEditFabricVer(preferredVer ?? "");
    setEditing(true);

    try {
      const raw = await unwrap(commands.listVersions());
      let list = raw.map((x) => ({ id: x.id, version_type: x.type }));
      if (!list.some((x) => x.id === d.summary.minecraft_version)) {
        list = [{ id: d.summary.minecraft_version, version_type: "current" }, ...list];
      }
      setMcVersions(list);
      setEditVersion(d.summary.minecraft_version);
    } catch {}

    await loadLoaderVersions(d.summary.minecraft_version, initialLoader, preferredVer);
  }

  async function saveEdit() {
    setSaving(true);
    try {
      await unwrap(
        commands.updateInstance(params.id, {
          name: editName(),
          minecraft_version: editVersion(),
          memory_mb: editMemory(),
          loader: editLoader(),
          fabric_loader_version: editLoader() !== "vanilla" ? editFabricVer() : null,
          icon_path: editIcon() ?? "",
          pre_launch_command: editPreLaunch().trim(),
        }),
      );
      setEditing(false);
      showToast("Changes saved", "success");
      await refresh();
    } catch (e) {
      showToast(String(e), "error");
    }
    setSaving(false);
  }

  function renderRowGlyph(row: SubRow, size: number) {
    const d = detail();
    switch (row.kind) {
      case "play":
        return <IconPlayerPlayFilled size={size} />;
      case "mods-or-loader":
        return <IconPuzzleFilled size={size} />;
      case "edit":
        return <IconAdjustmentsFilled size={size} />;
      case "icon":
        return d ? (
          <InstanceIcon
            iconPath={d.summary.icon_path}
            loader={d.summary.loader}
            size={size}
          />
        ) : (
          <IconPhotoFilled size={size} />
        );
      case "delete":
        return <IconTrashFilled size={size} />;
      case "mods-header":
        return modsExpanded() ? (
          <IconChevronDown size={size} />
        ) : (
          <IconChevronRight size={size} />
        );
      case "mod": {
        const iconUrl = getModIconUrl(row.mod);
        return iconUrl ? (
          <img
            src={iconUrl}
            alt=""
            class="rounded-md object-cover"
            style={{ width: `${size + 4}px`, height: `${size + 4}px` }}
          />
        ) : (
          <IconArchiveFilled size={size} />
        );
      }
    }
  }

  return (
    <div
      class="relative flex-1 overflow-hidden select-none"
      style={{ perspective: "1100px", "transform-style": "preserve-3d" }}
      onWheel={onWheel}
    >
      {/* Subtle dark scrim behind left rail so dim rows stay crisp over ribbon & stars */}
      <div
        class="pointer-events-none fixed top-0 bottom-0 left-0 z-[5] w-[540px]"
        style={{
          background:
            "linear-gradient(to right, rgba(6,8,12,0.58) 0%, rgba(6,8,12,0.34) 68%, rgba(6,8,12,0) 100%)",
        }}
        aria-hidden="true"
      />

      {/* Quiet mouse-parity breadcrumb aligned to rail left edge (x = 164px) */}
      <button
        type="button"
        onClick={() => navigate("/")}
        class="pressable fixed top-6 left-[164px] -ml-3 z-30 flex items-center gap-xs rounded-full px-3 py-1.5 text-sm font-medium text-white/70 hover:bg-white/10 hover:text-white"
        aria-label="Back to Library"
      >
        <IconChevronLeft size={17} />
        Library
      </button>

      {/* Shared PS3 top-right flush status bar */}
      <XmbClockBar account={defaultAccount()} />

      <Show
        when={!loading()}
        fallback={
          <div class="flex h-full items-center justify-center">
            <Spinner />
          </div>
        }
      >
        <Show
          when={detail()}
          fallback={
            <div class="flex h-full items-center justify-center">
              <p class="type-body text-foreground/70">Instance not found.</p>
            </div>
          }
        >
          {(d) => (
            <>
              {/* Fixed-Y vertical unboxed XMB list */}
              <div
                class="pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-[580px] overflow-hidden"
                style={{
                  "transform-style": "preserve-3d",
                  "mask-image":
                    "linear-gradient(to bottom, transparent 0%, black 12%, black 84%, transparent 98%)",
                  "-webkit-mask-image":
                    "linear-gradient(to bottom, transparent 0%, black 12%, black 84%, transparent 98%)",
                }}
              >
                <div
                  class="pointer-events-auto absolute top-[34%] left-[164px] w-[400px]"
                  style={{ height: "0", "transform-style": "preserve-3d" }}
                >
                  <For each={rows()}>
                    {(row, idx) => {
                      const isActive = () => activeIdx() === idx();
                      const diff = () => idx() - activeIdx();
                      const activeIsMod = () => activeRow()?.kind === "mod";
                      const offsetY = () => {
                        const delta = diff();
                        if (delta === 0) return 0;
                        const downGap = activeIsMod() ? 86 : 74;
                        if (delta > 0) return downGap + (delta - 1) * 60;
                        return -74 + (delta + 1) * 60;
                      };
                      const rotX = () =>
                        prefersReducedMotion() || isActive()
                          ? 0
                          : Math.max(-22, Math.min(22, diff() * -7));
                      const sc = () =>
                        prefersReducedMotion()
                          ? 1
                          : isActive()
                            ? 1
                            : Math.max(0.88, 1 - Math.abs(diff()) * 0.035);

                      const modInfo = () =>
                        row.kind === "mod" ? getModDisplay(row.mod) : null;
                      const compatWarn = () =>
                        row.kind === "mod" &&
                        !dismissedCompat().has(row.mod.filename)
                          ? getModCompatWarning(row.mod, d().summary.minecraft_version)
                          : null;
                      const compactMcVer = () =>
                        row.kind === "mod" ? getModMcVersion(row.mod) : null;
                      const isDisabledMod = () =>
                        row.kind === "mod" && row.mod.disabled;
                      const isDeleteConfirm = () =>
                        row.kind === "delete" && confirmDelete();

                      const contentOpacity = () => {
                        if (isDisabledMod()) {
                          return isActive() ? "0.82" : "0.4";
                        }
                        if (isActive()) return "1";
                        return String(Math.max(0.5, 0.78 - Math.abs(diff()) * 0.045));
                      };

                      const modActions = () =>
                        row.kind === "mod" ? getModActions(row.mod) : [];

                      return (
                        <div
                          role="button"
                          tabIndex={-1}
                          onMouseMove={(e) => {
                            if (
                              Math.abs(e.clientX - lastMouseX) > 2 ||
                              Math.abs(e.clientY - lastMouseY) > 2
                            ) {
                              lastMouseX = e.clientX;
                              lastMouseY = e.clientY;
                              moveRow(idx());
                            }
                          }}
                          onClick={() => {
                            if (isActive()) {
                              activateRow(row);
                            } else {
                              moveRow(idx());
                            }
                          }}
                          style={{
                            position: "absolute",
                            top: "0",
                            left: "0",
                            right: "0",
                            "min-height": isActive() ? "64px" : "50px",
                            "transform-origin": "88px center",
                            transform: `translate3d(0, ${offsetY()}px, 0) translateY(-50%) rotateX(${rotX()}deg) scale(${sc()})`,
                          }}
                          class="xmb-3d-item pressable flex items-center gap-md text-left cursor-pointer transition-[transform,opacity] duration-[190ms] ease-[var(--ease-out)]"
                        >
                          {/* Fixed 72px icon slot + luminous PS3 glass capsule on active row */}
                          <div
                            class="flex shrink-0 items-center justify-center transition-[transform,opacity,background-color,border-color,box-shadow] duration-[180ms] ease-[var(--ease-out)]"
                            style={
                              isActive()
                                ? {
                                    width: "72px",
                                    height: "56px",
                                    "border-radius": "18px",
                                    opacity: contentOpacity(),
                                    background: isDeleteConfirm()
                                      ? "radial-gradient(circle at 50% 20%, rgba(239,68,68,0.34), rgba(239,68,68,0.08) 70%)"
                                      : "radial-gradient(circle at 50% 20%, rgba(255,255,255,0.28), rgba(255,255,255,0.06) 70%)",
                                    border: isDeleteConfirm()
                                      ? "1px solid rgba(248,113,113,0.65)"
                                      : "1px solid rgba(255,255,255,0.5)",
                                    "box-shadow": isDeleteConfirm()
                                      ? "inset 0 1px 0 rgba(255,255,255,0.3), 0 8px 24px rgba(0,0,0,0.45), 0 0 22px rgba(239,68,68,0.35)"
                                      : `inset 0 1px 0 rgba(255,255,255,0.45), 0 8px 24px rgba(0,0,0,0.45), 0 0 22px ${accent()}44`,
                                    color: isDeleteConfirm() ? "#fca5a5" : "#ffffff",
                                  }
                                : {
                                    width: "72px",
                                    height: "46px",
                                    opacity: contentOpacity(),
                                    color:
                                      row.kind === "delete"
                                        ? "rgba(248, 113, 113, 0.85)"
                                        : "rgba(255, 255, 255, 0.88)",
                                  }
                            }
                          >
                            {renderRowGlyph(row, isActive() ? 26 : 22)}
                          </div>

                          <div class="min-w-0 flex-1">
                            <Show
                              when={row.kind === "mod" && row}
                              fallback={
                                <div style={{ opacity: contentOpacity() }}>
                                  <div class="flex items-center gap-sm">
                                    <p
                                      class={
                                        row.kind === "mods-header"
                                          ? isActive()
                                            ? "text-[18px] leading-tight font-bold uppercase tracking-wider text-white"
                                            : "text-[14px] leading-tight font-semibold uppercase tracking-wider text-white/80"
                                          : isActive()
                                            ? isDeleteConfirm()
                                              ? "text-[20px] leading-tight font-bold truncate text-red-300"
                                              : "text-[20px] leading-tight font-bold truncate text-white"
                                            : row.kind === "delete"
                                              ? "text-[16px] leading-tight font-medium truncate text-red-300/90"
                                              : "text-[16px] leading-tight font-medium truncate text-white/90"
                                      }
                                      style={
                                        isActive()
                                          ? {
                                              "text-shadow":
                                                "0 0 14px rgba(255,255,255,0.42), 0 2px 6px rgba(0,0,0,0.9)",
                                            }
                                          : { "text-shadow": "0 1px 6px rgba(0,0,0,0.9)" }
                                      }
                                    >
                                      {"title" in row ? row.title : ""}
                                    </p>
                                  </div>
                                  <Show when={isActive() && "subtitle" in row}>
                                    <p
                                      class="mt-0.5 text-xs truncate text-white/75"
                                      style={{ "text-shadow": "0 1px 6px rgba(0,0,0,0.9)" }}
                                    >
                                      {"subtitle" in row ? row.subtitle : ""}
                                    </p>
                                  </Show>
                                </div>
                              }
                            >
                              {(modRow) => {
                                const info = () => modInfo()!;
                                const warn = () => compatWarn();
                                const m = () =>
                                  modRow().kind === "mod" ? modRow().mod : null;
                                return (
                                  <Show when={m()}>
                                    {(mod) => (
                                      <>
                                        <div class="flex items-center gap-1.5 min-w-0">
                                          <p
                                            classList={{
                                              "shrink-0 max-w-[205px] truncate leading-tight": true,
                                              "text-[19px] font-bold text-white":
                                                isActive() && !mod().disabled,
                                              "text-[19px] font-bold text-white/60 line-through":
                                                isActive() && mod().disabled,
                                              "text-[16px] font-medium text-white/90":
                                                !isActive() && !mod().disabled,
                                              "text-[16px] font-medium text-white/65 line-through":
                                                !isActive() && mod().disabled,
                                            }}
                                            style={{
                                              opacity: contentOpacity(),
                                              ...(isActive()
                                                ? {
                                                    "text-shadow":
                                                      "0 0 14px rgba(255,255,255,0.38), 0 2px 6px rgba(0,0,0,0.9)",
                                                  }
                                                : {
                                                    "text-shadow":
                                                      "0 1px 6px rgba(0,0,0,0.9)",
                                                  }),
                                            }}
                                          >
                                            {info().name}
                                          </p>
                                          <Show when={info().version}>
                                            <span
                                              class="min-w-0 shrink truncate max-w-[92px] text-xs tabular-nums text-white/65"
                                              style={{ opacity: contentOpacity() }}
                                            >
                                              {info().version}
                                            </span>
                                          </Show>
                                          <Show when={mod().disabled}>
                                            <span class="shrink-0 rounded-full border border-white/25 bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-white/85">
                                              Disabled
                                            </span>
                                          </Show>
                                          <Show when={warn()}>
                                            {(w) => (
                                              <span
                                                class="shrink-0 flex items-center gap-0.5 rounded-full border border-amber-300/65 bg-amber-500/25 px-1.5 py-0.5 text-[11px] font-semibold text-amber-100 shadow-sm"
                                                style={{ opacity: "0.95" }}
                                                title={w()}
                                              >
                                                <IconAlertTriangleFilled size={11} />
                                                {isActive() ? w() : compactMcVer()}
                                              </span>
                                            )}
                                          </Show>
                                        </div>

                                        <Show when={isActive()}>
                                          <div class="mt-1.5 flex items-center gap-xs">
                                            <For each={modActions()}>
                                              {(act, aIdx) => (
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setModActionIdx(aIdx());
                                                    executeModAction(mod(), act);
                                                  }}
                                                  classList={{
                                                    "pressable rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors": true,
                                                    "bg-white/22 text-white ring-1 ring-white/75":
                                                      modActionIdx() === aIdx() &&
                                                      act.id !== "remove",
                                                    "bg-destructive/30 text-red-100 ring-1 ring-red-300/80":
                                                      modActionIdx() === aIdx() &&
                                                      act.id === "remove",
                                                    "bg-white/8 text-white/75 hover:bg-white/16 hover:text-white":
                                                      modActionIdx() !== aIdx() &&
                                                      act.id !== "remove",
                                                    "bg-white/8 text-red-300/85 hover:bg-destructive/20 hover:text-red-200":
                                                      modActionIdx() !== aIdx() &&
                                                      act.id === "remove",
                                                  }}
                                                >
                                                  {act.label}
                                                </button>
                                              )}
                                            </For>
                                          </div>
                                        </Show>
                                      </>
                                    )}
                                  </Show>
                                );
                              }}
                            </Show>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </div>

              {/* Right Focal Area anchored cleanly to the pinned focal Y */}
              <div class="xmb-3d-item focal-enter absolute top-[calc(34%-28px)] right-12 left-[596px] z-20 max-w-[600px] flex flex-col gap-lg">
                <Show
                  when={showModHero() && focusedMod()}
                  keyed
                  fallback={
                    <>
                      {/* Instance header */}
                      <div class="flex items-start gap-lg">
                        <div class="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/10 text-white shadow-lg">
                          <InstanceIcon
                            iconPath={d().summary.icon_path}
                            loader={d().summary.loader}
                            size={32}
                          />
                        </div>
                        <div class="min-w-0 flex-1">
                          <h1 class="text-[clamp(2rem,3.2vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.025em] text-foreground truncate">
                            {d().summary.name}
                          </h1>
                          <div class="mt-sm flex flex-wrap items-center gap-sm tabular-nums">
                            <span class="xmb-pill text-[13px]">
                              Minecraft {d().summary.minecraft_version}
                            </span>
                            <span class="xmb-pill text-[13px]">{loaderLabel(d())}</span>
                            <span class="xmb-pill text-[13px]">{d().memory_mb} MB</span>
                            {requiredJava() && (
                              <span class="xmb-pill text-[13px]">
                                Java {requiredJava()!.majorVersion}
                              </span>
                            )}
                            {d().summary.last_played != null && (
                              <span class="self-center ml-1 text-xs text-foreground/55">
                                Played{" "}
                                {new Date(
                                  d().summary.last_played! * 1000,
                                ).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Priority 1: Launching / Running */}
                      <Show when={launching()}>
                        <div class="flex flex-col gap-md">
                          <div class="flex items-center gap-sm">
                            <span class="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
                            <span class="type-body font-semibold text-white">
                              {isRunning()
                                ? "Minecraft is running"
                                : "Launching Minecraft…"}
                            </span>
                          </div>

                          <Show when={!isRunning() && progress()} keyed>
                            {(p) => (
                              <div class="xmb-glass flex flex-col gap-sm rounded-2xl px-lg py-md">
                                <div class="flex items-center justify-between type-caption text-foreground/85">
                                  <span class="capitalize font-medium">{p.phase}</span>
                                  <span class="tabular-nums font-semibold">
                                    {p.percent}%
                                  </span>
                                </div>
                                <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                                  <div
                                    class="h-full rounded-full transition-[width] duration-200 ease-out"
                                    style={{
                                      width: `${p.percent}%`,
                                      background: accent(),
                                      "box-shadow": `0 0 12px ${accent()}88`,
                                    }}
                                  />
                                </div>
                              </div>
                            )}
                          </Show>
                        </div>
                      </Show>

                      {/* Priority 2: Inline Edit Settings */}
                      <Show when={!launching() && editing()}>
                        <div class="xmb-glass animate-popover-in origin-top-left flex flex-col gap-md rounded-2xl p-lg">
                          <div class="flex items-center justify-between">
                            <h2 class="type-title text-foreground">Edit Settings</h2>
                            <button
                              type="button"
                              onClick={() => setEditing(false)}
                              class="pressable flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/10 hover:text-foreground"
                              aria-label="Close edit settings"
                            >
                              <IconCircleXFilled size={18} />
                            </button>
                          </div>

                          <div class="grid grid-cols-2 gap-md">
                            <div class="flex flex-col gap-xs">
                              <label class="type-caption text-foreground/65">Name</label>
                              <input
                                value={editName()}
                                onInput={(e) => setEditName(e.currentTarget.value)}
                                class="rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                              />
                            </div>
                            <div class="flex flex-col gap-xs">
                              <label class="type-caption text-foreground/65">Version</label>
                              <select
                                value={editVersion()}
                                onChange={(e) => {
                                  const nextVer = e.currentTarget.value;
                                  setEditVersion(nextVer);
                                  void loadLoaderVersions(nextVer, editLoader());
                                }}
                                class="rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                              >
                                <For each={mcVersions()}>
                                  {(v) => <option value={v.id}>{v.id}</option>}
                                </For>
                              </select>
                            </div>
                            <div class="flex flex-col gap-xs">
                              <label class="type-caption text-foreground/65">
                                Memory (MB)
                              </label>
                              <input
                                type="number"
                                value={editMemory()}
                                onInput={(e) =>
                                  setEditMemory(parseInt(e.currentTarget.value) || 2048)
                                }
                                class="tabular-nums rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                              />
                            </div>
                            <div class="flex flex-col gap-xs">
                              <label class="type-caption text-foreground/65">Loader</label>
                              <select
                                value={editLoader()}
                                onChange={(e) => {
                                  const nextLoader = e.currentTarget.value;
                                  setEditLoader(nextLoader);
                                  void loadLoaderVersions(editVersion(), nextLoader);
                                }}
                                class="rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                              >
                                <option value="vanilla">Vanilla</option>
                                <option value="fabric">Fabric</option>
                                <option value="neoforge">NeoForge</option>
                                <option value="quilt">Quilt</option>
                              </select>
                            </div>
                          </div>

                          <Show when={editLoader() !== "vanilla"}>
                            <div class="flex flex-col gap-xs">
                              <label class="type-caption text-foreground/65">
                                Loader Version
                              </label>
                              <select
                                value={editFabricVer()}
                                onChange={(e) => setEditFabricVer(e.currentTarget.value)}
                                class="rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                              >
                                <For each={fabricVersions()}>
                                  {(v) => (
                                    <option value={v.version}>
                                      {v.version}
                                      {v.stable ? "" : " (beta)"}
                                    </option>
                                  )}
                                </For>
                              </select>
                            </div>
                          </Show>

                          <div class="flex flex-col gap-xs">
                            <label class="type-caption text-foreground/65">
                              Pre-Launch Command
                            </label>
                            <input
                              value={editPreLaunch()}
                              onInput={(e) => setEditPreLaunch(e.currentTarget.value)}
                              placeholder="$INST_JAVA -jar packwiz-installer-bootstrap.jar ..."
                              class="rounded-xl border border-white/15 bg-black/35 px-md py-sm font-mono text-xs text-foreground placeholder:text-foreground/35"
                            />
                          </div>

                          <div class="flex items-center justify-between pt-xs">
                            <button
                              type="button"
                              onClick={() =>
                                setShowEditIconPicker(!showEditIconPicker())
                              }
                              class="pressable xmb-pill flex items-center gap-xs hover:bg-white/15"
                            >
                              <InstanceIcon
                                iconPath={editIcon()}
                                loader={buildLoaderPreview(editLoader(), editFabricVer())}
                                size={16}
                              />
                              Change Icon
                            </button>

                            <div class="flex items-center gap-sm">
                              <button
                                type="button"
                                onClick={saveEdit}
                                disabled={saving()}
                                class="pressable flex items-center gap-sm rounded-full bg-white px-xl py-sm type-body font-bold text-[#080a0f] hover:bg-white/90 disabled:opacity-50"
                              >
                                <IconCheckFilled size={16} />{" "}
                                {saving() ? "Saving…" : "Save"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditing(false)}
                                class="pressable rounded-full px-md py-sm type-body text-foreground/70 hover:bg-white/10"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>

                          <Show when={showEditIconPicker()}>
                            <IconPicker
                              value={editIcon()}
                              loader={buildLoaderPreview(editLoader(), editFabricVer())}
                              onSelect={(iconId) => {
                                setEditIcon(iconId || null);
                                setShowEditIconPicker(false);
                              }}
                              onClose={() => setShowEditIconPicker(false)}
                            />
                          </Show>
                        </div>
                      </Show>

                      {/* Priority 3: Inline Icon Picker */}
                      <Show when={!launching() && !editing() && showIconPicker()}>
                        <div class="animate-popover-in origin-top-left">
                          <IconPicker
                            value={d().summary.icon_path}
                            loader={d().summary.loader}
                            onSelect={updateIcon}
                            onClose={() => setShowIconPicker(false)}
                          />
                        </div>
                      </Show>

                      {/* Live/Exited Output Drawer (active while launching, or post-exit if no form open) */}
                      <Show
                        when={
                          logs().length > 0 &&
                          (launching() || (!editing() && !showIconPicker()))
                        }
                      >
                        <div class="flex flex-col gap-sm">
                          <button
                            type="button"
                            onClick={() => setShowLogs(!showLogs())}
                            class="pressable xmb-pill self-start gap-sm hover:bg-white/12"
                          >
                            <span
                              class="h-1.5 w-1.5 rounded-full"
                              style={{
                                background: isRunning() ? "#34d399" : accent(),
                              }}
                            />
                            <span class="tabular-nums">
                              {showLogs()
                                ? "Hide Output"
                                : `Output · ${logs().length} lines`}
                            </span>
                          </button>

                          <Show when={showLogs()}>
                            <div class="xmb-scroll-panel animate-popover-in flex max-h-56 flex-col overflow-hidden rounded-2xl border border-white/12 bg-black/60 backdrop-blur-xl shadow-2xl">
                              <div class="flex items-center justify-between border-b border-white/10 px-md py-xs type-caption text-foreground/60">
                                <span class="tabular-nums">
                                  Output · {logs().length} lines
                                </span>
                                <div class="flex items-center gap-md">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLogs([]);
                                      setShowLogs(false);
                                    }}
                                    class="hover:text-foreground"
                                  >
                                    Clear
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setShowLogs(false)}
                                    class="hover:text-foreground"
                                  >
                                    Hide
                                  </button>
                                </div>
                              </div>
                              <div
                                ref={logContainerRef}
                                class="flex-1 overflow-auto p-md font-mono text-[11px] leading-relaxed"
                              >
                                <For each={logs().slice(-120)}>
                                  {(log) => {
                                    const isWarn = () =>
                                      log.level === "Warn" ||
                                      log.text.includes("/WARN]");
                                    const isErr = () =>
                                      log.level === "Error" ||
                                      log.text.includes("/ERROR]");
                                    return (
                                      <div
                                        class={
                                          isErr()
                                            ? "text-destructive"
                                            : isWarn()
                                              ? "text-amber-300/90"
                                              : log.stream === "Stderr"
                                                ? "text-foreground/60"
                                                : "text-foreground/90"
                                        }
                                      >
                                        {log.text}
                                      </div>
                                    );
                                  }}
                                </For>
                              </div>
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </>
                  }
                >
                  {(mod) => {
                    const info = getModDisplay(mod);
                    const rawWarn = getModCompatWarning(
                      mod,
                      d().summary.minecraft_version,
                    );
                    const isDismissed = () => dismissedCompat().has(mod.filename);
                    const iconUrl = () => getModIconUrl(mod);
                    const description = () =>
                      mod.description || getResolvedModMeta(mod)?.description || null;
                    return (
                      <div class="flex flex-col gap-md">
                        {/* Quiet single-line instance context */}
                        <p class="text-xs font-medium tracking-wide text-white/55 truncate">
                          {d().summary.name} · Minecraft {d().summary.minecraft_version} ·{" "}
                          {loaderLabel(d())}
                        </p>

                        {/* Focused mod hero */}
                        <div class="flex items-start gap-lg">
                          <div class="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/20 bg-white/10 text-white shadow-lg">
                            <Show
                              when={iconUrl()}
                              fallback={<IconArchiveFilled size={28} />}
                            >
                              {(url) => (
                                <img
                                  src={url()}
                                  alt=""
                                  class="h-full w-full object-cover"
                                />
                              )}
                            </Show>
                          </div>
                          <div class="min-w-0 flex-1">
                            <h1 class="text-[clamp(1.75rem,2.8vw,2.35rem)] font-bold leading-[1.1] tracking-[-0.02em] text-foreground truncate">
                              {info.name}
                            </h1>
                            <div class="mt-sm flex flex-wrap items-center gap-sm tabular-nums">
                              <Show when={info.version}>
                                <span class="xmb-pill text-[13px]">v{info.version}</span>
                              </Show>
                              <Show when={mod.disabled}>
                                <span class="xmb-pill text-[13px] text-white/75">
                                  Disabled
                                </span>
                              </Show>
                              <Show when={rawWarn && !isDismissed()}>
                                <span class="flex items-center gap-xs rounded-full border border-amber-300/65 bg-amber-500/25 px-3 py-1 text-xs font-semibold text-amber-100">
                                  <IconAlertTriangleFilled size={13} />
                                  {rawWarn} (instance is {d().summary.minecraft_version})
                                </span>
                              </Show>
                            </div>
                          </div>
                        </div>

                        <p class="font-mono text-xs text-white/55 break-all">
                          {mod.filename}
                        </p>

                        <Show when={description()}>
                          {(desc) => (
                            <p class="type-body text-foreground/80 leading-relaxed max-w-prose">
                              {desc()}
                            </p>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </Show>
              </div>
            </>
          )}
        </Show>
      </Show>

      {/* Dynamic Bottom Controller Hint Bar */}
      <div class="pointer-events-none fixed bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-md rounded-full border border-white/10 bg-black/50 px-lg py-2 backdrop-blur-md text-xs text-foreground/65">
        <span>
          <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">↑ ↓</kbd>{" "}
          navigate
        </span>
        <Show when={activeRow()?.kind === "mod"}>
          <span>
            <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">
              ← →
            </kbd>{" "}
            action
          </span>
        </Show>
        <span>
          <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">
            A / Enter
          </kbd>{" "}
          {confirmDelete() ? "confirm" : "select"}
        </span>
        <span>
          <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">
            B / Esc
          </kbd>{" "}
          {confirmDelete() || editing() || showIconPicker() ? "cancel" : "back"}
        </span>
      </div>

      <AuthExpiredModal
        open={showAuthExpired()}
        onClose={() => setShowAuthExpired(false)}
        onPlayOffline={() => {
          setShowAuthExpired(false);
          void launch(true);
        }}
        onSignedIn={(acct) => {
          setShowAuthExpired(false);
          setAccounts((prev) =>
            prev.some((a) => a.id === acct.id)
              ? prev.map((a) => (a.id === acct.id ? acct : a))
              : [...prev, acct],
          );
          showToast(`Signed in as ${acct.username}`, "success");
          void launch(false);
        }}
      />
    </div>
  );
}
