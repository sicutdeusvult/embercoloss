// HEARTH · the air of the room.
//
// Under every page of the app lies a bed of coals nobody sees: only its light on the lower edge of the screen (styles/look-hearth.css),
// and the few sparks that lift off it. These are the sparks. They are sparse at rest, and a trade landing on the live line lifts a
// handful more (`lift`), so the room is as lively as the market is.
//
// One 2D canvas behind the page, a few dozen particles drawn from three small sprites, thirty times a second. Nothing is drawn while
// the tab is hidden, and with reduced motion asked for nothing starts at all.

export interface Sparks {
  /** `n` more sparks lift off, around `at` (0..1 across the screen) when given */ lift(n?: number, at?: number): void
  stop(): void
}
interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; r: number; ph: number }

/** gold when it leaves the coals, orange on the way, ember red before it goes out */
const HEAT: Array<[number, number, number]> = [[255, 226, 160], [244, 162, 97], [231, 111, 81]]

export function startSparks(canvas: HTMLCanvasElement): Sparks | null {
  if (typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null
  const ctx = canvas.getContext('2d'); if (!ctx) return null
  // a soft dot per colour, drawn once
  const sprites = HEAT.map(([r, g, b]) => {
    const s = document.createElement('canvas'); s.width = s.height = 32; const c = s.getContext('2d')
    if (c) { const grad = c.createRadialGradient(16, 16, 0, 16, 16, 16); grad.addColorStop(0, `rgba(${r},${g},${b},1)`); grad.addColorStop(0.22, `rgba(${r},${g},${b},.75)`); grad.addColorStop(0.55, `rgba(${r},${g},${b},.16)`); grad.addColorStop(1, `rgba(${r},${g},${b},0)`); c.fillStyle = grad; c.fillRect(0, 0, 32, 32) }
    return s
  })
  let W = 0, H = 0, dpr = 1, raf = 0, stopped = false, last = performance.now(), due = 0
  const sparks: Spark[] = []
  /** soft dots do not need every pixel of a dense screen: the canvas holds about two million at most */
  const size = () => { W = window.innerWidth; H = window.innerHeight; dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1, Math.sqrt(2.2e6 / Math.max(1, W * H)))); canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr) }
  /** how many drift at rest: about one for every 70 px of width, a handful on a phone */
  const rest = () => Math.round(Math.min(24, Math.max(5, W / 70)))
  const add = (quick: boolean, at?: number) => {
    const x = at == null ? Math.random() * W : Math.min(W, Math.max(0, at * W + (Math.random() - 0.5) * 220))
    sparks.push({ x, y: H + 4 + Math.random() * 10, vx: (Math.random() - 0.5) * (quick ? 26 : 9), vy: -(quick ? 46 + Math.random() * 70 : 13 + Math.random() * 30), age: 0, life: quick ? 1.8 + Math.random() * 2.6 : 5 + Math.random() * 9, r: 0.9 + Math.random() * (quick ? 1.9 : 1.5), ph: Math.random() * 6.283 })
  }
  const frame = (now: number) => {
    if (stopped) return
    raf = requestAnimationFrame(frame)
    if (document.hidden) { last = now; return }
    if (now - last < 30) return /* something that drifts is drawn thirty times a second, not sixty */
    const dt = Math.min(0.08, (now - last) / 1000); last = now
    due -= dt; if (due <= 0 && sparks.length < rest()) { add(false); due = 0.25 + Math.random() * 0.9 }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H)
    // on the dark room the sparks add light; on the pale one they are small warm dots
    const dark = document.documentElement.dataset.theme !== 'light'; ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]!; s.age += dt; const q = s.age / s.life
      if (q >= 1 || s.y < -12) { sparks.splice(i, 1); continue }
      s.x += (s.vx + Math.sin(s.age * 1.3 + s.ph) * 9) * dt; s.y += s.vy * dt; s.vy *= 1 - 0.05 * dt
      const fade = (s.age < 0.4 ? s.age / 0.4 : 1) * (q > 0.62 ? (1 - q) / 0.38 : 1); const flicker = 0.72 + 0.28 * Math.sin(s.age * 9 + s.ph * 3)
      const d = s.r * (dark ? 7 : 4.2) * (1 - q * 0.35)
      ctx.globalAlpha = Math.max(0, fade * flicker * (dark ? 0.9 : 0.5)); ctx.drawImage(sprites[q < 0.3 ? 0 : q < 0.66 ? 1 : 2]!, s.x - d / 2, s.y - d / 2, d, d)
    }
    ctx.globalAlpha = 1
  }
  size(); for (let i = 0; i < Math.ceil(rest() / 2); i++) { add(false); const s = sparks[sparks.length - 1]!; const head = Math.random() * 0.7; s.age = s.life * head; s.y = H - Math.random() * H * 0.55 } /* the room is not empty when you walk in */
  window.addEventListener('resize', size); raf = requestAnimationFrame(frame)
  return {
    lift(n = 5, at) { const room = Math.max(0, 70 - sparks.length); for (let i = 0; i < Math.min(n, room); i++) add(true, at) },
    stop() { stopped = true; cancelAnimationFrame(raf); window.removeEventListener('resize', size) },
  }
}
