import { t } from '../../i18n/index.ts'
import type { RefObject } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { imageAccept } from '../../shared/api/files.ts'
import { VaultImport } from '../../vault/VaultCopies.tsx'
import { TextBox } from './SessionControls.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'
import type { SessionEditor } from './sessionTypes.ts'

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
      <div className="sp-label">
        {t('session.persona.title')}
        <ScopeBadge source="roomCopy" />
      </div>
      <button
        type="button"
        className="sp-avatar"
        aria-label={t('session.persona.chooseAvatar')}
        onClick={() => file.current?.click()}
      >
        {prefs.avatar ? <img src={prefs.avatar} alt="" /> : <ImagePlus size={22} />}
      </button>
      <input
        ref={file}
        type="file"
        hidden
        accept={imageAccept}
        onChange={(e) => {
          const image = e.target.files?.[0]
          if (image) upload(image)
          e.target.value = ''
        }}
      />
      {prefs.avatar && (
        <button type="button" className="sp-plain" onClick={() => edit({ avatar: '' })}>
          <Trash2 size={13} />
          {t('gallery.deleteImage')}
        </button>
      )}
      <input
        aria-label={t('session.persona.name')}
        data-scope-target="persona"
        maxLength={100}
        value={prefs.userName}
        placeholder={t('session.persona.namePlaceholder')}
        onChange={(e) => edit({ userName: e.target.value })}
      />
      <TextBox
        label={t('session.persona.description')}
        placeholder={t('session.persona.descriptionPlaceholder')}
        rows={10}
        max={10000}
        value={prefs.persona}
        change={(persona) => edit({ persona })}
      />
      {conflict && (
        <p className="error" role="alert">
          {blockedName ? t('session.persona.vaultNameConflict') : t('session.persona.castNameWarning')}
        </p>
      )}
      <small>{t('session.persona.profileHistoryHint')}</small>
    </>
  )
}
