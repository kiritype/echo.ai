// Source keys stay within the current export. Never use them as document text or file paths.
export type BookPart = { kind: 'text'; text: string } | { kind: 'image'; key: string; alt: string }

export type BookMessage = {
  role: 'opening' | 'user' | 'assistant'
  label: string
  parts: BookPart[]
}

export type ImageSource = { path?: string; reason?: string; external?: boolean }
export type BookImage = {
  bytes: Uint8Array
  mime: 'image/jpeg' | 'image/png'
  width: number
  height: number
}

export type Transcript = {
  title: string
  work: string
  updated: number
  messages: BookMessage[]
  sources: Map<string, ImageSource>
}

export type Book = Omit<Transcript, 'sources'> & { images: Map<string, BookImage> }
