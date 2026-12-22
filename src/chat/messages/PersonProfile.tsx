import { useLayoutEffect, useState } from 'react'
import { BookMarked, Pencil, UserRoundPlus } from 'lucide-react'
import type { AppearancePerson } from '../../../labs/illustrations/appearance.ts'
import { renderNames } from '../../../shared/chat/names.ts'
import { activationKeywords, characterNameKey, type Bot, type Room } from '../../../shared/types.ts'
import './personProfile.css'

type Registration = { target: 'room' | 'vault'; role: string; description: string }
type Props = {
  person: AppearancePerson
  room: Room
  bot: Bot
  locked: boolean
  editWork?: () => void
  editGuest?: (id: string) => void
  editPersona?: () => void
  promote?: (data: Registration) => Promise<void>
  onDirty: (dirty: boolean) => void
}

function RegisterPerson({ locked, promote, onDirty }: Pick<Props, 'locked' | 'promote' | 'onDirty'>) {
  const [description, describe] = useState('')
  const [role, assign] = useState('')
  const [savedProfile, markSaved] = useState<string>()
  const [saving, submit] = useState<Registration['target']>()
  const disabled = locked || !!saving
  const dirty = description.trim() !== (savedProfile ?? '') || !!role.trim()

  useLayoutEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  async function register(target: Registration['target']) {
    if (!promote || disabled) return
    submit(target)
    try {
      await promote({ target, description: description.trim(), role: target === 'room' ? role.trim() : '' })
      // Keep the form for a subsequent room registration. A room role is never saved to the vault.
      if (target === 'vault') markSaved(description.trim())
    } catch {
      // The manager displays the error and keeps this draft open for retry.
    } finally {
      submit(undefined)
    }
  }

  return (
    <section className="person-profile stack">
      <div>
        <h3>캐릭터로 등록</h3>
        <small>이 방에 등록하면 기존 관계와 그림 외형이 이어집니다.</small>
      </div>
      <label className="field">
        프로필
        <textarea
          rows={4}
          maxLength={70000}
          disabled={disabled}
          value={description}
          onChange={(e) => describe(e.target.value)}
          placeholder="성격, 배경, 말투 등 기억할 특징을 적어 주세요."
        />
      </label>
      <label className="field">
        이 방의 배역
        <textarea
          rows={2}
          maxLength={3000}
          disabled={disabled}
          value={role}
          onChange={(e) => assign(e.target.value)}
          placeholder="이 이야기에서 맡은 역할을 적어 주세요."
        />
      </label>
      <small>
        보관함에는 이름과 직접 쓴 프로필만 저장합니다. 배역, 대화, 관계와 그림 외형은 이 방에 남습니다.
      </small>
      <div className="person-profile-actions">
        <button
          type="button"
          className="secondary"
          disabled={disabled || savedProfile !== undefined}
          onClick={() => register('vault')}
        >
          <BookMarked size={16} />
          {savedProfile !== undefined
            ? '보관함에 저장됨'
            : saving === 'vault'
              ? '저장 중…'
              : '보관함에 캐릭터로 저장'}
        </button>
        <button type="button" className="primary" disabled={disabled} onClick={() => register('room')}>
          <UserRoundPlus size={16} />
          {saving === 'room' ? '등록 중…' : '이 방의 캐릭터로 등록'}
        </button>
      </div>
    </section>
  )
}

export function PersonProfile(props: Props) {
  const { person, room, bot, locked, editWork, editGuest, editPersona, promote, onDirty } = props
  const { prefs } = room
  if (person.kind === 'npc') {
    if (!person.active || !promote)
      return (
        <p className="person-profile hint">
          {person.active
            ? '캐릭터 등록은 Echo를 실행한 PC에서 할 수 있습니다.'
            : '이름이 겹치는 인물은 따로 등록할 수 없습니다.'}
        </p>
      )
    return <RegisterPerson key={person.subject} locked={locked} promote={promote} onDirty={onDirty} />
  }

  const cast = bot.characters.find((c) => 'cast:' + c.id === person.subject)
  const currentPersona = 'persona:' + (prefs.personaSource?.id ?? characterNameKey(prefs.userName))
  if (!cast && person.subject !== currentPersona)
    return <p className="person-profile hint">현재 방에서 사용하지 않는 인물입니다.</p>

  const guest = cast && prefs.guestCharacters?.some((c) => c.id === cast.id)
  const edit = !cast ? editPersona : guest ? editGuest && (() => editGuest(cast.id)) : editWork
  const render = (text: string) =>
    renderNames(text, { title: bot.title, userName: prefs.userName, self: cast?.name })
  const linked = cast && bot.lore.some((item) => item.characterId === cast.id)
  const byKeyword = cast?.always === false && !linked
  return (
    <section className="person-profile stack">
      <div className="person-profile-heading">
        <h3>{cast ? '캐릭터 프로필' : '내 페르소나'}</h3>
        {edit && (
          <button type="button" className="secondary" disabled={locked} onClick={edit}>
            <Pencil size={14} />
            {!cast ? '페르소나 편집' : guest ? '방 전용 관리' : '작품에서 편집'}
          </button>
        )}
      </div>
      {cast && (
        <dl className="person-profile-info">
          {cast.role && (
            <>
              <dt>배역</dt>
              <dd>{render(cast.role)}</dd>
            </>
          )}
          <dt>그룹</dt>
          <dd>{cast.group || '미분류'}</dd>
          <dt>활성화 조건</dt>
          <dd>
            {linked
              ? '연결된 로어북 조건 사용'
              : byKeyword
                ? '최근 ' +
                  (cast.scanTurns ?? 3) +
                  '턴에서 키워드 검색' +
                  (cast.includeOpening !== false ? ' · 첫 장면 포함' : '')
                : '항상 포함'}
          </dd>
          {byKeyword && (
            <>
              <dt>호출 키워드</dt>
              <dd>{activationKeywords(cast).map(render).join(', ') || '없음'}</dd>
            </>
          )}
          {!!cast.speakerAliases?.length && (
            <>
              <dt>대사 별칭</dt>
              <dd>{cast.speakerAliases.join(', ')}</dd>
            </>
          )}
        </dl>
      )}
      <p className="person-profile-description">
        {render(cast ? cast.description : prefs.persona) || '등록된 설명이 없습니다.'}
      </p>
    </section>
  )
}
