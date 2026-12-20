import type { DisplayValue } from './widgetParser.ts'

// The current scene and lore both accept direct props and a JSON data object.
export function statusFields(props: Map<string, DisplayValue>) {
  const data = props.get('data')
  if (!data || typeof data !== 'object' || Array.isArray(data)) return props
  const fields = new Map(props)
  for (const [key, value] of Object.entries(data)) fields.set(key, value)
  return fields
}
