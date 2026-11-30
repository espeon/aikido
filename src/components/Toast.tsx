import { createSignal, For, onCleanup, onMount } from "solid-js";
import { IconAlertCircleFilled, IconCircleCheckFilled, IconInfoCircleFilled } from "@tabler/icons-solidjs";

export interface Toast {
  id: number;
  message: string;
  type: "error" | "success" | "info";
  leaving?: boolean;
}

interface ToastTimer {
  remainingMs: number;
  startedAt: number | null;
  timeoutId: number | null;
}

const TOAST_DURATION_MS = 4000;
let nextId = 0;
let hovered = false;
const [toasts, setToasts] = createSignal<Toast[]>([]);
const timers = new Map<number, ToastTimer>();

function isPaused(): boolean {
  return hovered || (typeof document !== "undefined" && document.visibilityState === "hidden");
}

function startTimer(id: number, entry: ToastTimer) {
  if (entry.timeoutId !== null) clearTimeout(entry.timeoutId);
  entry.startedAt = Date.now();
  entry.timeoutId = window.setTimeout(() => dismissToast(id), Math.max(0, entry.remainingMs));
}

function pauseAllTimers() {
  const now = Date.now();
  for (const entry of timers.values()) {
    if (entry.timeoutId !== null) {
      clearTimeout(entry.timeoutId);
      entry.timeoutId = null;
    }
    if (entry.startedAt !== null) {
      entry.remainingMs = Math.max(0, entry.remainingMs - (now - entry.startedAt));
      entry.startedAt = null;
    }
  }
}

function resumeAllTimers() {
  if (isPaused()) return;
  for (const [id, entry] of timers.entries()) {
    if (entry.timeoutId === null) {
      startTimer(id, entry);
    }
  }
}

export function dismissToast(id: number) {
  const entry = timers.get(id);
  if (entry?.timeoutId !== null && entry?.timeoutId !== undefined) {
    clearTimeout(entry.timeoutId);
  }
  timers.delete(id);

  setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
  window.setTimeout(() => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, 150);
}

export function showToast(message: string, type: Toast["type"] = "info") {
  const id = nextId++;
  setToasts((prev) => [...prev, { id, message, type }]);

  const entry: ToastTimer = {
    remainingMs: TOAST_DURATION_MS,
    startedAt: null,
    timeoutId: null,
  };
  timers.set(id, entry);
  if (!isPaused()) {
    startTimer(id, entry);
  }
}

export function ToastContainer() {
  onMount(() => {
    const onVisChange = () => {
      if (document.visibilityState === "hidden") pauseAllTimers();
      else resumeAllTimers();
    };
    document.addEventListener("visibilitychange", onVisChange);
    onCleanup(() => document.removeEventListener("visibilitychange", onVisChange));
  });

  return (
    <div
      class="fixed bottom-0 left-0 right-0 z-50 flex flex-col items-center gap-sm pb-lg pointer-events-none"
    >
      <div
        class="flex flex-col items-center gap-sm pointer-events-auto"
        onPointerEnter={() => {
          hovered = true;
          pauseAllTimers();
        }}
        onPointerLeave={() => {
          hovered = false;
          resumeAllTimers();
        }}
      >
        <For each={toasts()}>
          {(toast) => (
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              classList={{
                "toast-item material-toast pressable flex items-center gap-sm rounded-full px-lg py-sm type-body font-medium text-foreground": true,
                "toast-leaving": !!toast.leaving,
              }}
            >
              {toast.type === "error" && (
                <IconAlertCircleFilled size={18} class="shrink-0 text-destructive" />
              )}
              {toast.type === "success" && (
                <IconCircleCheckFilled size={18} class="shrink-0 text-primary" />
              )}
              {toast.type === "info" && (
                <IconInfoCircleFilled size={18} class="shrink-0 text-muted-foreground" />
              )}
              <span>{toast.message}</span>
            </button>
          )}
        </For>
      </div>
      <style>{`
        .toast-item {
          opacity: 1;
          transform: translateY(0) scale(1);
          transition: transform 200ms var(--ease-out), opacity 200ms var(--ease-out);

          @starting-style {
            opacity: 0;
            transform: translateY(100%) scale(0.96);
          }
        }
        .toast-item.toast-leaving {
          opacity: 0;
          transform: translateY(100%) scale(0.96);
          transition-duration: 140ms;
          pointer-events: none;
        }
        @media (prefers-reduced-motion: reduce) {
          .toast-item {
            transform: none;
            transition: opacity 150ms ease;

            @starting-style {
              opacity: 0;
              transform: none;
            }
          }
          .toast-item.toast-leaving {
            transform: none;
            transition-duration: 120ms;
          }
        }
      `}</style>
    </div>
  );
}
