import type { SVGProps } from 'react'

const paths = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z',
  chat: 'M4 5h16v11H9l-5 4V5z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  flame: 'M13 2c1 6-4 7-2 11 1-2 3-3 4-4 4 4 5 6 4 9a7.5 7.5 0 0 1-14-1C4 11 10 8 13 2z',
  plus: 'M12 5v14M5 12h14',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  upRight: 'M6 18 18 6M6 6h12v12',
  chevron: 'm9 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  wallet: 'M3 6V4h15v4M3 6h17v14H3zM15 12h6v4h-6z',
  vault: 'M4 3h16v18H4zM1 7h3M1 17h3M12 7v10M7 12h10M15.5 8.5l-7 7M8.5 8.5l7 7',
  gift: 'M3 8h18v5H3zM5 13v8h14v-8M12 8v13M12 8H8a3 3 0 1 1 3-3zM12 8h4a3 3 0 1 0-3-3z',
  medal: 'M9 14 6 22l6-3 6 3-3-8M18 8A6 6 0 1 1 6 8a6 6 0 0 1 12 0',
  book: 'M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1v15',
  code: 'm8 6-6 6 6 6M16 6l6 6-6 6M14 3l-4 18',
  chart: 'M3 3v18h18M6 15l4-5 4 3 7-8',
  globe: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18',
  shield: 'M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6zM8 12l3 3 5-6',
  users: 'M16 21v-3a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v3M13 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 3a4 4 0 0 1 0 8M22 21v-3a4 4 0 0 0-4-4',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  clock: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0M12 7v5l3 2',
  star: 'm12 2 3 6 7 1-5 5 1 8-6-4-6 4 1-8-5-5 7-1z',
  filter: 'M3 6h18M7 12h10M10 18h4',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  close: 'm6 6 12 12M6 18 18 6',
  menu: 'M3 6h18M3 12h18M3 18h18',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1',
  moon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10',
  refresh: 'M21 11a9 9 0 0 0-15-6L3 8m0-6v6h6M3 13a9 9 0 0 0 15 6l3-3m-6 0h6v6',
  check: 'm5 12 4 4L19 6',
  spark: 'm12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  info: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0M12 11v6M12 7v.1',
  external: 'M14 3h7v7M21 3 10 14M10 3H3v18h18v-7',
  ghost: 'M5 21V10a7 7 0 0 1 14 0v11l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2zM9 10h.01M15 10h.01', /* 👻 ui.187 a sheet with two eyes and a torn hem */
  veil: 'M2 9c3-2 7-3 10-3s7 1 10 3c-1 5-4 8-7 8-1.5 0-2.5-1-3-2-.5 1-1.5 2-3 2-3 0-6-3-7-8zM9 12h.01M15 12h.01', /* 🕶️ ui.187 a half mask */
  scale: 'M12 4v16M7 20h10M4 7h16M4 7l-2.5 6a3 3 0 0 0 5 0zM20 7l-2.5 6a3 3 0 0 0 5 0z', /* ⚖️ a balance: two pans on one beam (Parity) */
  ruler: 'M3 8.5h18v7H3zM7 8.5v3.5M11 8.5v2.5M15 8.5v3.5M19 8.5v2.5', /* 📐 a ruler: distance in ticks (Basis) */
} as const
export type GlyphName = keyof typeof paths
export function Glyph({ name, size = 18, ...props }: SVGProps<SVGSVGElement> & { name: GlyphName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name]} /></svg>
}
