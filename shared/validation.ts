import { z } from 'zod'
import { localImageUrl } from './works/gallery.ts'

export const titleSchema = z.string().trim().min(1, '이름이나 제목이 비어 있습니다.').max(100)
export const asset = z.string().regex(localImageUrl, '로컬에 저장된 이미지를 선택하세요.')
export const portrait = asset.or(z.literal('')).default('')
export const uuidSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    '유효한 UUID를 입력하세요.',
  )
