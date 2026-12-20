export const programActions = [
  'check',
  'download',
  'cancel',
  'automatic-on',
  'automatic-off',
  'open-data',
  'open-download',
] as const
export type ProgramAction = (typeof programActions)[number]

export type UpdateState =
  | { state: 'idle' | 'checking' | 'none' | 'current' | 'cancelling' }
  | { state: 'available'; tag: string; size: number }
  | { state: 'downloading'; percent: number }
  | { state: 'ready'; tag: string; file: string }
  | { state: 'error'; message: string }

export type ProgramInfo = {
  folder: string
  desktop?: UpdateState & { automatic: boolean }
}
