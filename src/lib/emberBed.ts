// The intro page's bed of coals: the wordmark's letterforms are filled with a live ember simulation.
//
// One WebGL fragment shader does the whole material: slow heat that wanders through the letters, a crust of coal plates with glowing cracks
// between them (cellular noise), ignition spreading out from the brand's dot, and extra heat wherever the pointer has just been (you can
// blow on it). A small 2D canvas behind carries the bloom, another in front the few sparks that lift off. With reduced motion asked for,
// one still frame is drawn and nothing moves. Without WebGL the caller keeps its plain text fallback.
//
// No dependency, no asset: the letter mask is drawn from the page's own font.

export interface EmberBed {
  /** start (or restart) the ignition that spreads from the dot */ ignite(): void
  /** 0 = at rest, about 0.25 = the way in is hovered or focused, 1 = going in */ flare(level: number): void
  /** pointer position in CSS px relative to the bed's canvas; `force` 0..1 */ heat(x: number, y: number, force?: number): void
  resize(): void
  stop(): void
}
export interface EmberBedOptions { canvas: HTMLCanvasElement; glow?: HTMLCanvasElement | null; sparks?: HTMLCanvasElement | null; text: string; font: string; reduced?: boolean; /** the tallest the word may be, in CSS px (the page has other things to show) */ maxHeight?: () => number; onReady?: (box: { width: number; height: number }) => void }

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}'
const FRAG = `
precision highp float;
uniform vec2 uRes; uniform float uDpr; uniform float uUnit; uniform float uTime; uniform sampler2D uMask;
uniform float uFront; uniform vec2 uDot; uniform float uFlare; uniform vec3 uPts[8];
float hash1(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash1(i), hash1(i + vec3(1.0,0.0,0.0)), f.x), mix(hash1(i + vec3(0.0,1.0,0.0)), hash1(i + vec3(1.0,1.0,0.0)), f.x), f.y),
             mix(mix(hash1(i + vec3(0.0,0.0,1.0)), hash1(i + vec3(1.0,0.0,1.0)), f.x), mix(hash1(i + vec3(0.0,1.0,1.0)), hash1(i + vec3(1.0,1.0,1.0)), f.x), f.y), f.z); }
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
void main(){
  vec2 px = gl_FragCoord.xy; vec2 uv = px / uRes; float m = texture2D(uMask, vec2(uv.x, 1.0 - uv.y)).a;
  if (m < 0.004) { gl_FragColor = vec4(0.0); return; }
  vec2 p = px / uDpr / uUnit;
  // heat wanders through the bed slowly: whole regions go dark and come back
  float base = 0.60 * noise(vec3(p * 0.0042, uTime * 0.075)) + 0.40 * noise(vec3(p * 0.0105 + 17.0, uTime * 0.14));
  float glowing = smoothstep(0.30, 0.74, base);
  float flick = noise(vec3(p * 0.035, uTime * 0.9));
  // the crust: coal plates with cracks between them. The grid is bent by noise so no crack runs straight.
  vec2 q = p + 11.0 * vec2(noise(vec3(p * 0.021, 1.7)), noise(vec3(p * 0.021, 7.3))) + 5.0 * vec2(noise(vec3(p * 0.07, 3.1)), noise(vec3(p * 0.07, 9.9)));
  vec3 c = cells(q / 31.0 + vec2(3.7, 1.3));
  float edge = c.y - c.x;
  float crack = 1.0 - smoothstep(0.0, 0.045 + 0.05 * flick, edge);
  float seep = exp(-edge * 4.2);
  float lit = 1.0 - smoothstep(uFront - 170.0, uFront, distance(p, uDot));
  float ptr = 0.0;
  for (int i = 0; i < 8; i++) { vec2 d = p - uPts[i].xy; ptr += uPts[i].z * exp(-dot(d, d) / 15000.0); }
  ptr = min(ptr, 1.2);
  float heat = lit * (0.17 + 0.72 * glowing + 0.08 * flick) + ptr * (0.30 + 0.70 * lit) + uFlare * (0.25 + 0.95 * lit);
  float dotGlow = exp(-pow(distance(p, uDot) / 64.0, 2.0)) * (0.62 + 0.08 * sin(uTime * 1.7));
  heat = max(heat, dotGlow);
  // a plate stays dark in its middle and warms toward its cracks; the cracks carry the heat
  float temp = heat * (0.13 + 0.10 * c.z + 0.46 * seep * seep + 0.62 * crack) + crack * heat * heat * 0.30;
  temp = clamp(max(temp, 0.035 + 0.05 * c.z), 0.0, 1.15);
  vec3 col = ramp(temp);
  gl_FragColor = vec4(col * m, m);
}`

interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number }

export function startEmberBed(o: EmberBedOptions): EmberBed | null {
  const gl = (o.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }) || o.canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null
  if (!gl) return null
  const compile = (type: number, src: string) => { const s = gl.createShader(type); if (!s) return null; gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null }
  const vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG); const prog = gl.createProgram()
  if (!vs || !fs || !prog) return null
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const U = (n: string) => gl.getUniformLocation(prog, n)
  const u = { res: U('uRes'), dpr: U('uDpr'), unit: U('uUnit'), time: U('uTime'), mask: U('uMask'), front: U('uFront'), dot: U('uDot'), flare: U('uFlare'), pts: U('uPts') }
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex)
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v)
  gl.disable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0)

  const mask = document.createElement('canvas'); const mctx = mask.getContext('2d', { willReadFrequently: true })
  const glowCtx = o.glow ? o.glow.getContext('2d') : null; const sparkCtx = o.sparks ? o.sparks.getContext('2d') : null
  let dpr = 1, W = 0, H = 0, unit = 1, dot = { x: 0, y: 0 }, far = 1, inside: Array<[number, number]> = []
  let raf = 0, stopped = false, t0 = performance.now(), igniteAt = -1, flareNow = 0, flareTo = 0, frame = 0
  const pts: Array<{ x: number; y: number; h: number }> = Array.from({ length: 8 }, () => ({ x: -9999, y: -9999, h: 0 })); let ptIx = 0; let last = { x: -9999, y: -9999 }
  const sparks: Spark[] = []

  /** Size the canvas to its box, draw the word into the mask so it spans the width, and find the dot (the last glyph). */
  function layout() {
    if (!mctx) return
    const cssW = Math.max(240, o.canvas.clientWidth || o.canvas.parentElement?.clientWidth || window.innerWidth)
    dpr = Math.min(2, window.devicePixelRatio || 1)
    const probe = 400; mctx.font = o.font.replace('{px}', String(probe)); const pm = mctx.measureText(o.text)
    const inkW = (pm.actualBoundingBoxLeft || 0) + (pm.actualBoundingBoxRight || pm.width); const side = 0 /* the ink starts on the page's own left edge, like the text above it */
    const inkH = (pm.actualBoundingBoxAscent || probe * 0.72) + (pm.actualBoundingBoxDescent || probe * 0.02); const limit = o.maxHeight ? Math.max(90, o.maxHeight()) : Infinity
    const size = Math.min(probe * (cssW - side * 2) / inkW, probe * limit / (inkH * 1.075)); const scale = size / probe
    const asc = (pm.actualBoundingBoxAscent || probe * 0.72) * scale, desc = (pm.actualBoundingBoxDescent || probe * 0.02) * scale; const pad = Math.max(8, size * 0.035)
    const cssH = Math.ceil(asc + desc + pad * 2)
    unit = Math.max(0.2, cssH / 380); /* the shader's pattern is drawn for a word 380 px tall and scaled from there */
    W = Math.round(cssW * dpr); H = Math.round(cssH * dpr); o.canvas.width = W; o.canvas.height = H; o.canvas.style.height = `${cssH}px`
    mask.width = W; mask.height = H; mctx.setTransform(dpr, 0, 0, dpr, 0, 0); mctx.clearRect(0, 0, cssW, cssH)
    mctx.font = o.font.replace('{px}', String(size)); mctx.fillStyle = '#fff'; mctx.textBaseline = 'alphabetic'
    const x0 = side + (pm.actualBoundingBoxLeft || 0) * scale; const y0 = pad + asc; mctx.fillText(o.text, x0, y0)
    // the dot: the ink of the last glyph
    const head = o.text.slice(0, -1); const headW = mctx.measureText(head).width; const tail = mctx.measureText(o.text.slice(-1))
    dot = { x: x0 + headW + ((tail.actualBoundingBoxRight || tail.width) - (tail.actualBoundingBoxLeft || 0)) / 2, y: cssH - (y0 - (tail.actualBoundingBoxAscent || size * 0.1) / 2) }
    far = Math.hypot(Math.max(dot.x, cssW - dot.x), cssH) + 160
    // where sparks may lift off: points inside the letters
    inside = []
    try { const img = mctx.getImageData(0, 0, W, H).data; for (let n = 0; n < 4000 && inside.length < 420; n++) { const x = Math.floor(Math.random() * W), y = Math.floor(Math.random() * H); if ((img[(y * W + x) * 4 + 3] ?? 0) > 200) inside.push([x / dpr, y / dpr]) } } catch { /* a tainted canvas cannot happen here; no sparks if it does */ }
    gl!.viewport(0, 0, W, H); gl!.activeTexture(gl!.TEXTURE0); gl!.bindTexture(gl!.TEXTURE_2D, tex); gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, mask)
    if (o.glow) { o.glow.width = Math.max(2, Math.round(cssW / 6)); o.glow.height = Math.max(2, Math.round(cssH / 6)); o.glow.style.height = `${cssH}px` }
    if (o.sparks) { o.sparks.width = o.sparks.clientWidth || window.innerWidth; o.sparks.height = o.sparks.clientHeight || window.innerHeight }
    o.onReady?.({ width: cssW, height: cssH })
  }
  function draw(now: number) {
    const time = o.reduced ? 12 : (now - t0) / 1000
    const k = igniteAt < 0 ? (o.reduced ? 1 : 0) : Math.min(1, (now - igniteAt) / 1900); const eased = 1 - Math.pow(1 - k, 2.2)
    flareNow += (flareTo - flareNow) * (flareTo > flareNow ? 0.16 : 0.07)
    gl!.clear(gl!.COLOR_BUFFER_BIT)
    gl!.uniform2f(u.res, W, H); gl!.uniform1f(u.dpr, dpr); gl!.uniform1f(u.unit, unit); gl!.uniform1f(u.time, time); gl!.uniform1i(u.mask, 0)
    gl!.uniform1f(u.front, (o.reduced ? far + 400 : eased * (far + 170)) / unit); gl!.uniform2f(u.dot, dot.x / unit, dot.y / unit); gl!.uniform1f(u.flare, flareNow)
    const flat = new Float32Array(24); pts.forEach((p, i) => { flat[i * 3] = p.x / unit; flat[i * 3 + 1] = p.y / unit; flat[i * 3 + 2] = p.h; p.h *= 0.968 }); gl!.uniform3fv(u.pts, flat)
    gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4)
    if (glowCtx && o.glow && (frame % 2 === 0 || o.reduced)) { glowCtx.clearRect(0, 0, o.glow.width, o.glow.height); glowCtx.drawImage(o.canvas, 0, 0, o.glow.width, o.glow.height) }
    if (sparkCtx && o.sparks && !o.reduced) stepSparks(k)
    frame++
  }
  function stepSparks(lit: number) {
    const c = sparkCtx!, cv = o.sparks!; const box = o.canvas.getBoundingClientRect(); const host = cv.getBoundingClientRect()
    const hot = pts.reduce((a, p) => Math.max(a, p.h), 0); const rate = lit * 0.05 + hot * 0.5 + flareNow * 1.4
    if (inside.length && sparks.length < 70 && Math.random() < rate) {
      let pick = inside[Math.floor(Math.random() * inside.length)]!
      if (hot > 0.2) { const near = pts.reduce((a, p) => (p.h > a.h ? p : a), pts[0]!); for (let n = 0; n < 6; n++) { const q = inside[Math.floor(Math.random() * inside.length)]!; if (Math.hypot(q[0] - near.x, (H / dpr - q[1]) - near.y) < Math.hypot(pick[0] - near.x, (H / dpr - pick[1]) - near.y)) pick = q } }
      sparks.push({ x: box.left - host.left + pick[0], y: box.top - host.top + pick[1], vx: (Math.random() - 0.5) * 0.5, vy: -(0.5 + Math.random() * 1.3), age: 0, life: 70 + Math.random() * 120, size: 0.8 + Math.random() * 1.5 })
    }
    c.clearRect(0, 0, cv.width, cv.height); c.globalCompositeOperation = 'lighter'
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]!; s.age++; s.x += s.vx + Math.sin((s.age + i * 13) * 0.06) * 0.25; s.y += s.vy; s.vy *= 0.992
      const q = s.age / s.life; if (q >= 1 || s.y < -4) { sparks.splice(i, 1); continue }
      const a = (1 - q) * (q < 0.1 ? q * 10 : 1); c.fillStyle = q < 0.35 ? `rgba(255,214,128,${a})` : q < 0.7 ? `rgba(255,122,40,${a * 0.9})` : `rgba(196,40,36,${a * 0.7})`
      c.beginPath(); c.arc(s.x, s.y, s.size * (1 - q * 0.5), 0, 6.283); c.fill()
    }
  }
  const loop = (now: number) => { if (stopped) return; if (!document.hidden) draw(now); raf = requestAnimationFrame(loop) }
  layout(); if (o.reduced) draw(performance.now()); else raf = requestAnimationFrame(loop)
  return {
    ignite() { igniteAt = performance.now(); if (o.reduced) draw(igniteAt) },
    flare(level) { flareTo = Math.max(0, Math.min(1, level)); if (o.reduced) { flareNow = flareTo; draw(performance.now()) } },
    heat(x, y, force = 0.5) {
      if (o.reduced) return; const gy = H / dpr - y; const moved = Math.hypot(x - last.x, gy - last.y)
      if (moved < 26) { const p = pts[(ptIx + 7) % 8]!; p.h = Math.min(1, p.h + 0.05 * force); return }
      last = { x, y: gy }; pts[ptIx] = { x, y: gy, h: Math.min(1, 0.35 + force * 0.65) }; ptIx = (ptIx + 1) % 8
    },
    resize() { layout(); if (o.reduced) draw(performance.now()) },
    stop() { stopped = true; cancelAnimationFrame(raf) }, /* the context is left alone: a remount (React strict mode, a language switch) draws into the same canvas */
  }
}
