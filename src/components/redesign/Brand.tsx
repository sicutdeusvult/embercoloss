import { Link } from 'react-router-dom'
import { config } from '../../lib/config'
export function Brand({ small = false }: { small?: boolean }) {
  return <Link to="/markets" className={`ember-brand${small ? ' small' : ''}`} aria-label="Ember home"><img src="/brand/ember-64.png" width={32} height={36} alt="" /><span>{config.siteName.toLowerCase()}<i>.</i></span></Link>
}
