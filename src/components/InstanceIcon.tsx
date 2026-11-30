import { Match, Switch, createEffect, createSignal, type Component } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { InstanceSummary } from "../bindings";

export interface McIconMeta {
  id: string;
  label: string;
}

export const MC_ICONS: McIconMeta[] = [
  { id: "minecraft", label: "Minecraft Block" },
  { id: "fabric", label: "Fabric" },
  { id: "quilt", label: "Quilt" },
  { id: "neoforge", label: "NeoForge" },
  { id: "creeper", label: "Creeper" },
  { id: "pickaxe", label: "Pickaxe" },
  { id: "sword", label: "Sword" },
  { id: "ender-eye", label: "Eye of Ender" },
  { id: "nether-star", label: "Nether Star" },
  { id: "potion", label: "Potion" },
  { id: "chest", label: "Chest" },
  { id: "compass", label: "Compass" },
  { id: "command", label: "Command Block" },
];

export type TablerComponent = Component<{ size?: number | string; class?: string }>;
export type TablerRegistry = Record<string, TablerComponent>;

const [tablerIcons, setTablerIcons] = createSignal<TablerRegistry | null>(null);
const [tablerLoading, setTablerLoading] = createSignal(false);
let loadPromise: Promise<TablerRegistry> | null = null;

export function loadTablerRegistry(): Promise<TablerRegistry> {
  if (tablerIcons()) return Promise.resolve(tablerIcons()!);
  if (!loadPromise) {
    setTablerLoading(true);
    loadPromise = import("@tabler/icons-solidjs")
      .then((m) => {
        const reg = m.icons as unknown as TablerRegistry;
        setTablerIcons(reg);
        return reg;
      })
      .finally(() => setTablerLoading(false));
  }
  return loadPromise;
}

export function isTablerLoading(): boolean {
  return tablerLoading();
}

export function getTablerRegistry(): TablerRegistry | null {
  return tablerIcons();
}

let cachedNames: string[] | null = null;
export function getTablerIconNames(): string[] {
  const reg = tablerIcons();
  if (!reg) return [];
  if (!cachedNames) {
    cachedNames = Object.keys(reg)
      .filter((k) => k.startsWith("Icon"))
      .sort((a, b) => {
        const af = a.endsWith("Filled") ? 0 : 1;
        const bf = b.endsWith("Filled") ? 0 : 1;
        if (af !== bf) return af - bf;
        return a.localeCompare(b);
      });
  }
  return cachedNames;
}

export function defaultIconForLoader(loader?: InstanceSummary["loader"]): string {
  if (!loader || loader === "Vanilla") return "mc:minecraft";
  if ("NeoForge" in loader && loader.NeoForge) return "mc:neoforge";
  if ("Quilt" in loader && loader.Quilt) return "mc:quilt";
  if ("Fabric" in loader && loader.Fabric) return "mc:fabric";
  return "mc:minecraft";
}

function McGlyph(props: { id: string; size: number; class?: string }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="currentColor"
      class={props.class}
      aria-hidden="true"
    >
      <Switch
        fallback={
          /* minecraft isometric block */
          <>
            <path d="M12 2.5L20.5 7.2L12 11.9L3.5 7.2L12 2.5Z" />
            <path d="M3 8.8L11.2 13.3V21.5L3 16.8V8.8Z" opacity="0.82" />
            <path d="M21 8.8V16.8L12.8 21.5V13.3L21 8.8Z" opacity="0.62" />
          </>
        }
      >
        <Match when={props.id === "fabric"}>
          {/* stylized Fabric parchment scroll */}
          <path d="M7.5 3.5C5.5 3.5 4 5 4 7V17.5C4 19.5 5.5 21 7.5 21H15.5C17.5 21 19 19.5 19 17.5V15.5H16.5C15.1 15.5 14 14.4 14 13V6.5C14 4.8 15.3 3.5 17 3.5H7.5ZM7.5 7.5H11.5V9.5H7.5V7.5ZM7.5 11.5H11.5V13.5H7.5V11.5Z" />
          <path d="M17.2 3.5C15.9 3.5 14.8 4.6 14.8 5.9V13.2C14.8 14 15.4 14.6 16.2 14.6H19.4C20.2 14.6 20.8 14 20.8 13.2V6.8C20.8 5 19.2 3.5 17.2 3.5Z" opacity="0.72" />
        </Match>

        <Match when={props.id === "quilt"}>
          {/* 4-patch woven quilt emblem */}
          <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2" />
          <rect x="13" y="3.5" width="7.5" height="7.5" rx="2" opacity="0.72" />
          <rect x="3.5" y="13" width="7.5" height="7.5" rx="2" opacity="0.72" />
          <rect x="13" y="13" width="7.5" height="7.5" rx="2" />
        </Match>

        <Match when={props.id === "neoforge"}>
          {/* Stylized forge anvil glyph */}
          <path d="M3 6.5H19L21 9.5H15.5V12.5H18.5L19.5 14.5H15.5L17 19.5H7L8.5 14.5H4.5L5.5 12.5H8.5V9.5H5L3 6.5Z" />
        </Match>

        <Match when={props.id === "creeper"}>
          {/* Creeper face */}
          <path
            fill-rule="evenodd"
            clip-rule="evenodd"
            d="M4 3H20C20.6 3 21 3.4 21 4V20C21 20.6 20.6 21 20 21H4C3.4 21 3 20.6 3 20V4C3 3.4 3.4 3 4 3ZM6 6.5V10.5H10V6.5H6ZM14 6.5V10.5H18V6.5H14ZM10 10.5V13H8V18.5H10.5V16H13.5V18.5H16V13H14V10.5H10Z"
          />
        </Match>

        <Match when={props.id === "pickaxe"}>
          {/* Minecraft pickaxe */}
          <path d="M5.5 4.2C9.8 2.8 14.7 3.9 18.1 7.3C19.6 8.8 20.5 10.6 21 12.6L18.3 13.4C17.8 11.7 16.9 10.2 15.6 8.9C13 6.3 9.2 5.4 5.9 6.6L5.5 4.2Z" />
          <path d="M13.3 9.3L15.1 11.1L5.8 20.4C5.2 21 4.2 21 3.6 20.4C3 19.8 3 18.8 3.6 18.2L13.3 9.3Z" />
        </Match>

        <Match when={props.id === "sword"}>
          {/* Minecraft sword */}
          <path d="M19.8 3.2L20.8 4.2L18.4 10.4L11.6 17.2L6.8 12.4L13.6 5.6L19.8 3.2Z" />
          <path d="M5.2 13.2L10.8 18.8L9.3 20.3L7.5 18.5L5.2 20.8L3.2 18.8L5.5 16.5L3.7 14.7L5.2 13.2Z" opacity="0.82" />
        </Match>

        <Match when={props.id === "ender-eye"}>
          {/* Eye of Ender */}
          <path
            fill-rule="evenodd"
            clip-rule="evenodd"
            d="M12 4.5C6.8 4.5 2.7 8.4 2 12C2.7 15.6 6.8 19.5 12 19.5C17.2 19.5 21.3 15.6 22 12C21.3 8.4 17.2 4.5 12 4.5ZM12 7.5C9.5 7.5 7.5 9.5 7.5 12C7.5 14.5 9.5 16.5 12 16.5C14.5 16.5 16.5 14.5 16.5 12C16.5 9.5 14.5 7.5 12 7.5ZM12 9.5C13.1 9.5 13.6 10.6 13.6 12C13.6 13.4 13.1 14.5 12 14.5C10.9 14.5 10.4 13.4 10.4 12C10.4 10.6 10.9 9.5 12 9.5Z"
          />
        </Match>

        <Match when={props.id === "nether-star"}>
          {/* 4-point Nether Star */}
          <path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z" />
        </Match>

        <Match when={props.id === "potion"}>
          {/* Potion bottle */}
          <path d="M9 3H15V5.5H13.5V8.2L18.4 13.8C19.6 15.2 18.6 17.5 16.8 17.5H16.6V19C16.6 20.1 15.7 21 14.6 21H9.4C8.3 21 7.4 20.1 7.4 19V17.5H7.2C5.4 17.5 4.4 15.2 5.6 13.8L10.5 8.2V5.5H9V3Z" />
        </Match>

        <Match when={props.id === "chest"}>
          {/* Minecraft chest */}
          <path d="M4 5C3.4 5 3 5.4 3 6V10H10.5V8.5H13.5V10H21V6C21 5.4 20.6 5 20 5H4Z" />
          <path d="M3 11.5V18.5C3 19.1 3.4 19.5 4 19.5H20C20.6 19.5 21 19.1 21 18.5V11.5H13.5V13.5H10.5V11.5H3Z" opacity="0.82" />
        </Match>

        <Match when={props.id === "compass"}>
          {/* Compass */}
          <path
            fill-rule="evenodd"
            clip-rule="evenodd"
            d="M12 2.5C6.8 2.5 2.5 6.8 2.5 12C2.5 17.2 6.8 21.5 12 21.5C17.2 21.5 21.5 17.2 21.5 12C21.5 6.8 17.2 2.5 12 2.5ZM15.6 8.4L13.7 13.7L8.4 15.6L10.3 10.3L15.6 8.4Z"
          />
        </Match>

        <Match when={props.id === "command"}>
          {/* Command block */}
          <path
            fill-rule="evenodd"
            clip-rule="evenodd"
            d="M4 3H20C20.6 3 21 3.4 21 4V20C21 20.6 20.6 21 20 21H4C3.4 21 3 20.6 3 20V4C3 3.4 3.4 3 4 3ZM9 7V9H7V11H9V13H7V15H9V17H11V15H13V17H15V15H17V13H15V11H17V9H15V7H13V9H11V7H9ZM11 11H13V13H11V11Z"
          />
        </Match>
      </Switch>
    </svg>
  );
}

export function InstanceIcon(props: {
  iconPath?: string | null;
  loader?: InstanceSummary["loader"];
  size?: number;
  class?: string;
}) {
  const size = () => props.size ?? 24;
  const resolved = () => props.iconPath || defaultIconForLoader(props.loader);

  createEffect(() => {
    if (resolved().startsWith("tabler:") && !tablerIcons()) {
      void loadTablerRegistry();
    }
  });

  const tablerComp = (): TablerComponent | null => {
    const val = resolved();
    if (!val.startsWith("tabler:")) return null;
    const name = val.slice("tabler:".length);
    const reg = tablerIcons();
    return reg?.[name] ?? null;
  };

  const mcId = () => {
    const val = resolved();
    if (val.startsWith("mc:")) return val.slice("mc:".length);
    return defaultIconForLoader(props.loader).slice("mc:".length);
  };

  return (
    <Switch fallback={<McGlyph id={mcId()} size={size()} class={props.class} />}>
      <Match when={tablerComp()}>
        {(Comp) => <Dynamic component={Comp()} size={size()} class={props.class} />}
      </Match>
    </Switch>
  );
}
