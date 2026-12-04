import { Component, type ErrorInfo, type ReactNode } from 'react'
import { t } from '../lib/i18n'

type Props = { children: ReactNode }
type State = { failed: boolean }
/** Keep navigation usable if a route or an upstream response fails unexpectedly. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false }
  static getDerivedStateFromError(): State { return { failed: true } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('[Ember UI]', error, info.componentStack) }
  render() {
    if (!this.state.failed) return this.props.children
    return <section className="wrap page route-error" role="alert">
      <img src="/brand/ember-64.png" alt="" width={48} height={52} />
      <span className="eyebrow">EMBER</span><h1>{t('A little spark went astray.')}</h1>
      <p>{t('This screen could not load. Check your wallet or transaction history before retrying an action.')}</p>
      <div><button type="button" className="btn btn-cta" onClick={() => this.setState({ failed: false })}>{t('Try again')}</button>
      <a className="btn btn-ghost" href="/markets">{t('Back to markets')}</a></div>
    </section>
  }
}
