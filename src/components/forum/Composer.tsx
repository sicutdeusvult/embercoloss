// 🔥 Campfire composer: a new thread (title, text, optional poll) and the comment box. Emojis only, never images.
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '../../lib/i18n'
import { useToast } from '../../lib/hooks'
import { forumApi, type ForumComment, type ForumPost } from '../../lib/forum'
import { useForumSession } from './session'
import { EmojiPicker, insertAtCaret } from './parts'

const TITLE_MAX = 140, BODY_MAX = 4000, COMMENT_MAX = 2000
export function SignInNudge({ what }: { what: string }) {
  const s = useForumSession()
  if (!s.connected) return <div className="cf-nudge"><b>{t('Connect your wallet to {what}.', { what })}</b><span>{t('Same wallet as everywhere on Ember. Signing in is one message, free, nothing moves.')}</span></div>
  return <div className="cf-nudge"><b>{t('Sign in to {what}.', { what })}</b><button type="button" className="btn btn-cta btn-sm" disabled={s.signing || !s.canSign} onClick={() => void s.signIn()}>{s.signing ? t('Check your wallet…') : t('Sign in (free)')}</button></div>
}
export function PostComposer({ slug, onPosted }: { slug: string; onPosted?: (p: ForumPost) => void }) {
  const s = useForumSession(); const { push } = useToast(); const nav = useNavigate()
  const [title, setTitle] = useState(''); const [body, setBody] = useState(''); const [poll, setPoll] = useState(false); const [opts, setOpts] = useState(['', '']); const [hours, setHours] = useState(24); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  if (!s.me) return <SignInNudge what={t('start a thread')} />
  if (s.me.banned) return <div className="cf-nudge bad"><b>{t('You are banned until {when}.', { when: new Date(s.me.banned.until * 1000).toLocaleString() })}</b><span>{s.me.banned.reason}</span></div>
  if (!s.me.canPost) return <div className="cf-nudge"><b>{t('Hold at least {n} $EMBER to post.', { n: s.me.postMinEmber.toLocaleString('en-US') })}</b><span>{t('You hold {n}.', { n: Math.round(s.me.ember).toLocaleString('en-US') })}</span></div>
  const submit = async () => {
    setErr(''); const ti = title.trim(); if (ti.length < 3) { setErr(t('A title is 3 to 140 characters.')); return } const options = opts.map(o => o.trim()).filter(Boolean); if (poll && options.length < 2) { setErr(t('A poll needs at least 2 options.')); return } if (!body.trim() && !poll) { setErr(t('Say something, or add a poll.')); return }
    setBusy(true); try { const r = await forumApi.createPost(slug, { title: ti, body, poll: poll ? { options, hours } : null }); push({ kind: 'ok', text: t('Posted to e/{b}.', { b: slug }) }); setTitle(''); setBody(''); setPoll(false); setOpts(['', '']); onPosted?.(r.post); nav(`/forum/p/${r.post.id}`) } catch (e) { setErr(String((e as Error)?.message || e)) } finally { setBusy(false) }
  }
  return <form className="cf-composer" onSubmit={e => { e.preventDefault(); void submit() }}>
    <input className="inp" value={title} maxLength={TITLE_MAX} onChange={e => setTitle(e.target.value)} placeholder={t('Title')} aria-label={t('Title')} />
    <textarea ref={bodyRef} className="inp cf-textarea" value={body} maxLength={BODY_MAX} onChange={e => setBody(e.target.value)} rows={5} placeholder={t('What is on your mind? Mention a coin as $EMBER and its card unfolds under the post. Links are fine (3 max), images are not.')} aria-label={t('Text')} />
    <div className="cf-composer-tools"><EmojiPicker onPick={e => insertAtCaret(bodyRef.current, body, e, setBody)} /><button type="button" className={`btn btn-ghost btn-sm${poll ? ' on' : ''}`} onClick={() => setPoll(p => !p)}>🗳️ {poll ? t('Remove poll') : t('Add a poll')}</button><span className="cf-count">{body.length}/{BODY_MAX}</span></div>
    {poll ? <div className="cf-poll-builder">{opts.map((o, i) => <div key={i} className="cf-poll-row"><input className="inp" value={o} maxLength={60} onChange={e => setOpts(a => a.map((x, k) => (k === i ? e.target.value : x)))} placeholder={t('Option {n}', { n: i + 1 })} />{opts.length > 2 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpts(a => a.filter((_, k) => k !== i))} aria-label={t('Remove')}>×</button> : null}</div>)}
      <div className="cf-poll-row">{opts.length < 6 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpts(a => [...a, ''])}>+ {t('Option')}</button> : null}<label className="cf-inline">{t('Runs for')} <select className="inp" value={hours} onChange={e => setHours(Number(e.target.value))}>{[1, 6, 12, 24, 72, 168].map(h => <option key={h} value={h}>{h < 24 ? t('{n} h', { n: h }) : t('{n} d', { n: h / 24 })}</option>)}</select></label></div></div> : null}
    {err ? <div className="cf-err">{err}</div> : null}
    <div className="cf-composer-foot"><small>{t('3 messages a minute per wallet · be kind · no adult content, no scams')}</small><button type="submit" className="btn btn-cta" disabled={busy}>{busy ? t('Posting…') : t('Post to e/{b}', { b: slug })}</button></div>
  </form>
}
export function CommentBox({ postId, parent = '', onDone, onCancel, autoFocus, compact }: { postId: string; parent?: string; onDone: (c: ForumComment) => void; onCancel?: () => void; autoFocus?: boolean; compact?: boolean }) {
  const s = useForumSession(); const [body, setBody] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const ref = useRef<HTMLTextAreaElement>(null)
  if (!s.me) return <SignInNudge what={t('reply')} />
  const submit = async () => { setErr(''); if (!body.trim()) return; setBusy(true); try { const r = await forumApi.comment(postId, body, parent); setBody(''); onDone(r.comment) } catch (e) { setErr(String((e as Error)?.message || e)) } finally { setBusy(false) } }
  return <form className={`cf-commentbox${compact ? ' compact' : ''}`} onSubmit={e => { e.preventDefault(); void submit() }}>
    <textarea ref={ref} className="inp cf-textarea" value={body} maxLength={COMMENT_MAX} rows={compact ? 2 : 3} autoFocus={autoFocus} onChange={e => setBody(e.target.value)} placeholder={parent ? t('Reply…') : t('Add to the thread…')} aria-label={t('Comment')} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void submit() }} />
    {err ? <div className="cf-err">{err}</div> : null}
    <div className="cf-composer-tools"><EmojiPicker onPick={e => insertAtCaret(ref.current, body, e, setBody)} /><span className="cf-count">{body.length}/{COMMENT_MAX}</span>{onCancel ? <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>{t('Cancel')}</button> : null}<button type="submit" className="btn btn-cta btn-sm" disabled={busy || !body.trim()}>{busy ? '…' : parent ? t('Reply') : t('Comment')}</button></div>
  </form>
}
