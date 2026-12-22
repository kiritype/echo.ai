export { narrative } from '../../shared/chat/narrative.ts'

// Model-independent input estimate. The caller reserves generation tokens separately.
export const tokens = (text: string) => Math.ceil(Buffer.byteLength(text) / 3)
