import { combinedBot } from '../../../shared/characters/cast.ts'
import { widgetPackKey } from '../../../shared/works/imageKeys.ts'
import { displayBlocks } from '../../../shared/chat/replyMarkdown.ts'
import type { Bot, Room } from '../../../shared/types.ts'
import { resolveLocalImage, widgetImage } from '../../shared/ui/RichText.tsx'
import { galleryKey as widgetKey } from '../../widgets/ReactWidget.tsx'
import { renderWidget, widgetInputs, type DisplayValue } from '../../widgets/component.ts'
import type { BookMessage, BookPart, ImageSource, Transcript } from './book.ts'
import { readMarkup, type MarkupPart } from './markup.ts'

type Illustration = { alt: string; file?: Bot['images'][number] }

// Read only the literal call or the existing limited JSX interpreter's initial
// view. Never request a prepared React script or execute a component.
function widgetParts(source: string, bot: Bot, markup: typeof readMarkup) {
  const result: (string | Illustration)[] = []
  const call = widgetInputs(source)
  if (!bot.components.some((c) => c.name === call.name)) throw Error()
  const { name, props } = call
  let fields = props
  if (name === 'Asset') {
    const file = widgetImage(props, bot.images, bot.imagePack)
    const person = file && bot.characters.find((c) => c.id === file.characterId)
    result.push({ file, alt: person?.name || '표정 이미지' })
    if (file) for (const key of ['c', 'o', 'e', 'src']) props.delete(key)
  } else {
    const view = renderWidget(source, bot.components, new Map())
    if (view.kind === 'interactive') {
      const visible = markup(view.html).flatMap((p) => ('text' in p ? [p.text] : []))
      if (visible.length) return visible
    } else if (view.fields) fields = view.fields
    result.push(name === 'Status' || name === bot.stateWidget?.name ? '상태창' : name)
  }

  function field(key: string, value: DisplayValue) {
    if (value && typeof value === 'object') {
      if (key && key !== 'data') result.push(key)
      if (!Object.keys(value).length) result.push('항목 없음')
      if (Array.isArray(value)) value.forEach((item, i) => field(String(i + 1), item))
      else for (const [k, item] of Object.entries(value)) field(k, item)
      return
    }
    // React widgets can point to local gallery entries using a coded path.
    // Arbitrary strings and nested markup stay text, never remote requests.
    const packed =
      bot.imagePack &&
      typeof value === 'string' &&
      (/^(?:src|image|asset|img|photo|avatar|picture)$/i.test(key) || /^(?:asset:|<img=")/.test(value))
        ? widgetPackKey(value)
        : undefined
    const image = packed ? 'pack/' + packed : widgetKey(value)
    if (image) {
      const file = resolveLocalImage('asset:' + image, bot.images, undefined, bot.imagePack)
      result.push({ file, alt: '작품 이미지' })
      return
    }
    const text = value === true ? '예' : value === false ? '아니요' : String(value ?? '')
    result.push(key + ' · ' + (text || '값 없음'))
  }
  for (const [key, value] of fields) field(key, value)
  return result
}

export function transcript(room: Room, work: Bot, markup = readMarkup): Transcript {
  const bot = combinedBot(work, room.prefs)
  const sources = new Map<string, ImageSource>()
  // An address, including any signed query, never becomes part of the book.
  const keys = new Map<string, string>()
  const messages = room.messages.map(({ role, content }, index): BookMessage => {
    const opening = role === 'assistant' && index === 0
    const reply = role === 'assistant' && room.messages[index - 1]?.role === 'user'
    const replyId = reply ? room.messageIds?.[index] : undefined
    const assets = room.turnAssets?.[index] ?? []
    const parts: BookPart[] = []
    const message: BookMessage = {
      role: opening ? 'opening' : role,
      label: opening ? '첫 장면' : role === 'user' ? room.prefs.userName : '답변',
      parts,
    }
    const slots = new Map<string, { href: string; slot: number }>()

    function add(id: string, alt: string, source: ImageSource) {
      let key = keys.get(id)
      if (!key) {
        key = 'image-' + (keys.size + 1)
        keys.set(id, key)
        sources.set(key, source)
      }
      parts.push({ kind: 'image', key, alt })
    }

    function local({ file, alt }: Illustration) {
      if (file) add(file.url, alt || '이미지', { path: file.url })
      else
        add('missing-' + index + '-' + parts.length, alt || '이미지', { reason: '연결된 그림이 없습니다.' })
    }

    function image(src: string, alt: string) {
      const ref = slots.get(src)
      if (ref) {
        const label = alt || '외부 이미지'
        if (room.prefs.externalImages === false || !replyId) {
          add('blocked-' + ref.href, label, {
            external: true,
            reason:
              room.prefs.externalImages === false
                ? '이 방에서 외부 이미지 표시를 껐습니다.'
                : '저장된 답변의 외부 이미지만 포함할 수 있습니다.',
          })
        } else {
          add(ref.href, label, {
            external: true,
            path: '/api/reply-images/' + encodeURIComponent(replyId) + '/' + ref.slot,
          })
        }
        return
      }
      // No fallback to current gallery bindings for old /images/... aliases.
      const file = resolveLocalImage(src, bot.images, assets, bot.imagePack)
      if (!file && /^https?:\/\//i.test(src)) {
        add('unsupported-' + src, alt || '외부 이미지', {
          external: true,
          reason: '답변의 HTTPS 마크다운 이미지만 지원합니다.',
        })
      } else local({ file, alt })
    }

    // Finish parsing before registering any downloads. If a renderer fails,
    // preserve the message as plain text without exposing image addresses.
    let blocks: (MarkupPart | { jsx: string })[]
    try {
      const imageSlot = (href: string) => {
        // Slot numbering is per message and must match server/media/replyImages.
        // Only this callback can give Markdown images an opaque reference.
        const ref = 'asset:reply-' + crypto.randomUUID()
        slots.set(ref, { href, slot: slots.size })
        return ref
      }
      const ranges = index === 0 ? room.openingNames : undefined
      const displayed = displayBlocks(content, bot, room.prefs.userName, imageSlot, undefined, ranges)
      blocks = displayed.flatMap<MarkupPart | { jsx: string }>(({ jsx, html }) =>
        jsx !== undefined ? [{ jsx }] : markup(html ?? ''),
      )
    } catch {
      const safe = content.replace(
        /(?:https?:\/\/|asset:|\/(?:images|uploads|art)\/)[^\s<>"']+/gi,
        '[주소 생략]',
      )
      parts.push({ kind: 'text', text: '[서식을 읽을 수 없어 원문으로 표시]\n' + safe })
      return message
    }
    for (const block of blocks) {
      if ('jsx' in block) {
        try {
          for (const part of widgetParts(block.jsx, bot, markup)) {
            if (typeof part === 'string') parts.push({ kind: 'text', text: part })
            else local(part)
          }
        } catch {
          parts.push({ kind: 'text', text: '[표시할 수 없는 JSX]' })
        }
      } else if ('text' in block) parts.push({ kind: 'text', text: block.text })
      else image(block.src, block.alt)
    }
    return message
  })
  return { title: room.title, work: work.title, updated: room.updated, messages, sources }
}
