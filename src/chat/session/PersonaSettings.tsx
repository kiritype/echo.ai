import type { RefObject } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { VaultImport } from '../../vault/VaultCopies.tsx'
import { TextBox } from './SessionControls.tsx'
import type { SessionEditor } from './sessionTypes.ts'

export const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']

type Props = SessionEditor & {
  file: RefObject<HTMLInputElement | null>
  upload: (image: File) => Promise<void>
  conflict: boolean
  blockedName: boolean
}

export function PersonaSettings({ prefs, edit, file, upload, conflict, blockedName }: Props) {
  return (
    <>
      <VaultImport prefs={prefs} edit={edit} persona />
      <div className="sp-label">이 방의 페르소나</div>
      <button
        type="button"
        className="sp-avatar"
        aria-label="프로필 이미지 선택"
        onClick={() => file.current?.click()}
      >
        {prefs.avatar ? <img src={prefs.avatar} alt="" /> : <ImagePlus size={22} />}
      </button>
      <input
        ref={file}
        type="file"
        hidden
        accept={imageTypes.join(',')}
        onChange={(e) => {
          const image = e.target.files?.[0]
          if (image) upload(image)
          e.target.value = ''
        }}
      />
      {prefs.avatar && (
        <button type="button" className="sp-plain" onClick={() => edit({ avatar: '' })}>
          <Trash2 size={13} />
          이미지 삭제
        </button>
      )}
      <input
        aria-label="페르소나 이름"
        maxLength={100}
        value={prefs.userName}
        placeholder="캐릭터가 나를 부를 이름"
        onChange={(e) => edit({ userName: e.target.value })}
      />
      <TextBox
        label="페르소나 설명"
        placeholder="나의 성격, 외모, 배경, 말투를 적어 주세요."
        rows={10}
        max={10000}
        value={prefs.persona}
        change={(persona) => edit({ persona })}
      />
      {conflict && (
        <p className="error" role="alert">
          {blockedName
            ? '보관함에서 추가한 인물과 같은 이름은 사용할 수 없습니다.'
            : '등장인물과 이름이 같아 관계 기록에서 구분하기 어렵습니다.'}
        </p>
      )}
      <small>이름과 사진은 이전 메시지에도 표시됩니다. 새 역할로 대화하려면 새 채팅을 권장합니다.</small>
    </>
  )
}
