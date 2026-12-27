import { t } from '../../i18n/index.ts'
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
            {t('common.name')}
            <input
              ref={nameInput}
              value={card.name}
              maxLength={100}
              onChange={(e) => edit({ name: e.target.value })}
              placeholder={t('character.name')}
            />
          </label>
          <label className="field">
            {t('vault.folder.label')}
            <select value={card.folderId ?? ''} onChange={(e) => edit({ folderId: e.target.value || null })}>
              <option value="">{t('common.uncategorized')}</option>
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
            <strong>{label}</strong>
            {' ' + t('vault.actor.namesakeHint')}
          </small>
        )}
        <div className="row">
          <Picker label={t('persona.choosePhoto')} pick={(file) => images([file])} />
          {card.avatar && (
            <button
              type="button"
              className="icon"
              aria-label={t('vault.actor.clearPhoto')}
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
