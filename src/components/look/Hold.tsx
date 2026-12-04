/* HEARTH · a part of the page that may fail alone.
   The live line, the trending five, a coin's card: each is drawn from live data nobody here controls, and each sits on a page that must
   stay up. If one of them throws while it draws, it goes quiet (or shows what it was given to show instead) and everything around it
   stays. The error is written to the console, never swallowed. When `again` changes (new data came), it tries once more. */
import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props { children: ReactNode; /** what this part is, for the console */ name: string; fallback?: ReactNode; /** a value that changes when the data did: the part is drawn again */ again?: unknown }
export class Hold extends Component<Props, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(`[Ember UI] ${this.props.name} could not be drawn and was left out`, error, info.componentStack) }
  componentDidUpdate(prev: Props) { if (this.state.failed && prev.again !== this.props.again) this.setState({ failed: false }) }
  render() { return this.state.failed ? (this.props.fallback ?? null) : this.props.children }
}
