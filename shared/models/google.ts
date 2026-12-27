import reference from '../../model-catalog.json' with { type: 'json' }

// AI Studio can list both Helium IDs. Use the documented ID for lookups
// only. Requests, budgets and room overrides keep the user's original ID.
export const googleModelAliases: ReadonlyMap<string, string> = new Map(Object.entries(reference.googleAliases))

export function googleModelId(model: string) {
  const id = model.trim().replace(/^models\//, '')
  return googleModelAliases.get(id) ?? id
}
