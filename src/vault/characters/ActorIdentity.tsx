import type { RefObject } from 'react'
import { UserRound, X } from 'lucide-react'
import type { ActorCard, ActorLibrary } from '../../../shared/characters/actors.ts'
import { Picker } from '../../shared/ui/FilePicker.tsx'
import type { Edit } from './actorDraft.ts'

export function Portrait({ card }: { card: ActorCard }) {
  return card.avatar ? (
    <img className="vault-photo" src={card.avatar} alt="" loading="lazy" />
  ) : (
    <span className="vault-photo" aria-hidden="true">
      {Array.from(card.name.trim())[0] || <UserRound />}
    </span>
  )
}

type Props = {
  card: ActorCard
  folders: ActorLibrary['folders']
  nameInput: RefObject<HTMLInputElement | null>
  label?: string
  edit: Edit
  images: (files: File[]) => Promise<void>
}

export function ActorIdentity({ card, folders, nameInput, label, edit, images }: Props) {
  return (
    <div className="av-identity vault-profile">
      <Portrait card={card} />
      <div className="stack">
        <div className="fields">
          <label className="field">
            이름
            <input
              ref={nameInput}
              value={card.name}
              maxLength={100}
              onChange={(e) => edit({ name: e.target.value })}
              placeholder="캐릭터 이름"
            />
          </label>
          <label className="field">
            폴더
            <select value={card.folderId ?? ''} onChange={(e) => edit({ folderId: e.target.value || null })}>
              <option value="">미분류</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {card.name.trim() && label && label !== card.name && (
          <small>
            <strong>{label}</strong> · 같은 이름의 캐릭터는 대괄호 안의 코드로 구분합니다.
          </small>
        )}
        <div className="row">
          <Picker label="사진 선택" pick={(file) => images([file])} />
          {card.avatar && (
            <button
              type="button"
              className="icon"
              aria-label="사진 지우기"
              onClick={() => edit({ avatar: '' })}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
