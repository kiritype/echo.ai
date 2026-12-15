import { useRef } from 'react'
import { FileUp, ImagePlus } from 'lucide-react'
import { localFetch } from './api.ts'
const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
export function Picker({
  label,
  accept = imageTypes.join(','),
  pick,
}: {
  label: string
  accept?: string
  pick: (file: File) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const Icon = accept.startsWith('image/') ? ImagePlus : FileUp
  return (
    <>
      <input
        type="file"
        hidden
        ref={ref}
        accept={accept}
        aria-label={label}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) pick(file)
        }}
      />
      <button type="button" className="secondary" onClick={() => ref.current?.click()}>
        <Icon size={16} />
        {label}
      </button>
    </>
  )
}

export async function upload(file: File) {
  if (!imageTypes.includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
    throw new Error('10MB 이하의 JPG, PNG, WebP, GIF 또는 AVIF 이미지를 선택하세요.')
  }
  const response = await localFetch('/api/upload', {
    method: 'POST',
    headers: { 'Content-Type': file.type },
    body: file,
  })
  const data = await response.json()
  if (!response.ok || !data.url) throw new Error(data.error || '이미지를 업로드하지 못했습니다.')
  return data.url as string
}

export function downloadJSON(title: string, section: string, text: string) {
  const file = new Blob([text], { type: 'application/json;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download =
    (title.trim() || 'echo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '-' + section + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
