import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { useNavigate } from "@solidjs/router";
import {
  IconLayoutGridFilled,
  IconPuzzleFilled,
  IconUserFilled,
  IconSettingsFilled,
  IconSquareRoundedPlusFilled,
  IconArchiveFilled,
  IconPlayerPlayFilled,
  IconAdjustmentsFilled,
  IconTrashFilled,
  IconCopyFilled,
  IconDotsFilled,
  IconCircleXFilled,
  IconFolderFilled,
  IconInfoCircleFilled,
  IconAlertCircleFilled,
} from "@tabler/icons-solidjs";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { commands } from "../bindings";
import type {
  DeviceCodeInfo,
  FabricLoaderVersion,
  InstanceSummary,
  MicrosoftAccount,
  VersionEntry,
} from "../bindings";
import { unwrap } from "../utils";
import { isPressed, useButton } from "../input/gamepad";
import { SPRING_SNAPPY, createSpring, prefersReducedMotion } from "../motion/spring";
import { showToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { InstanceIcon } from "../components/InstanceIcon";
import { IconPicker } from "../components/IconPicker";
import { instanceAccent, setBackdropAccent } from "../components/XmbBackdrop";
import { XmbClockBar } from "../components/XmbClockBar";
import { AuthExpiredModal } from "../components/AuthExpiredModal";

function isAccountExpired(acct: MicrosoftAccount): boolean {
  return acct.expires_at === null || acct.expires_at * 1000 < Date.now();
}

const CATEGORIES = [
  { id: "library", label: "Library", icon: IconLayoutGridFilled },
  { id: "mods", label: "Mods", icon: IconPuzzleFilled },
  { id: "accounts", label: "Accounts", icon: IconUserFilled },
  { id: "settings", label: "Settings", icon: IconSettingsFilled },
] as const;

const CAT_PITCH = 160;

interface LogLine {
  stream: "Stdout" | "Stderr";
  text: string;
  level: string;
}

type XmbItem =
  | { kind: "new-instance"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "import-modpack"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "instance"; id: string; title: string; subtitle: string; accent: string; instance: InstanceSummary }
  | { kind: "browse-mr"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "browse-cf"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "manage-mods"; id: string; title: string; subtitle: string; accent: string; instance: InstanceSummary }
  | { kind: "msa-login"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "account"; id: string; title: string; subtitle: string; accent: string; account: MicrosoftAccount }
  | { kind: "setting-about"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "setting-storage"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "setting-controls"; id: string; title: string; subtitle: string; accent: string }
  | { kind: "setting-quit"; id: string; title: string; subtitle: string; accent: string };

function loaderLabel(loader: InstanceSummary["loader"]): string {
  if (loader === "Vanilla") return "Vanilla";
  if ("Fabric" in loader && loader.Fabric) {
    return `Fabric ${loader.Fabric.loader_version}`;
  }
  if ("Quilt" in loader && loader.Quilt) {
    return `Quilt ${loader.Quilt.loader_version}`;
  }
  if ("NeoForge" in loader && loader.NeoForge) {
    return `NeoForge ${loader.NeoForge.loader_version}`;
  }
  return "?";
}

function buildLoaderPreview(
  loader: string,
  version: string,
): InstanceSummary["loader"] {
  if (loader === "fabric") return { Fabric: { loader_version: version || "0.16.0" } };
  if (loader === "quilt") return { Quilt: { loader_version: version || "0.27.0" } };
  if (loader === "neoforge") return { NeoForge: { loader_version: version || "21.1.0" } };
  return "Vanilla";
}

function isTypingTarget(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
}

let savedCatIdx = 0;
let savedItemIdxByCat: [number, number, number, number] = [0, 0, 0, 0];
let savedSelectedInstanceId: string | null = null;

export default function Home() {
  const navigate = useNavigate();

  // Backend state
  const [instances, setInstances] = createSignal<InstanceSummary[]>([]);
  const [versions, setVersions] = createSignal<VersionEntry[]>([]);
  const [accounts, setAccounts] = createSignal<MicrosoftAccount[]>([]);
  const [initializing, setInitializing] = createSignal(true);
  const [dataDir, setDataDir] = createSignal("");

  // XMB navigation state
  const [catIdx, setCatIdx] = createSignal(savedCatIdx);
  const [itemIdxByCat, setItemIdxByCat] =
    createSignal<[number, number, number, number]>([...savedItemIdxByCat]);
  const [focusArea, setFocusArea] = createSignal<"rail" | "actions" | "options">("rail");
  const [actionIdx, setActionIdx] = createSignal(0);
  const [optionIdx, setOptionIdx] = createSignal(0);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [authExpiredInstanceId, setAuthExpiredInstanceId] = createSignal<string | null>(null);
  const [lastInstanceId, setLastInstanceId] = createSignal<string | null>(
    savedSelectedInstanceId,
  );

  // Spring position for horizontal category rail
  const [trackX, setTrackX] = createSignal(-savedCatIdx * CAT_PITCH);
  const springX = createSpring(-savedCatIdx * CAT_PITCH, (x) => setTrackX(x));

  // Create instance inline form
  const [showCreate, setShowCreate] = createSignal(false);
  const [newName, setNewName] = createSignal("");
  const [newVersion, setNewVersion] = createSignal("1.21.1");
  const [newMemory, setNewMemory] = createSignal(4096);
  const [newLoader, setNewLoader] = createSignal("vanilla");
  const [newLoaderVersion, setNewLoaderVersion] = createSignal("");
  const [newLoaderVersions, setNewLoaderVersions] = createSignal<FabricLoaderVersion[]>([]);
  const [newIcon, setNewIcon] = createSignal<string | null>(null);
  const [showNewIconPicker, setShowNewIconPicker] = createSignal(false);
  let newNameInput!: HTMLInputElement;

  createEffect(() => {
    if (!showCreate()) return;
    const loader = newLoader();
    const mc = newVersion();
    if (loader === "vanilla") {
      setNewLoaderVersions([]);
      setNewLoaderVersion("");
      return;
    }
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });
    const req =
      loader === "neoforge"
        ? commands.listNeoforgeLoaders(mc)
        : loader === "quilt"
          ? commands.listQuiltLoaders(mc)
          : commands.listFabricLoaders(mc);
    unwrap(req)
      .then((list) => {
        if (cancelled) return;
        setNewLoaderVersions(list);
        const preferred = list.find((v) => v.stable) ?? list[0];
        setNewLoaderVersion(preferred?.version ?? "");
      })
      .catch(() => {
        if (!cancelled) {
          setNewLoaderVersions([]);
          setNewLoaderVersion("");
        }
      });
  });

  // Launch & import & MSA login state
  const [launchingId, setLaunchingId] = createSignal<string | null>(null);
  const [logInstanceId, setLogInstanceId] = createSignal<string | null>(null);
  const [showLogs, setShowLogs] = createSignal(false);
  const [progress, setProgress] = createSignal<{ phase: string; percent: number; message: string } | null>(null);
  const [logs, setLogs] = createSignal<LogLine[]>([]);
  let logContainerRef: HTMLDivElement | undefined;
  const [impProgress, setImpProgress] = createSignal<{ phase: string; current?: number; total?: number } | null>(null);
  const [deviceCode, setDeviceCode] = createSignal<DeviceCodeInfo | null>(null);
  const [loginLoading, setLoginLoading] = createSignal(false);

  const defaultAccount = createMemo(
    () => accounts().find((a) => a.is_default) ?? accounts()[0] ?? null,
  );

  const targetInstance = createMemo(() => {
    const list = instances();
    if (list.length === 0) return null;
    const id = lastInstanceId();
    return list.find((i) => i.id === id) ?? list[0];
  });

  const currentItems = createMemo<XmbItem[]>(() => {
    const c = catIdx();
    if (c === 0) {
      const list: XmbItem[] = [
        {
          kind: "new-instance",
          id: "new-instance",
          title: "New Instance",
          subtitle: "Create Vanilla or Fabric",
          accent: "#14b8a6",
        },
        {
          kind: "import-modpack",
          id: "import-modpack",
          title: "Import Modpack",
          subtitle: "Load .mrpack, Prism, or CurseForge .zip",
          accent: "#38bdf8",
        },
      ];
      for (const inst of instances()) {
        list.push({
          kind: "instance",
          id: inst.id,
          title: inst.name,
          subtitle: `${inst.minecraft_version} · ${loaderLabel(inst.loader)}`,
          accent: instanceAccent(inst.id, inst.loader),
          instance: inst,
        });
      }
      return list;
    }

    if (c === 1) {
      const target = targetInstance();
      const targetLabel = target ? `Target: ${target.name}` : "Create an instance first";
      const list: XmbItem[] = [
        {
          kind: "browse-mr",
          id: "browse-mr",
          title: "Browse Modrinth",
          subtitle: targetLabel,
          accent: "#10b981",
        },
        {
          kind: "browse-cf",
          id: "browse-cf",
          title: "Browse CurseForge",
          subtitle: targetLabel,
          accent: "#f59e0b",
        },
      ];
      for (const inst of instances()) {
        list.push({
          kind: "manage-mods",
          id: `mods-${inst.id}`,
          title: inst.name,
          subtitle: `${inst.mod_count} mods · ${inst.minecraft_version}`,
          accent: instanceAccent(inst.id, inst.loader),
          instance: inst,
        });
      }
      return list;
    }

    if (c === 2) {
      const list: XmbItem[] = [
        {
          kind: "msa-login",
          id: "msa-login",
          title: "Sign in with Microsoft",
          subtitle: loginLoading() ? "Waiting for browser confirmation..." : "Add a Minecraft account",
          accent: "#38bdf8",
        },
      ];
      for (const acct of accounts()) {
        const expired = isAccountExpired(acct);
        list.push({
          kind: "account",
          id: acct.id,
          title: acct.username,
          subtitle: expired
            ? "Session expired · Re-sign in required"
            : acct.is_default
              ? "Default account"
              : "Microsoft account",
          accent: expired ? "#f59e0b" : "#14b8a6",
          account: acct,
        });
      }
      return list;
    }

    return [
      { kind: "setting-about", id: "setting-about", title: "About aikido", subtitle: "Version 0.1.0", accent: "#a855f7" },
      { kind: "setting-storage", id: "setting-storage", title: "Data Directory", subtitle: dataDir(), accent: "#38bdf8" },
      { kind: "setting-controls", id: "setting-controls", title: "Controls", subtitle: "Gamepad & keyboard shortcuts", accent: "#14b8a6" },
      { kind: "setting-quit", id: "setting-quit", title: "Quit aikido", subtitle: "Close launcher", accent: "#f43f5e" },
    ];
  });

  const activeItemIdx = createMemo(() => {
    const items = currentItems();
    const raw = itemIdxByCat()[catIdx()] ?? 0;
    return Math.max(0, Math.min(items.length - 1, raw));
  });

  const activeItem = createMemo(() => currentItems()[activeItemIdx()]);

  createEffect(() => {
    const item = activeItem();
    if (!item) return;
    setBackdropAccent(item.accent);
    if (item.kind === "instance") {
      setLastInstanceId(item.instance.id);
      savedSelectedInstanceId = item.instance.id;
    }
  });

  function moveCat(next: number) {
    const clamped = Math.max(0, Math.min(CATEGORIES.length - 1, next));
    if (clamped === catIdx()) return;
    savedCatIdx = clamped;
    setCatIdx(clamped);
    setFocusArea("rail");
    setConfirmDelete(false);
    setShowCreate(false);
    setShowNewIconPicker(false);
    springX.setTarget(-clamped * CAT_PITCH, { config: SPRING_SNAPPY });
  }

  function moveItem(next: number) {
    const items = currentItems();
    const clamped = Math.max(0, Math.min(items.length - 1, next));
    const copy: [number, number, number, number] = [...itemIdxByCat()];
    copy[catIdx()] = clamped;
    savedItemIdxByCat = copy;
    setItemIdxByCat(copy);
    if (catIdx() === 0) {
      const target = items[clamped];
      savedSelectedInstanceId = target?.kind === "instance" ? target.instance.id : null;
    }
    setFocusArea("rail");
    setConfirmDelete(false);
  }

  let launchUnlistens: Array<() => void> = [];
  function clearLaunchListeners() {
    for (const u of launchUnlistens) u();
    launchUnlistens = [];
  }

  async function subscribeLaunch(instanceId: string) {
    clearLaunchListeners();
    const u1 = await listen<{ phase: string; percent: number; message: string }>(
      `launch:${instanceId}:progress`,
      (e) => setProgress(e.payload),
    );
    const u2 = await listen<LogLine>(`launch:${instanceId}:log`, (e) => {
      setLogs((prev) => [...prev.slice(-199), e.payload]);
      requestAnimationFrame(() => {
        if (logContainerRef) {
          logContainerRef.scrollTop = logContainerRef.scrollHeight;
        }
      });
    });
    const u3 = await listen<number>(`launch:${instanceId}:exited`, () => {
      setLaunchingId(null);
      setProgress(null);
      refreshInstances(false);
    });
    const u4 = await listen<string>(`launch:${instanceId}:failed`, (e) => {
      showToast(e.payload || "Launch failed", "error");
      setLaunchingId(null);
      setProgress(null);
    });
    const u5 = await listen<string>(`launch:${instanceId}:auth-expired`, () => {
      setLaunchingId(null);
      setProgress(null);
      setAuthExpiredInstanceId(instanceId);
    });
    launchUnlistens.push(u1, u2, u3, u4, u5);
  }

  let disposed = false;
  const globalUnlistens: Array<() => void> = [];
  let navInterval: number | undefined;
  let onKeyDownRef: ((e: KeyboardEvent) => void) | undefined;

  onCleanup(() => {
    disposed = true;
    if (navInterval !== undefined) clearInterval(navInterval);
    if (onKeyDownRef) window.removeEventListener("keydown", onKeyDownRef);
    clearLaunchListeners();
    for (const u of globalUnlistens) u();
  });

  onMount(async () => {
    setDataDir(
      navigator.platform.includes("Mac")
        ? "~/Library/Application Support/aikido"
        : "~/.local/share/aikido",
    );

    const registerListen = async <T,>(ev: string, fn: (payload: T) => void) => {
      const u = await listen<T>(ev, (e) => fn(e.payload));
      if (disposed) u();
      else globalUnlistens.push(u);
    };

    await refreshInstances(true);
    setInitializing(false);
    if (disposed) return;

    try {
      setVersions(await unwrap(commands.listVersions()));
    } catch {}
    try {
      setAccounts(await unwrap(commands.listAccounts()));
    } catch {}

    await registerListen<string>("launch-failed", (msg) => {
      showToast(msg || "Launch failed", "error");
      setLaunchingId(null);
      setProgress(null);
    });
    await registerListen<{ phase: string; current?: number; total?: number }>("import-progress", (p) => {
      setImpProgress(p);
    });
    await registerListen<string>("import-completed", (newId) => {
      setImpProgress(null);
      showToast("Modpack imported", "success");
      void refreshInstances(false, newId);
    });
    await registerListen<string>("import-failed", (msg) => {
      showToast(msg, "error");
      setImpProgress(null);
    });
    await registerListen<MicrosoftAccount>("login-completed", (acct) => {
      setDeviceCode(null);
      setLoginLoading(false);
      setAccounts((prev) =>
        prev.some((a) => a.id === acct.id)
          ? prev.map((a) => (a.id === acct.id ? acct : a))
          : [...prev, acct],
      );
      showToast(`Signed in as ${acct.username}`, "success");
    });
    await registerListen<string>("login-failed", (msg) => {
      if (authExpiredInstanceId() === null) {
        showToast(msg, "error");
      }
      setDeviceCode(null);
      setLoginLoading(false);
    });

    let lastNav = 0;
    navInterval = window.setInterval(() => {
      if (authExpiredInstanceId() !== null) return;
      const now = Date.now();
      if (now - lastNav < 180) return;

      const up = isPressed("DPadUp") || isPressed("LStickUp");
      const down = isPressed("DPadDown") || isPressed("LStickDown");
      const left = isPressed("DPadLeft") || isPressed("LStickLeft");
      const right = isPressed("DPadRight") || isPressed("LStickRight");

      if (focusArea() === "rail") {
        if (left) { moveCat(catIdx() - 1); lastNav = now; }
        else if (right) { moveCat(catIdx() + 1); lastNav = now; }
        else if (up) { moveItem(activeItemIdx() - 1); lastNav = now; }
        else if (down) { moveItem(activeItemIdx() + 1); lastNav = now; }
      } else if (focusArea() === "actions") {
        if (left || up) { setActionIdx((i) => Math.max(0, i - 1)); setConfirmDelete(false); lastNav = now; }
        else if (right || down) { setActionIdx((i) => Math.min(2, i + 1)); setConfirmDelete(false); lastNav = now; }
      } else if (focusArea() === "options") {
        if (up) { setOptionIdx((i) => Math.max(0, i - 1)); setConfirmDelete(false); lastNav = now; }
        else if (down) { setOptionIdx((i) => Math.min(3, i + 1)); setConfirmDelete(false); lastNav = now; }
      }
    }, 65);

    const onKeyDown = (e: KeyboardEvent) => {
      if (authExpiredInstanceId() !== null) return;
      if (e.repeat && (e.key === "Enter" || e.key === "Escape")) return;
      if (isTypingTarget()) {
        if (e.key === "Escape") {
          (document.activeElement as HTMLElement)?.blur();
          setShowCreate(false);
        }
        return;
      }

      if (focusArea() === "options") {
        if (e.key === "ArrowUp") { e.preventDefault(); setOptionIdx((i) => Math.max(0, i - 1)); setConfirmDelete(false); }
        else if (e.key === "ArrowDown") { e.preventDefault(); setOptionIdx((i) => Math.min(3, i + 1)); setConfirmDelete(false); }
        else if (e.key === "Enter") { e.preventDefault(); executeInstanceAction(optionIdx()); }
        else if (e.key === "Escape") { e.preventDefault(); setFocusArea("rail"); setConfirmDelete(false); }
        return;
      }

      if (focusArea() === "actions") {
        if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); setActionIdx((i) => Math.max(0, i - 1)); setConfirmDelete(false); }
        else if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); setActionIdx((i) => Math.min(2, i + 1)); setConfirmDelete(false); }
        else if (e.key === "Enter") { e.preventDefault(); executeInstanceAction(actionIdx()); }
        else if (e.key === "Escape") { e.preventDefault(); setFocusArea("rail"); setConfirmDelete(false); }
        return;
      }

      if (e.key === "ArrowLeft") { e.preventDefault(); moveCat(catIdx() - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); moveCat(catIdx() + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); moveItem(activeItemIdx() - 1); }
      else if (e.key === "ArrowDown") { e.preventDefault(); moveItem(activeItemIdx() + 1); }
      else if (e.key === "Enter") { e.preventDefault(); activateRailItem(); }
      else if (e.key === "Escape" && showCreate()) { e.preventDefault(); setShowCreate(false); }
    };

    onKeyDownRef = onKeyDown;
    window.addEventListener("keydown", onKeyDown);
  });

  useButton("LB", () => { if (authExpiredInstanceId() === null && focusArea() === "rail") moveCat(catIdx() - 1); });
  useButton("RB", () => { if (authExpiredInstanceId() === null && focusArea() === "rail") moveCat(catIdx() + 1); });
  useButton("A", () => {
    if (authExpiredInstanceId() !== null) return;
    if (focusArea() === "rail") activateRailItem();
    else if (focusArea() === "actions") executeInstanceAction(actionIdx());
    else if (focusArea() === "options") executeInstanceAction(optionIdx());
  });
  useButton("B", () => {
    if (authExpiredInstanceId() !== null) return;
    if (focusArea() !== "rail") {
      setFocusArea("rail");
      setConfirmDelete(false);
    } else if (showCreate()) {
      setShowCreate(false);
    }
  });
  useButton("Start", () => {
    if (authExpiredInstanceId() !== null) return;
    const item = activeItem();
    if (item?.kind === "instance") {
      if (focusArea() === "options") {
        setFocusArea("rail");
        setConfirmDelete(false);
      } else {
        setOptionIdx(0);
        setConfirmDelete(false);
        setFocusArea("options");
      }
    }
  });

  let wheelLock = 0;
  function onWheel(e: WheelEvent) {
    if (authExpiredInstanceId() !== null || focusArea() !== "rail" || showCreate()) return;
    const now = performance.now();
    if (now - wheelLock < 95) return;
    if (Math.abs(e.deltaY) > 10) {
      wheelLock = now;
      moveItem(activeItemIdx() + (e.deltaY > 0 ? 1 : -1));
    }
  }

  async function refreshInstances(initialLoad: boolean, selectInstanceId?: string) {
    try {
      const list = await unwrap(commands.listInstances());
      setInstances(list);
      const copy: [number, number, number, number] = [...itemIdxByCat()];
      const targetId = selectInstanceId ?? savedSelectedInstanceId;
      const foundIdx = targetId ? list.findIndex((i) => i.id === targetId) : -1;

      if (foundIdx >= 0) {
        copy[0] = foundIdx + 2;
        savedItemIdxByCat = copy;
        setItemIdxByCat(copy);
        savedSelectedInstanceId = targetId;
        setLastInstanceId(targetId);
      } else if (initialLoad) {
        const startIdx = list.length > 0 ? Math.min(2, list.length + 1) : 0;
        copy[0] = savedItemIdxByCat[0] > 0 && savedItemIdxByCat[0] < list.length + 2
          ? savedItemIdxByCat[0]
          : startIdx;
        savedItemIdxByCat = copy;
        setItemIdxByCat(copy);
        if (copy[0] >= 2 && list[copy[0] - 2]) {
          savedSelectedInstanceId = list[copy[0] - 2].id;
          setLastInstanceId(list[copy[0] - 2].id);
        } else if (list[0]) {
          setLastInstanceId(list[0].id);
        }
      } else {
        copy[0] = Math.max(0, Math.min(list.length + 1, copy[0]));
        savedItemIdxByCat = copy;
        setItemIdxByCat(copy);
      }
    } catch {}
  }

  async function launch(id: string, allowOffline = false) {
    if (launchingId()) return;
    setLaunchingId(id);
    setLogInstanceId(id);
    setShowLogs(false);
    setLogs([]);
    setProgress({ phase: "preparing", percent: 0, message: "Preparing..." });
    await subscribeLaunch(id);
    try {
      await unwrap(commands.launchInstance(id, allowOffline));
    } catch (e) {
      showToast(String(e), "error");
      setLaunchingId(null);
      setProgress(null);
    }
  }

  async function doImport() {
    if (impProgress()) return;
    const file = await open({
      filters: [{ name: "Modpack or Prism Instance", extensions: ["mrpack", "zip"] }],
      multiple: false,
    });
    if (!file) return;
    try {
      setImpProgress({ phase: "loading" });
      await unwrap(commands.importModpack(file as string));
    } catch (e) {
      showToast(String(e), "error");
      setImpProgress(null);
    }
  }

  async function doCreate() {
    if (!newName().trim()) return;
    try {
      const newId = await unwrap(
        commands.createInstance({
          name: newName().trim(),
          minecraft_version: newVersion(),
          memory_mb: newMemory(),
          loader: newLoader(),
          fabric_loader_version:
            newLoader() !== "vanilla" && newLoaderVersion() ? newLoaderVersion() : null,
          icon_path: newIcon(),
        }),
      );
      setShowCreate(false);
      setShowNewIconPicker(false);
      setNewName("");
      setNewIcon(null);
      showToast("Instance created", "success");
      await refreshInstances(false, newId);
    } catch (e) {
      showToast(String(e), "error");
    }
  }

  async function doDelete(id: string) {
    try {
      await unwrap(commands.deleteInstance(id));
      setConfirmDelete(false);
      setFocusArea("rail");
      showToast("Instance deleted", "info");
      await refreshInstances(false);
    } catch (e) {
      showToast(String(e), "error");
    }
  }

  async function startLogin() {
    setLoginLoading(true);
    try {
      setDeviceCode(await unwrap(commands.beginMsaLogin()));
    } catch (e) {
      showToast(String(e), "error");
      setLoginLoading(false);
    }
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      showToast("Code copied to clipboard", "success");
    } catch {
      showToast("Could not copy code", "error");
    }
  }

  function executeInstanceAction(idx: number) {
    const item = activeItem();
    if (!item || item.kind !== "instance") return;
    const inst = item.instance;
    if (idx === 0) {
      setFocusArea("rail");
      launch(inst.id);
    } else if (idx === 1) {
      navigate(`/instance/${inst.id}`);
    } else if (idx === 2) {
      if (inst.loader === "Vanilla") {
        navigate(`/instance/${inst.id}?edit=loader`);
      } else {
        navigate(`/mods?instance=${inst.id}`);
      }
    } else if (idx === 3) {
      if (!confirmDelete()) {
        setConfirmDelete(true);
      } else {
        doDelete(inst.id);
      }
    }
  }

  function activateRailItem() {
    const item = activeItem();
    if (!item) return;

    switch (item.kind) {
      case "new-instance":
        setShowCreate(true);
        requestAnimationFrame(() => newNameInput?.focus());
        break;
      case "import-modpack":
        doImport();
        break;
      case "instance":
        setActionIdx(0);
        setConfirmDelete(false);
        setFocusArea("actions");
        break;
      case "browse-mr": {
        const t = targetInstance();
        navigate(t ? `/mods?instance=${t.id}&source=modrinth` : "/mods?source=modrinth");
        break;
      }
      case "browse-cf": {
        const t = targetInstance();
        navigate(t ? `/mods?instance=${t.id}&source=curseforge` : "/mods?source=curseforge");
        break;
      }
      case "manage-mods":
        navigate(`/instance/${item.instance.id}`);
        break;
      case "msa-login":
        startLogin();
        break;
      case "setting-quit":
        unwrap(commands.quitApp()).catch(() => {});
        break;
      default:
        break;
    }
  }

  function renderItemGlyph(item: XmbItem, size: number) {
    if (item.kind === "new-instance") return <IconSquareRoundedPlusFilled size={size} />;
    if (item.kind === "import-modpack") return <IconArchiveFilled size={size} />;
    if (item.kind === "instance" || item.kind === "manage-mods") {
      return (
        <InstanceIcon
          iconPath={item.instance.icon_path}
          loader={item.instance.loader}
          size={size}
        />
      );
    }
    if (item.kind === "browse-mr" || item.kind === "browse-cf") return <IconPuzzleFilled size={size} />;
    if (item.kind === "msa-login" || item.kind === "account") return <IconUserFilled size={size} />;
    if (item.kind === "setting-about") return <IconInfoCircleFilled size={size} />;
    if (item.kind === "setting-storage") return <IconFolderFilled size={size} />;
    if (item.kind === "setting-controls") return <IconAdjustmentsFilled size={size} />;
    if (item.kind === "setting-quit") return <IconAlertCircleFilled size={size} />;
    return <IconSettingsFilled size={size} />;
  }

  return (
    <div
      class="relative flex-1 overflow-hidden select-none"
      style={{ perspective: "1100px", "transform-style": "preserve-3d" }}
      onWheel={onWheel}
      onClick={() => {
        if (focusArea() === "options") {
          setFocusArea("rail");
          setConfirmDelete(false);
        }
      }}
    >
      <XmbClockBar account={defaultAccount()} />

      <Show when={!initializing()} fallback={<div class="flex h-full items-center justify-center"><Spinner /></div>}>
        {/* Subtle dark band centered on the horizontal category bar (top: 30%) */}
        <div
          class="pointer-events-none absolute left-0 right-0 z-10 h-[132px]"
          style={{
            top: "calc(30% - 66px)",
            background:
              "linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.45) 40%, rgba(0,0,0,0.55) 65%, rgba(0,0,0,0) 100%)",
          }}
          aria-hidden="true"
        />

        {/* Horizontal Category Bar (centered on x=270px, masked edges, 3D perspective) */}
        <div
          class="absolute top-0 left-0 right-0 bottom-0 z-20 pointer-events-none"
          style={{
            "transform-style": "preserve-3d",
            "mask-image": "linear-gradient(to right, transparent 0%, black 10%, black 88%, transparent 100%)",
            "-webkit-mask-image": "linear-gradient(to right, transparent 0%, black 10%, black 88%, transparent 100%)",
          }}
        >
          <div
            class="pointer-events-auto absolute top-[30%] left-[270px] flex items-center will-change-transform"
            style={{
              transform: `translate3d(${trackX()}px, 0, 0)`,
              "transform-style": "preserve-3d",
            }}
          >
            <For each={CATEGORIES}>
              {(cat, idx) => {
                const isActive = () => catIdx() === idx();
                const d = () => idx() - catIdx();
                const depthZ = () => (prefersReducedMotion() ? 0 : isActive() ? 28 : -Math.abs(d()) * 36);
                const rotY = () => (prefersReducedMotion() || isActive() ? 0 : Math.max(-28, Math.min(28, d() * -14)));
                const sc = () => (prefersReducedMotion() ? (isActive() ? 1.05 : 1) : isActive() ? 1.12 : Math.max(0.78, 1 - Math.abs(d()) * 0.1));
                return (
                  <button
                    type="button"
                    title={cat.label}
                    onClick={() => moveCat(idx())}
                    class="xmb-3d-item relative flex flex-col items-center justify-center transition-[transform,opacity] duration-[180ms] ease-[var(--ease-out)]"
                    style={{
                      width: `${CAT_PITCH}px`,
                      "margin-left": `-${CAT_PITCH / 2}px`,
                      "margin-right": `${CAT_PITCH / 2}px`,
                      transform: `translate3d(0, -50%, ${depthZ()}px) rotateY(${rotY()}deg) scale(${sc()})`,
                      opacity: isActive() ? "1" : "0.55",
                    }}
                  >
                    <cat.icon
                      size={44}
                      class={isActive() ? "text-white drop-shadow-[0_2px_14px_rgba(255,255,255,0.48)]" : "text-white/75"}
                    />
                    <span
                      class="absolute top-full mt-2 text-sm font-semibold tracking-wide text-white transition-opacity duration-200"
                      style={{
                        opacity: isActive() ? "1" : "0.52",
                        "text-shadow": "0 1px 8px rgba(0, 0, 0, 0.85)",
                      }}
                    >
                      {cat.label}
                    </span>
                  </button>
                );
              }}
            </For>
          </div>
        </div>

        {/* Vertical Item Rail: icon center aligned at x = 226 + 44 = 270px */}
        <div
          class="pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-[580px] overflow-hidden"
          style={{
            "transform-style": "preserve-3d",
            "mask-image":
              "linear-gradient(to bottom, transparent 0%, black 6%, black calc(30% - 52px), transparent calc(30% - 28px), transparent calc(30% + 56px), black calc(30% + 82px), black 86%, transparent 98%)",
            "-webkit-mask-image":
              "linear-gradient(to bottom, transparent 0%, black 6%, black calc(30% - 52px), transparent calc(30% - 28px), transparent calc(30% + 56px), black calc(30% + 82px), black 86%, transparent 98%)",
          }}
        >
          <div
            class="pointer-events-auto absolute top-[30%] left-[226px] w-[380px]"
            style={{
              height: "0",
              "transform-style": "preserve-3d",
            }}
          >
            <For each={currentItems()}>
              {(item, idx) => {
                const isActive = () => activeItemIdx() === idx();
                const d = () => idx() - activeItemIdx();
                const offsetY = () => {
                  const diff = d();
                  if (diff === 0) return 124;
                  if (diff > 0) return 216 + (diff - 1) * 68;
                  return -88 + (diff + 1) * 66;
                };
                const depthZ = () => (prefersReducedMotion() ? 0 : isActive() ? 28 : -Math.abs(d()) * 32);
                const rotX = () => (prefersReducedMotion() || isActive() ? 0 : Math.max(-24, Math.min(24, d() * -8)));
                const sc = () => (prefersReducedMotion() ? 1 : isActive() ? 1 : Math.max(0.84, 1 - Math.abs(d()) * 0.055));

                return (
                  <button
                    type="button"
                    onClick={() => {
                      if (isActive()) {
                        if (item.kind === "instance") {
                          if (!launchingId()) launch(item.instance.id);
                        } else {
                          activateRailItem();
                        }
                      } else {
                        moveItem(idx());
                      }
                    }}
                    style={{
                      position: "absolute",
                      top: "0",
                      left: "0",
                      right: "0",
                      height: isActive() ? "68px" : "54px",
                      "transform-origin": "44px center",
                      transform: `translate3d(0, ${offsetY()}px, ${depthZ()}px) translateY(-50%) rotateX(${rotX()}deg) scale(${sc()})`,
                      opacity: isActive() ? "1" : Math.max(0.45, 0.72 - Math.abs(d()) * 0.07),
                    }}
                    class="xmb-3d-item pressable flex items-center gap-md px-0 text-left transition-[transform,opacity] duration-[190ms] ease-[var(--ease-out)]"
                  >
                    {/* PS3-inspired luminous glass capsule on focused item; clean borderless filled icon on others */}
                    <div
                      class="flex shrink-0 items-center justify-center transition-[transform,opacity,background-color,border-color,box-shadow] duration-[180ms] ease-[var(--ease-out)]"
                      style={
                        isActive()
                          ? {
                              width: "88px",
                              height: "64px",
                              "border-radius": "22px",
                              background:
                                "radial-gradient(circle at 50% 20%, rgba(255,255,255,0.28), rgba(255,255,255,0.06) 70%)",
                              border: `1px solid ${focusArea() === "rail" ? "rgba(255,255,255,0.52)" : "rgba(255,255,255,0.25)"}`,
                              "box-shadow": `inset 0 1px 0 rgba(255,255,255,0.45), 0 8px 24px rgba(0,0,0,0.45), 0 0 24px ${item.accent}44`,
                              color: "#ffffff",
                            }
                          : {
                              width: "88px",
                              height: "52px",
                              color: "rgba(255, 255, 255, 0.85)",
                            }
                      }
                    >
                      {renderItemGlyph(item, isActive() ? 30 : 24)}
                    </div>

                    <div class="min-w-0 flex-1">
                      <p
                        class={
                          isActive()
                            ? "text-[22px] leading-tight font-bold truncate text-white"
                            : "text-[17px] leading-tight font-medium truncate text-white/85"
                        }
                        style={
                          isActive()
                            ? { "text-shadow": "0 0 14px rgba(255,255,255,0.42), 0 2px 6px rgba(0,0,0,0.9)" }
                            : { "text-shadow": "0 1px 4px rgba(0,0,0,0.8)" }
                        }
                      >
                        {item.title}
                      </p>
                      <Show when={isActive()}>
                        <p
                          class="tabular-nums text-sm truncate text-white/72 mt-0.5"
                          style={{ "text-shadow": "0 1px 4px rgba(0,0,0,0.85)" }}
                        >
                          {item.subtitle}
                        </p>
                      </Show>
                    </div>
                  </button>
                );
              }}
            </For>
          </div>
        </div>

        {/* Right Focal Detail Pane (3D forward plane, no eyebrows) */}
        <Show when={activeItem()} keyed>
          {(item) => (
            <div
              class="xmb-3d-item focal-enter absolute top-[calc(30%+82px)] right-12 left-[596px] z-20 max-w-[600px] flex flex-col gap-lg"
            >
              {/* Inline New Instance Form */}
              <Show when={showCreate() && item.kind === "new-instance"}>
                <div class="xmb-glass animate-popover-in origin-top-left flex flex-col gap-md rounded-2xl p-lg">
                  <div class="flex items-center justify-between">
                    <h2 class="type-title text-foreground">New Instance</h2>
                    <button
                      type="button"
                      onClick={() => { setShowCreate(false); setShowNewIconPicker(false); }}
                      class="pressable flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/10 hover:text-foreground"
                      aria-label="Close form"
                    >
                      <IconCircleXFilled size={18} />
                    </button>
                  </div>
                  <div class="flex items-end gap-md">
                    <div class="flex flex-col gap-xs">
                      <label class="type-caption text-foreground/65">Icon</label>
                      <button
                        type="button"
                        onClick={() => setShowNewIconPicker(!showNewIconPicker())}
                        class="pressable flex h-[42px] items-center gap-xs rounded-xl border border-white/15 bg-black/35 px-md text-foreground hover:bg-white/10"
                        title="Choose icon"
                      >
                        <InstanceIcon
                          iconPath={newIcon()}
                          loader={buildLoaderPreview(newLoader(), newLoaderVersion())}
                          size={22}
                        />
                        <span class="type-caption text-foreground/75">Icon</span>
                      </button>
                    </div>
                    <div class="flex flex-1 flex-col gap-xs">
                      <label class="type-caption text-foreground/65">Name</label>
                      <input
                        ref={newNameInput}
                        value={newName()}
                        onInput={(e) => setNewName(e.currentTarget.value)}
                        onKeyDown={(e) => e.key === "Enter" && doCreate()}
                        placeholder="My Survival World"
                        class="rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground placeholder:text-muted-foreground"
                      />
                    </div>
                  </div>
                  <Show when={showNewIconPicker()}>
                    <IconPicker
                      value={newIcon()}
                      loader={buildLoaderPreview(newLoader(), newLoaderVersion())}
                      onSelect={(iconId) => {
                        setNewIcon(iconId || null);
                        setShowNewIconPicker(false);
                      }}
                      onClose={() => setShowNewIconPicker(false)}
                    />
                  </Show>
                  <div class="flex flex-wrap gap-md">
                    <div class="flex flex-1 min-w-[140px] flex-col gap-xs">
                      <label class="type-caption text-foreground/65">Minecraft</label>
                      <select
                        value={newVersion()}
                        onChange={(e) => setNewVersion(e.currentTarget.value)}
                        class="rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                      >
                        <For each={versions()}>
                          {(v) => <option value={v.id}>{v.id}</option>}
                        </For>
                      </select>
                    </div>
                    <div class="flex flex-col gap-xs">
                      <label class="type-caption text-foreground/65">Loader</label>
                      <select
                        value={newLoader()}
                        onChange={(e) => setNewLoader(e.currentTarget.value)}
                        class="rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                      >
                        <option value="vanilla">Vanilla</option>
                        <option value="fabric">Fabric</option>
                        <option value="neoforge">NeoForge</option>
                        <option value="quilt">Quilt</option>
                      </select>
                    </div>
                    <Show when={newLoader() !== "vanilla"}>
                      <div class="flex flex-col gap-xs">
                        <label class="type-caption text-foreground/65">Loader Version</label>
                        <select
                          value={newLoaderVersion()}
                          onChange={(e) => setNewLoaderVersion(e.currentTarget.value)}
                          class="max-w-[150px] rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                        >
                          <For each={newLoaderVersions()}>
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
                      <label class="type-caption text-foreground/65">Memory</label>
                      <div class="flex items-center gap-xs">
                        <input
                          type="number"
                          value={newMemory()}
                          onInput={(e) => setNewMemory(parseInt(e.currentTarget.value) || 2048)}
                          class="tabular-nums w-24 rounded-xl border border-white/15 bg-black/35 px-md py-sm type-body text-foreground"
                        />
                        <span class="type-caption text-foreground/60">MB</span>
                      </div>
                    </div>
                  </div>
                  <div class="flex items-center gap-sm pt-xs">
                    <button
                      type="button"
                      onClick={doCreate}
                      disabled={!newName().trim()}
                      class="pressable rounded-full bg-white px-lg py-sm type-body font-bold text-[#080a0f] hover:bg-white/90 disabled:opacity-50"
                    >
                      Create Instance
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCreate(false)}
                      class="pressable rounded-full px-md py-sm type-body text-foreground/70 hover:bg-white/10"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </Show>

              {/* Default Focal Details */}
              <Show when={!(showCreate() && item.kind === "new-instance")}>
                <Show when={item.kind === "instance" && item} keyed>
                  {(instItem) => {
                    const inst = instItem.kind === "instance" ? instItem.instance : null;
                    if (!inst) return null;
                    const isLaunching = () => launchingId() === inst.id;
                    const hasLogsForThis = () => logInstanceId() === inst.id && logs().length > 0;
                    const isRunning = () => isLaunching() && hasLogsForThis();
                    return (
                      <>
                        <h1 class="text-[clamp(2rem,3.2vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.025em] text-foreground">{inst.name}</h1>

                        <div class="flex flex-wrap items-center gap-sm tabular-nums">
                          <span class="xmb-pill text-[13px]">Minecraft {inst.minecraft_version}</span>
                          <span class="xmb-pill text-[13px]">{loaderLabel(inst.loader)}</span>
                          <span class="xmb-pill text-[13px]">{inst.mod_count} mods</span>
                          {inst.last_played != null && (
                            <span class="self-center ml-1 text-xs text-foreground/55">
                              Played {new Date(inst.last_played * 1000).toLocaleDateString()}
                            </span>
                          )}
                        </div>

                        {/* Inline Action Strip (1a) — single clean row */}
                        <div class="relative flex flex-nowrap items-center gap-sm pt-xs">
                          <button
                            type="button"
                            onClick={() => launch(inst.id)}
                            disabled={!!launchingId()}
                            classList={{
                              "pressable shrink-0 flex items-center gap-sm rounded-full px-lg py-2.5 text-sm font-bold shadow-lg transition-colors": true,
                              "bg-white text-[#080a0f] hover:bg-white/90 disabled:opacity-70": !isRunning(),
                              "border border-emerald-400/40 bg-emerald-500/20 text-emerald-200 backdrop-blur-md": isRunning(),
                              "ring-2 ring-ring ring-offset-2 ring-offset-[#080a0f]": focusArea() === "actions" && actionIdx() === 0,
                            }}
                          >
                            <Show
                              when={!isRunning()}
                              fallback={
                                <>
                                  <span class="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                                  Running
                                </>
                              }
                            >
                              <Show
                                when={isLaunching()}
                                fallback={
                                  <>
                                    <IconPlayerPlayFilled size={16} />
                                    Play
                                  </>
                                }
                              >
                                <span class="h-2 w-2 rounded-full bg-[#080a0f] animate-pulse" />
                                Launching…
                              </Show>
                            </Show>
                          </button>

                          <button
                            type="button"
                            onClick={() => navigate(`/instance/${inst.id}`)}
                            classList={{
                              "pressable xmb-glass shrink-0 flex items-center gap-sm rounded-full px-lg py-2.5 text-sm font-medium text-foreground hover:bg-white/15": true,
                              "ring-2 ring-ring ring-offset-2 ring-offset-[#080a0f] bg-white/18 border-white/45 text-white": focusArea() === "actions" && actionIdx() === 1,
                            }}
                          >
                            <IconAdjustmentsFilled size={16} /> Details
                          </button>

                          <Show
                            when={inst.loader !== "Vanilla"}
                            fallback={
                              <button
                                type="button"
                                onClick={() => navigate(`/instance/${inst.id}?edit=loader`)}
                                classList={{
                                  "pressable xmb-glass shrink-0 flex items-center gap-sm rounded-full px-lg py-2.5 text-sm font-medium text-foreground hover:bg-white/15": true,
                                  "ring-2 ring-ring ring-offset-2 ring-offset-[#080a0f] bg-white/18 border-white/45 text-white": focusArea() === "actions" && actionIdx() === 2,
                                }}
                              >
                                <IconPuzzleFilled size={16} /> Add Mod Loader
                              </button>
                            }
                          >
                            <button
                              type="button"
                              onClick={() => navigate(`/mods?instance=${inst.id}`)}
                              classList={{
                                "pressable xmb-glass shrink-0 flex items-center gap-sm rounded-full px-lg py-2.5 text-sm font-medium text-foreground hover:bg-white/15": true,
                                "ring-2 ring-ring ring-offset-2 ring-offset-[#080a0f] bg-white/18 border-white/45 text-white": focusArea() === "actions" && actionIdx() === 2,
                              }}
                            >
                              <IconPuzzleFilled size={16} /> Browse Mods
                            </button>
                          </Show>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOptionIdx(0);
                              setConfirmDelete(false);
                              setFocusArea(focusArea() === "options" ? "rail" : "options");
                            }}
                            class="pressable xmb-glass shrink-0 flex h-10 w-10 items-center justify-center rounded-full text-foreground/80 hover:bg-white/15 hover:text-foreground"
                            aria-label="Quick options"
                          >
                            <IconDotsFilled size={18} />
                          </button>

                          {/* PS3 Triangle / Start Quick Options Popover */}
                          <Show when={focusArea() === "options"}>
                            <div
                              onClick={(e) => e.stopPropagation()}
                              class="material-popover animate-popover-in absolute top-full right-0 z-30 mt-sm w-56 overflow-hidden rounded-2xl py-1"
                            >
                              <button
                                type="button"
                                onClick={() => executeInstanceAction(0)}
                                classList={{
                                  "flex w-full items-center gap-sm px-md py-sm type-body text-foreground hover:bg-white/10": true,
                                  "bg-white/12 font-semibold": optionIdx() === 0,
                                }}
                              >
                                <IconPlayerPlayFilled size={15} /> Play
                              </button>
                              <button
                                type="button"
                                onClick={() => executeInstanceAction(1)}
                                classList={{
                                  "flex w-full items-center gap-sm px-md py-sm type-body text-foreground hover:bg-white/10": true,
                                  "bg-white/12 font-semibold": optionIdx() === 1,
                                }}
                              >
                                <IconAdjustmentsFilled size={15} /> Details
                              </button>
                              <button
                                type="button"
                                onClick={() => executeInstanceAction(2)}
                                classList={{
                                  "flex w-full items-center gap-sm px-md py-sm type-body text-foreground hover:bg-white/10": true,
                                  "bg-white/12 font-semibold": optionIdx() === 2,
                                }}
                              >
                                <IconPuzzleFilled size={15} /> {inst.loader === "Vanilla" ? "Add Mod Loader" : "Browse Mods"}
                              </button>
                              <button
                                type="button"
                                onClick={() => executeInstanceAction(3)}
                                classList={{
                                  "flex w-full items-center gap-sm px-md py-sm type-body text-destructive hover:bg-destructive/15": true,
                                  "bg-destructive/15 font-semibold": optionIdx() === 3,
                                }}
                              >
                                <IconTrashFilled size={15} /> {confirmDelete() ? "Press again to delete" : "Delete…"}
                              </button>
                            </div>
                          </Show>
                        </div>

                        {/* Clean Launch Progress Bar (only while preparing/downloading) */}
                        <Show when={isLaunching() && !isRunning() && progress()} keyed>
                          {(p) => (
                            <div class="xmb-glass flex flex-col gap-sm rounded-2xl px-lg py-md">
                              <div class="flex items-center justify-between type-caption text-foreground/85">
                                <span class="capitalize font-medium">{p.phase}</span>
                                <span class="tabular-nums font-semibold">{p.percent}%</span>
                              </div>
                              <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                                <div
                                  class="h-full rounded-full transition-[width] duration-200 ease-out"
                                  style={{
                                    width: `${p.percent}%`,
                                    background: instItem.accent,
                                    "box-shadow": `0 0 12px ${instItem.accent}88`,
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </Show>

                        {/* Collapsible Output Toggle & Drawer */}
                        <Show when={hasLogsForThis()}>
                          <div class="flex flex-col gap-sm">
                            <button
                              type="button"
                              onClick={() => setShowLogs(!showLogs())}
                              class="pressable xmb-pill self-start gap-sm hover:bg-white/12"
                            >
                              <span
                                class="h-1.5 w-1.5 rounded-full"
                                style={{ background: isRunning() ? "#34d399" : instItem.accent }}
                              />
                              <span class="tabular-nums">
                                {showLogs() ? "Hide Output" : `Output · ${logs().length} lines`}
                              </span>
                            </button>

                            <Show when={showLogs()}>
                              <div class="animate-popover-in flex max-h-48 flex-col overflow-hidden rounded-2xl border border-white/12 bg-black/60 backdrop-blur-xl shadow-2xl">
                                <div class="flex items-center justify-between border-b border-white/10 px-md py-xs type-caption text-foreground/60">
                                  <span class="tabular-nums">Output · {logs().length} lines</span>
                                  <div class="flex items-center gap-md">
                                    <button
                                      type="button"
                                      onClick={() => { setLogs([]); setShowLogs(false); }}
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
                                  <For each={logs().slice(-80)}>
                                    {(log) => {
                                      const isWarn = () => log.level === "Warn" || log.text.includes("/WARN]");
                                      const isErr = () => log.level === "Error" || log.text.includes("/ERROR]");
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
                    );
                  }}
                </Show>

                {/* Non-instance focal views (no eyebrows) */}
                <Show when={item.kind !== "instance"}>
                  <h1 class="text-[clamp(2rem,3.2vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.025em] text-foreground">{item.title}</h1>
                  <p class="text-[15px] leading-relaxed text-foreground/75">{item.subtitle}</p>

                  <Show when={item.kind === "new-instance"}>
                    <button
                      type="button"
                      onClick={activateRailItem}
                      class="pressable self-start rounded-full bg-white px-xl py-sm type-body font-bold text-[#080a0f]"
                    >
                      Create New Instance
                    </button>
                  </Show>

                  <Show when={item.kind === "import-modpack"}>
                    <div class="flex flex-col gap-md">
                      <button
                        type="button"
                        onClick={doImport}
                        class="pressable self-start rounded-full bg-white px-xl py-sm type-body font-bold text-[#080a0f]"
                      >
                        Choose a file
                      </button>
                      <p class="type-caption text-foreground/60">Supported: .mrpack, .zip, .rar</p>
                      <Show when={impProgress()}>
                        {(p) => (
                          <div class="xmb-glass rounded-2xl p-md">
                            <div class="flex items-center justify-between type-caption text-foreground/85">
                              <span class="capitalize">{p().phase}</span>
                              {p().current && <span class="tabular-nums">{p().current}/{p().total}</span>}
                            </div>
                            {p().current && p().total && (
                              <div class="mt-sm h-1.5 overflow-hidden rounded-full bg-white/10">
                                <div
                                  class="h-full rounded-full bg-primary transition-[width] duration-200"
                                  style={{ width: `${(p().current! / p().total!) * 100}%` }}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </Show>
                    </div>
                  </Show>

                  <Show when={item.kind === "browse-mr" || item.kind === "browse-cf" || item.kind === "manage-mods"}>
                    <button
                      type="button"
                      onClick={activateRailItem}
                      class="pressable self-start rounded-full bg-white px-xl py-sm type-body font-bold text-[#080a0f]"
                    >
                      Open
                    </button>
                  </Show>

                  <Show when={item.kind === "msa-login"}>
                    <div class="flex flex-col gap-md">
                      <button
                        type="button"
                        onClick={startLogin}
                        disabled={loginLoading()}
                        class="pressable self-start rounded-full bg-white px-xl py-sm type-body font-bold text-[#080a0f] disabled:opacity-50"
                      >
                        {loginLoading() ? "Waiting for Sign-In..." : "Begin Microsoft Login"}
                      </button>
                      <Show when={deviceCode()}>
                        {(dc) => (
                          <div class="xmb-glass animate-popover-in origin-top-left rounded-2xl p-lg">
                            <p class="type-body text-foreground/80">
                              Open <span class="font-mono text-primary">{dc().verification_uri}</span> and enter:
                            </p>
                            <div class="my-md flex items-center gap-md">
                              <span class="font-mono text-3xl font-semibold tracking-widest text-primary select-all">
                                {dc().user_code}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyCode(dc().user_code)}
                                class="pressable xmb-pill flex items-center gap-xs hover:bg-white/15"
                              >
                                <IconCopyFilled size={14} /> Copy
                              </button>
                            </div>
                          </div>
                        )}
                      </Show>
                    </div>
                  </Show>

                  <Show when={item.kind === "account" && item} keyed>
                    {(acctItem) =>
                      acctItem.kind === "account" ? (
                        <div class="flex flex-col gap-md">
                          <div class="flex flex-wrap gap-sm">
                            <span class="xmb-pill font-mono">{acctItem.account.uuid}</span>
                            {acctItem.account.is_default && <span class="xmb-pill text-primary">Default</span>}
                            {isAccountExpired(acctItem.account) && (
                              <span class="xmb-pill border-amber-400/40 bg-amber-400/15 text-amber-300">
                                Expired
                              </span>
                            )}
                          </div>
                          <Show when={isAccountExpired(acctItem.account)}>
                            <button
                              type="button"
                              onClick={() => {
                                moveItem(0);
                                void startLogin();
                              }}
                              class="pressable self-start rounded-full bg-white px-xl py-sm type-body font-bold text-[#080a0f]"
                            >
                              Re-sign in
                            </button>
                          </Show>
                        </div>
                      ) : null
                    }
                  </Show>

                  <Show when={item.kind === "setting-controls"}>
                    <div class="xmb-glass divide-y divide-white/10 rounded-2xl overflow-hidden">
                      <div class="flex justify-between px-lg py-sm type-body">
                        <span class="text-foreground/80">Category</span>
                        <span class="font-mono type-caption text-foreground/65">← → / LB RB</span>
                      </div>
                      <div class="flex justify-between px-lg py-sm type-body">
                        <span class="text-foreground/80">Item</span>
                        <span class="font-mono type-caption text-foreground/65">↑ ↓ / Scroll</span>
                      </div>
                      <div class="flex justify-between px-lg py-sm type-body">
                        <span class="text-foreground/80">Select / Actions</span>
                        <span class="font-mono type-caption text-foreground/65">A / Enter</span>
                      </div>
                      <div class="flex justify-between px-lg py-sm type-body">
                        <span class="text-foreground/80">Quick Options</span>
                        <span class="font-mono type-caption text-foreground/65">Start</span>
                      </div>
                      <div class="flex justify-between px-lg py-sm type-body">
                        <span class="text-foreground/80">Back</span>
                        <span class="font-mono type-caption text-foreground/65">B / Esc</span>
                      </div>
                    </div>
                  </Show>

                  <Show when={item.kind === "setting-storage"}>
                    <div class="xmb-pill font-mono self-start break-all">{dataDir()}</div>
                  </Show>

                  <Show when={item.kind === "setting-quit"}>
                    <button
                      type="button"
                      onClick={() => unwrap(commands.quitApp()).catch(() => {})}
                      class="pressable self-start rounded-full bg-destructive px-xl py-sm type-body font-semibold text-destructive-foreground"
                    >
                      Quit aikido
                    </button>
                  </Show>
                </Show>
              </Show>
            </div>
          )}
        </Show>
      </Show>

      {/* Bottom Floating Control Hints */}
      <div class="pointer-events-none fixed bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-md rounded-full border border-white/10 bg-black/50 px-lg py-2 backdrop-blur-md text-xs text-foreground/65">
        <span><kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">← →</kbd> category</span>
        <span><kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">↑ ↓</kbd> item</span>
        <span><kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">A / Enter</kbd> select</span>
        <span><kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">B / Esc</kbd> back</span>
        <span><kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">Start</kbd> options</span>
      </div>

      <AuthExpiredModal
        open={authExpiredInstanceId() !== null}
        onClose={() => setAuthExpiredInstanceId(null)}
        onPlayOffline={() => {
          const id = authExpiredInstanceId();
          setAuthExpiredInstanceId(null);
          if (id) void launch(id, true);
        }}
        onSignedIn={(acct) => {
          const id = authExpiredInstanceId();
          setAuthExpiredInstanceId(null);
          setAccounts((prev) =>
            prev.some((a) => a.id === acct.id)
              ? prev.map((a) => (a.id === acct.id ? acct : a))
              : [...prev, acct],
          );
          if (id) void launch(id, false);
        }}
      />
    </div>
  );
}
