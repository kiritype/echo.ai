import { useRef } from 'react'
import { FileUp, ImagePlus } from 'lucide-react'
import { imageTypes } from '../api/files.ts'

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
