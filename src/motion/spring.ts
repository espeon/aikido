export interface SpringConfig {
  damping: number;
  response: number;
}

/** Critically damped default for UI transitions (no overshoot). */
export const SPRING_DEFAULT: SpringConfig = { damping: 1.0, response: 0.35 };

/** Snappy critically damped spring for segmented controls, toggles, and popovers. */
export const SPRING_SNAPPY: SpringConfig = { damping: 1.0, response: 0.20 };

/** Slightly under-damped spring for momentum-driven sheets and drawers. */
export const SPRING_SHEET: SpringConfig = { damping: 0.85, response: 0.32 };

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Apple's exponential-decay momentum projection from WWDC Designing Fluid Interfaces.
 * Returns projected displacement in the same unit as initialVelocity (per second).
 */
export function project(initialVelocity: number, decelerationRate = 0.998): number {
  return ((initialVelocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/**
 * Progressive rubber-band resistance past a boundary.
 */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0) return 0;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

export interface VelocityTracker {
  push: (pos: number, time?: number) => void;
  velocity: () => number;
  reset: () => void;
}

/**
 * Tracks a short window of pointer positions to compute release velocity in px/s.
 */
export function createVelocityTracker(windowMs = 100): VelocityTracker {
  const samples: Array<{ pos: number; time: number }> = [];

  function prune(now: number) {
    while (samples.length > 0 && now - samples[0].time > windowMs) {
      samples.shift();
    }
  }

  return {
    push(pos: number, time = performance.now()) {
      samples.push({ pos, time });
      prune(time);
    },
    velocity(): number {
      const now = performance.now();
      prune(now);
      if (samples.length < 2) return 0;
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = (last.time - first.time) / 1000;
      if (dt <= 0.001) return 0;
      return (last.pos - first.pos) / dt;
    },
    reset() {
      samples.length = 0;
    },
  };
}

export interface SpringController {
  setTarget: (target: number, opts?: { velocity?: number; config?: SpringConfig }) => void;
  jump: (value: number) => void;
  stop: () => void;
  getValue: () => number;
  getVelocity: () => number;
}

/**
 * Interruptible, velocity-preserving 1D spring driven by requestAnimationFrame.
 * Always animates from the live presentation value and blends velocity on re-target.
 */
export function createSpring(
  initial: number,
  onUpdate: (value: number) => void,
  onRest?: (value: number) => void,
): SpringController {
  let value = initial;
  let velocity = 0;
  let target = initial;
  let config: SpringConfig = SPRING_DEFAULT;
  let rafId: number | null = null;
  let lastTime: number | null = null;

  function cancel() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastTime = null;
  }

  function step(now: number) {
    if (lastTime === null) {
      lastTime = now;
      rafId = requestAnimationFrame(step);
      return;
    }

    const dt = Math.min((now - lastTime) / 1000, 0.032);
    lastTime = now;

    if (dt > 0) {
      const omega = (2 * Math.PI) / Math.max(config.response, 0.05);
      const stiffness = omega * omega;
      const damping = 2 * config.damping * omega;

      // Semi-implicit Euler integration (two sub-steps for stability at high stiffness)
      const subSteps = 2;
      const subDt = dt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        const displacement = value - target;
        const accel = -stiffness * displacement - damping * velocity;
        velocity += accel * subDt;
        value += velocity * subDt;
      }
    }

    if (Math.abs(target - value) < 0.01 && Math.abs(velocity) < 0.05) {
      value = target;
      velocity = 0;
      rafId = null;
      lastTime = null;
      onUpdate(value);
      onRest?.(value);
      return;
    }

    onUpdate(value);
    rafId = requestAnimationFrame(step);
  }

  return {
    setTarget(nextTarget: number, opts?: { velocity?: number; config?: SpringConfig }) {
      target = nextTarget;
      if (opts?.config) config = opts.config;
      if (opts?.velocity !== undefined) velocity = opts.velocity;

      if (prefersReducedMotion()) {
        cancel();
        value = target;
        velocity = 0;
        onUpdate(value);
        onRest?.(value);
        return;
      }

      if (Math.abs(target - value) < 0.01 && Math.abs(velocity) < 0.05) {
        cancel();
        value = target;
        velocity = 0;
        onUpdate(value);
        onRest?.(value);
        return;
      }

      if (rafId === null) {
        lastTime = null;
        rafId = requestAnimationFrame(step);
      }
    },
    jump(nextValue: number) {
      cancel();
      value = nextValue;
      target = nextValue;
      velocity = 0;
      onUpdate(value);
    },
    stop() {
      cancel();
    },
    getValue() {
      return value;
    },
    getVelocity() {
      return velocity;
    },
  };
}
