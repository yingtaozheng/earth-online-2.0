// A rotating Earth drawn by a WebGL fragment shader: no 3D library, one
// 186 KB texture (public/earth.jpg, NASA Blue Marble). The planet is a shaded
// disc, so "moving the camera" just means changing where the disc sits and how
// big it is, which is what the start and goodbye screens animate.
//
// Performance: the expensive noise (clouds, city lights, placeholder
// continents) is computed once at startup into a 2048x1024 texture by a "bake"
// pass, so a frame only does texture reads and a little lighting. Shaders are
// compiled without blocking the page where the browser allows it, and the
// render resolution drops automatically on devices that cannot keep up.

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { prefersReducedMotion } from './shared';

/** Planet centre and radius. One unit is the shorter side of the screen; (0, 0) is the middle, y points up. */
export interface EarthView {
  x: number;
  y: number;
  r: number;
}
/** A view may depend on the screen's aspect ratio (width / height). */
export type EarthViewSpec = EarthView | ((aspect: number) => EarthView);
export type Easing = (t: number) => number;

export interface EarthHandle {
  animateTo: (view: EarthViewSpec, ms: number, easing?: Easing) => void;
  /** Stop drawing; the last frame stays on screen. For when something covers the planet for good. */
  hold: () => void;
}

export const easeInOut: Easing = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeIn: Easing = (t) => t * t * t;
export const easeOut: Easing = (t) => 1 - Math.pow(1 - t, 3);

const VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const NOISE = `
float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    sum += amp * noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 4.1);
    amp *= 0.5;
  }
  return sum;
}
`;

/** Size of the baked noise map. Powers of two, so it can wrap around the globe in WebGL 1. */
const BAKE_W = 2048;
const BAKE_H = 1024;

/**
 * Runs once. Writes an equirectangular map laid out like earth.jpg:
 * R = cloud cover, G = city lights, B = placeholder continents (shown until earth.jpg loads).
 */
const BAKE = `
precision highp float;
uniform vec2 uSize;
${NOISE}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float lon = (uv.x - 0.5) * 6.2831853;
  float lat = (0.5 - uv.y) * 3.1415927;
  vec3 q = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  float cloud = smoothstep(0.46, 0.7, fbm(q * 3.2 + fbm(q * 1.6 + 5.0) * 1.6));
  float city = step(0.74, noise(q * 70.0)) * smoothstep(0.45, 0.75, noise(q * 9.0));
  float height = fbm(q * 2.1 + 3.0);
  gl_FragColor = vec4(cloud, city, height, 1.0);
}
`;

const FRAGMENT = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uView;      // planet centre (x, y) and radius
uniform mat3 uRot;       // screen-facing normal -> planet coordinates
uniform sampler2D uTex;  // equirectangular day map
uniform sampler2D uBake; // baked clouds / city lights / placeholder continents
uniform float uHasTex;   // 0 until earth.jpg has loaded: draw the placeholder continents meanwhile

const vec3 LIGHT = vec3(-0.42, 0.72, 0.55);

float hash2(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 stars(vec2 p) {
  vec3 col = vec3(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 34.0 : 80.0;
    vec2 g = p * scale + float(layer) * 17.3;
    vec2 cell = floor(g);
    float h = hash2(cell);
    if (h > 0.9) {
      vec2 offset = vec2(hash2(cell + 3.1), hash2(cell + 7.7)) - 0.5;
      float d = length(fract(g) - 0.5 - offset * 0.6);
      float twinkle = 0.65 + 0.35 * sin(uTime * (0.8 + h * 3.0) + h * 40.0);
      float size = layer == 0 ? 0.075 : 0.11;
      col += vec3(0.8, 0.88, 1.0) * smoothstep(size, 0.0, d) * twinkle * (h - 0.9) * 10.0;
    }
  }
  return col;
}

void main() {
  float unit = min(uRes.x, uRes.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / unit;
  vec3 light = normalize(LIGHT);

  // Space: almost black, a little bluer towards the planet.
  vec2 d = (p - uView.xy) / uView.z;
  float dist = length(d);
  vec3 col = vec3(0.006, 0.01, 0.022) + vec3(0.01, 0.02, 0.05) * exp(-max(dist - 1.0, 0.0) * 1.2);
  float edge = 2.0 / (uView.z * unit);
  if (dist > 1.0 - edge) col += stars(p); // the planet covers the rest; during the dive that is the whole screen

  // Atmosphere seen against space: a thin glow hugging the sunlit limb.
  // (Also computed just inside the edge, so the anti-aliased rim blends into glow, not black.)
  float above = max(dist - 1.0, 0.0);
  float limbLit = smoothstep(-0.45, 0.5, dot(d / max(dist, 0.0001), light.xy));
  float halo = exp(-above / 0.018) * 0.9 + exp(-above / 0.07) * 0.25;
  col += vec3(0.32, 0.6, 1.0) * halo * limbLit * step(0.9, dist);

  if (dist < 1.0) {
    vec3 n = vec3(d, sqrt(1.0 - dist * dist));
    vec3 q = uRot * n;
    vec2 uv = vec2(atan(q.x, q.z) / 6.2831853 + 0.5, 0.5 - asin(clamp(q.y, -1.0, 1.0)) / 3.1415927);
    vec4 baked = texture2D(uBake, uv);

    vec3 surface;
    float land;
    if (uHasTex > 0.5) {
      surface = texture2D(uTex, uv).rgb;
      land = smoothstep(-0.02, 0.06, max(surface.r, surface.g) - surface.b);
      surface = pow(surface, vec3(0.9)) * 1.15;
    } else {
      float h = baked.b;
      land = smoothstep(0.5, 0.53, h);
      vec3 ocean = mix(vec3(0.02, 0.07, 0.22), vec3(0.04, 0.2, 0.42), smoothstep(0.35, 0.5, h));
      vec3 ground = mix(vec3(0.12, 0.3, 0.1), vec3(0.42, 0.36, 0.2), smoothstep(0.55, 0.7, h));
      surface = mix(ocean, ground, land);
      surface = mix(surface, vec3(0.9), smoothstep(0.82, 0.9, abs(q.y) + (h - 0.5) * 0.2));
    }

    float sun = dot(n, light);
    float day = smoothstep(-0.18, 0.4, sun);

    // Clouds drift a little faster than the ground turns: read the cloud map shifted west.
    float cloud = texture2D(uBake, uv - vec2(uTime * 0.006 / 6.2831853, 0.0)).r;

    vec3 lit = surface * (0.025 + day * 1.05);
    // Sun glint on water.
    float glint = pow(max(dot(reflect(-light, n), vec3(0.0, 0.0, 1.0)), 0.0), 36.0);
    lit += vec3(1.0, 0.95, 0.85) * glint * (1.0 - land) * 0.45 * day;
    lit = mix(lit, vec3(0.04 + day * 0.98), cloud * 0.7);

    // City lights on the night side, on land only.
    lit += vec3(1.0, 0.78, 0.45) * baked.g * land * (1.0 - day) * (1.0 - cloud) * 0.7;

    // Atmosphere seen from above: blue haze that thickens towards the edge.
    float rim = pow(1.0 - n.z, 3.0);
    lit += vec3(0.25, 0.52, 1.0) * rim * (0.1 + day * 0.95);
    lit += vec3(0.1, 0.22, 0.45) * 0.12 * day;

    col = mix(col, lit, smoothstep(1.0, 1.0 - edge, dist));
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/** q = Ry(spin) * Rx(pitch) * n, as a column-major array for uniformMatrix3fv. */
function rotation(spin: number, pitch: number): Float32Array {
  const [cs, ss, cp, sp] = [Math.cos(spin), Math.sin(spin), Math.cos(pitch), Math.sin(pitch)];
  // Row-major:  [ cs, ss*sp, ss*cp ]
  //             [ 0,  cp,    -sp   ]
  //             [ -ss, cs*sp, cs*cp ]
  return new Float32Array([cs, 0, -ss, ss * sp, cp, cs * sp, ss * cp, -sp, cs * cp]);
}

/** Longitude facing the camera at the start (East Asia, tuned for the limb view) and how fast the planet turns. */
const START_SPIN = 2.48;
const SPIN_PER_SECOND = 0.012;
const PITCH = 0.2;
const MAX_PIXEL_RATIO = 1.5;
/** Lowest render scale (fraction of CSS pixels) the automatic quality drop may reach. */
const MIN_SCALE = 0.6;
/** Average frame time above which the render scale is lowered. */
const SLOW_FRAME_MS = 24;

/**
 * Starts compiling and linking a program but does not wait for it: asking for
 * the compile status right away would block the page until the driver is done.
 */
function startProgram(gl: WebGLRenderingContext, fragment: string): WebGLProgram | null {
  const program = gl.createProgram();
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!program || !vs || !fs) return null;
  gl.shaderSource(vs, VERTEX);
  gl.shaderSource(fs, fragment);
  gl.compileShader(vs);
  gl.compileShader(fs);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  return program;
}

const resolve = (spec: EarthViewSpec, aspect: number) => (typeof spec === 'function' ? spec(aspect) : spec);

/**
 * The radius is blended on a log scale (steady zoom speed) and the centre moves
 * in proportion to the radius. That is exactly a zoom about one fixed point on
 * the screen, so it reads as flying towards or away from a spot on the planet
 * and the planet never swings out of view on the way.
 */
export function blend(a: EarthView, b: EarthView, t: number): EarthView {
  const r = Math.exp(Math.log(a.r) + (Math.log(b.r) - Math.log(a.r)) * t);
  const w = Math.abs(b.r - a.r) < 1e-9 ? t : (r - a.r) / (b.r - a.r);
  return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w, r };
}

export function EarthCanvas({
  initial,
  onFirstFrame,
  ref,
}: {
  initial: EarthViewSpec;
  /** Runs once, when the planet first appears (or the flat stand-in does, without WebGL). */
  onFirstFrame?: () => void;
  ref?: Ref<EarthHandle>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const firstFrame = useRef(onFirstFrame);
  useEffect(() => {
    firstFrame.current = onFirstFrame;
  });
  useEffect(() => {
    if (failed) firstFrame.current?.();
  }, [failed]);
  // Camera state lives in a ref: it changes every frame and must not re-render React.
  const camera = useRef({
    from: null as EarthView | null,
    to: initial,
    start: 0,
    ms: 0,
    easing: easeInOut,
    current: null as EarthView | null,
    held: false,
  });

  useImperativeHandle(ref, () => ({
    animateTo(view, ms, easing = easeInOut) {
      const c = camera.current;
      // Before the first frame there is no current view yet: start from the one the canvas was given.
      c.from = c.current ?? resolve(c.to, window.innerWidth / Math.max(1, window.innerHeight));
      c.to = view;
      c.start = performance.now();
      c.ms = prefersReducedMotion() ? 0 : ms;
      c.easing = easing;
    },
    hold() {
      camera.current.held = true;
    },
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) {
      setFailed(true);
      return;
    }
    // With this extension the driver compiles in the background and we poll; without it the
    // first status query blocks once, which is what happened before.
    const parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    const bakeProgram = startProgram(gl, BAKE);
    const program = startProgram(gl, FRAGMENT);
    if (!bakeProgram || !program) {
      setFailed(true);
      return;
    }

    // Two triangles covering the screen, shared by both programs.
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const dayTexture = gl.createTexture();
    const bakeTexture = gl.createTexture();
    const wrapAroundGlobe = () => {
      // No mipmaps: the longitude seam would show as a line. Linear filtering is enough at these sizes.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };

    let alive = true;
    let dayImage: TexImageSource | null = null;
    let dayUploaded = false;
    // Decode off the main thread where possible, so the upload later is a quick copy.
    fetch('./earth.jpg')
      .then((res) => res.blob())
      .then((blob) => createImageBitmap(blob))
      .catch(
        () =>
          new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = './earth.jpg';
          }),
      )
      .then((img) => {
        if (alive) dayImage = img;
      })
      .catch(() => {
        /* keep the placeholder continents */
      });

    let uniforms: Record<string, WebGLUniformLocation | null> | null = null;
    const ready = (p: WebGLProgram) => !parallel || gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR);

    /** Runs once both programs are linked: renders the noise map, then sets up the main program. */
    const setUp = (): boolean => {
      if (!gl.getProgramParameter(bakeProgram!, gl.LINK_STATUS) || !gl.getProgramParameter(program!, gl.LINK_STATUS)) return false;

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bakeTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, BAKE_W, BAKE_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      wrapAroundGlobe();
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bakeTexture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
      gl.useProgram(bakeProgram);
      gl.uniform2f(gl.getUniformLocation(bakeProgram!, 'uSize'), BAKE_W, BAKE_H);
      gl.viewport(0, 0, BAKE_W, BAKE_H);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, dayTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([10, 40, 90]));

      gl.useProgram(program);
      uniforms = Object.fromEntries(
        ['uRes', 'uTime', 'uView', 'uRot', 'uHasTex', 'uTex', 'uBake'].map((name) => [name, gl.getUniformLocation(program!, name)]),
      );
      gl.uniform1i(uniforms.uTex, 0);
      gl.uniform1i(uniforms.uBake, 1);
      gl.uniform1f(uniforms.uHasTex, 0);
      return true;
    };

    const still = prefersReducedMotion();
    let began = 0;
    let scale = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    let slowSum = 0;
    let slowCount = 0;
    let last = 0;
    let frame = 0;

    const draw = (now: number) => {
      if (camera.current.held) return;
      frame = requestAnimationFrame(draw);
      if (!uniforms) {
        if (!ready(bakeProgram) || !ready(program)) return; // canvas stays the page's dark background meanwhile
        if (!setUp()) {
          cancelAnimationFrame(frame);
          setFailed(true);
          return;
        }
        // Start the clock (and any camera move already requested) on the first frame actually drawn,
        // so a slow start does not skip half of the fly-in.
        began = now;
        const c = camera.current;
        if (c.from && c.ms > 0) c.start = now;
        last = now;
        firstFrame.current?.();
      }
      if (dayImage && !dayUploaded) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, dayTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, dayImage);
        wrapAroundGlobe();
        gl.uniform1f(uniforms!.uHasTex, 1);
        dayUploaded = true;
      }

      // Lower the resolution while frames are slow. Single long hitches (page work) are ignored.
      const dt = now - last;
      last = now;
      if (dt < 100 && now - began > 1000) {
        slowSum += dt;
        if (++slowCount === 45) {
          if (slowSum / slowCount > SLOW_FRAME_MS && scale > MIN_SCALE) scale = Math.max(MIN_SCALE, scale * 0.8);
          slowSum = 0;
          slowCount = 0;
        }
      }

      const width = Math.max(1, Math.round(canvas.clientWidth * scale));
      const height = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);

      const c = camera.current;
      const target = resolve(c.to, width / height);
      const t = c.from && c.ms > 0 ? Math.min(1, (now - c.start) / c.ms) : 1;
      c.current = t < 1 && c.from ? blend(c.from, target, c.easing(t)) : target;

      const seconds = still ? 0 : (now - began) / 1000;
      const u = uniforms!;
      gl.uniform2f(u.uRes, width, height);
      gl.uniform1f(u.uTime, seconds);
      gl.uniform3f(u.uView, c.current.x, c.current.y, c.current.r);
      gl.uniformMatrix3fv(u.uRot, false, rotation(START_SPIN - seconds * SPIN_PER_SECOND, PITCH));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      // Free the GPU memory now rather than whenever the browser collects the context.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, []);

  // Without WebGL the skin still works: a painted planet stands in for the rendered one.
  if (failed) return <div className="orbit-earth orbit-earth-flat" aria-hidden />;
  return <canvas ref={canvasRef} className="orbit-earth" aria-hidden />;
}
