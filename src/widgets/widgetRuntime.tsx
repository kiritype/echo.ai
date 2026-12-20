// This entry point is bundled into each explicitly approved, opaque-origin frame.
// It never runs in the host document.
import * as React from 'react'
import { createRoot } from 'react-dom/client'
export { React }
export const { useState, useMemo, useEffect, useRef, useCallback } = React

function notify(payload: object) {
  parent.postMessage(payload, '*')
}

// A widget can send text only during a real click or keyboard submission.
let gesture: Event | undefined
for (const type of ['click', 'keydown']) {
  window.addEventListener(
    type,
    (ev) => {
      if (
        !ev.isTrusted ||
        (ev instanceof KeyboardEvent && (ev.key !== 'Enter' || ev.isComposing || ev.repeat))
      )
        return
      gesture = ev
    },
    true,
  )
  window.addEventListener(type, () => {
    gesture = undefined
  })
}
export function sendMessage(text: string) {
  if (!gesture?.eventPhase || typeof text !== 'string' || !text.trim() || text.length > 100000) return
  gesture = undefined
  notify({ kind: 'send', text })
}

// Map code-based image paths to local gallery keys. Never give the DOM a remote src.
function LocalImage({ src, onError, ...attrs }: React.ImgHTMLAttributes<HTMLImageElement>) {
  const [url, setURL] = useState<string>()
  const failed = useRef(onError)
  failed.current = onError
  useEffect(() => {
    const id = crypto.randomUUID()
    function receive(event: MessageEvent) {
      if (event.source !== parent || event.data?.kind !== 'image' || event.data.id !== id) return
      const data = event.data.url
      if (typeof data === 'string' && /^data:image\/(?:webp|avif|png);base64,/.test(data)) setURL(data)
      else failed.current?.({} as React.SyntheticEvent<HTMLImageElement>)
    }
    window.addEventListener('message', receive)
    notify({ kind: 'image', id, src, avif: true })
    return () => window.removeEventListener('message', receive)
  }, [src])
  return url ? <img {...attrs} src={url} onError={onError} /> : null
}

export function element(
  type: React.ElementType,
  props: React.ImgHTMLAttributes<HTMLImageElement> | null,
  ...children: React.ReactNode[]
) {
  if (type === 'img') return React.createElement(LocalImage, { ...props, key: props?.src })
  return React.createElement(type, props, ...children)
}

function report() {
  notify({
    kind: 'size',
    height: document.body.offsetHeight,
    expanded: !!document.querySelector('dialog[open]'),
  })
}
export function mount(Component: React.ComponentType) {
  const root = document.getElementById('root')!
  const props = JSON.parse(document.getElementById('inputs')!.textContent!)
  new ResizeObserver(report).observe(document.body)
  new MutationObserver(report).observe(root, { subtree: true, attributeFilter: ['open'], childList: true })
  createRoot(root, { onUncaughtError: () => notify({ kind: 'error' }) }).render(<Component {...props} />)
}
