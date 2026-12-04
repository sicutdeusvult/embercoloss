// 🔥 Campfire (ui.87): /forum. Boards (e/embercurve and the ones holders open), threads, comments, polls, profiles, the mod queue.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { t } from '../lib/i18n'
import { config } from '../lib/config'
import { useDocumentTitle, useToast } from '../lib/hooks'
import { ago, usd } from '../lib/format'
import { copyText } from '../lib/clipboard'
import { Avatar, Empty, Skel, Tabs } from '../components/ui'
import { WalletButton } from '../solana/WalletButton'
import { forumApi, nextTier, slugPreview, TIER_LABEL, type ForumBoard, type ForumComment, type ForumHome, type ForumModQueue, type ForumPost, type ForumProfile, type ForumHolding } from '../lib/forum'
import { ForumSessionProvider, useForumSession } from '../components/forum/session'
import { AuthorLine, Chip, PollCard, RichBody, RoleBadge, TierTag, TokenCard, UserAvatar, VoteBox, authorName, shortWallet } from '../components/forum/parts'
import { CommentBox, PostComposer, SignInNudge } from '../components/forum/Composer'
import '../styles/forum.css'

type Sort = 'hot' | 'new' | 'top' | 'active'
const SORTS: Array<{ id: Sort; label: string }> = [{ id: 'hot', label: '🔥 Hot' }, { id: 'new', label: '🆕 New' }, { id: 'top', label: '🏆 Top' }, { id: 'active', label: '💬 Active' }]
const errText = (e: unknown) => String((e as Error)?.message || e)

// ---------------------------------------------------------------- frame
function Frame({ children, home }: { children: ReactNode; home: ForumHome | null }) {
  const s = useForumSession(); const nav = useNavigate(); const [q, setQ] = useState(''); const sub = useLocation().pathname.replace(/\/$/, '') !== '/forum'
  const boards = home?.boards || []; const me = s.me
  return <div className={`wrap page cf-page${sub ? ' cf-sub' : ''}`}>
    <div className="cf-head"><div><span className="eyebrow">{t('Community')}</span><h1>🔥 {t('Campfire')}</h1><p className="muted">{t('Pull up a log. Boards, threads, polls and profiles for everyone holding a piece of Ember. Wallet in, name yourself, say hi.')}</p></div>
      {home ? <div className="cf-stats"><span><b>{home.stats.campers}</b>{t('campers')}</span><span><b>{home.stats.posts}</b>{t('threads')}</span><span><b>{home.stats.boards}</b>{t('boards')}</span><span><b>{home.stats.today}</b>{t('active today')}</span></div> : null}</div>
    <div className="cf-layout"><main className="cf-main">{children}</main>
      <aside className="cf-side">
        <div className="card cf-card cf-session">{me ? <><Link to={`/forum/u/${me.wallet}`} className="cf-session-id"><UserAvatar wallet={me.wallet} name={me.profile?.name} avatar={me.profile?.avatar} size={44} /><div><b>{me.profile?.name || shortWallet(me.wallet)}</b><small>{me.profile?.name ? shortWallet(me.wallet) : t('name yourself on your profile')}</small></div></Link><div className="cf-session-row"><TierTag tier={me.tier.id} ember={me.ember} showLabel /><RoleBadge role={me.role} /></div><div className="cf-session-row"><span>🔥 {t('{n} heat', { n: me.profile?.heat || 0 })}</span><span>{t('{n} threads', { n: me.profile?.posts || 0 })}</span><span>{t('{n} comments', { n: me.profile?.comments || 0 })}</span></div>{me.openReports ? <Link to="/forum/mod" className="btn btn-ink btn-sm btn-block">🛡️ {t('{n} reports waiting', { n: me.openReports })}</Link> : me.role || me.modOf.length ? <Link to="/forum/mod" className="btn btn-ghost btn-sm btn-block">🛡️ {t('Mod queue')}</Link> : null}<button type="button" className="cf-linkbtn" onClick={s.signOut}>{t('Sign out of the campfire')}</button></>
          : s.connected ? <><b>{t('Wallet connected. One signature and you are in.')}</b><p className="muted">{t('Signing is free: a plain message, no transaction, nothing moves.')}</p><button type="button" className="btn btn-cta btn-block" disabled={s.signing || !s.canSign} onClick={() => void s.signIn()}>{s.signing ? t('Check your wallet…') : t('Sign in (free)')}</button></>
          : <><b>{t('Join the campfire')}</b><p className="muted">{t('Connect the wallet you use on Ember. Your $EMBER balance sets your tier; 5,000 $EMBER opens your own board.')}</p><WalletButton className="btn btn-cta btn-block" /></>}</div>
        <form className="cf-search" onSubmit={e => { e.preventDefault(); if (q.trim()) nav(`/forum/search?q=${encodeURIComponent(q.trim())}`) }}><input className="inp" value={q} onChange={e => setQ(e.target.value)} placeholder={t('Search threads, $coins, e/boards')} aria-label={t('Search the campfire')} /></form>
        <div className="card cf-card"><div className="cf-card-h"><b>{t('Boards')}</b><Link to="/forum/new-board" className="btn btn-ghost btn-sm">+ {t('Open a board')}</Link></div>
          <div className="cf-boards">{boards.map(b => <NavLink key={b.slug} to={`/forum/e/${b.slug}`} className={({ isActive }) => `cf-board-row${isActive ? ' active' : ''}`}><span className="cf-board-emoji">{b.emoji}</span><span className="cf-board-name"><b>e/{b.slug}</b><small>{b.title}</small></span><small>{b.posts}</small></NavLink>)}{!boards.length ? <Skel h={40} /> : null}</div>
          <p className="muted cf-fine">{t('Anyone holding {n} $EMBER can open one board a day and moderates it.', { n: (home?.rules.boardMinEmber || 5000).toLocaleString('en-US') })}</p></div>
        <div className="card cf-card cf-rules"><b>{t('House rules')}</b><ol><li>{t('Be kind. Slurs and harassment get you banned.')}</li><li>{t('No adult content. Text only, emojis welcome, no images.')}</li><li>{t('No scams: nobody here needs your seed phrase, ever.')}</li><li>{t('3 messages a minute per wallet, 3 links per message.')}</li><li>{t('Tiers follow your $EMBER balance: ✨ Spark, 🪵 Ember 5K, 🔥 Flame 50K, 🌋 Blaze 500K, ☄️ Inferno 5M.')}</li></ol></div>
      </aside></div></div>
}
function useHome() { const [home, setHome] = useState<ForumHome | null>(null); const load = useCallback(() => forumApi.home().then(setHome).catch(() => {}), []); useEffect(() => { void load(); const i = window.setInterval(() => void load(), 60_000); return () => window.clearInterval(i) }, [load]); return { home, reload: load } }

// ---------------------------------------------------------------- post card (lists)
function PostCard({ p, showBoard, onVote }: { p: ForumPost; showBoard?: boolean; onVote: (id: string, dir: number) => void }) {
  const s = useForumSession()
  return <article className={`card cf-post${p.pinned ? ' pinned' : ''}`}>
    <VoteBox score={p.score} myVote={p.myVote} onVote={d => onVote(p.id, d)} disabled={!s.me} />
    <div className="cf-post-main">
      <div className="cf-post-meta">{p.pinned ? <span className="cf-flag">📌 {t('pinned')}</span> : null}{p.locked ? <span className="cf-flag">🔒 {t('locked')}</span> : null}{p.poll ? <span className="cf-flag">🗳️ {t('poll')}</span> : null}{p.cashtag ? <span className="cf-flag">${p.cashtag}</span> : null}</div>
      <Link to={`/forum/p/${p.id}`} className="cf-post-title">{p.title}</Link>
      {p.excerpt ? <p className="cf-excerpt">{p.excerpt}{p.excerpt.length >= 180 ? '…' : ''}</p> : null}
      <AuthorLine author={p.author} at={p.at} editedAt={p.editedAt} board={showBoard ? p.board : undefined}><Link to={`/forum/p/${p.id}`} className="cf-comments-link">💬 {t('{n} comments', { n: p.comments })}</Link></AuthorLine>
    </div></article>
}
function PostList({ fetcher, showBoard, deps = [] }: { fetcher: (sort: Sort, page: number) => Promise<{ posts: ForumPost[]; pages: number; total: number }>; showBoard?: boolean; deps?: unknown[] }) {
  const s = useForumSession(); const { push } = useToast(); const [sort, setSort] = useState<Sort>('hot'); const [page, setPage] = useState(0); const [rows, setRows] = useState<ForumPost[] | null>(null); const [pages, setPages] = useState(1); const [loading, setLoading] = useState(false); const gen = useRef(0)
  const load = useCallback(async (pg: number, append: boolean) => { const my = ++gen.current; setLoading(true); try { const r = await fetcher(sort, pg); if (my !== gen.current) return; setRows(prev => (append && prev ? [...prev, ...r.posts] : r.posts)); setPages(r.pages); setPage(pg) } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { if (my === gen.current) setLoading(false) } }, [fetcher, sort, push])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(0, false) }, [load, s.token, ...deps])
  const vote = async (id: string, dir: number) => { try { const r = await forumApi.vote(id, dir); setRows(rs => (rs || []).map(p => (p.id === id ? { ...p, score: r.score, ups: r.up, downs: r.down, myVote: r.myVote } : p))) } catch (e) { push({ kind: 'bad', text: errText(e) }) } }
  return <div className="cf-list">
    <div className="cf-list-tools"><Tabs value={sort} onChange={setSort} items={SORTS.map(x => ({ id: x.id, label: t(x.label) }))} /></div>
    {rows === null ? <><Skel h={90} /><Skel h={90} /><Skel h={90} /></> : rows.length ? rows.map(p => <PostCard key={p.id} p={p} showBoard={showBoard} onVote={vote} />) : <Empty title={t('Nothing here yet')} body={t('Be the first to say something.')} />}
    {rows && page + 1 < pages ? <button type="button" className="btn btn-ghost btn-block" disabled={loading} onClick={() => void load(page + 1, true)}>{loading ? '…' : t('Load more')}</button> : null}
  </div>
}

// ---------------------------------------------------------------- home
function Home({ home }: { home: ForumHome | null }) {
  useDocumentTitle(`${t('Campfire')} · ${config.siteName}`)
  const fetcher = useCallback((sort: Sort, page: number) => forumApi.all(sort, page), [])
  return <><div className="cf-toolbar"><Link to="/forum/e/embercurve?new=1" className="btn btn-cta">✍️ {t('Start a thread')}</Link><span className="muted">{t('Everything from every board. Pick a board on the right to stay on one topic.')}</span></div>
    {home?.posts && !home.posts.length ? <div className="cf-welcome"><b>{t('The fire is lit and nobody has spoken yet.')}</b><span>{t('Say hi on e/embercurve, or open a board for your coin.')}</span></div> : null}
    <PostList fetcher={fetcher} showBoard /></>
}

// ---------------------------------------------------------------- board
function Board({ reloadHome }: { reloadHome: () => void }) {
  const { slug = '' } = useParams(); const [sp, setSp] = useSearchParams(); const s = useForumSession(); const { push } = useToast(); const [board, setBoard] = useState<ForumBoard | null>(null); const [err, setErr] = useState(''); const [compose, setCompose] = useState(sp.get('new') === '1'); const [settings, setSettings] = useState(false); const [showRules, setShowRules] = useState(false)
  useDocumentTitle(board ? `e/${board.slug} · ${board.title} · ${config.siteName}` : `${t('Campfire')} · ${config.siteName}`)
  useEffect(() => { setErr(''); setBoard(null); forumApi.board(slug, 'new', 0).then(r => setBoard(r.board)).catch(e => setErr(errText(e))) }, [slug, s.token])
  useEffect(() => { if (sp.get('new') === '1') { setCompose(true); sp.delete('new'); setSp(sp, { replace: true }) } }, [sp, setSp])
  const fetcher = useCallback((sort: Sort, page: number) => forumApi.board(slug, sort, page), [slug])
  if (err) return <Empty title={t('No such board')} body={err} action={<Link to="/forum" className="btn btn-ghost">{t('Back to the campfire')}</Link>} />
  const mod = Boolean(board?.me?.mod)
  return <>{board ? <header className="card cf-board-head"><div className="cf-board-emoji big">{board.emoji}</div><div className="cf-board-txt"><h2>e/{board.slug} <small>{board.title}</small></h2><p>{board.about || t('A board on the Ember campfire.')}</p><div className="cf-board-meta"><span>{t('{n} threads', { n: board.posts })}</span><span>{t('opened {ago} ago by', { ago: ago(board.createdAt) })} {board.by === 'ember' ? 'Ember' : <Link to={`/forum/u/${board.by}`}>{shortWallet(board.by)}</Link>}</span>{board.mods.length ? <span>{t('mods')}: {board.mods.map(m => <Link key={m} to={`/forum/u/${m}`}>{shortWallet(m)}</Link>)}</span> : null}{board.locked ? <span className="cf-flag">🔒 {t('locked')}</span> : null}</div></div>
    <div className="cf-board-actions">{board.rules ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowRules(r => !r)}>📜 {t('Rules')}</button> : null}{mod ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSettings(x => !x)}>⚙️ {t('Board settings')}</button> : null}<button type="button" className="btn btn-cta btn-sm" onClick={() => setCompose(c => !c)}>✍️ {t('Start a thread')}</button></div>
    {showRules && board.rules ? <RichBody text={board.rules} className="cf-body cf-board-rules" /> : null}
    {settings && mod ? <BoardSettings board={board} onSaved={b => { setBoard(b); setSettings(false); reloadHome() }} /> : null}</header> : <Skel h={120} />}
    {board?.me?.banned ? <div className="cf-nudge bad"><b>{t('You are banned from this board.')}</b></div> : null}
    {compose && board ? <div className="card cf-card">{board.locked && !mod ? <div className="cf-nudge"><b>{t('This board is locked by its mods.')}</b></div> : <PostComposer slug={board.slug} onPosted={() => { setCompose(false); reloadHome(); push({ kind: 'ok', text: t('Your thread is up.') }) }} />}</div> : null}
    <PostList fetcher={fetcher} deps={[slug]} /></>
}
function BoardSettings({ board, onSaved }: { board: ForumBoard; onSaved: (b: ForumBoard) => void }) {
  const { push } = useToast(); const [title, setTitle] = useState(board.title); const [about, setAbout] = useState(board.about); const [rules, setRules] = useState(board.rules); const [emoji, setEmoji] = useState(board.emoji); const [locked, setLocked] = useState(Boolean(board.locked)); const [modW, setModW] = useState(''); const [busy, setBusy] = useState(false)
  const save = async () => { setBusy(true); try { const r = await forumApi.mod('board-edit', { board: board.slug, title, about, rules, emoji, locked }); onSaved(r.board as ForumBoard); push({ kind: 'ok', text: t('Board saved.') }) } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { setBusy(false) } }
  const addMod = async () => { if (!modW.trim()) return; setBusy(true); try { await forumApi.mod('add-mod', { board: board.slug, wallet: modW.trim() }); push({ kind: 'ok', text: t('Mod added.') }); setModW(''); onSaved({ ...board, mods: [...board.mods, modW.trim()] }) } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { setBusy(false) } }
  return <div className="cf-settings"><div className="cf-grid2"><label>{t('Emoji')}<input className="inp" value={emoji} maxLength={4} onChange={e => setEmoji(e.target.value)} /></label><label>{t('Title')}<input className="inp" value={title} maxLength={48} onChange={e => setTitle(e.target.value)} /></label></div>
    <label>{t('About')}<textarea className="inp cf-textarea" rows={2} maxLength={300} value={about} onChange={e => setAbout(e.target.value)} /></label>
    <label>{t('Board rules (shown under the header)')}<textarea className="inp cf-textarea" rows={3} maxLength={1200} value={rules} onChange={e => setRules(e.target.value)} /></label>
    <label className="cf-inline"><input type="checkbox" checked={locked} onChange={e => setLocked(e.target.checked)} /> {t('Lock the board (only mods can start threads)')}</label>
    <div className="cf-grid2"><label>{t('Add a mod (wallet)')}<div className="cf-poll-row"><input className="inp" value={modW} onChange={e => setModW(e.target.value)} placeholder={t('wallet address')} /><button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void addMod()}>+</button></div></label><div className="cf-composer-foot"><button type="button" className="btn btn-cta btn-sm" disabled={busy} onClick={() => void save()}>{t('Save board')}</button></div></div></div>
}

// ---------------------------------------------------------------- thread
type CSort = 'best' | 'new' | 'old'
function Thread({ reloadHome }: { reloadHome: () => void }) {
  const { id = '' } = useParams(); const s = useForumSession(); const { push } = useToast(); const nav = useNavigate()
  const [data, setData] = useState<{ post: ForumPost; board: ForumBoard; comments: ForumComment[] } | null>(null); const [err, setErr] = useState(''); const [csort, setCsort] = useState<CSort>('best'); const [reply, setReply] = useState(''); const [editing, setEditing] = useState(false); const [collapsed, setCollapsed] = useState<Set<string>>(new Set()); const [busy, setBusy] = useState('')
  const load = useCallback(() => forumApi.post(id, csort).then(r => setData({ post: r.post, board: r.board, comments: r.comments })).catch(e => setErr(errText(e))), [id, csort])
  useEffect(() => { setErr(''); void load() }, [load, s.token])
  useDocumentTitle(data ? `${data.post.title} · e/${data.board.slug} · ${config.siteName}` : `${t('Campfire')} · ${config.siteName}`)
  const act = async (label: string, fn: () => Promise<unknown>, after?: () => void) => { setBusy(label); try { await fn(); after?.(); await load() } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { setBusy('') } }
  if (err) return <Empty title={t('No such thread')} body={err} action={<Link to="/forum" className="btn btn-ghost">{t('Back to the campfire')}</Link>} />
  if (!data) return <><Skel h={160} /><Skel h={80} /></>
  const { post: p, board, comments } = data; const mod = Boolean(board.me?.mod); const hidden = new Set<string>(); for (const c of comments) if (c.parent && (collapsed.has(c.parent) || hidden.has(c.parent))) hidden.add(c.id)
  const kids = (cid: string) => comments.filter(c => c.parent === cid).length
  const modBtn = (label: string, action: string, body: Record<string, unknown>) => <button type="button" className="cf-linkbtn" disabled={Boolean(busy)} onClick={() => void act(action, () => forumApi.mod(action, body), () => reloadHome())}>{label}</button>
  return <><Link to={`/forum/e/${board.slug}`} className="cf-crumb">← {board.emoji} e/{board.slug} · {board.title}</Link>
    <article className="card cf-thread">
      <div className="cf-thread-top"><VoteBox score={p.score} myVote={p.myVote} disabled={!s.me || p.removed || p.deleted} onVote={d => void act('vote', () => forumApi.vote(p.id, d))} />
        <div className="cf-thread-main"><div className="cf-post-meta">{p.pinned ? <span className="cf-flag">📌 {t('pinned')}</span> : null}{p.locked ? <span className="cf-flag">🔒 {t('locked')}</span> : null}{p.removed ? <span className="cf-flag bad">🚫 {t('removed by a moderator')}{p.removedReason ? ` · ${p.removedReason}` : ''}</span> : null}</div>
          {editing ? <EditPost post={p} onDone={() => { setEditing(false); void load() }} onCancel={() => setEditing(false)} /> : <><h2 className="cf-thread-title">{p.title}</h2><AuthorLine author={p.author} at={p.at} editedAt={p.editedAt} />{p.body ? <RichBody text={p.body} /> : null}</>}
          {p.cashtag ? <TokenCard symbol={p.cashtag} /> : null}
          {p.poll ? <PollCard poll={p.poll} busy={busy === 'poll'} onVote={s.me && !p.poll.closed ? o => void act('poll', () => forumApi.pollVote(p.id, o)) : undefined} /> : null}
          <div className="cf-actions"><button type="button" className="cf-linkbtn" onClick={() => setReply(reply === 'root' ? '' : 'root')}>💬 {t('Reply')}</button><button type="button" className="cf-linkbtn" onClick={() => { void copyText(`${location.origin}/forum/p/${p.id}`); push({ kind: 'ok', text: t('Link copied.') }) }}>🔗 {t('Share')}</button>{s.me && !p.mine ? <ReportBtn kind="post" id={p.id} postId={p.id} /> : null}{p.canEdit ? <button type="button" className="cf-linkbtn" onClick={() => setEditing(e => !e)}>✏️ {t('Edit')}</button> : null}{p.mine && !p.deleted && !p.removed ? <button type="button" className="cf-linkbtn" onClick={() => { if (window.confirm(t('Delete this thread? The comments stay.'))) void act('delete', () => forumApi.deletePost(p.id), () => reloadHome()) }}>🗑️ {t('Delete')}</button> : null}
            {mod ? <span className="cf-modtools">🛡️ {p.removed ? modBtn(t('Restore'), 'restore', { id: p.id }) : modBtn(t('Remove'), 'remove', { id: p.id, reason: '' })}{modBtn(p.locked ? t('Unlock') : t('Lock'), p.locked ? 'unlock' : 'lock', { id: p.id })}{modBtn(p.pinned ? t('Unpin') : t('Pin'), p.pinned ? 'unpin' : 'pin', { id: p.id })}{!p.mine ? <button type="button" className="cf-linkbtn" onClick={() => { const days = Number(window.prompt(t('Ban {w} from e/{b} for how many days?', { w: shortWallet(p.by), b: board.slug }), '7')); if (days > 0) void act('ban', () => forumApi.mod('ban', { wallet: p.by, board: board.slug, days, reason: '' })) }}>{t('Ban author')}</button> : null}</span> : null}</div>
          {reply === 'root' ? <CommentBox postId={p.id} autoFocus onDone={() => { setReply(''); void load(); reloadHome() }} onCancel={() => setReply('')} /> : null}</div></div>
    </article>
    <section className="cf-comments"><div className="cf-list-tools"><b>💬 {t('{n} comments', { n: p.comments })}</b><Tabs value={csort} onChange={setCsort} items={[{ id: 'best', label: t('Best') }, { id: 'new', label: t('New') }, { id: 'old', label: t('Old') }]} /></div>
      {!s.me && !p.locked ? <SignInNudge what={t('join the thread')} /> : null}
      {p.locked ? <div className="cf-nudge"><b>🔒 {t('This thread is locked. No new comments.')}</b></div> : reply !== 'root' && s.me ? <CommentBox postId={p.id} onDone={() => { void load(); reloadHome() }} /> : null}
      {comments.filter(c => !hidden.has(c.id)).map(c => <div key={c.id} className={`cf-comment depth-${Math.min(c.depth, 8)}${c.removed || c.deleted ? ' gone' : ''}`} style={{ marginLeft: Math.min(c.depth, 8) * 18, ['--d' as string]: `${Math.min(c.depth, 8) * 18}px` }}>
        <div className="cf-comment-head"><AuthorLine author={c.author} at={c.at} editedAt={c.editedAt}>{kids(c.id) ? <button type="button" className="cf-linkbtn" onClick={() => setCollapsed(cs => { const n = new Set(cs); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n })}>{collapsed.has(c.id) ? t('[+] {n} replies', { n: kids(c.id) }) : t('[−] collapse')}</button> : null}</AuthorLine></div>
        {editing && reply === `edit:${c.id}` ? null : <RichBody text={c.body} />}
        {reply === `edit:${c.id}` ? <EditComment postId={p.id} comment={c} onDone={() => { setReply(''); void load() }} onCancel={() => setReply('')} /> : null}
        <div className="cf-actions"><VoteBox row score={c.score} myVote={c.myVote} disabled={!s.me || c.removed || c.deleted} onVote={d => void act('cvote', () => forumApi.voteComment(p.id, c.id, d))} />{!p.locked && !c.removed && !c.deleted ? <button type="button" className="cf-linkbtn" onClick={() => setReply(reply === c.id ? '' : c.id)}>{t('Reply')}</button> : null}{s.me && !c.mine && !c.removed ? <ReportBtn kind="comment" id={c.id} postId={p.id} /> : null}{c.canEdit ? <button type="button" className="cf-linkbtn" onClick={() => setReply(reply === `edit:${c.id}` ? '' : `edit:${c.id}`)}>{t('Edit')}</button> : null}{c.mine && !c.deleted && !c.removed ? <button type="button" className="cf-linkbtn" onClick={() => void act('cdel', () => forumApi.deleteComment(p.id, c.id))}>{t('Delete')}</button> : null}{mod && !c.mine ? <span className="cf-modtools">🛡️ {c.removed ? modBtn(t('Restore'), 'restore', { kind: 'comment', id: c.id, postId: p.id }) : modBtn(t('Remove'), 'remove', { kind: 'comment', id: c.id, postId: p.id, reason: '' })}</span> : null}</div>
        {reply === c.id ? <CommentBox postId={p.id} parent={c.id} autoFocus compact onDone={() => { setReply(''); void load() }} onCancel={() => setReply('')} /> : null}
      </div>)}
      {!comments.length ? <p className="muted cf-fine">{t('No comments yet. Say the first thing.')}</p> : null}</section>
    <button type="button" className="cf-linkbtn" onClick={() => nav(-1)}>← {t('Back')}</button></>
}
function ReportBtn({ kind, id, postId }: { kind: 'post' | 'comment'; id: string; postId: string }) {
  const { push } = useToast(); const [done, setDone] = useState(false)
  return <button type="button" className="cf-linkbtn" disabled={done} onClick={async () => { const reason = window.prompt(t('Why should the mods look at this?'), ''); if (reason === null) return; try { await forumApi.report(kind, id, postId, reason); setDone(true); push({ kind: 'ok', text: t('Reported. A mod will look.') }) } catch (e) { push({ kind: 'bad', text: errText(e) }) } }}>{done ? t('Reported') : `🚩 ${t('Report')}`}</button>
}
function EditPost({ post, onDone, onCancel }: { post: ForumPost; onDone: () => void; onCancel: () => void }) {
  const { push } = useToast(); const [title, setTitle] = useState(post.title); const [body, setBody] = useState(post.body); const [busy, setBusy] = useState(false)
  return <div className="cf-composer"><input className="inp" value={title} maxLength={140} onChange={e => setTitle(e.target.value)} /><textarea className="inp cf-textarea" rows={5} maxLength={4000} value={body} onChange={e => setBody(e.target.value)} /><div className="cf-composer-foot"><button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>{t('Cancel')}</button><button type="button" className="btn btn-cta btn-sm" disabled={busy} onClick={async () => { setBusy(true); try { await forumApi.editPost(post.id, { title, body }); onDone() } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { setBusy(false) } }}>{t('Save')}</button></div></div>
}
function EditComment({ postId, comment, onDone, onCancel }: { postId: string; comment: ForumComment; onDone: () => void; onCancel: () => void }) {
  const { push } = useToast(); const [body, setBody] = useState(comment.body); const [busy, setBusy] = useState(false)
  return <div className="cf-composer"><textarea className="inp cf-textarea" rows={3} maxLength={2000} value={body} onChange={e => setBody(e.target.value)} /><div className="cf-composer-foot"><button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>{t('Cancel')}</button><button type="button" className="btn btn-cta btn-sm" disabled={busy} onClick={async () => { setBusy(true); try { await forumApi.editComment(postId, comment.id, body); onDone() } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { setBusy(false) } }}>{t('Save')}</button></div></div>
}

// ---------------------------------------------------------------- profile
function Profile({ home }: { home: ForumHome | null }) {
  const { wallet = '' } = useParams(); const s = useForumSession(); const { push } = useToast(); const [data, setData] = useState<{ profile: ForumProfile; holdings: ForumHolding[]; posts: ForumPost[]; comments: ForumComment[] } | null>(null); const [err, setErr] = useState(''); const [edit, setEdit] = useState(false)
  const load = useCallback(() => forumApi.profile(wallet).then(setData).catch(e => setErr(errText(e))), [wallet])
  useEffect(() => { setErr(''); setData(null); void load() }, [load, s.token])
  useDocumentTitle(data ? `${authorName(data.profile)} · ${t('Campfire')} · ${config.siteName}` : `${t('Campfire')} · ${config.siteName}`)
  if (err) return <Empty title={t('No such camper')} body={err} />
  if (!data) return <><Skel h={140} /><Skel h={80} /></>
  const p = data.profile; const mine = s.me?.wallet === wallet; const tiers = home?.rules.tiers || []; const next = nextTier(tiers, p.ember)
  return <><section className="card cf-profile"><UserAvatar wallet={p.wallet} name={p.name} avatar={p.avatar} size={96} />
    <div className="cf-profile-main"><h2>{authorName(p)} <RoleBadge role={p.role} /></h2><button type="button" className="cf-linkbtn mono" onClick={() => { void copyText(p.wallet); push({ kind: 'ok', text: t('Wallet copied.') }) }}>{p.wallet}</button>
      {p.bio ? <p className="cf-bio">{p.bio}</p> : mine ? <p className="cf-bio muted">{t('No bio yet. Tell the camp who you are.')}</p> : null}
      <div className="cf-profile-tier"><TierTag tier={p.tier} ember={p.ember} showLabel />{next ? <small>{t('{n} more $EMBER to {tier}', { n: Math.max(0, next.min - p.ember).toLocaleString('en-US'), tier: t(TIER_LABEL[next.id] || next.id) })}</small> : <small>{t('Top of the fire.')}</small>}</div>
      <div className="cf-profile-stats"><span><b>{p.heat}</b>{t('heat')}</span><span><b>{p.posts}</b>{t('threads')}</span><span><b>{p.comments}</b>{t('comments')}</span><span><b>{p.joinedAt ? ago(p.joinedAt) : '-'}</b>{t('around')}</span></div>
      {p.banned ? <div className="cf-nudge bad"><b>{t('Banned until {when}', { when: new Date(p.banned.until * 1000).toLocaleDateString() })}</b><span>{p.banned.reason}</span></div> : null}
      {mine ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(e => !e)}>✏️ {t('Edit profile')}</button> : null}</div>
    {edit && mine ? <EditProfile profile={p} onDone={() => { setEdit(false); void load(); void s.refresh() }} /> : null}</section>
    {data.holdings.length ? <section className="card cf-card"><div className="cf-card-h"><b>🪙 {t('Holding on Ember')}</b><small>{t('coins launched here, by value')}</small></div><div className="cf-holdings">{data.holdings.map(h => <Link key={h.mint} to={h.route} className="cf-holding"><Avatar name={h.symbol} image={h.image} size={28} /><b>${h.symbol}</b><span>{h.amount >= 1000 ? `${(h.amount / 1000).toFixed(1)}K` : h.amount.toFixed(h.amount < 10 ? 2 : 0)}{h.usd ? ` · ${usd(h.usd, { compact: true })}` : ''}</span></Link>)}</div></section> : null}
    {p.boards?.length ? <section className="card cf-card"><div className="cf-card-h"><b>{t('Boards')}</b></div><div className="cf-boards">{p.boards.map(b => <Link key={b.slug} to={`/forum/e/${b.slug}`} className="cf-board-row"><span className="cf-board-emoji">{b.emoji}</span><span className="cf-board-name"><b>e/{b.slug}</b><small>{b.title}</small></span>{b.mod ? <small>🛡️</small> : null}</Link>)}</div></section> : null}
    <section className="cf-card"><div className="cf-card-h"><b>{t('Recent threads')}</b></div>{data.posts.length ? data.posts.map(x => <Link key={x.id} to={`/forum/p/${x.id}`} className="card cf-mini"><b>{x.title}</b><span>e/{x.board} · 🔥 {x.score} · 💬 {x.comments} · {ago(x.at)}</span></Link>) : <p className="muted cf-fine">{t('No threads yet.')}</p>}</section>
    <section className="cf-card"><div className="cf-card-h"><b>{t('Recent comments')}</b></div>{data.comments.length ? data.comments.map(c => <Link key={c.id} to={`/forum/p/${c.postId}`} className="card cf-mini"><span className="cf-mini-q">{c.body.slice(0, 160)}</span><span>{t('on')} {c.postTitle} · 🔥 {c.score} · {ago(c.at)}</span></Link>) : <p className="muted cf-fine">{t('No comments yet.')}</p>}</section></>
}
function EditProfile({ profile, onDone }: { profile: ForumProfile; onDone: () => void }) {
  const { push } = useToast(); const [name, setName] = useState(profile.name); const [bio, setBio] = useState(profile.bio); const [busy, setBusy] = useState(false); const file = useRef<HTMLInputElement>(null)
  const save = async () => { setBusy(true); try { await forumApi.updateProfile(name, bio); push({ kind: 'ok', text: t('Profile saved.') }); onDone() } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { setBusy(false) } }
  const upload = async (f: File | undefined) => { if (!f) return; if (f.size > 500 * 1024) { push({ kind: 'bad', text: t('That image is {kb} KB; the limit is 500 KB.', { kb: Math.round(f.size / 1024) }) }); return } if (!/^image\/(png|jpeg|gif)$/.test(f.type)) { push({ kind: 'bad', text: t('jpg, png or gif only') }); return } setBusy(true); try { await forumApi.uploadAvatar(f); push({ kind: 'ok', text: t('Avatar updated.') }); onDone() } catch (e) { push({ kind: 'bad', text: errText(e) }) } finally { setBusy(false) } }
  return <div className="cf-settings cf-profile-edit"><div className="cf-grid2"><label>{t('Display name')}<input className="inp" value={name} maxLength={24} onChange={e => setName(e.target.value)} placeholder={t('2 to 24 characters, unique')} /></label><label>{t('Avatar')}<div className="cf-poll-row"><button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => file.current?.click()}>📷 {t('Upload (jpg, png, gif · 500 KB max)')}</button>{profile.avatar ? <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={async () => { try { await forumApi.clearAvatar(); onDone() } catch (e) { push({ kind: 'bad', text: errText(e) }) } }}>{t('Remove')}</button> : null}<input ref={file} type="file" accept="image/png,image/jpeg,image/gif" hidden onChange={e => void upload(e.target.files?.[0])} /></div></label></div>
    <label>{t('Bio')}<textarea className="inp cf-textarea" rows={2} maxLength={200} value={bio} onChange={e => setBio(e.target.value)} placeholder={t('200 characters about you. Emojis welcome.')} /></label>
    <div className="cf-composer-foot"><small>{t('Your avatar shows round; square images look best.')}</small><button type="button" className="btn btn-cta btn-sm" disabled={busy} onClick={() => void save()}>{t('Save profile')}</button></div></div>
}

// ---------------------------------------------------------------- new board
function NewBoard({ reloadHome }: { reloadHome: () => void }) {
  const s = useForumSession(); const nav = useNavigate(); const { push } = useToast(); const [name, setName] = useState(''); const [title, setTitle] = useState(''); const [about, setAbout] = useState(''); const [rules, setRules] = useState(''); const [emoji, setEmoji] = useState('🔥'); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  useDocumentTitle(`${t('Open a board')} · ${config.siteName}`)
  const slug = slugPreview(name); const me = s.me
  const submit = async () => { setErr(''); setBusy(true); try { const r = await forumApi.createBoard({ slug, title: title || name, about, rules, emoji }); push({ kind: 'ok', text: t('e/{s} is open. You are its mod.', { s: r.board.slug }) }); reloadHome(); nav(`/forum/e/${r.board.slug}`) } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return <section className="card cf-card cf-newboard"><h2>🏕️ {t('Open a board')}</h2><p className="muted">{t('A board is a corner of the campfire for one topic: your coin, a strategy, a language, a running joke. You moderate it. One per wallet per day, and you need {n} $EMBER in the wallet.', { n: (me?.boardMinEmber || 5000).toLocaleString('en-US') })}</p>
    {!me ? <SignInNudge what={t('open a board')} /> : !me.canCreateBoard ? <div className="cf-nudge"><b>{me.ember < me.boardMinEmber ? t('You hold {h} $EMBER; {n} needed.', { h: Math.round(me.ember).toLocaleString('en-US'), n: me.boardMinEmber.toLocaleString('en-US') }) : t('Your next board opens {when}.', { when: new Date(me.nextBoardAt * 1000).toLocaleString() })}</b>{me.ember < me.boardMinEmber ? <Link to="/t/5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6" className="btn btn-cta btn-sm">{t('Get $EMBER')}</Link> : null}</div> : null}
    <div className="cf-grid2"><label>{t('Emoji')}<input className="inp" value={emoji} maxLength={4} onChange={e => setEmoji(e.target.value)} /></label><label>{t('Name')}<input className="inp" value={name} maxLength={24} onChange={e => setName(e.target.value)} placeholder={t('cat coins')} /><small className="cf-fine">{slug ? `e/${slug}` : t('letters, numbers, dashes · 3 to 24')}</small></label></div>
    <label>{t('Title')}<input className="inp" value={title} maxLength={48} onChange={e => setTitle(e.target.value)} placeholder={t('Cat coins on the curve')} /></label>
    <label>{t('About')}<textarea className="inp cf-textarea" rows={2} maxLength={300} value={about} onChange={e => setAbout(e.target.value)} placeholder={t('What belongs here, in a sentence or two.')} /></label>
    <label>{t('Rules (optional)')}<textarea className="inp cf-textarea" rows={2} maxLength={1200} value={rules} onChange={e => setRules(e.target.value)} /></label>
    {err ? <div className="cf-err">{err}</div> : null}
    <div className="cf-composer-foot"><small>{t('The house rules apply on every board.')}</small><button type="button" className="btn btn-cta" disabled={busy || !me?.canCreateBoard || slug.length < 3} onClick={() => void submit()}>{busy ? '…' : t('Open e/{s}', { s: slug || '…' })}</button></div></section>
}

// ---------------------------------------------------------------- search
function Search() {
  const [sp] = useSearchParams(); const q = sp.get('q') || ''; const [r, setR] = useState<{ posts: ForumPost[]; boards: ForumBoard[] } | null>(null)
  useDocumentTitle(`${t('Search')} · ${t('Campfire')} · ${config.siteName}`)
  useEffect(() => { setR(null); forumApi.search(q).then(setR).catch(() => setR({ posts: [], boards: [] })) }, [q])
  if (!r) return <Skel h={80} />
  return <><h2 className="cf-h2">{t('Results for “{q}”', { q })}</h2>{r.boards.length ? <div className="cf-boards card cf-card">{r.boards.map(b => <Link key={b.slug} to={`/forum/e/${b.slug}`} className="cf-board-row"><span className="cf-board-emoji">{b.emoji}</span><span className="cf-board-name"><b>e/{b.slug}</b><small>{b.title}</small></span></Link>)}</div> : null}
    {r.posts.length ? r.posts.map(x => <Link key={x.id} to={`/forum/p/${x.id}`} className="card cf-mini"><b>{x.title}</b><span>e/{x.board} · {authorName(x.author)} · 🔥 {x.score} · 💬 {x.comments} · {ago(x.at)}</span></Link>) : <Empty title={t('Nothing matched')} body={t('Try a word from the title, or a $cashtag.')} />}</>
}

// ---------------------------------------------------------------- mod queue
function ModQueue({ reloadHome }: { reloadHome: () => void }) {
  const s = useForumSession(); const { push } = useToast(); const [q, setQ] = useState<ForumModQueue | null>(null); const [err, setErr] = useState(''); const [modW, setModW] = useState('')
  useDocumentTitle(`${t('Mod queue')} · ${config.siteName}`)
  const load = useCallback(() => forumApi.modQueue().then(setQ).catch(e => setErr(errText(e))), [])
  useEffect(() => { setErr(''); if (s.me) void load() }, [load, s.token, s.me])
  const act = async (action: string, body: Record<string, unknown>) => { try { await forumApi.mod(action, body); push({ kind: 'ok', text: t('Done.') }); await load(); reloadHome() } catch (e) { push({ kind: 'bad', text: errText(e) }) } }
  if (!s.me) return <SignInNudge what={t('moderate')} />
  if (err) return <Empty title={t('Moderators only')} body={err} />
  if (!q) return <Skel h={120} />
  return <><h2 className="cf-h2">🛡️ {t('Mod queue')} <small className="muted">{q.role === 'admin' ? t('admin · everywhere') : q.role === 'mod' ? t('global mod · everywhere') : t('board mod') + ' · ' + q.boards.map(b => `e/${b}`).join(', ')}</small></h2>
    <section className="card cf-card"><div className="cf-card-h"><b>🚩 {t('{n} open reports', { n: q.reports.length })}</b></div>{q.reports.length ? q.reports.map(r => { const c = r.content as (ForumPost & ForumComment) | null; return <div key={r.rid} className="cf-report"><div className="cf-report-meta"><span>{r.kind === 'post' ? t('thread') : t('comment')} · e/{r.board} · {t('by')} <Link to={`/forum/u/${r.by}`}>{shortWallet(r.by)}</Link> · {ago(r.at)}</span><b>{r.reason}</b></div>{c ? <Link to={`/forum/p/${r.postId}`} className="cf-report-content">{c.title ? <b>{c.title}</b> : null}<span>{(c.body || '').slice(0, 240)}</span><small>{t('by')} {authorName(c.author)}</small></Link> : <span className="muted">{t('(gone)')}</span>}
      <div className="cf-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={() => void act('remove', { kind: r.kind, id: r.id, postId: r.postId, reason: r.reason })}>{t('Remove')}</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => void act('resolve', { rid: r.rid })}>{t('Fine, dismiss')}</button>{c?.by ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { const days = Number(window.prompt(t('Ban {w} from e/{b} for how many days?', { w: shortWallet(c.by), b: r.board }), '7')); if (days > 0) void act('ban', { wallet: c.by, board: r.board, days, reason: r.reason }) }}>{t('Ban from board')}</button> : null}{q.role !== 'boardmod' && c?.by ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { const days = Number(window.prompt(t('Ban {w} from the whole campfire for how many days?', { w: shortWallet(c.by) }), '30')); if (days > 0) void act('ban', { wallet: c.by, days, reason: r.reason }) }}>{t('Ban site-wide')}</button> : null}</div></div> }) : <p className="muted cf-fine">{t('Nothing waiting. Enjoy the fire.')}</p>}</section>
    <section className="card cf-card"><div className="cf-card-h"><b>🚫 {t('Recently removed')}</b></div>{q.removed.length ? q.removed.map(p => <div key={p.id} className="cf-report"><div className="cf-report-meta"><span>e/{p.board} · {t('by')} {authorName(p.author)} · {t('removed by')} {shortWallet(p.removedBy)}</span></div><div className="cf-report-content"><b>{p.title}</b><span>{p.body}</span></div><div className="cf-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={() => void act('restore', { id: p.id })}>{t('Restore')}</button><Link to={`/forum/p/${p.id}`} className="btn btn-ghost btn-sm">{t('Open')}</Link></div></div>) : <p className="muted cf-fine">{t('Nothing removed lately.')}</p>}</section>
    {q.role === 'admin' ? <section className="card cf-card"><div className="cf-card-h"><b>{t('Global mods')}</b></div><div className="cf-chips">{q.globalMods.map(w => <Chip key={w}>{shortWallet(w)}</Chip>)}</div><div className="cf-poll-row"><input className="inp" value={modW} onChange={e => setModW(e.target.value)} placeholder={t('wallet address')} /><button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (modW.trim()) { void act('add-mod', { wallet: modW.trim() }); setModW('') } }}>{t('Add global mod')}</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (modW.trim()) { void act('remove-mod', { wallet: modW.trim() }); setModW('') } }}>{t('Remove')}</button></div><p className="muted cf-fine">{t('Admin wallets (SOLANA_ADMIN_WALLETS) and FORUM_MODS from the environment are always mods.')}</p></section> : null}
    <section className="card cf-card"><div className="cf-card-h"><b>📜 {t('Mod log')}</b></div>{q.modlog.length ? <ul className="cf-modlog">{q.modlog.map((m, i) => <li key={i}><span>{ago(m.at)}</span><b>{m.action}</b><span>{shortWallet(m.by)}</span><span>{String(m.board || m.id || m.wallet || '')}</span>{m.reason ? <em>{String(m.reason)}</em> : null}</li>)}</ul> : <p className="muted cf-fine">{t('Quiet so far.')}</p>}</section></>
}

// ---------------------------------------------------------------- root
function ForumRoutes() {
  const { home, reload } = useHome()
  return <Frame home={home}><Routes>
    <Route index element={<Home home={home} />} />
    <Route path="e/:slug" element={<Board reloadHome={reload} />} />
    <Route path="p/:id" element={<Thread reloadHome={reload} />} />
    <Route path="u/:wallet" element={<Profile home={home} />} />
    <Route path="new-board" element={<NewBoard reloadHome={reload} />} />
    <Route path="search" element={<Search />} />
    <Route path="mod" element={<ModQueue reloadHome={reload} />} />
    <Route path="*" element={<Empty title={t('Page not found')} action={<Link to="/forum" className="btn btn-ghost">{t('Back to the campfire')}</Link>} />} />
  </Routes></Frame>
}
export default function ForumPage() { return <ForumSessionProvider><ForumRoutes /></ForumSessionProvider> }
