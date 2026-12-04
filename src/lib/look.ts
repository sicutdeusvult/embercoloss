/* The LOOK the site wears. HEARTH is the site's default: the fire itself. A room lit from below by its own coals: a glass bar with a
   live trade line, surfaces whose lower edge glows with what is happening on them, charts drawn as flame, and a real fire on the way
   in. FOUNDRY (ui.256, the control room: a command rail, the heat line, machined plates, Big Shoulders + Barlow) and the classic
   workspace stay reachable for side-by-side checks. The pick lives in localStorage, `?look=` on any URL sets it (so a link works),
   and index.html writes `data-look` on <html> before the first paint so nothing flashes. */
export type Look = 'hearth' | 'foundry' | 'classic'
export const LOOK_KEY = 'ember-look'
export const LOOKS: Array<{ id: Look; label: string; blurb: string }> = [
  { id: 'hearth', label: 'Hearth', blurb: 'The fire itself: lit from below, a live trade line, charts drawn as flame.' },
  { id: 'foundry', label: 'Foundry', blurb: 'The control room: a command rail, a live heat line, machined plates.' },
  { id: 'classic', label: 'Classic', blurb: 'The workspace as it was.' },
]
const isLook = (v: unknown): v is Look => v === 'hearth' || v === 'foundry' || v === 'classic'
const readPick = (): Look => { try { const v = localStorage.getItem(LOOK_KEY); return isLook(v) ? v : 'hearth' } catch { return 'hearth' } }
let pick: Look = typeof document !== 'undefined' && isLook(document.documentElement.dataset.look) ? (document.documentElement.dataset.look as Look) : typeof window !== 'undefined' ? readPick() : 'hearth'
if (typeof document !== 'undefined') document.documentElement.dataset.look = pick
/** The look the site wears. */
export const currentLook = (): Look => pick
export const isHearth = () => pick === 'hearth'
export const isFoundry = () => pick === 'foundry'
export const isClassic = () => pick === 'classic'
/** Switch looks: saved, then the page reloads so every stylesheet and shell starts clean. */
export function switchLook(l: Look) { try { localStorage.setItem(LOOK_KEY, l) } catch { /* private mode */ } pick = l; if (typeof window !== 'undefined') window.location.reload() }
