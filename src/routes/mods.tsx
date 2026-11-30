import {
  For,
  Show,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  onMount,
} from "solid-js";
import { useNavigate, useSearchParams } from "@solidjs/router";
import {
  IconArrowsLeftRight,
  IconChevronLeft,
  IconCircleCheckFilled,
  IconCircleXFilled,
  IconDownloadFilled,
  IconLoader,
  IconPuzzleFilled,
  IconSearchFilled,
} from "@tabler/icons-solidjs";
import { commands } from "../bindings";
import type { CfModFile, CfModInfo, MicrosoftAccount, SearchHit } from "../bindings";
import { isPressed, useButton } from "../input/gamepad";
import { prefersReducedMotion } from "../motion/spring";
import { showToast } from "../components/Toast";
import { XmbClockBar } from "../components/XmbClockBar";
import { setBackdropAccent } from "../components/XmbBackdrop";
import { unwrap } from "../utils";

type ModRailRow =
  | { kind: "search"; id: string; title: string; subtitle: string }
  | { kind: "source"; id: string; title: string; subtitle: string }
  | { kind: "mr-hit"; id: string; hit: SearchHit }
  | { kind: "cf-hit"; id: string; hit: CfModInfo };

function formatDownloads(n: number | null | undefined): string {
  if (n == null) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

function isTypingTarget(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
}

export default function ModBrowser() {
  const [searchParams] = useSearchParams<{ instance?: string; source?: string }>();
  const navigate = useNavigate();

  const instanceId = () => searchParams.instance || "";
  const initialSource = () =>
    searchParams.source === "curseforge" ? "curseforge" : "modrinth";

  const [query, setQuery] = createSignal("");
  const [source, setSource] = createSignal<"modrinth" | "curseforge">(initialSource());
  const [mrResults, setMrResults] = createSignal<SearchHit[]>([]);
  const [cfResults, setCfResults] = createSignal<CfModInfo[]>([]);
  const [searching, setSearching] = createSignal(false);
  const [searched, setSearched] = createSignal(false);
  const [installing, setInstalling] = createSignal<Set<string>>(new Set());
  const [accounts, setAccounts] = createSignal<MicrosoftAccount[]>([]);
  const [cfFilesCache, setCfFilesCache] = createSignal<Record<number, CfModFile[]>>({});
  const [activeIdx, setActiveIdx] = createSignal(0);

  let searchInput!: HTMLInputElement;
  let lastMouseX = -1;
  let lastMouseY = -1;
  const fetchingCfIds = new Set<number>();

  const backHref = () => (instanceId() ? `/instance/${instanceId()}` : "/");

  const [instance, { refetch: refetchInstance }] = createResource(
    () => instanceId() || null,
    async (id) => unwrap(commands.getInstance(id)),
  );

  const mcVersion = () => instance()?.summary.minecraft_version || "1.21.1";
  const loader = () => {
    const l = instance()?.summary.loader;
    if (!l || l === "Vanilla") return "vanilla";
    if (typeof l === "object" && "NeoForge" in l && l.NeoForge) return "neoforge";
    if (typeof l === "object" && "Quilt" in l && l.Quilt) return "quilt";
    return "fabric";
  };

  const defaultAccount = createMemo(
    () => accounts().find((a) => a.is_default) ?? accounts()[0] ?? null,
  );

  const installedMrIds = createMemo(() => {
    const mods = instance()?.mods ?? [];
    return new Set(
      mods
        .filter((m) => (m.source as { Modrinth?: { project_id: string } }).Modrinth)
        .map((m) => (m.source as { Modrinth: { project_id: string } }).Modrinth.project_id),
    );
  });

  const installedCfIds = createMemo(() => {
    const mods = instance()?.mods ?? [];
    return new Set(
      mods
        .filter((m) => (m.source as { CurseForge?: { project_id: string } }).CurseForge)
        .map((m) =>
          parseInt(
            (m.source as { CurseForge: { project_id: string } }).CurseForge.project_id,
          ),
        ),
    );
  });

  const results = () => (source() === "modrinth" ? mrResults() : cfResults());

  const rows = createMemo<ModRailRow[]>(() => {
    const list: ModRailRow[] = [
      {
        kind: "search",
        id: "action-search",
        title: query().trim() ? `"${query().trim()}"` : "Search Mods",
        subtitle: searching()
          ? "Searching…"
          : `Search ${source() === "modrinth" ? "Modrinth" : "CurseForge"} for MC ${mcVersion()}`,
      },
      {
        kind: "source",
        id: "action-source",
        title: source() === "modrinth" ? "Modrinth" : "CurseForge",
        subtitle: "Press A / Enter or ← → to switch source",
      },
    ];

    if (source() === "modrinth") {
      for (const hit of mrResults()) {
        list.push({ kind: "mr-hit", id: `mr-${hit.project_id}`, hit });
      }
    } else {
      for (const hit of cfResults()) {
        list.push({ kind: "cf-hit", id: `cf-${hit.id}`, hit });
      }
    }

    return list;
  });

  const activeRow = createMemo<ModRailRow | null>(() => {
    const list = rows();
    if (list.length === 0) return null;
    const idx = Math.max(0, Math.min(list.length - 1, activeIdx()));
    return list[idx];
  });

  // Clamp activeIdx cleanly when results change
  createEffect(() => {
    const len = rows().length;
    if (len > 0 && activeIdx() >= len) {
      setActiveIdx(len - 1);
    }
  });

  // Lazy-fetch CurseForge files when a CF result becomes active
  createEffect(() => {
    const row = activeRow();
    if (!row || row.kind !== "cf-hit") return;
    const modId = row.hit.id;
    if (cfFilesCache()[modId] || fetchingCfIds.has(modId)) return;
    fetchingCfIds.add(modId);
    unwrap(commands.getCfFiles(modId))
      .then((files) => {
        setCfFilesCache((prev) => ({ ...prev, [modId]: files }));
      })
      .catch(() => {})
      .finally(() => {
        fetchingCfIds.delete(modId);
      });
  });

  const accent = () => (source() === "modrinth" ? "#10b981" : "#f59e0b");

  function moveRow(next: number) {
    const len = rows().length;
    if (len === 0) return;
    const clamped = Math.max(0, Math.min(len - 1, next));
    if (clamped !== activeIdx()) {
      setActiveIdx(clamped);
    }
  }

  function handleBack() {
    if (document.activeElement === searchInput) {
      searchInput.blur();
      return;
    }
    navigate(backHref());
  }

  function switchSource(next: "modrinth" | "curseforge") {
    if (source() === next) return;
    setSource(next);
    setBackdropAccent(next === "modrinth" ? "#10b981" : "#f59e0b");
    setMrResults([]);
    setCfResults([]);
    setSearched(false);
    setActiveIdx(1);
    if (query().trim()) {
      void search();
    }
  }

  async function search() {
    if (!query().trim()) {
      searchInput?.focus();
      return;
    }
    setSearching(true);
    setSearched(true);
    try {
      if (source() === "modrinth") {
        const res = await unwrap(commands.searchMods(query().trim(), loader(), mcVersion()));
        setMrResults(res);
        if (res.length > 0) {
          searchInput?.blur();
          setActiveIdx(2);
        }
      } else {
        const res = await unwrap(
          commands.searchCfMods(query().trim(), loader(), mcVersion()),
        );
        setCfResults(res);
        if (res.length > 0) {
          searchInput?.blur();
          setActiveIdx(2);
        }
      }
    } catch {
      showToast("Search failed", "error");
    }
    setSearching(false);
  }

  async function installMr(projectId: string) {
    if (!instanceId()) {
      showToast("Open an instance to install mods", "info");
      return;
    }
    if (installedMrIds().has(projectId) || installing().has(projectId)) return;
    setInstalling((prev) => new Set([...prev, projectId]));
    try {
      const versions = await unwrap(
        commands.getModVersions(projectId, loader(), mcVersion()),
      );
      const version = versions[0];
      if (!version) throw new Error("No compatible version found");
      await unwrap(commands.installMod(instanceId(), version.id));
      showToast("Installed", "success");
      refetchInstance();
    } catch (e) {
      showToast(`Failed: ${e}`, "error");
    }
    setInstalling((prev) => {
      const s = new Set(prev);
      s.delete(projectId);
      return s;
    });
  }

  async function installCfVersion(modId: number, fileId: number) {
    if (!instanceId()) {
      showToast("Open an instance to install mods", "info");
      return;
    }
    const key = `cf-${modId}`;
    if (installing().has(key)) return;
    setInstalling((prev) => new Set([...prev, key]));
    try {
      await unwrap(commands.installCfMod(instanceId(), modId, fileId));
      showToast("Installed", "success");
      refetchInstance();
    } catch (e) {
      showToast(`Failed: ${e}`, "error");
    }
    setInstalling((prev) => {
      const s = new Set(prev);
      s.delete(key);
      return s;
    });
  }

  async function installCf(modId: number) {
    if (!instanceId()) {
      showToast("Open an instance to install mods", "info");
      return;
    }
    const key = `cf-${modId}`;
    if (installedCfIds().has(modId) || installing().has(key)) return;
    setInstalling((prev) => new Set([...prev, key]));
    try {
      let files = cfFilesCache()[modId];
      if (!files) {
        files = await unwrap(commands.getCfFiles(modId));
        setCfFilesCache((prev) => ({ ...prev, [modId]: files! }));
      }
      const file = files.find(
        (f) => f.is_available && f.game_versions.some((v) => v === mcVersion()),
      );
      if (!file) throw new Error("No compatible version found");
      await unwrap(commands.installCfMod(instanceId(), modId, file.id));
      showToast("Installed", "success");
      refetchInstance();
    } catch (e) {
      showToast(`Failed: ${e}`, "error");
    }
    setInstalling((prev) => {
      const s = new Set(prev);
      s.delete(key);
      return s;
    });
  }

  function activateRow(row: ModRailRow | null) {
    if (!row) return;
    switch (row.kind) {
      case "search":
        searchInput?.focus();
        break;
      case "source":
        switchSource(source() === "modrinth" ? "curseforge" : "modrinth");
        break;
      case "mr-hit":
        void installMr(row.hit.project_id);
        break;
      case "cf-hit":
        void installCf(row.hit.id);
        break;
    }
  }

  let modsDisposed = false;
  let modsNavInterval: number | undefined;
  let modsOnKeyDownRef: ((e: KeyboardEvent) => void) | undefined;

  onCleanup(() => {
    modsDisposed = true;
    if (modsNavInterval !== undefined) clearInterval(modsNavInterval);
    if (modsOnKeyDownRef) window.removeEventListener("keydown", modsOnKeyDownRef);
  });

  onMount(async () => {
    setBackdropAccent(accent());

    try {
      setAccounts(await unwrap(commands.listAccounts()));
    } catch {}
    if (modsDisposed) return;

    let lastNav = 0;
    modsNavInterval = window.setInterval(() => {
      if (isTypingTarget()) return;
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
        if (row?.kind === "source") {
          switchSource(source() === "modrinth" ? "curseforge" : "modrinth");
          lastNav = now;
        }
      }
    }, 80);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat && (e.key === "Enter" || e.key === "Escape")) return;
      if (isTypingTarget()) {
        if (e.key === "Escape") {
          (document.activeElement as HTMLElement)?.blur();
        }
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        searchInput?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveRow(activeIdx() - 1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moveRow(activeIdx() + 1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const row = activeRow();
        if (row?.kind === "source") {
          e.preventDefault();
          switchSource(source() === "modrinth" ? "curseforge" : "modrinth");
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        activateRow(activeRow());
      } else if (e.key === "Escape" || e.key === "Backspace") {
        e.preventDefault();
        handleBack();
      }
    };

    modsOnKeyDownRef = onKeyDown;
    window.addEventListener("keydown", onKeyDown);
  });

  useButton("A", () => {
    if (isTypingTarget()) return;
    activateRow(activeRow());
  });

  useButton("B", () => {
    handleBack();
  });

  let wheelLock = 0;
  function onWheel(e: WheelEvent) {
    const target = e.target as HTMLElement | null;
    if (target && target.closest(".xmb-scroll-panel")) return;
    const now = performance.now();
    if (now - wheelLock < 95) return;
    if (Math.abs(e.deltaY) > 10) {
      wheelLock = now;
      moveRow(activeIdx() + (e.deltaY > 0 ? 1 : -1));
    }
  }

  function renderRowGlyph(row: ModRailRow, size: number) {
    if (row.kind === "search") return <IconSearchFilled size={size} />;
    if (row.kind === "source") return <IconArrowsLeftRight size={size} />;
    const iconUrl = row.kind === "mr-hit" ? row.hit.icon_url : row.hit.logo_url;
    if (iconUrl) {
      return (
        <img
          src={iconUrl}
          alt=""
          class="rounded-md object-cover"
          style={{ width: `${size + 6}px`, height: `${size + 6}px` }}
        />
      );
    }
    return <IconPuzzleFilled size={size} />;
  }

  const hintAcceptLabel = () => {
    const row = activeRow();
    if (!row) return "select";
    if (row.kind === "search") return "search";
    if (row.kind === "source") return "switch";
    return "install";
  };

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
        onClick={() => navigate(backHref())}
        class="pressable fixed top-6 left-[164px] -ml-3 z-30 flex items-center gap-xs rounded-full px-3 py-1.5 text-sm font-medium text-white/70 hover:bg-white/10 hover:text-white"
        aria-label="Back"
      >
        <IconChevronLeft size={17} />
        {instance()?.summary.name ?? "Library"}
      </button>

      {/* Shared PS3 top-right flush status bar */}
      <XmbClockBar account={defaultAccount()} />

      {/* Compact glass search input bar anchored above right detail pane */}
      <div class="fixed top-[14%] right-12 left-[596px] z-20 max-w-[600px]">
        <div class="flex items-center gap-sm">
          <div class="relative flex-1">
            <IconSearchFilled
              size={17}
              class="pointer-events-none absolute left-md top-1/2 -translate-y-1/2 text-white/50"
            />
            <input
              ref={searchInput}
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void search();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              placeholder={`Search ${source() === "modrinth" ? "Modrinth" : "CurseForge"} mods… (press /)`}
              class="w-full rounded-full border border-white/18 bg-black/45 py-2.5 pl-10 pr-9 type-body text-foreground placeholder:text-foreground/45 backdrop-blur-md focus:border-white/40 focus:outline-none"
            />
            <Show when={query().length > 0}>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSearched(false);
                  setMrResults([]);
                  setCfResults([]);
                  setActiveIdx(0);
                }}
                class="pressable absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-foreground/55 hover:bg-white/10 hover:text-foreground"
                aria-label="Clear search"
              >
                <IconCircleXFilled size={16} />
              </button>
            </Show>
          </div>
          <button
            type="button"
            onClick={() => void search()}
            disabled={searching()}
            class="pressable shrink-0 flex items-center gap-xs rounded-full bg-white px-lg py-2.5 text-sm font-bold text-[#080a0f] shadow-lg hover:bg-white/90 disabled:opacity-50"
          >
            {searching() ? (
              <>
                <IconLoader size={15} class="animate-spin" /> Searching…
              </>
            ) : (
              "Search"
            )}
          </button>
        </div>
      </div>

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
              const offsetY = () => {
                const delta = diff();
                if (delta === 0) return 0;
                if (delta > 0) return 74 + (delta - 1) * 60;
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

              const contentOpacity = () =>
                isActive()
                  ? "1"
                  : String(Math.max(0.5, 0.78 - Math.abs(diff()) * 0.045));

              const isInstalled = () =>
                row.kind === "mr-hit"
                  ? installedMrIds().has(row.hit.project_id)
                  : row.kind === "cf-hit"
                    ? installedCfIds().has(row.hit.id)
                    : false;

              const hitTitle = () =>
                row.kind === "mr-hit"
                  ? row.hit.title
                  : row.kind === "cf-hit"
                    ? row.hit.name
                    : row.title;

              const hitDownloads = () =>
                row.kind === "mr-hit"
                  ? row.hit.downloads
                  : row.kind === "cf-hit"
                    ? row.hit.download_count
                    : null;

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
                            background:
                              "radial-gradient(circle at 50% 20%, rgba(255,255,255,0.28), rgba(255,255,255,0.06) 70%)",
                            border: "1px solid rgba(255,255,255,0.5)",
                            "box-shadow": `inset 0 1px 0 rgba(255,255,255,0.45), 0 8px 24px rgba(0,0,0,0.45), 0 0 22px ${accent()}44`,
                            color: "#ffffff",
                          }
                        : {
                            width: "72px",
                            height: "46px",
                            opacity: contentOpacity(),
                            color: "rgba(255, 255, 255, 0.88)",
                          }
                    }
                  >
                    {renderRowGlyph(row, isActive() ? 26 : 22)}
                  </div>

                  <div class="min-w-0 flex-1">
                    <Show
                      when={row.kind === "mr-hit" || row.kind === "cf-hit"}
                      fallback={
                        <div style={{ opacity: contentOpacity() }}>
                          <p
                            class={
                              isActive()
                                ? "text-[20px] leading-tight font-bold truncate text-white"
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
                      <>
                        <div class="flex items-center gap-1.5 min-w-0">
                          <p
                            class={
                              isActive()
                                ? "shrink-0 max-w-[205px] truncate text-[19px] leading-tight font-bold text-white"
                                : "shrink-0 max-w-[205px] truncate text-[16px] leading-tight font-medium text-white/90"
                            }
                            style={{
                              opacity: contentOpacity(),
                              ...(isActive()
                                ? {
                                    "text-shadow":
                                      "0 0 14px rgba(255,255,255,0.38), 0 2px 6px rgba(0,0,0,0.9)",
                                  }
                                : { "text-shadow": "0 1px 6px rgba(0,0,0,0.9)" }),
                            }}
                          >
                            {hitTitle()}
                          </p>
                          <Show when={hitDownloads() != null}>
                            <span
                              class="min-w-0 shrink truncate text-xs tabular-nums text-white/60"
                              style={{ opacity: contentOpacity() }}
                            >
                              {formatDownloads(hitDownloads())}
                            </span>
                          </Show>
                          <Show when={isInstalled()}>
                            <span
                              class="shrink-0 flex items-center gap-0.5 rounded-full border border-emerald-300/60 bg-emerald-500/25 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-100"
                              style={{ opacity: "0.95" }}
                            >
                              <IconCircleCheckFilled size={11} />
                              Installed
                            </span>
                          </Show>
                        </div>
                        <Show when={isActive()}>
                          <p
                            class="mt-0.5 text-xs truncate text-white/72"
                            style={{ "text-shadow": "0 1px 6px rgba(0,0,0,0.9)" }}
                          >
                            by {row.kind === "mr-hit" ? row.hit.author : row.kind === "cf-hit" ? row.hit.author : ""}
                          </p>
                        </Show>
                      </>
                    </Show>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </div>

      {/* Right Focal Detail Area anchored cleanly to the pinned focal Y */}
      <div class="xmb-3d-item focal-enter fixed top-[calc(34%-28px)] right-12 left-[596px] z-20 max-w-[600px] flex flex-col gap-md">
        <Show
          when={activeRow()?.kind === "mr-hit" || activeRow()?.kind === "cf-hit"}
          fallback={
            <div class="flex flex-col gap-md">
              <h1 class="text-[clamp(2rem,3.2vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.025em] text-foreground">
                Browse Mods
              </h1>
              <div class="flex flex-wrap items-center gap-sm tabular-nums">
                <Show when={instance()}>
                  {(inst) => <span class="xmb-pill text-[13px]">{inst().summary.name}</span>}
                </Show>
                <span class="xmb-pill text-[13px]">Minecraft {mcVersion()}</span>
                <span class="xmb-pill text-[13px] capitalize">{loader()}</span>
                <span class="xmb-pill text-[13px]">
                  {source() === "modrinth" ? "Modrinth" : "CurseForge"}
                </span>
              </div>
              <Show
                when={searched() && !searching() && results().length === 0}
                fallback={
                  <p class="type-body text-foreground/70">
                    {searching()
                      ? "Searching…"
                      : "Type a query above or press A / Enter to search."}
                  </p>
                }
              >
                <p class="type-body text-foreground/70">
                  No mods found for "{query()}".
                </p>
              </Show>
            </div>
          }
        >
          <Show when={activeRow()?.kind === "mr-hit" && activeRow()} keyed>
            {(row) => {
              const hit = row.kind === "mr-hit" ? row.hit : null;
              if (!hit) return null;
              const isInstalled = () => installedMrIds().has(hit.project_id);
              const isInstalling = () => installing().has(hit.project_id);
              return (
                <div class="flex flex-col gap-md">
                  <p class="text-xs font-medium tracking-wide text-white/55 truncate">
                    {instance()?.summary.name ?? "Mod Browser"} · Minecraft {mcVersion()} ·{" "}
                    {loader()}
                  </p>

                  <div class="flex items-start gap-lg">
                    <div class="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/20 bg-white/10 text-white shadow-lg">
                      <Show
                        when={hit.icon_url}
                        fallback={<IconPuzzleFilled size={28} />}
                      >
                        {(url) => (
                          <img src={url()} alt="" class="h-full w-full object-cover" />
                        )}
                      </Show>
                    </div>
                    <div class="min-w-0 flex-1">
                      <h1 class="text-[clamp(1.75rem,2.8vw,2.35rem)] font-bold leading-[1.1] tracking-[-0.02em] text-foreground truncate">
                        {hit.title}
                      </h1>
                      <div class="mt-sm flex flex-wrap items-center gap-sm tabular-nums">
                        <span class="xmb-pill text-[13px]">by {hit.author}</span>
                        <span class="xmb-pill text-[13px]">
                          {hit.downloads.toLocaleString()} downloads
                        </span>
                        <span class="xmb-pill text-[13px]">Modrinth</span>
                        <Show when={isInstalled()}>
                          <span class="flex items-center gap-xs rounded-full border border-emerald-300/60 bg-emerald-500/25 px-3 py-1 text-xs font-semibold text-emerald-100">
                            <IconCircleCheckFilled size={13} /> Installed
                          </span>
                        </Show>
                      </div>
                    </div>
                  </div>

                  <p class="type-body text-foreground/80 leading-relaxed max-w-prose">
                    {hit.description}
                  </p>

                  <div class="flex items-center gap-md pt-xs">
                    <button
                      type="button"
                      onClick={() => void installMr(hit.project_id)}
                      disabled={isInstalling() || isInstalled() || !instanceId()}
                      class="pressable flex items-center gap-sm rounded-full bg-white px-xl py-2.5 text-sm font-bold text-[#080a0f] shadow-lg hover:bg-white/90 disabled:opacity-50"
                    >
                      <Show
                        when={!isInstalled()}
                        fallback={
                          <>
                            <IconCircleCheckFilled size={16} /> Installed
                          </>
                        }
                      >
                        {isInstalling() ? (
                          <>
                            <IconLoader size={16} class="animate-spin" /> Installing…
                          </>
                        ) : (
                          <>
                            <IconDownloadFilled size={16} /> Install Latest
                          </>
                        )}
                      </Show>
                    </button>
                    <Show when={!instanceId()}>
                      <span class="type-caption text-white/55">
                        Open from an instance to install mods.
                      </span>
                    </Show>
                  </div>
                </div>
              );
            }}
          </Show>

          <Show when={activeRow()?.kind === "cf-hit" && activeRow()} keyed>
            {(row) => {
              const hit = row.kind === "cf-hit" ? row.hit : null;
              if (!hit) return null;
              const isInstalled = () => installedCfIds().has(hit.id);
              const key = `cf-${hit.id}`;
              const isInstalling = () => installing().has(key);
              const files = () =>
                (cfFilesCache()[hit.id] ?? [])
                  .filter((f) => f.is_available)
                  .slice(0, 8);
              return (
                <div class="flex flex-col gap-md">
                  <p class="text-xs font-medium tracking-wide text-white/55 truncate">
                    {instance()?.summary.name ?? "Mod Browser"} · Minecraft {mcVersion()} ·{" "}
                    {loader()}
                  </p>

                  <div class="flex items-start gap-lg">
                    <div class="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/20 bg-white/10 text-white shadow-lg">
                      <Show
                        when={hit.logo_url}
                        fallback={<IconPuzzleFilled size={28} />}
                      >
                        {(url) => (
                          <img src={url()} alt="" class="h-full w-full object-cover" />
                        )}
                      </Show>
                    </div>
                    <div class="min-w-0 flex-1">
                      <h1 class="text-[clamp(1.75rem,2.8vw,2.35rem)] font-bold leading-[1.1] tracking-[-0.02em] text-foreground truncate">
                        {hit.name}
                      </h1>
                      <div class="mt-sm flex flex-wrap items-center gap-sm tabular-nums">
                        <span class="xmb-pill text-[13px]">by {hit.author}</span>
                        <span class="xmb-pill text-[13px]">
                          {(hit.download_count ?? 0).toLocaleString()} downloads
                        </span>
                        <span class="xmb-pill text-[13px]">CurseForge</span>
                        <Show when={isInstalled()}>
                          <span class="flex items-center gap-xs rounded-full border border-emerald-300/60 bg-emerald-500/25 px-3 py-1 text-xs font-semibold text-emerald-100">
                            <IconCircleCheckFilled size={13} /> Installed
                          </span>
                        </Show>
                      </div>
                    </div>
                  </div>

                  <p class="type-body text-foreground/80 leading-relaxed max-w-prose">
                    {hit.summary}
                  </p>

                  <div class="flex items-center gap-md pt-xs">
                    <button
                      type="button"
                      onClick={() => void installCf(hit.id)}
                      disabled={isInstalling() || isInstalled() || !instanceId()}
                      class="pressable flex items-center gap-sm rounded-full bg-white px-xl py-2.5 text-sm font-bold text-[#080a0f] shadow-lg hover:bg-white/90 disabled:opacity-50"
                    >
                      <Show
                        when={!isInstalled()}
                        fallback={
                          <>
                            <IconCircleCheckFilled size={16} /> Installed
                          </>
                        }
                      >
                        {isInstalling() ? (
                          <>
                            <IconLoader size={16} class="animate-spin" /> Installing…
                          </>
                        ) : (
                          <>
                            <IconDownloadFilled size={16} /> Install Latest
                          </>
                        )}
                      </Show>
                    </button>
                    <Show when={!instanceId()}>
                      <span class="type-caption text-white/55">
                        Open from an instance to install mods.
                      </span>
                    </Show>
                  </div>

                  <Show when={files().length > 0}>
                    <div class="xmb-scroll-panel flex flex-col gap-xs pt-xs">
                      <span class="type-caption font-medium text-white/55">
                        Available files
                      </span>
                      <div class="flex flex-wrap gap-xs">
                        <For each={files()}>
                          {(fv) => (
                            <button
                              type="button"
                              onClick={() => void installCfVersion(hit.id, fv.id)}
                              disabled={isInstalling() || !instanceId()}
                              class="pressable xmb-pill hover:bg-white/15 disabled:opacity-45"
                            >
                              {fv.display_name}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>
                </div>
              );
            }}
          </Show>
        </Show>
      </div>

      {/* Dynamic Bottom Controller Hint Bar */}
      <div class="pointer-events-none fixed bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-md rounded-full border border-white/10 bg-black/50 px-lg py-2 backdrop-blur-md text-xs text-foreground/65">
        <span>
          <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">↑ ↓</kbd>{" "}
          navigate
        </span>
        <Show when={activeRow()?.kind === "source"}>
          <span>
            <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">
              ← →
            </kbd>{" "}
            switch
          </span>
        </Show>
        <span>
          <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">
            A / Enter
          </kbd>{" "}
          {hintAcceptLabel()}
        </span>
        <span>
          <kbd class="rounded border border-white/20 px-1 font-mono text-[10px]">
            B / Esc
          </kbd>{" "}
          back
        </span>
      </div>

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        .animate-spin { animation: spin 1s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .animate-spin { animation: none; } }
      `}</style>
    </div>
  );
}
