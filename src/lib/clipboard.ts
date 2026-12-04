/** Use from an explicit click only. Also works on browsers without Web Share. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return } catch { /* Try the legacy fallback below. */ }
  }
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
  document.body.appendChild(field)
  field.select()
  try { if (!document.execCommand('copy')) throw new Error('Clipboard unavailable. Please copy the address manually.') }
  finally { field.remove(); previous?.focus({ preventScroll: true }) }
}
export async function sharePage(title: string, url: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (navigator.share) {
    try { await navigator.share({ title, url }); return 'shared' }
    catch (error) { if ((error as Error).name === 'AbortError') return 'cancelled' }
  }
  await copyText(url)
  return 'copied'
}
