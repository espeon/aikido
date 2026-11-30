import { Show, createSignal, onCleanup } from "solid-js";
import { IconClockFilled, IconUserFilled } from "@tabler/icons-solidjs";
import type { MicrosoftAccount } from "../bindings";

function formatXmbDateTime(): string {
  const now = new Date();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const hours = String(now.getHours()).padStart(2, "0");
  const mins = String(now.getMinutes()).padStart(2, "0");
  return `${month}/${day} ${hours}:${mins}`;
}

export function XmbClockBar(props: { account?: MicrosoftAccount | null }) {
  const [clock, setClock] = createSignal(formatXmbDateTime());
  const timer = window.setInterval(() => setClock(formatXmbDateTime()), 30000);
  onCleanup(() => clearInterval(timer));

  return (
    <header
      class="fixed top-6 right-0 z-30 flex items-center gap-md px-lg py-2 backdrop-blur-md text-sm text-white/90"
      style={{
        background: "rgba(0, 0, 0, 0.45)",
        border: "1px solid rgba(255, 255, 255, 0.24)",
        "border-right": "none",
        "border-radius": "5px 0 0 5px",
        "box-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.08)",
      }}
    >
      <Show when={props.account}>
        {(acct) => (
          <>
            <span class="flex items-center gap-xs text-white/85 font-medium">
              <IconUserFilled size={14} class="text-white/75" />
              {acct().username}
            </span>
            <span class="opacity-35">·</span>
          </>
        )}
      </Show>
      <span class="tabular-nums font-medium text-white/95">{clock()}</span>
      <IconClockFilled size={17} class="text-white/90" />
    </header>
  );
}
