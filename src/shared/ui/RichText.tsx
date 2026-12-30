import { t } from '../../i18n/index.ts'
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StreamImageContext, type ReplyImage, type StreamImages } from './streamImages.ts'
import { displayBlocks, richBlocks } from '../../../shared/chat/replyMarkdown.ts'
import { renderNames, type NameRange } from '../../../shared/chat/names.ts'
import type { SpeakerDisplay } from '../../../shared/chat/speakers.ts'
import { SpeakerLabel } from './SpeakerLabel.tsx'
import DOMPurify from 'dompurify'
import type { Bot } from '../../../shared/types.ts'
import {
  displayAssets,
  galleryKey,
  localImagePath,
  localImageUrl,
  type AssetBinding,
} from '../../../shared/works/gallery.ts'
import type { DisplayValue, renderWidget, WidgetState } from '../../widgets/component.ts'
import { preparedScript, ReactWidget } from '../../widgets/ReactWidget.tsx'
import { highlightDialogue } from './quotes.ts'
import { mountHtmlFrame } from './htmlFrame.ts'
import {
  imageKeyIssue,
  imagePackUrl,
  isImagePackUrl,
  widgetPackKey,
} from '../../../shared/works/imageKeys.ts'
import { localFetch } from '../api/api.ts'
export { richBlocks }

const allowedTags = (
  'a b blockquote br code del details div em h1 h2 h3 h4 h5 h6 hr i img kbd li mark meter ol ' +
  'p pre progress s small span strong sub summary sup table tbody td th thead tr u ul ' +
  'abbr address article aside bdi bdo caption cite col colgroup dd dl dt figcaption figure footer ' +
  'header ins main nav q rp rt ruby samp section tfoot time wbr'
).split(' ')
const allowedAttrs = [
  'alt',
  'href',
  'src',
  'title',
  'open',
  'value',
  'max',
  'min',
  'start',
  'colspan',
  'rowspan',
  'span',
  'dir',
  'lang',
  'align',
  'scope',
  'datetime',
  'reversed',
]

// Markdown, shorthand and HTML all resolve against this bot's local gallery.
export function resolveLocalImage(
  src: string,
  images: Bot['images'],
  assets?: AssetBinding[],
  pack?: string,
): Bot['images'][number] | undefined {
  const path = localImagePath(src)
  if (path) {
    const key = galleryKey(path)
    const file = assets?.find((a) => galleryKey(a.path) === key && localImageUrl.test(a.url))
    if (file) return { id: file.path, name: file.path, url: file.url }
  }
  if (!src.startsWith('asset:')) return
  let name = src.slice(6)
  try {
    name = decodeURIComponent(name)
  } catch {
    return
  }
  if (name.startsWith('pack/')) {
    const key = name.slice(5)
    const url = imagePackUrl(pack, key)
    return url ? { id: key, name: key, url } : undefined
  }
  return images.find((item) => item.name === name && localImageUrl.test(item.url))
}

function mountReplyImage(img: HTMLImageElement, path: string, lease: ReturnType<StreamImages['acquire']>) {
  img.loading = 'lazy'
  img.decoding = 'async'
  img.referrerPolicy = 'no-referrer'
  img.alt ||= t('gallery.externalImage')
  const failed = () => {
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'secondary reply-image-retry'
    retry.textContent = (img.alt || t('gallery.externalImage')) + t('gallery.retryLoadSuffix')
    retry.onclick = () => {
      retry.replaceWith(img)
      img.src = path
    }
    img.replaceWith(retry)
  }
  img.onerror = failed
  if (!lease || lease.url) img.src = lease?.url ?? path
  else {
    img.removeAttribute('src')
    lease.pending.then(
      (url) => {
        if (img.isConnected) img.src = url
      },
      () => {
        if (!img.isConnected) return
        if (lease.retrySaved) img.src = path
        else failed()
      },
    )
  }
}

// Export reads this detached tree without attaching image handlers or mounting it.
export function sanitizedMarkup(html: string | DocumentFragment) {
  return cleanMarkup(html, false)
}

function cleanMarkup(html: string | DocumentFragment, framed: boolean) {
  return (
    DOMPurify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: framed ? [...allowedTags, 'style'] : allowedTags,
      ALLOWED_ATTR: framed ? [...allowedAttrs, 'class', 'id', 'style', 'width', 'height'] : allowedAttrs,
      ALLOWED_URI_REGEXP: /^(?:asset:|\/images\/|https?:\/\/|[0-9])/i,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    }) ?? document.createDocumentFragment()
  )
}

// Remove only the rendered image and its own line or empty wrapper. This runs
// in the inert tree, before any request, fallback label or retry button exists.
function removeMessageImage(img: HTMLImageElement) {
  let node: Element = img
  while (true) {
    const parent = node.parentElement
    const before = node.previousSibling
    const after = node.nextSibling
    if (!before || before.nodeName === 'BR') {
      if (after?.nodeName === 'BR') after.remove()
      else if (!after) before?.remove()
    }
    node.remove()
    if (
      !parent?.matches('p,a,span,div,figure,strong,em,b,i,blockquote,li,ul,ol') ||
      parent.childElementCount ||
      parent.textContent?.trim()
    )
      return
    node = parent
  }
}

function sanitize(
  html: string,
  images: Bot['images'],
  assets: AssetBinding[],
  replies: Map<string, ReplyImage>,
  pool: StreamImages | undefined,
  release: (() => void)[],
  showMessageImages: boolean,
  pack?: string,
) {
  // Parse off-screen in an inert document so even rejected image URLs stay inert.
  const template = document.createElement('template')
  let body: HTMLElement | undefined
  if (/^\s*(?:<!doctype\s+html\b|<html\b|<body\b)/i.test(html)) {
    const root = document.implementation.createHTMLDocument('').documentElement
    root.innerHTML = html
    body = root.querySelector('body') ?? undefined
    template.content.append(...root.querySelectorAll('head style'), ...(body?.childNodes ?? []))
  } else {
    template.innerHTML = html
  }
  const framed = !!body || !!template.content.querySelector('style,[style]')
  const fragment = cleanMarkup(template.content, framed)
  const frameImages = new Map<HTMLImageElement, string | Promise<string | undefined>>()
  // Never mount a URL supplied by a message as an image, even a local one.
  for (const img of fragment.querySelectorAll('img')) {
    if (!showMessageImages) {
      removeMessageImage(img)
      continue
    }
    const src = img.getAttribute('src') ?? ''
    const reply = replies.get(src)
    const asset = reply ? undefined : resolveLocalImage(src, images, assets, pack)
    const path = reply?.path ?? asset?.url
    const lease = reply && pool?.acquire(reply)
    if (lease) release.push(lease.release)
    if (framed && path) {
      img.removeAttribute('src')
      img.alt ||= asset?.name ?? t('gallery.externalImage')
      frameImages.set(img, lease ? lease.pending.catch(() => (lease.retrySaved ? path : undefined)) : path)
    } else if (reply) {
      mountReplyImage(img, reply.path, lease)
    } else if (asset) {
      img.loading = 'lazy'
      if (isImagePackUrl(asset.url)) {
        img.onerror = async () => {
          if (!img.isConnected) return
          const status = await localFetch(asset.url, {
            method: 'HEAD',
            redirect: 'error',
          }).then(
            (r) => r.status,
            () => 0,
          )
          img.replaceWith(asset.name + ' · ' + imageKeyIssue(status))
        }
      }
      img.src = asset.url
      img.alt ||= asset.name
    } else {
      img.replaceWith(src.startsWith('asset:pack/') ? img.alt + ' · ' + imageKeyIssue(404) : img.alt)
    }
  }
  for (const a of fragment.querySelectorAll('a')) {
    if (framed || !/^https?:\/\//i.test(a.getAttribute('href') ?? '')) {
      a.removeAttribute('href')
    } else {
      a.target = '_blank'
      a.rel = 'noopener noreferrer nofollow'
    }
  }
  return { fragment, framed, frameImages, body }
}

function Markup({
  html,
  speaker,
  portrait,
  images,
  pack,
  assets,
  replies,
  dialogue,
  showMessageImages,
}: {
  html: string
  speaker?: string
  portrait?: string
  images: Bot['images']
  pack?: string
  assets: AssetBinding[]
  replies: Map<string, ReplyImage>
  dialogue: boolean
  showMessageImages: boolean
}) {
  const pool = useContext(StreamImageContext)
  const container = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const host = container.current
    if (!host) return
    const releases: (() => void)[] = []
    const { fragment, framed, frameImages, body } = sanitize(
      html,
      images,
      assets,
      replies,
      pool,
      releases,
      showMessageImages,
      pack,
    )
    if (dialogue) highlightDialogue(fragment)
    const cleanup = framed ? mountHtmlFrame(host, fragment, frameImages, body) : undefined
    if (!framed) host.replaceChildren(fragment)
    return () => {
      cleanup?.()
      for (const release of releases) release()
    }
  }, [html, images, assets, replies, dialogue, showMessageImages, pack, pool])
  const body = <div ref={container} className="echo-rich-markup" />
  return speaker ? (
    <div className="speaker-bubble">
      <SpeakerLabel kind="character" name={speaker} image={portrait} />
      {body}
    </div>
  ) : (
    body
  )
}

// This fixed script only reports dimensions and button indices. The frame's
// origin is opaque, and only markup generated by the JSX interpreter goes in.
function frameDocument(html: string) {
  const nonce = crypto.randomUUID()
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>
      * { box-sizing:border-box }
      html { color-scheme:dark; background:#211f26 }
      body { margin:0; padding:16px; font:14px/1.6 system-ui,sans-serif; color:#f0edf7; overflow-wrap:anywhere; accent-color:#ac96ff }
      p,h1,h2,h3,h4 { margin:0 0 8px }
      progress,meter { display:block; width:100%; margin:6px 0 }
      button { color:#e2d8ff; background:#393052; border:none; padding:6px 13px; border-radius:8px; font:inherit; cursor:pointer; margin:3px 5px 0 0 }
      button:hover { background:#514670 }
      button:disabled { opacity:.55; cursor:default }
    </style></head><body>${html}<script nonce="${nonce}">
      new ResizeObserver(() => parent.postMessage({height:document.body.offsetHeight}, '*')).observe(document.body)
      document.addEventListener('click', event => {
        const button = event.target.closest('button[data-action]')
        if (button) parent.postMessage({action:Number(button.dataset.action)}, '*')
      })
    </script></body></html>`
}

type WidgetResult =
  | ReturnType<typeof renderWidget>
  | {
      kind: 'react'
      name: string
      script: string
      props: Map<string, DisplayValue>
    }

// Asset calls identify gallery entries, never files or URLs. A missing
// expression may fall back to 001 for the same character and outfit.
export function widgetImage(props: Map<string, DisplayValue>, images: Bot['images'], pack?: string) {
  const key = pack && widgetPackKey(props.get('src'))
  if (key) return resolveLocalImage('asset:pack/' + key, images, undefined, pack)
  const c = props.get('c')
  const o = props.get('o')
  const e = props.has('e') ? props.get('e') : '001'
  if (
    typeof c !== 'string' ||
    !/^C?\d{3}$/.test(c) ||
    typeof o !== 'string' ||
    !/^\d{3}$/.test(o) ||
    typeof e !== 'string' ||
    !/^\d{3}$/.test(e)
  )
    return
  const prefix = 'asset:C' + c.slice(-3) + '_' + o + '_'
  return resolveLocalImage(prefix + e, images) ?? resolveLocalImage(prefix + '001', images)
}

function WidgetFields({ fields }: { fields: [string, DisplayValue][] }) {
  return (
    <dl>
      {fields.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>
            <WidgetValue value={value} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

function WidgetValue({ value }: { value: DisplayValue }) {
  if (value === null || value === '') return <small>{t('common.noValue')}</small>
  if (typeof value === 'boolean') return <span>{value ? t('common.yes') : t('common.no')}</span>
  if (typeof value !== 'object') return <span>{value}</span>
  if (!Object.keys(value).length) return <small>{t('common.noItems')}</small>
  if (Array.isArray(value))
    return (
      <ol>
        {value.map((item, index) => (
          <li key={index}>
            <WidgetValue value={item} />
          </li>
        ))}
      </ol>
    )
  return <WidgetFields fields={Object.entries(value)} />
}

// Untrusted props are React text children only. Never interpret them as
// Markdown, HTML, styles, event handlers or dynamic attribute names.
export function WidgetSummary({
  result,
  bot,
  preview,
}: {
  result: Extract<WidgetResult, { kind: 'summary' }>
  bot?: Bot
  preview?: boolean
}) {
  const { name, props } = result
  const image = name === 'Asset' && bot ? widgetImage(props, bot.images, bot.imagePack) : undefined
  const character = image && bot?.characters.find((person) => person.id === image.characterId)
  const fields = [...(result.fields ?? props)].filter(
    ([key]) => !image || !['c', 'o', 'e', 'src'].includes(key),
  )
  return (
    <section className="echo-widget-summary">
      <div className="echo-widget-label">
        <strong>{character?.name || name}</strong>
        <small>{image?.name ?? t('widgets.compactView')}</small>
      </div>
      {image && <img loading="lazy" src={image.url} alt={character?.name || image.name} />}
      {fields.length ? <WidgetFields fields={fields} /> : !image && <small>{t('widgets.noProps')}</small>}
      {(!bot || preview) && (
        <details>
          <summary>{t('widgets.valuesOnlyHint')}</summary>
          {result.reason}
        </details>
      )}
    </section>
  )
}

function Widget({
  source,
  components,
  bot,
  preview,
  showMessageImages = true,
}: {
  source: string
  components: Bot['components']
  bot?: Bot
  preview?: boolean
  showMessageImages?: boolean
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [state, setState] = useState<WidgetState>(() => new Map())
  const [result, setResult] = useState<WidgetResult | string>()

  useEffect(() => {
    let active = true
    import('../../widgets/component.ts')
      .then(async ({ renderWidget }) => {
        if (!active) return
        const next = renderWidget(source, components, state)
        if (next.kind === 'summary' && bot) {
          const registered = components.find((item) => item.name === next.name)!
          const script = await preparedScript(bot.id, registered)
          if (!active) return
          if (script) {
            setResult({
              kind: 'react',
              name: next.name,
              props: next.props,
              script,
            })
            return
          }
        }
        setResult(next)
      })
      .catch((error) => {
        if (active) setResult(error instanceof Error ? error.message : t('widgets.jsxUnavailable'))
      })
    return () => {
      active = false
    }
  }, [source, components, state, bot?.id])

  const widget = typeof result === 'object' && result.kind === 'interactive' ? result : undefined
  const doc = useMemo(() => (widget ? frameDocument(widget.html) : ''), [widget])
  useLayoutEffect(() => {
    if (!widget) return
    const actions = widget.actions
    function receive(event: MessageEvent) {
      if (!frame.current || event.source !== frame.current.contentWindow || event.origin !== 'null') return
      const { height, action } = event.data ?? {}
      if (Number.isFinite(height)) frame.current.style.height = Math.min(760, Math.max(40, height + 3)) + 'px'
      if (Number.isInteger(action) && actions[action]) {
        setState((prev) => new Map(prev).set(...actions[action]))
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [widget])

  if (!result) return null
  if (typeof result === 'string') {
    return (
      <details className="echo-rich-error">
        <summary>JSX · {result}</summary>
        <pre>{source}</pre>
      </details>
    )
  }
  if (result.kind === 'react' && bot)
    return (
      <ReactWidget
        script={result.script}
        name={result.name}
        inputs={result.props}
        images={bot.images}
        pack={bot.imagePack}
        showMessageImages={showMessageImages}
      />
    )
  if (!showMessageImages && result.name === 'Asset') return null
  if (result.kind === 'summary') return <WidgetSummary result={result} bot={bot} preview={preview} />
  return (
    <iframe
      className="echo-rich-widget"
      title={result.name}
      ref={frame}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={doc}
    />
  )
}

export function ComponentPreview({
  component,
  example,
  bot,
}: {
  component: Bot['components'][number]
  example?: string
  bot?: Bot
}) {
  const [custom, setCustom] = useState<string>()
  const examples: Record<string, string> = {
    Asset: '<Asset c="C001" o="001" e="001" />',
    Community: `<Community data='[["일반","첫 소식","여행자",2,0,0,"새로운 소식을 남겨 주세요.",[]]]' />`,
    Ending: `<Ending data='{"title":"첫 여정의 끝","resolution":"마침내 약속한 장소에 도착했다."}' />`,
    Status: `<Status data='{"turn":1,"location":"광장","goal":"일행을 찾는다."}' />`,
    Summary: `<Summary data='{"world":{"location":"광장"},"events":[[1,"첫 만남","일행과 인사를 나눴다."]]}' />`,
  }
  const source = custom ?? (example?.trim() || examples[component.name] || '<' + component.name + ' />')
  return (
    <>
      <label className="field">
        {t('widgets.previewCall')}
        <textarea
          rows={2}
          spellCheck={false}
          value={source}
          onChange={(e) => setCustom(e.target.value)}
          placeholder={t('widgets.callPlaceholder')}
        />
      </label>
      <span className="hint">{t('widgets.previewHint')}</span>
      {source.trim() && (
        <Widget key={source + component.code} source={source} components={[component]} bot={bot} preview />
      )}
    </>
  )
}

export const RichText = memo(function RichText({
  content,
  bot,
  userName,
  nameRanges,
  snapshot,
  replyId,
  replyVersion,
  showMessageImages = true,
  streaming = false,
  speakers,
  dialogue = true,
}: {
  content: string
  bot: Bot
  userName?: string
  nameRanges?: NameRange[]
  snapshot?: AssetBinding[]
  replyId?: string
  replyVersion?: string
  showMessageImages?: boolean
  streaming?: boolean
  speakers?: SpeakerDisplay
  dialogue?: boolean
}) {
  const assets = useMemo(() => snapshot ?? displayAssets(bot), [bot, snapshot])
  const rendered = useMemo(() => {
    try {
      // Marked creates these opaque placeholders only for Markdown images.
      // The server re-reads its own draft or saved reply, never a URL from the client.
      const replies = new Map<string, ReplyImage>()
      const image =
        replyId && showMessageImages
          ? (href: string) => {
              const ref = 'asset:reply-' + crypto.randomUUID()
              const path =
                '/api/reply-images/' +
                encodeURIComponent(replyId) +
                '/' +
                replies.size +
                (replyVersion ? '?version=' + encodeURIComponent(replyVersion) : '')
              replies.set(ref, { id: replyId, href, path, streaming })
              return ref
            }
          : undefined
      return {
        parts: displayBlocks(content, bot, userName, image, speakers?.format, nameRanges),
        replies,
      }
    } catch {
      return null
    }
  }, [
    content,
    bot.title,
    bot.components,
    userName,
    nameRanges,
    replyId,
    replyVersion,
    showMessageImages,
    speakers?.format,
    streaming,
  ])
  return (
    <div className="echo-rich">
      {rendered ? (
        rendered.parts.map((part, i) =>
          part.jsx !== undefined ? (
            <Widget
              key={i + part.jsx}
              source={part.jsx}
              components={bot.components}
              bot={bot}
              showMessageImages={showMessageImages}
            />
          ) : (
            // A plain block owns DOM inserted by replaceChildren. Never reuse
            // that node as the bubble wrapper when a streamed label completes.
            <Markup
              key={part.speaker ? 'speech-' + i : i}
              html={part.html ?? ''}
              speaker={part.speaker}
              portrait={part.speaker ? speakers?.portrait(part.speaker) : undefined}
              images={bot.images}
              pack={bot.imagePack}
              assets={assets}
              replies={rendered.replies}
              dialogue={dialogue}
              showMessageImages={showMessageImages}
            />
          ),
        )
      ) : (
        <pre>
          {nameRanges || userName === undefined
            ? content
            : renderNames(content, { title: bot.title, userName })}
        </pre>
      )}
    </div>
  )
})
