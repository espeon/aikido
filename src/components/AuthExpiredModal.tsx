import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import {
  IconAlertTriangleFilled,
  IconCircleXFilled,
  IconCopyFilled,
} from "@tabler/icons-solidjs";
import { listen } from "@tauri-apps/api/event";
import { commands } from "../bindings";
import type { DeviceCodeInfo, MicrosoftAccount } from "../bindings";
import { isPressed, useButton } from "../input/gamepad";
import { unwrap } from "../utils";
import { showToast } from "./Toast";

export interface AuthExpiredModalProps {
  open: boolean;
  onClose: () => void;
  onPlayOffline: () => void;
  onSignedIn: (account: MicrosoftAccount) => void;
}

export function AuthExpiredModal(props: AuthExpiredModalProps) {
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  const [loading, setLoading] = createSignal(false);
  const [deviceCode, setDeviceCode] = createSignal<DeviceCodeInfo | null>(null);

  createEffect(() => {
    if (!props.open) {
      setDeviceCode(null);
      setLoading(false);
      setSelectedIdx(0);
    }
  });

  async function startLogin() {
    if (loading()) return;
    setLoading(true);
    try {
      const code = await unwrap(commands.beginMsaLogin());
      if (props.open) {
        setDeviceCode(code);
      }
    } catch (e) {
      showToast(String(e), "error");
      setLoading(false);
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

  function activateAction(idx: number) {
    if (idx === 0) {
      void startLogin();
    } else if (idx === 1) {
      props.onPlayOffline();
    } else if (idx === 2) {
      props.onClose();
    }
  }

  let disposed = false;
  const cleanups: Array<() => void> = [];

  onCleanup(() => {
    disposed = true;
    for (const fn of cleanups) fn();
  });

  onMount(async () => {
    const reg = async <T,>(ev: string, fn: (payload: T) => void) => {
      const u = await listen<T>(ev, (e) => fn(e.payload));
      if (disposed) u();
      else cleanups.push(u);
    };

    await reg<MicrosoftAccount>("login-completed", (acct) => {
      if (!props.open) return;
      setDeviceCode(null);
      setLoading(false);
      props.onSignedIn(acct);
    });

    await reg<string>("login-failed", (msg) => {
      if (!props.open) return;
      setDeviceCode(null);
      setLoading(false);
      showToast(msg, "error");
    });

    if (disposed) return;

    let lastNav = 0;
    const navInterval = window.setInterval(() => {
      if (!props.open || deviceCode() !== null) return;
      const now = Date.now();
      if (now - lastNav < 180) return;

      const up = isPressed("DPadUp") || isPressed("LStickUp");
      const down = isPressed("DPadDown") || isPressed("LStickDown");
      const left = isPressed("DPadLeft") || isPressed("LStickLeft");
      const right = isPressed("DPadRight") || isPressed("LStickRight");

      if (left || up) {
        setSelectedIdx((i) => Math.max(0, i - 1));
        lastNav = now;
      } else if (right || down) {
        setSelectedIdx((i) => Math.min(2, i + 1));
        lastNav = now;
      }
    }, 65);
    cleanups.push(() => clearInterval(navInterval));

    const onKeyDown = (e: KeyboardEvent) => {
      if (!props.open) return;
      if (e.repeat && (e.key === "Enter" || e.key === "Escape")) return;

      if (e.key === "Escape" || e.key === "Backspace") {
        e.preventDefault();
        e.stopImmediatePropagation();
        props.onClose();
        return;
      }

      if (deviceCode() !== null) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopImmediatePropagation();
          const dc = deviceCode();
          if (dc) void copyCode(dc.user_code);
        }
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setSelectedIdx((i) => Math.min(2, i + 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopImmediatePropagation();
        activateAction(selectedIdx());
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    cleanups.push(() => window.removeEventListener("keydown", onKeyDown, true));
  });

  useButton("A", () => {
    if (!props.open) return;
    const dc = deviceCode();
    if (dc) {
      void copyCode(dc.user_code);
    } else {
      activateAction(selectedIdx());
    }
  });

  useButton("B", () => {
    if (!props.open) return;
    props.onClose();
  });

  return (
    <Show when={props.open}>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-lg backdrop-blur-md"
        onClick={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-expired-title"
          class="xmb-glass animate-popover-in flex w-full max-w-[480px] flex-col gap-lg rounded-2xl p-xl shadow-2xl"
        >
          <div class="flex items-start justify-between gap-md">
            <div class="flex items-center gap-md">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
                <IconAlertTriangleFilled size={20} />
              </div>
              <div class="flex flex-col gap-xs">
                <h2 id="auth-expired-title" class="type-title text-foreground">
                  Account token expired
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={() => props.onClose()}
              class="pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/10 hover:text-foreground"
              aria-label="Close modal"
            >
              <IconCircleXFilled size={18} />
            </button>
          </div>

          <p class="type-body leading-relaxed text-foreground/80">
            You need to re-log in to your Microsoft account if you wish to play online.
          </p>

          <Show
            when={deviceCode()}
            fallback={
              <div class="flex flex-wrap items-center gap-sm pt-xs">
                <button
                  type="button"
                  disabled={loading()}
                  onClick={() => {
                    setSelectedIdx(0);
                    void startLogin();
                  }}
                  class={
                    selectedIdx() === 0
                      ? "pressable rounded-full bg-white px-lg py-sm type-body font-bold text-[#080a0f] ring-2 ring-white/50 disabled:opacity-50"
                      : "pressable rounded-full bg-white px-lg py-sm type-body font-bold text-[#080a0f] hover:bg-white/90 disabled:opacity-50"
                  }
                >
                  {loading() ? "Starting Sign-In..." : "Sign in with Microsoft"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIdx(1);
                    props.onPlayOffline();
                  }}
                  class={
                    selectedIdx() === 1
                      ? "pressable xmb-pill ring-2 ring-white/60 bg-white/18 text-foreground font-semibold"
                      : "pressable xmb-pill hover:bg-white/15"
                  }
                >
                  Play Offline
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIdx(2);
                    props.onClose();
                  }}
                  class={
                    selectedIdx() === 2
                      ? "pressable rounded-full px-md py-sm type-body text-foreground bg-white/15 ring-2 ring-white/50"
                      : "pressable rounded-full px-md py-sm type-body text-foreground/70 hover:bg-white/10"
                  }
                >
                  Cancel
                </button>
              </div>
            }
          >
            {(dc) => (
              <div class="flex flex-col gap-md rounded-2xl border border-white/12 bg-black/35 p-lg">
                <p class="type-body text-foreground/80">
                  Open <span class="font-mono text-primary">{dc().verification_uri}</span> and enter:
                </p>
                <div class="flex items-center justify-between gap-md">
                  <span class="font-mono text-3xl font-semibold tracking-widest text-primary select-all">
                    {dc().user_code}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyCode(dc().user_code)}
                    class="pressable xmb-pill flex items-center gap-xs hover:bg-white/15"
                  >
                    <IconCopyFilled size={14} /> Copy
                  </button>
                </div>
                <div class="flex items-center justify-between pt-xs">
                  <span class="type-caption text-foreground/65">
                    Waiting for browser confirmation...
                  </span>
                  <button
                    type="button"
                    onClick={() => props.onClose()}
                    class="pressable rounded-full px-md py-xs type-caption text-foreground/75 hover:bg-white/10"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </Show>
        </div>
      </div>
    </Show>
  );
}
