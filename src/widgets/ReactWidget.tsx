import { t } from '../i18n/index.ts'
import { createContext, useContext, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Bot } from '../../shared/types.ts'
import { widgetKey } from '../../shared/widgets/widgetKey.ts'
import { localImageUrl } from '../../shared/works/gallery.ts'
import { imagePackUrl, widgetPackKey } from '../../shared/works/imageKeys.ts'
import { localFetch, request } from '../shared/api/api.ts'
import type { DisplayValue } from './component.ts'

export const WidgetChat = createContext<{ user: string; send: (text: string) => void } | null>(null)

const scripts = new Map<string, Promise<string | null>>()
export function clearWidgetCache() {
  scripts.clear()
}
export async function preparedScript(id: string, component: Bot['components'][number]) {
  const key = await widgetKey(id, component)
  let script = scripts.get(key)
  if (!script) {
    script = request<{ script: string | null }>('widgets/' + key)
      .then((result) => result.script)
      .catch(() => null)
    scripts.set(key, script)
    if (scripts.size > 64) scripts.delete(scripts.keys().next().value!)
  }
  return script
}

export function frameSource(script: string, input: string) {
  const nonce = crypto.randomUUID()
  // Props live in inert JSON. They are never concatenated into the executable script.
  // The wrapper also serves already prepared scripts. Start hidden until the
  // host sends the room setting, without navigating the frame on each toggle.
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<style>
  * { box-sizing:border-box }
  html,body {margin:0; padding:0; color-scheme:light; font:14px/1.55 system-ui,sans-serif; overflow-wrap:anywhere; scrollbar-width:thin}
  #root { display:flow-root; }
  button,input,select,textarea {font:inherit; min-width:0}
  button:not(:disabled),select {cursor:pointer}
  img {max-width:100%}
  html:not([data-show-images]) img {display:none!important}
  html:not([data-show-images]) :is(picture, svg image, input[type=image]) {display:none!important}
  html:not([data-show-images]) [style*="url(" i] {background-image:none!important}
</style></head><body><div id="root"></div>
<script type="application/json" id="inputs">${input.replaceAll('<', '\\u003c')}</script>
<script nonce="${nonce}">${script.replace(/<\/script/gi, '<\\/script')}
;window.addEventListener('message', ({source, data}) => {
  if (source !== parent || data?.kind !== 'image-visibility' || typeof data.visible !== 'boolean') return
  document.documentElement.toggleAttribute('data-show-images', data.visible)
})
</script></body></html>`
}

export function galleryKey(source: unknown) {
  if (typeof source !== 'string') return
  const image = source.match(/\/(C\d{3})\/(\d{3})\/(\d{3})\.(?:webp|avif)$/)
  if (image) return image.slice(1).join('_')
  const bg = source.match(/\/bg\/(\d{3})\.(?:webp|avif)$/)
  if (bg) return 'bg_' + bg[1]
  if (/^asset:[\w가-힣-]{1,100}$/.test(source)) return source.slice(6)
}

// Older prepared scripts accept only WebP data URLs. Convert just their display copy.
async function legacyImage(source: Blob) {
  const canvas = document.createElement('canvas')
  const bitmap = await createImageBitmap(source)
  try {
    const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const webp = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.91))
    if (webp?.type === 'image/webp') return webp
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

export async function readWidgetImage(
  images: Bot['images'],
  source: unknown,
  acceptsAvif: boolean,
  pack?: string,
  signal?: AbortSignal,
) {
  const packed = pack && imagePackUrl(pack, widgetPackKey(source) ?? '')
  const name = galleryKey(source)
  const url = packed || (name && images.find((i) => i.name === name)?.url)
  if (!url || (!packed && !localImageUrl.test(url))) return
  const response = await localFetch(url, { redirect: 'error', signal })
  if (!response.ok) return
  const original = await response.blob()
  if (
    packed
      ? !['image/avif', 'image/webp', 'image/png'].includes(original.type)
      : original.type !== (url.endsWith('.avif') ? 'image/avif' : 'image/webp')
  )
    return
  const blob = !acceptsAvif && original.type !== 'image/webp' ? await legacyImage(original) : original
  if (!blob) return
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

export function ReactWidget({
  script,
  name,
  inputs,
  images,
  pack,
  showMessageImages = true,
}: {
  script: string
  name: string
  inputs: Map<string, DisplayValue>
  images: Bot['images']
  pack?: string
  showMessageImages?: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const chat = useContext(WidgetChat)
  const [notice, report] = useState('')
  const params = Object.fromEntries(inputs)
  if (name === 'Guidance' && chat && !params.user) params.user = chat.user
  const input = JSON.stringify(params)
  const doc = useMemo(() => frameSource(script, input), [script, input])
  // Prepared widgets request each image once. Hold only unresolved requests
  // for this document, including images first mounted while reading text only.
  const pending = useMemo(() => new Map<string, { src: string; avif: boolean }>(), [doc])
  const send = useEffectEvent((text: string) => {
    if (chat) chat.send(text)
    else report(t('widgets.chatPreviewPrefix') + text)
  })
  useLayoutEffect(() => {
    const el = frame.current!
    const controller = new AbortController()
    const { signal } = controller
    function syncVisibility() {
      el.contentWindow?.postMessage({ kind: 'image-visibility', visible: showMessageImages }, '*')
    }
    function load(image: { src: string; avif: boolean }, id: string) {
      if (!showMessageImages) return
      readWidgetImage(images, image.src, image.avif, pack, signal)
        .catch(() => undefined)
        .then((url) => {
          if (signal.aborted || pending.get(id) !== image) return
          pending.delete(id)
          el.contentWindow?.postMessage({ kind: 'image', id, url }, '*')
        })
    }
    function receive(event: MessageEvent) {
      if (!el.contentWindow || event.source !== el.contentWindow || event.origin !== 'null') return
      const data = event.data
      switch (data?.kind) {
        case 'size':
          if (!Number.isFinite(data.height)) return
          el.style.height = Math.max(44, Math.min(12000, Math.ceil(data.height) + 2)) + 'px'
          el.classList.toggle('expanded', data.expanded === true)
          break
        case 'image': {
          if (typeof data.id !== 'string' || typeof data.src !== 'string') return
          const image = { src: data.src, avif: data.avif === true }
          pending.set(data.id, image)
          load(image, data.id)
          break
        }
        case 'send':
          if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 100000) return
          send(data.text)
          break
        case 'error':
          report(t('widgets.renderFailed'))
      }
    }
    window.addEventListener('message', receive)
    el.addEventListener('load', syncVisibility)
    syncVisibility()
    pending.forEach(load)
    return () => {
      controller.abort()
      window.removeEventListener('message', receive)
      el.removeEventListener('load', syncVisibility)
    }
  }, [pending, images, pack, showMessageImages])
  return (
    <div className="react-widget" hidden={name === 'Asset' && !showMessageImages}>
      <iframe
        className="echo-rich-widget"
        ref={frame}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        title={name}
        srcDoc={doc}
      />
      {notice && <pre role="status">{notice}</pre>}
    </div>
  )
}
