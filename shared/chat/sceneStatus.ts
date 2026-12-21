import { richBlocks } from './replyMarkdown.ts'
import { maskNames, type NameRange } from './names.ts'
import { completedTurns, type Bot, type Turn } from '../types.ts'
import type { DisplayValue, widgetInputs } from '../widgets/widgetParser.ts'
import { statusFields } from '../widgets/statusFields.ts'

function sceneFields(fields: Map<string, DisplayValue>) {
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
  openingNames?: NameRange[],
) {
  const component = components.find((c) => c.name === name)
  if (!component) return
  const prefix = '<' + name
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role, content } = messages[index]
    if (role !== 'assistant' || !content.includes(prefix)) continue
    try {
      const source = index === 0 && openingNames ? maskNames(content, {}, openingNames).source : content
      for (const { jsx } of richBlocks(source, components).reverse()) {
        if (!jsx?.startsWith(prefix)) continue
        try {
          const call = parse(jsx)
          if (call.name !== name) continue
          const fields = statusFields(call.props, component.tuple)
          return {
            index,
            turn: completedTurns(messages, index + 1),
            ...sceneFields(fields),
          }
        } catch {
          // An incomplete call is not a new state.
        }
      }
    } catch {
      // Ignore a message that the Markdown renderer cannot read.
    }
  }
}
