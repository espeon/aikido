import { createEffect, onCleanup, onMount } from "solid-js";
import { RouteSectionProps, useLocation, useNavigate } from "@solidjs/router";
import { initGamepad, useButton, isPressed } from "./input/gamepad";
import { activateCurrent, moveFocus, restoreFocus, saveFocus } from "./input/focus";
import { ToastContainer } from "./components/Toast";
import { XmbBackdrop } from "./components/XmbBackdrop";

export default function App(props: RouteSectionProps) {
  let lastNav = 0;
  let navInterval: number | undefined;
  const navigate = useNavigate();
  const location = useLocation();

  const isDrillIn = () =>
    location.pathname !== "/" &&
    !location.pathname.startsWith("/instance/") &&
    !location.pathname.startsWith("/mods");

  onMount(() => {
    initGamepad();

    navInterval = window.setInterval(() => {
      if (!isDrillIn()) return;
      const now = Date.now();
      if (now - lastNav < 200) return;

      const up = isPressed("DPadUp") || isPressed("LStickUp");
      const down = isPressed("DPadDown") || isPressed("LStickDown");
      const left = isPressed("DPadLeft") || isPressed("LStickLeft");
      const right = isPressed("DPadRight") || isPressed("LStickRight");

      if (up) { moveFocus("up"); lastNav = now; }
      else if (down) { moveFocus("down"); lastNav = now; }
      else if (left) { moveFocus("left"); lastNav = now; }
      else if (right) { moveFocus("right"); lastNav = now; }
    }, 80);
  });

  onCleanup(() => clearInterval(navInterval));

  useButton("A", () => {
    if (isDrillIn()) activateCurrent();
  });

  useButton("B", () => {
    if (isDrillIn()) {
      saveFocus();
      navigate(-1);
    }
  });

  createEffect(() => {
    if (isPressed("A") || isPressed("B")) lastNav = Date.now();
  });

  createEffect(() => {
    void props.children;
    if (isDrillIn()) {
      requestAnimationFrame(() => restoreFocus());
    }
  });

  return (
    <div class="relative flex h-screen overflow-hidden bg-[#080a0f] text-foreground">
      <XmbBackdrop />
      <main class="relative z-10 flex flex-1 flex-col overflow-auto">
        {props.children}
      </main>
      <ToastContainer />
    </div>
  );
}
