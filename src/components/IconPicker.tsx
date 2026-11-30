import { For, Show, createMemo, createSignal, onMount } from "solid-js";
import { Dynamic } from "solid-js/web";
import { IconCircleXFilled, IconSearchFilled } from "@tabler/icons-solidjs";
import type { InstanceSummary } from "../bindings";
import {
  MC_ICONS,
  InstanceIcon,
  defaultIconForLoader,
  getTablerIconNames,
  getTablerRegistry,
  isTablerLoading,
  loadTablerRegistry,
} from "./InstanceIcon";

const MAX_RENDERED_TABLER = 72;

function friendlyName(iconName: string): string {
  return iconName.replace(/^Icon/, "").replace(/Filled$/, "");
}

export function IconPicker(props: {
  value: string | null;
  loader?: InstanceSummary["loader"];
  onSelect: (iconId: string) => void;
  onClose?: () => void;
}) {
  const [query, setQuery] = createSignal("");
  const [filterMode, setFilterMode] = createSignal<"filled" | "all">("filled");

  onMount(() => {
    void loadTablerRegistry();
  });

  const activeValue = () => props.value || defaultIconForLoader(props.loader);

  const matchingTablerNames = createMemo(() => {
    const names = getTablerIconNames();
    const q = query().trim().toLowerCase();
    const filledOnly = filterMode() === "filled";

    const filtered: string[] = [];
    for (const name of names) {
      if (filledOnly && !name.endsWith("Filled")) continue;
      if (q) {
        const clean = friendlyName(name).toLowerCase();
        if (!clean.includes(q) && !name.toLowerCase().includes(q)) continue;
      }
      filtered.push(name);
    }
    return filtered;
  });

  const visibleTablerNames = createMemo(() =>
    matchingTablerNames().slice(0, MAX_RENDERED_TABLER),
  );

  return (
    <div class="xmb-glass animate-popover-in origin-top-left flex flex-col gap-md rounded-2xl p-lg max-h-[420px] overflow-hidden">
      <div class="flex items-center justify-between gap-md">
        <span class="type-headline text-foreground">Choose Icon</span>
        <div class="flex items-center gap-xs">
          <Show when={props.value}>
            <button
              type="button"
              onClick={() => props.onSelect("")}
              class="pressable rounded-full px-md py-1 type-caption text-foreground/70 hover:bg-white/10 hover:text-foreground"
            >
              Reset Default
            </button>
          </Show>
          <Show when={props.onClose}>
            <button
              type="button"
              onClick={props.onClose}
              class="pressable flex h-8 w-8 items-center justify-center rounded-lg text-foreground/65 hover:bg-white/10 hover:text-foreground"
              aria-label="Close icon picker"
            >
              <IconCircleXFilled size={18} />
            </button>
          </Show>
        </div>
      </div>

      {/* Built-in Minecraft & Loader monochrome icons */}
      <div class="flex flex-col gap-xs">
        <span class="type-caption text-foreground/60">Minecraft &amp; Loaders</span>
        <div class="grid grid-cols-6 sm:grid-cols-12 gap-xs">
          <For each={MC_ICONS}>
            {(mc) => {
              const id = `mc:${mc.id}`;
              const isSelected = () => activeValue() === id;
              return (
                <button
                  type="button"
                  title={mc.label}
                  onClick={() => props.onSelect(id)}
                  classList={{
                    "pressable flex h-10 w-full items-center justify-center rounded-xl transition-colors": true,
                    "bg-white text-[#080a0f] ring-2 ring-white/70": isSelected(),
                    "bg-white/8 text-white/80 hover:bg-white/15 hover:text-white": !isSelected(),
                  }}
                >
                  <InstanceIcon iconPath={id} size={20} />
                </button>
              );
            }}
          </For>
        </div>
      </div>

      {/* Tabler Search & Grid */}
      <div class="flex flex-col gap-sm min-h-0 flex-1">
        <div class="flex items-center gap-sm">
          <div class="relative flex-1">
            <IconSearchFilled
              size={16}
              class="pointer-events-none absolute left-md top-1/2 -translate-y-1/2 text-foreground/50"
            />
            <input
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder="Search all Tabler icons..."
              class="w-full rounded-xl border border-white/15 bg-black/35 py-sm pl-9 pr-8 type-body text-foreground placeholder:text-foreground/45"
            />
            <Show when={query().length > 0}>
              <button
                type="button"
                onClick={() => setQuery("")}
                class="pressable absolute right-2 top-1/2 -translate-y-1/2 text-foreground/55 hover:text-foreground"
                aria-label="Clear icon search"
              >
                <IconCircleXFilled size={15} />
              </button>
            </Show>
          </div>

          <div class="flex rounded-xl border border-white/15 bg-black/30 p-0.5">
            <button
              type="button"
              onClick={() => setFilterMode("filled")}
              classList={{
                "pressable rounded-lg px-md py-1 type-caption font-semibold transition-colors": true,
                "bg-white/15 text-foreground": filterMode() === "filled",
                "text-foreground/55 hover:text-foreground": filterMode() !== "filled",
              }}
            >
              Filled
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              classList={{
                "pressable rounded-lg px-md py-1 type-caption font-semibold transition-colors": true,
                "bg-white/15 text-foreground": filterMode() === "all",
                "text-foreground/55 hover:text-foreground": filterMode() !== "all",
              }}
            >
              All
            </button>
          </div>
        </div>

        <Show
          when={!isTablerLoading() && getTablerRegistry()}
          fallback={<p class="type-caption text-foreground/60 py-md">Loading Tabler icons...</p>}
        >
          <div class="flex items-center justify-between type-caption text-foreground/55">
            <span>
              {matchingTablerNames().length > MAX_RENDERED_TABLER
                ? `Showing ${MAX_RENDERED_TABLER} of ${matchingTablerNames().length.toLocaleString()} — type to narrow`
                : `${matchingTablerNames().length.toLocaleString()} matching icons`}
            </span>
          </div>
          <div class="grid grid-cols-8 sm:grid-cols-10 gap-xs overflow-y-auto pr-1 min-h-0 flex-1">
            <For each={visibleTablerNames()}>
              {(name) => {
                const id = `tabler:${name}`;
                const isSelected = () => activeValue() === id;
                const Comp = () => getTablerRegistry()?.[name];
                return (
                  <Show when={Comp()}>
                    {(C) => (
                      <button
                        type="button"
                        title={friendlyName(name)}
                        onClick={() => props.onSelect(id)}
                        classList={{
                          "pressable flex h-10 w-full items-center justify-center rounded-xl transition-colors": true,
                          "bg-white text-[#080a0f] ring-2 ring-white/70": isSelected(),
                          "bg-white/8 text-white/80 hover:bg-white/15 hover:text-white": !isSelected(),
                        }}
                      >
                        <Dynamic component={C()} size={20} />
                      </button>
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
