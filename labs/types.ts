/** Metadata shared by the settings screen and server. No UI or server imports here. */
export type LabDefinition = {
  readonly id: string
  readonly name: string
  readonly category: string
  readonly description: string
  readonly defaultEnabled: boolean
  /** A room-scoped switch can override the global default for this one room. */
  readonly scope: 'global' | 'room'
}
