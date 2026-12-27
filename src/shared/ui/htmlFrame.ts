import { t } from '../../i18n/index.ts'
import { localFetch } from '../api/api.ts'
import { imageKeyIssue, isImagePackUrl } from '../../../shared/works/imageKeys.ts'

// Only the parent writes to this document. The fixed shell and its CSP load
// before any sanitized nodes or author CSS enter the frame.
const shell = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src blob:; base-uri 'none'; form-action 'none'">
<style>
  * { box-sizing: border-box }
  body { margin: 0; display: flow-root; overflow-wrap: anywhere; word-break: keep-all }
  p { margin: 0 0 var(--reading-paragraph, 1.2em) }
  body > :first-child { margin-top: 0 }
  body > :last-child { margin-bottom: 0 }
  img { max-width: 100%; height: auto }
  summary { cursor: pointer }
  pre { white-space: pre-wrap }
  .echo-rich-dialogue { color: var(--reading-dialogue, var(--accent)) }
  .echo-rich-thought { color: var(--reading-thought, light-dark(#14617f, #83d1f2)) }
</style></head><body></body></html>`

export function mountHtmlFrame(
  host: HTMLElement,
  fragment: DocumentFragment,
  images: Map<HTMLImageElement, string | Promise<string | undefined>>,
  body?: HTMLElement,
) {
  const frame = document.createElement('iframe')
  frame.className = 'echo-rich-html'
  frame.title = t('common.messageHtml')
  frame.sandbox.add('allow-same-origin')
  frame.referrerPolicy = 'no-referrer'
  const abort = new AbortController()
  const urls: string[] = []
  const size = new ResizeObserver(() => {
    const doc = frame.contentDocument
    if (!doc) return
    const height = Math.ceil(doc.body.getBoundingClientRect().height)
    frame.style.height = Math.min(4096, Math.max(1, height)) + 'px'
  })
  function syncTheme() {
    const root = frame.contentDocument?.documentElement
    if (!root) return
    const theme = getComputedStyle(host)
    root.style.colorScheme = theme.colorScheme
    root.style.color = theme.color
    root.style.font = theme.font
    for (const name of ['--accent', '--reading-dialogue', '--reading-thought', '--reading-paragraph'])
      root.style.setProperty(name, theme.getPropertyValue(name))
  }
  const theme = new MutationObserver(syncTheme)

  // The frame itself cannot request URLs, including URLs in author CSS.
  // Hand it object URLs for images already resolved by the chat image policy.
  async function loadImage(img: HTMLImageElement, source: string | Promise<string | undefined>) {
    try {
      const path = await source
      if (abort.signal.aborted) return
      if (!path) throw Error()
      if (path.startsWith('blob:')) {
        img.src = path
        return
      }
      const response = await localFetch(path, {
        signal: abort.signal,
        redirect: 'error',
      })
      if (!response.ok) {
        img.replaceWith(img.alt + (isImagePackUrl(path) ? ' · ' + imageKeyIssue(response.status) : ''))
        return
      }
      const blob = await response.blob()
      if (abort.signal.aborted) return
      const url = URL.createObjectURL(blob)
      urls.push(url)
      img.src = url
    } catch {
      if (!abort.signal.aborted) img.replaceWith(img.alt)
    }
  }

  frame.addEventListener(
    'load',
    () => {
      const doc = frame.contentDocument
      if (!doc || abort.signal.aborted) return
      syncTheme()
      theme.observe(document.documentElement, {
        attributeFilter: ['data-theme'],
      })
      const transcript = host.closest('.transcript')
      if (transcript) theme.observe(transcript, { attributeFilter: ['style'] })
      for (const style of fragment.querySelectorAll('style')) doc.head.append(style)
      if (body) {
        for (const attr of ['style', 'class', 'id']) {
          const value = body.getAttribute(attr)
          if (value) doc.body.setAttribute(attr, value)
        }
      }
      doc.body.replaceChildren(fragment)
      size.observe(doc.body)
      for (const [img, path] of images) void loadImage(img, path)
    },
    { once: true, signal: abort.signal },
  )
  frame.srcdoc = shell
  host.replaceChildren(frame)
  return () => {
    abort.abort()
    size.disconnect()
    theme.disconnect()
    for (const url of urls) URL.revokeObjectURL(url)
    frame.remove()
  }
}
