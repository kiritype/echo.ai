import { richBlocks } from '../../../shared/chat/replyMarkdown.ts'
import { completedTurns, type Bot, type Turn } from '../../../shared/types.ts'
import type { DisplayValue, widgetInputs } from '../../../shared/widgets/widgetParser.ts'

function sceneFields(props: Map<string, DisplayValue>) {
  const data = props.get('data')
  const fields = new Map(props)
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [key, value] of Object.entries(data)) fields.set(key, value)
  }
  function read(...keys: string[]) {
    for (const key of keys) {
      const value = fields.get(key)
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
  }
  return {
    place: read('location', 'place', '장소', '위치', '현재 위치'),
    time: read('time', '시간', '시각'),
    date: read('date', '날짜'),
    goal: read('goal', 'objective', 'mission', '목표', '임무', '현재 목표'),
  }
}

// Match exactly the calls the transcript can show. Derive the turn from the
// message position, never from fields supplied by a widget or a model.
export function sceneStatus(
  messages: Turn[],
  components: Bot['components'],
  name: string,
  parse: typeof widgetInputs,
) {
  if (!components.some((c) => c.name === name)) return
  const prefix = '<' + name
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role, content } = messages[index]
    if (role !== 'assistant' || !content.includes(prefix)) continue
    try {
      for (const { jsx } of richBlocks(content, components).reverse()) {
        if (!jsx?.startsWith(prefix)) continue
        try {
          const call = parse(jsx)
          if (call.name !== name) continue
          return { index, turn: completedTurns(messages, index + 1), ...sceneFields(call.props) }
        } catch {
          // An incomplete call is not a new state.
        }
      }
    } catch {
      // Ignore a message that the Markdown renderer cannot read.
    }
  }
}
