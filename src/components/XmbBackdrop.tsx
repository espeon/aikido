import { createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { InstanceSummary } from "../bindings";
import { prefersReducedMotion } from "../motion/spring";

const ACCENT_PALETTE = [
  "#14b8a6", // teal
  "#f59e0b", // amber
  "#38bdf8", // sky
  "#f43f5e", // rose
  "#a855f7", // violet
  "#10b981", // emerald
];

const [backdropAccent, setBackdropAccent] = createSignal("#14b8a6");

export { backdropAccent, setBackdropAccent };

export function instanceAccent(id: string, loader: InstanceSummary["loader"]): string {
  if (!id) {
    if (loader === "Vanilla") return "#38bdf8";
    if (typeof loader === "object" && "NeoForge" in loader && loader.NeoForge) return "#f59e0b";
    if (typeof loader === "object" && "Quilt" in loader && loader.Quilt) return "#a855f7";
    return "#14b8a6";
  }
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return ACCENT_PALETTE[Math.abs(hash) % ACCENT_PALETTE.length];
}

function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [20 / 255, 184 / 255, 166 / 255];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return [20 / 255, 184 / 255, 166 / 255];
  }
  return [r, g, b];
}

const VERT_SRC = `
  attribute vec2 aPos;
  void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const FRAG_SRC = `
  precision highp float;

  uniform vec2 uResolution;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uReducedTransparency;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  // Computes a single silky ribbon layer: vec2(bodyFill, specularCrest)
  vec2 silkRibbon(vec2 uv, float t, float phase, float baseY, float amp, float freq, float width) {
    float wave =
      sin(uv.x * freq + t * 0.42 + phase) * amp +
      cos(uv.x * (freq * 0.58) - t * 0.28 + phase * 1.7) * (amp * 0.55) +
      sin(uv.x * (freq * 1.45) + t * 0.19 - phase * 0.9) * (amp * 0.22);

    // Subtle twist modulation so the ribbon width breathes like cloth
    float fold = 0.65 + 0.35 * sin(uv.x * (freq * 0.85) + t * 0.33 + phase * 2.1);
    float center = baseY + wave;
    float d = uv.y - center;

    float body = exp(-(d * d) / (width * width * fold + 0.0001));
    // Crisp specular crest shifted slightly toward upper edge of the ribbon
    float crestDist = d - width * 0.18 * fold;
    float crest = exp(-(crestDist * crestDist) / (width * width * 0.032 + 0.00001));
    // Horizontal shimmer along the fold
    float shimmer = 0.55 + 0.45 * sin(uv.x * 5.2 + t * 0.48 + phase * 3.0);

    return vec2(body * (0.55 + 0.45 * fold), crest * shimmer);
  }

  float sparkleLayer(vec2 fragCoord, float t, float scale, float speed) {
    vec2 uv = fragCoord / scale;
    uv.x -= t * speed;
    uv.y += sin(t * 0.25 + uv.x * 0.12) * 0.35;

    vec2 cell = floor(uv);
    vec2 f = fract(uv);
    vec2 rnd = hash22(cell);

    // Sparse stars/dust motes
    if (rnd.x < 0.72) return 0.0;

    vec2 pos = 0.2 + 0.6 * fract(rnd * 17.3);
    float dist = length(f - pos);
    float radius = 0.045 + 0.045 * rnd.y;
    float glow = smoothstep(radius, 0.0, dist);
    float twinkle = 0.45 + 0.55 * sin(t * (1.2 + rnd.y * 1.8) + rnd.x * 31.4);
    return glow * glow * twinkle;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / uResolution.xy;
    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 p = vec2(uv.x * aspect, uv.y);

    if (uReducedTransparency > 0.5) {
      gl_FragColor = vec4(0.035, 0.042, 0.058, 1.0);
      return;
    }

    // Upper sky stays pitch black; lower atmosphere glows gently with uColor
    float lowerMask = smoothstep(0.62, 0.02, uv.y);
    float horizonGlow = exp(-pow((uv.y - 0.52) / 0.26, 2.0));
    vec3 mutedAccent = mix(vec3(0.45, 0.46, 0.48), uColor, 0.72);
    vec3 col = vec3(0.0);
    col += mutedAccent * (lowerMask * 0.24 + horizonGlow * 0.07);

    // Subtle radial bloom near lower-center focal sweep
    float radial = exp(-length((uv - vec2(0.32, 0.18)) * vec2(1.1, 1.5)) * 1.8);
    col += uColor * radial * 0.12;

    // 5 overlapping PS3 XMB silk mesh ribbons sweeping across y ~= 0.58 (upper-middle)
    vec2 r0 = silkRibbon(p, uTime, 0.0, 0.61, 0.058, 2.1, 0.058);
    vec2 r1 = silkRibbon(p, uTime, 1.35, 0.58, 0.065, 1.8, 0.048);
    vec2 r2 = silkRibbon(p, uTime, 2.7, 0.55, 0.052, 2.45, 0.040);
    vec2 r3 = silkRibbon(p, uTime, 4.1, 0.62, 0.044, 2.9, 0.032);
    vec2 r4 = silkRibbon(p, uTime, 5.2, 0.57, 0.070, 1.55, 0.068);

    float silkBody = r0.x * 0.22 + r1.x * 0.24 + r2.x * 0.20 + r3.x * 0.16 + r4.x * 0.16;
    float silkCrest = r0.y * 0.26 + r1.y * 0.34 + r2.y * 0.28 + r3.y * 0.24 + r4.y * 0.18;

    vec3 ribbonTint = mix(vec3(0.86, 0.89, 0.94), uColor, 0.22);
    col += ribbonTint * silkBody * 0.26;
    col += vec3(0.96, 0.98, 1.0) * silkCrest * 0.42;

    // Drifting dust / sparkle particles across two parallax layers
    float s1 = sparkleLayer(gl_FragCoord.xy, uTime, 78.0, 0.11);
    float s2 = sparkleLayer(gl_FragCoord.xy + vec2(37.0, 91.0), uTime, 128.0, 0.06);
    float dustMask = smoothstep(0.95, 0.15, uv.y);
    col += mix(vec3(0.95, 0.96, 1.0), uColor, 0.25) * (s1 * 0.45 + s2 * 0.72) * dustMask;

    // Subtle film-grain dithering to prevent 8-bit banding
    float dither = (hash12(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) / 255.0;
    col += dither * 1.6;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function XmbBackdrop() {
  let canvasRef!: HTMLCanvasElement;

  onMount(() => {
    let targetRgb = hexToRgbNorm(backdropAccent());
    let currentRgb: [number, number, number] = [...targetRgb];
    let rafId: number | null = null;
    let disposed = false;

    const reducedTransparency = () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-transparency: reduce)").matches;

    const gl = canvasRef.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    });

    if (gl) {
      const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = vert && frag ? gl.createProgram() : null;

      if (prog && vert && frag) {
        gl.attachShader(prog, vert);
        gl.attachShader(prog, frag);
        gl.linkProgram(prog);

        if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          gl.useProgram(prog);

          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
            gl.STATIC_DRAW,
          );

          const aPos = gl.getAttribLocation(prog, "aPos");
          gl.enableVertexAttribArray(aPos);
          gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

          const uRes = gl.getUniformLocation(prog, "uResolution");
          const uTime = gl.getUniformLocation(prog, "uTime");
          const uColor = gl.getUniformLocation(prog, "uColor");
          const uRT = gl.getUniformLocation(prog, "uReducedTransparency");

          const resizeGl = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
            canvasRef.width = Math.max(1, Math.floor(window.innerWidth * dpr));
            canvasRef.height = Math.max(1, Math.floor(window.innerHeight * dpr));
            gl.viewport(0, 0, canvasRef.width, canvasRef.height);
          };

          const startTime = performance.now();

          const renderGl = (now: number) => {
            currentRgb[0] += (targetRgb[0] - currentRgb[0]) * 0.045;
            currentRgb[1] += (targetRgb[1] - currentRgb[1]) * 0.045;
            currentRgb[2] += (targetRgb[2] - currentRgb[2]) * 0.045;

            const elapsed = prefersReducedMotion() ? 3.2 : (now - startTime) / 1000;
            gl.uniform2f(uRes, canvasRef.width, canvasRef.height);
            gl.uniform1f(uTime, elapsed);
            gl.uniform3f(uColor, currentRgb[0], currentRgb[1], currentRgb[2]);
            gl.uniform1f(uRT, reducedTransparency() ? 1.0 : 0.0);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
          };

          const loopGl = (now: number) => {
            if (disposed) return;
            renderGl(now);
            if (!prefersReducedMotion()) {
              rafId = requestAnimationFrame(loopGl);
            }
          };

          createEffect(() => {
            targetRgb = hexToRgbNorm(backdropAccent());
            if (prefersReducedMotion()) {
              currentRgb = [...targetRgb];
              renderGl(performance.now());
            }
          });

          resizeGl();
          const onResizeGl = () => {
            resizeGl();
            if (prefersReducedMotion()) renderGl(performance.now());
          };
          window.addEventListener("resize", onResizeGl);
          loopGl(performance.now());

          onCleanup(() => {
            disposed = true;
            if (rafId !== null) cancelAnimationFrame(rafId);
            window.removeEventListener("resize", onResizeGl);
            gl.deleteBuffer(buf);
            gl.deleteProgram(prog);
            gl.deleteShader(vert);
            gl.deleteShader(frag);
          });
          return;
        }
        gl.deleteProgram(prog);
      }
      if (vert) gl.deleteShader(vert);
      if (frag) gl.deleteShader(frag);
    }

    // Graceful 2D fallback if WebGL is unavailable
    const ctx = canvasRef.getContext("2d");
    if (!ctx) return;

    const resize2d = () => {
      canvasRef.width = window.innerWidth;
      canvasRef.height = window.innerHeight;
    };

    const draw2d = () => {
      const w = canvasRef.width;
      const h = canvasRef.height;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#000000");
      g.addColorStop(0.55, "#06080d");
      g.addColorStop(1, backdropAccent() + "28");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };

    createEffect(() => {
      void backdropAccent();
      draw2d();
    });

    resize2d();
    const onResize2d = () => {
      resize2d();
      draw2d();
    };
    window.addEventListener("resize", onResize2d);
    draw2d();

    onCleanup(() => {
      window.removeEventListener("resize", onResize2d);
    });
  });

  return (
    <div class="fixed inset-0 z-0 pointer-events-none" aria-hidden="true">
      <canvas ref={canvasRef} class="block h-full w-full" />
    </div>
  );
}
