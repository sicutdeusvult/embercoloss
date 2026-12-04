// HEARTH · the fire on the way in.
//
// A fire on a bed of coals, drawn by one WebGL fragment shader. Five tongues of flame rise from a common bed: each has its own
// height that breathes, they waver more the higher they get, and rising noise tears their tips. Their colour is temperature (the same
// ramp the coals of the classic entrance use: ember red, orange, gold, white at the core). Under them a mound of coal plates with glowing
// cracks, hottest where the flames stand. A 2D canvas in front carries the sparks that lift off.
//
// It answers the room: the pointer moving near the coals blows on them (`blow`), its side of the fire leans the flames (`wind`), and
// `flare` lifts the whole fire (the way in is hovered, or taken). `onLight` reports how bright the fire is right now, so the page can let
// its own things be lit by it. With reduced motion asked for, one still frame is drawn and nothing moves. Without WebGL the caller keeps
// its painted fallback.
//
// The page must never be slow because of its picture. A browser that would run the shader on the processor instead of a graphics card
// is not given the fire at all (it gets the painted one), and a machine that draws it too slowly gets a smaller picture first and a
// still one after that (`onStill`).
//
// No dependency, no asset.

export interface HearthFire {
  /** 0 = at rest, about 0.25 = the way in is hovered or focused, 1 = going in */ flare(level: number): void
  /** pointer position in CSS px relative to the fire's canvas; `force` 0..1 */ blow(x: number, y: number, force?: number): void
  /** -1..1: the side the room stands on (1 = to the right of the fire); the flames lean the other way */ wind(w: number): void
  resize(): void
  stop(): void
}
export interface HearthFireOptions { canvas: HTMLCanvasElement; sparks?: HTMLCanvasElement | null; reduced?: boolean; /** how bright the fire is now, about 0.7 to 1.6; called a few times a second */ onLight?: (level: number) => void; /** this machine draws the fire too slowly: it stopped moving, one still frame stays */ onStill?: () => void }

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}'
const FRAG = `
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform float uFlare; uniform float uWind; uniform vec3 uPts[6];
float hash1(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash1(i), hash1(i + vec3(1.0,0.0,0.0)), f.x), mix(hash1(i + vec3(0.0,1.0,0.0)), hash1(i + vec3(1.0,1.0,0.0)), f.x), f.y),
             mix(mix(hash1(i + vec3(0.0,0.0,1.0)), hash1(i + vec3(1.0,0.0,1.0)), f.x), mix(hash1(i + vec3(0.0,1.0,1.0)), hash1(i + vec3(1.0,1.0,1.0)), f.x), f.y), f.z); }
float fbm(vec3 p){ float a = 0.5; float s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + vec3(17.1, 3.7, 9.2); a *= 0.5; } return s; }
vec2 hash2(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
vec3 cells(vec2 x){ vec2 n = floor(x); vec2 f = fract(x); float f1 = 8.0; float f2 = 8.0; float id = 0.0;
  for (int j = -1; j <= 1; j++) { for (int i = -1; i <= 1; i++) { vec2 g = vec2(float(i), float(j)); vec2 o = hash2(n + g); vec2 r = g + o - f; float d = dot(r, r);
    if (d < f1) { f2 = f1; f1 = d; id = dot(n + g, vec2(7.0, 113.0)); } else if (d < f2) { f2 = d; } } }
  return vec3(sqrt(f1), sqrt(f2), fract(sin(id) * 43758.5453)); }
vec3 ramp(float t){
  vec3 c0 = vec3(0.118, 0.075, 0.059); vec3 c1 = vec3(0.357, 0.059, 0.102); vec3 c2 = vec3(0.800, 0.150, 0.170);
  vec3 c3 = vec3(1.000, 0.416, 0.122); vec3 c4 = vec3(1.000, 0.710, 0.180); vec3 c5 = vec3(1.000, 0.945, 0.788);
  if (t < 0.18) return mix(c0, c1, t / 0.18);
  if (t < 0.42) return mix(c1, c2, (t - 0.18) / 0.24);
  if (t < 0.64) return mix(c2, c3, (t - 0.42) / 0.22);
  if (t < 0.84) return mix(c3, c4, (t - 0.64) / 0.20);
  return mix(c4, c5, clamp((t - 0.84) / 0.26, 0.0, 1.0)); }
float bell(float x, float c, float w){ float d = (x - c) / w; return exp(-d * d); }
/* one tongue of flame: where it stands, how wide, how tall, and its own slow breath */
float tongue(float x, float c, float w, float h, float k, float t){ return h * bell(x, c, w) * (0.58 + 0.62 * noise(vec3(c * 31.0 + k, t * (1.25 + 0.2 * k), k * 3.7))); }
void main(){
  vec2 px = gl_FragCoord.xy; float H = uRes.y; vec2 p = vec2((px.x - 0.5 * uRes.x) / H, px.y / H);
  float t = uTime; float ground = 0.105; float yy = p.y - ground;
  float size = 0.61 * (1.0 + 0.28 * uFlare);
  // where the room has just blown on the coals
  float blow = 0.0; for (int i = 0; i < 6; i++) { vec2 d = p - uPts[i].xy; blow += uPts[i].z * exp(-dot(d, d) / 0.016); } blow = min(blow, 1.3);

  // ---- the flames: five tongues on one bed, three tall and two small at the sides. Each breathes on its own.
  float rise = fbm(vec3(p.x * 2.4, p.y * 2.0 - t * 1.35, t * 0.31));
  float sway = (rise - 0.47) * 0.40 * smoothstep(0.0, 0.5, yy) + uWind * yy * yy * 1.2 + 0.02 * sin(t * 0.9 + p.y * 5.0) * yy;
  float xd = p.x + sway;
  float tall = tongue(xd, 0.000, 0.118, 1.00, 0.0, t);
  tall = max(tall, tongue(xd, -0.128, 0.080, 0.68, 1.0, t)); tall = max(tall, tongue(xd, 0.132, 0.084, 0.76, 2.0, t));
  tall = max(tall, tongue(xd, -0.236, 0.050, 0.30, 3.0, t)); tall = max(tall, tongue(xd, 0.242, 0.054, 0.34, 4.0, t));
  // rising noise tears the tips: where it is thin the flame ends lower, where it is thick a tongue reaches up
  float eat = fbm(vec3(p.x * 5.2 + 3.0, p.y * 4.4 - t * 2.6, t * 0.8));
  tall *= size * (1.0 + 0.32 * blow + 0.24 * uFlare) * (0.50 + 1.05 * eat);
  // the flames stand on the mound, not on a line: they start a little under its crest. Where there is next to no fuel there is no flame,
  // and a wisp that comes loose high up thins out.
  float crest = 0.092 * sqrt(max(0.0, 1.0 - (p.x / 0.335) * (p.x / 0.335)));
  float yb = yy - (crest - 0.042);
  float f = clamp(1.0 - yb / max(tall, 0.001), 0.0, 1.0) * smoothstep(0.0, 0.05, yb) * smoothstep(0.006, 0.05, tall) * (1.0 - smoothstep(0.62, 1.12, yb / size));
  // the body of a flame is gold, white where it leaves the coals, red only at its tips and edges; fine threads run up through it
  float thread = fbm(vec3(xd * 9.0, yy * 2.6 - t * 3.0, t * 0.9 + 4.0));
  float tf = clamp((pow(f, 0.62) * 0.86 + 0.10 * f * f * f) * (0.76 + 0.50 * thread), 0.0, 1.12);
  float fa = smoothstep(0.0, 0.22, tf) * mix(0.55, 1.0, smoothstep(-0.03, 0.05, yy - crest)); /* over the coals the flame is thin enough to see them through it */
  vec3 fc = ramp(0.30 + 0.72 * tf);

  // ---- the coals: a mound of plates, the cracks between them carrying the heat
  vec2 q = p * 27.0 + 2.2 * vec2(noise(vec3(p * 9.0, 1.7)), noise(vec3(p * 9.0, 7.3)));
  vec3 c = cells(q + vec2(3.7, 1.3));
  // a pile seen from the side: lumps along its crest, the ground under it
  float ca = clamp(min((crest + (c.z - 0.5) * 0.034 - yy) / 0.022, (yy + 0.024 + (c.z - 0.5) * 0.014) / 0.012), 0.0, 1.0) * (1.0 - smoothstep(0.325, 0.345, abs(p.x)));
  float under = max(bell(p.x, 0.0, 0.21), 0.8 * bell(p.x, -0.17, 0.13));
  float wander = 0.55 * noise(vec3(p * 5.5, t * 0.16)) + 0.45 * noise(vec3(p * 13.0 + 9.0, t * 0.33));
  float flick = noise(vec3(p * 44.0, t * 0.9));
  float heat = (0.22 + 0.78 * under) * (0.42 + 0.72 * smoothstep(0.26, 0.74, wander)) * (0.62 + 0.55 * smoothstep(-0.02, crest + 0.001, yy)) + 0.75 * blow + 0.45 * uFlare; /* hottest along the crest, where the flames stand */
  float edge = c.y - c.x;
  float crack = 1.0 - smoothstep(0.0, 0.05 + 0.05 * flick, edge);
  float seep = exp(-edge * 4.2);
  float tc = heat * (0.13 + 0.10 * c.z + 0.46 * seep * seep + 0.62 * crack) + crack * heat * heat * 0.30;
  tc = clamp(max(tc, 0.035 + 0.05 * c.z), 0.0, 1.15);
  vec3 cc = ramp(tc);

  vec3 col = cc * ca; float a = ca;
  col = col * (1.0 - fa * 0.5) + fc * fa; a = max(a, fa);
  // nothing reaches the edge of the canvas
  float keep = smoothstep(0.0, 0.07, 0.5 * uRes.x / H - abs(p.x)) * smoothstep(0.0, 0.08, 1.0 - p.y);
  gl_FragColor = vec4(col, a) * keep;
}`

interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; ph: number }

export function startHearthFire(o: HearthFireOptions): HearthFire | null {
  // failIfMajorPerformanceCaveat: no context when the browser would draw it without a graphics card (a shader of this size on a processor takes the page's frame rate with it)
  const gl = o.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true }) as WebGLRenderingContext | null
  if (!gl) return null
  const compile = (type: number, src: string) => { const s = gl.createShader(type); if (!s) return null; gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null }
  const vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG); const prog = gl.createProgram()
  if (!vs || !fs || !prog) return null
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const U = (n: string) => gl.getUniformLocation(prog, n)
  const u = { res: U('uRes'), time: U('uTime'), flare: U('uFlare'), wind: U('uWind'), pts: U('uPts') }
  gl.disable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0)

  const sparkCtx = o.sparks ? o.sparks.getContext('2d') : null
  let W = 0, H = 0, cssW = 0, cssH = 0, raf = 0, stopped = false, frame = 0; const t0 = performance.now()
  let still = Boolean(o.reduced), scale = 1 /* `still`: one frame, nothing moves (asked for, or this machine is too slow); `scale`: 1, or .55 once it proved slow */
  let flareNow = 0, flareTo = 0, windNow = 0, windTo = 0
  const pts: Array<{ x: number; y: number; h: number }> = Array.from({ length: 6 }, () => ({ x: -9, y: -9, h: 0 })); let ptIx = 0; let last = { x: -9, y: -9 }
  const sparks: Spark[] = []

  /** The canvas is drawn a little under the screen's own resolution: a flame has no hard edge to lose, and a phone keeps its frame rate. */
  function layout() {
    cssW = Math.max(160, o.canvas.clientWidth || 480); cssH = Math.max(200, o.canvas.clientHeight || 560)
    const q = Math.min(1.5, window.devicePixelRatio || 1) * 0.8 * scale
    W = Math.round(cssW * q); H = Math.round(cssH * q); o.canvas.width = W; o.canvas.height = H; gl!.viewport(0, 0, W, H)
    if (o.sparks) { o.sparks.width = o.sparks.clientWidth || window.innerWidth; o.sparks.height = o.sparks.clientHeight || window.innerHeight }
  }
  function draw(now: number) {
    const time = still ? 7.3 : (now - t0) / 1000
    flareNow += (flareTo - flareNow) * (flareTo > flareNow ? 0.14 : 0.06); windNow += (windTo - windNow) * 0.05
    gl!.clear(gl!.COLOR_BUFFER_BIT)
    gl!.uniform2f(u.res, W, H); gl!.uniform1f(u.time, time); gl!.uniform1f(u.flare, flareNow); gl!.uniform1f(u.wind, windNow)
    const flat = new Float32Array(18); let hot = 0
    pts.forEach((p, i) => { flat[i * 3] = p.x; flat[i * 3 + 1] = p.y; flat[i * 3 + 2] = p.h; hot = Math.max(hot, p.h); p.h *= 0.965 }); gl!.uniform3fv(u.pts, flat)
    gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4)
    if (sparkCtx && o.sparks && !still) stepSparks(hot)
    // the light the fire throws: its own flicker (three slow waves that never line up), more when it is blown on or lifted
    if (o.onLight && (frame % 3 === 0 || still)) o.onLight(0.86 + 0.1 * Math.sin(time * 5.3) + 0.07 * Math.sin(time * 8.9 + 1.3) + 0.05 * Math.sin(time * 13.7 + 0.4) + 0.35 * hot + 0.6 * flareNow)
    frame++
  }
  function stepSparks(hot: number) {
    const c = sparkCtx!, cv = o.sparks!; const box = o.canvas.getBoundingClientRect(); const host = cv.getBoundingClientRect()
    const rate = 0.09 + hot * 0.55 + flareNow * 1.5
    for (let n = 0; n < 3; n++) if (sparks.length < 90 && Math.random() < rate / 3) {
      const ax = (Math.random() - 0.5) * 0.52; /* across the mound, in the shader's own units (heights of the canvas) */
      sparks.push({ x: box.left - host.left + cssW / 2 + ax * cssH, y: box.top - host.top + cssH * (1 - 0.105 - 0.05 - Math.random() * 0.12), vx: (Math.random() - 0.5) * 0.7 - windNow * 1.6, vy: -(0.9 + Math.random() * 2.3) * (1 + flareNow * 0.8), age: 0, life: 50 + Math.random() * 110, size: 0.7 + Math.random() * 1.5, ph: Math.random() * 6.283 })
    }
    c.clearRect(0, 0, cv.width, cv.height); c.globalCompositeOperation = 'lighter'
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]!; s.age++; s.x += s.vx + Math.sin(s.age * 0.07 + s.ph) * 0.45; s.y += s.vy; s.vy *= 0.989; s.vx *= 0.995
      const k = s.age / s.life; if (k >= 1 || s.y < -4) { sparks.splice(i, 1); continue }
      const a = (1 - k) * (k < 0.08 ? k * 12.5 : 1); c.fillStyle = k < 0.3 ? `rgba(255,224,150,${a})` : k < 0.68 ? `rgba(255,132,48,${a * 0.9})` : `rgba(204,52,36,${a * 0.7})`
      c.beginPath(); c.arc(s.x, s.y, s.size * (1 - k * 0.45), 0, 6.283); c.fill()
    }
  }
  /* Keeping up. After the first second (the page is still loading then) the frames are counted a second at a time. A second under
     22 frames (a browser saving energy draws 30) costs the fire its size first, then its motion; a second under 12 costs it its motion
     at once, a smaller picture would not save it. `settle` leaves one still frame. */
  const settle = () => { still = true; sparks.length = 0; if (sparkCtx && o.sparks) sparkCtx.clearRect(0, 0, o.sparks.width, o.sparks.height); draw(performance.now()); o.onStill?.() }
  let from = 0, seen = 0
  const loop = (now: number) => {
    if (stopped) return
    if (document.hidden) { from = 0; raf = requestAnimationFrame(loop); return }
    draw(now)
    if (!from) { from = now + (frame < 90 ? 1000 : 0); seen = 0 } else if (now > from) seen++
    if (now - from >= 1000) {
      const fps = seen / ((now - from) / 1000); from = now; seen = 0
      if (fps < 12 || (fps < 22 && scale < 1)) { settle(); return }
      if (fps < 22) { scale = 0.55; layout() }
    }
    raf = requestAnimationFrame(loop)
  }
  layout(); if (still) draw(performance.now()); else raf = requestAnimationFrame(loop)
  return {
    flare(level) { flareTo = Math.max(0, Math.min(1, level)); if (still) { flareNow = flareTo; draw(performance.now()) } },
    blow(x, y, force = 0.5) {
      if (still || !cssH) return; const gx = (x - cssW / 2) / cssH, gy = 1 - y / cssH
      if (Math.hypot(gx - last.x, gy - last.y) < 0.05) { const p = pts[(ptIx + 5) % 6]!; p.h = Math.min(1, p.h + 0.05 * force); return }
      last = { x: gx, y: gy }; pts[ptIx] = { x: gx, y: gy, h: Math.min(1, 0.3 + force * 0.7) }; ptIx = (ptIx + 1) % 6
    },
    wind(w) { windTo = Math.max(-1, Math.min(1, w)) * 0.5 },
    resize() { layout(); if (still) draw(performance.now()) },
    stop() { stopped = true; cancelAnimationFrame(raf) }, /* the context is left alone: a remount (React strict mode, a language switch) draws into the same canvas */
  }
}
