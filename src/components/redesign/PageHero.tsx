import type { ReactNode } from 'react'
import { Glyph, type GlyphName } from './Glyph'

/* ui.203: the slim animated page header every page shares. One band: an ember mark, the title with a coral accent, a one-line sub,
   live stats on the right, and an optional action / tab row. The animation is the band itself: a flowing ember line along the top,
   two slow glow fields behind, and the mark's soft pulse. ~3× slimmer than the old hero blocks, and one system across the site. */
export function PageHero({ glyph, emoji, eyebrow, title, accent, sub, stats, side, actions, tabs, className = '' }: {
  glyph?: GlyphName; emoji?: string; eyebrow: ReactNode; title: ReactNode; accent?: ReactNode; sub?: ReactNode
  stats?: Array<{ v: ReactNode; l: ReactNode }>; side?: ReactNode; actions?: ReactNode; tabs?: ReactNode; className?: string
}) {
  return <section className={`page-hero ${className}`}>
    <div className="ph-glow" aria-hidden="true" /><div className="ph-dots" aria-hidden="true" />
    <div className="ph-row">
      <span className="ph-mark" aria-hidden="true">{emoji ? <em>{emoji}</em> : <Glyph name={glyph || 'spark'} size={22} />}</span>
      <div className="ph-copy">
        <span className="ph-eyebrow"><i />{eyebrow}</span>
        <h1>{title}{accent ? <> <em>{accent}</em></> : null}<span className="coral-dot">.</span></h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {stats?.length ? <div className="ph-stats">{stats.map((s, i) => <div key={i}><b>{s.v}</b><span>{s.l}</span></div>)}</div> : null}
      {side ? <div className="ph-side">{side}</div> : null}
    </div>
    {actions || tabs ? <div className="ph-foot">{actions ? <div className="ph-actions">{actions}</div> : null}{tabs ? <div className="ph-tabs" role="tablist">{tabs}</div> : null}</div> : null}
  </section>
}
/** A tab chip for the hero's tab row. */
export function PhTab({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" role="tab" aria-selected={on} className={`ph-tab${on ? ' on' : ''}`} onClick={onClick}>{children}</button>
}
