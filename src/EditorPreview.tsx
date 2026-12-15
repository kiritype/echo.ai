import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowLeftRight, Check, GripVertical, Image as ImageIcon, RotateCcw } from 'lucide-react'
import { primaryCharacter, type Bot, type Revision } from '../shared.ts'
import { renderSelf } from '../actors.ts'
import { assetPath, resolveAssets, type AssetBinding } from '../gallery.ts'
import { ComponentPreview, RichText } from './RichText.tsx'
import { renderOpening } from './Library.tsx'
import { changes, jsxName, keywordHits, previewSize, sections, type Section } from './editorState.ts'

const titles: Record<Section, string> = {
  '기본 정보': '작품 카드',
  등장인물: '등장인물 정보',
  프롬프트: '치환된 문구',
  '첫 장면': '채팅 미리보기',
  '내부 이미지': '이미지 확인',
  로어북: '키워드 확인',
  JSX: '컴포넌트 예시',
  이력: '저장본 비교',
}
const preference = 'echo-editor-preview-width'
function ImagePreview({ text, assets }: { text: string; assets?: AssetBinding[] }) {
  const [expanded, expand] = useState(false)
  const { assets: matched } = resolveAssets(text, assets ?? [])
  if (!matched.length) return null
  return (
    <details className="panel" onToggle={(event) => expand(event.currentTarget.open)}>
      <summary>마크다운 이미지 {matched.length}장</summary>
      {expanded && (
        <div className="work-assets-list">
          {matched.slice(0, 12).map(({ path, url }) => (
            <div className="row" key={path}>
              <img loading="lazy" src={url} alt="" />
              <span>{assetPath(path)}</span>
            </div>
          ))}
          {matched.length > 12 && <small>나머지 이미지는 입력란 아래 ‘경로 확인’에서 볼 수 있습니다.</small>}
        </div>
      )}
    </details>
  )
}
function readWidth() {
  try {
    const width = Number(localStorage.getItem(preference))
    if (Number.isFinite(width) && width > 0) return width
  } catch {
    /* Browser storage can be unavailable. */
  }
  return null
}

type Props = {
  draft: Bot
  user: string
  tab: Section
  selected: string
  sceneId: string
  revision?: Revision<Bot>
}

export function EditorPreview(props: Props) {
  const panel = useRef<HTMLElement>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  const positions = useRef<Partial<Record<Section, { id: string; top: number }>>>({})
  const selection = props.tab === '첫 장면' ? props.sceneId : props.selected
  useLayoutEffect(() => {
    const last = positions.current[props.tab]
    if (scrollArea.current) scrollArea.current.scrollTop = last?.id === selection ? last.top : 0
  }, [props.tab, selection])
  const [size, setSize] = useState({ total: 1280, available: 1100 })
  const [preferred, prefer] = useState(readWidth)
  const [adjusting, adjust] = useState(false)
  const drag = useRef<{ x: number; width: number } | undefined>(undefined)
  const { min, max, width } = previewSize(size.total, size.available, preferred)
  useLayoutEffect(() => {
    const workspace = panel.current!.parentElement!
    const measure = () =>
      setSize({ total: workspace.parentElement!.clientWidth, available: workspace.clientWidth })
    const observer = new ResizeObserver(measure)
    observer.observe(workspace)
    measure()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    try {
      if (preferred === null) localStorage.removeItem(preference)
      else localStorage.setItem(preference, String(preferred))
    } catch {
      /* Resizing still works without persistent storage. */
    }
  }, [preferred])
  const resize = (value: number) => prefer(Math.min(max, Math.max(min, Math.round(value))))
  const [sample, test] = useState('')
  return (
    <section
      ref={panel}
      className="editor-preview"
      aria-label="미리보기"
      style={{ '--preview-width': width + 'px' } as CSSProperties}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        tabIndex={0}
        className="editor-grip"
        aria-label="미리보기 너비 조절"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={width}
        aria-valuetext={width + '픽셀'}
        title="드래그 또는 좌우 방향키로 조절 · 두 번 눌러 기본값으로 복원"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          drag.current = { x: e.clientX, width }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
            resize(drag.current.width + drag.current.x - e.clientX)
        }}
        onLostPointerCapture={() => {
          drag.current = undefined
        }}
        onDoubleClick={() => prefer(null)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 32 : 8
          switch (e.key) {
            case 'ArrowLeft':
              resize(width + step)
              break
            case 'ArrowRight':
              resize(width - step)
              break
            case 'Home':
              resize(min)
              break
            case 'End':
              resize(max)
              break
            default:
              return
          }
          e.preventDefault()
        }}
      >
        <span>
          <GripVertical size={15} />
        </span>
      </div>
      <div className="editor-preview-heading row">
        <b>{titles[props.tab]}</b>
        <button
          type="button"
          aria-label="미리보기 너비 설정"
          aria-expanded={adjusting}
          onClick={() => adjust(!adjusting)}
        >
          <ArrowLeftRight size={14} />
          {width} px
        </button>
      </div>
      {adjusting && (
        <div className="editor-size row">
          <input
            type="range"
            aria-label="미리보기 너비"
            min={min}
            max={max}
            value={width}
            onChange={(e) => resize(Number(e.target.value))}
          />
          <button type="button" onClick={() => prefer(null)}>
            <RotateCcw size={14} />
            기본값
          </button>
          <small>경계선을 끌거나 좌우 방향키로 조절할 수 있어요.</small>
        </div>
      )}
      <div
        className="editor-preview-scroll"
        ref={scrollArea}
        key={props.tab + selection}
        onScroll={(e) => {
          if (e.currentTarget.offsetParent)
            positions.current[props.tab] = { id: selection, top: e.currentTarget.scrollTop }
        }}
      >
        <div className="stack editor-sample">
          <Sample {...props} sample={sample} test={test} />
        </div>
      </div>
    </section>
  )
}

// Keep interactive JSX mounted while the divider changes width.
const Sample = memo(function Sample({
  draft,
  user,
  tab,
  selected,
  sceneId,
  revision,
  sample,
  test,
}: Props & { sample: string; test: (value: string) => void }) {
  const primary = primaryCharacter(draft)
  const render = (text: string) => renderOpening(draft, user, text)
  const current = <T extends { id: string }>(items: T[]) => items.find((i) => i.id === selected) ?? items[0]
  switch (tab) {
    case '기본 정보': {
      const people = draft.characters.filter((c) => c.enabled !== false)
      return (
        <>
          <div className="editor-cover-sample">
            {draft.cover ? <img src={draft.cover} alt="작품 커버" /> : <ImageIcon size={34} />}
          </div>
          <div>
            <h2>{draft.title.trim() || '제목 없음'}</h2>
            {!!draft.tags.some((tag) => tag.trim()) && (
              <div className="editor-pills">
                {draft.tags
                  .filter((tag) => tag.trim())
                  .map((tag, i) => (
                    <span key={i}>#{tag.trim()}</span>
                  ))}
              </div>
            )}
          </div>
          <p className="editor-prose">{draft.description || '소개를 작성하면 여기에 표시됩니다.'}</p>
          {people.length > 0 && (
            <div className="editor-sample-block">
              <b>등장인물 {people.length}명</b>
              <p>
                {people
                  .slice(0, 6)
                  .map((c) => c.name || '이름 없음')
                  .join(' · ')}
                {people.length > 6 && ' 외 ' + (people.length - 6) + '명'}
              </p>
            </div>
          )}
        </>
      )
    }
    case '등장인물': {
      const person = current(draft.characters)
      if (!person) return <small>등장인물을 추가하면 프로필과 등장 조건을 확인할 수 있습니다.</small>
      const active = person.enabled !== false
      const conditional = active && person.always === false
      return (
        <>
          <div className="row editor-person-sample">
            <div>
              {person.avatar ? <img src={person.avatar} alt="아바타" /> : Array.from(person.name)[0] || '?'}
            </div>
            <div>
              <h3>{person.name || '이름 없음'}</h3>
              <small>
                {primary === person ? '대표 · ' : ''}
                {person.group && person.group + ' · '}
                {!active ? '사용 안 함' : conditional ? '키워드로 활성화' : '항상 포함'}
              </small>
            </div>
          </div>
          {person.portable && person.role && (
            <div className="editor-sample-block">
              <b>이 작품의 배역</b>
              <p className="editor-prose">{render(renderSelf(person.role, person.name))}</p>
            </div>
          )}
          <p className="editor-prose">
            {render(person.portable ? renderSelf(person.description, person.name) : person.description) ||
              '인물 설정이 비어 있습니다.'}
          </p>
          <ImagePreview text={[person.description, person.role].join('\n')} assets={person.assets} />
          {conditional && (
            <div className="editor-sample-block">
              <b>
                최근 {person.scanTurns ?? 3}턴 · 첫 메시지 {person.includeOpening === false ? '제외' : '포함'}
              </b>
              <p>
                {[person.name, ...(person.keywords ?? [])].map(render).filter(Boolean).join(' · ') ||
                  '검색어 없음'}
              </p>
            </div>
          )}
          {!active && <small>이 인물의 프로필과 연결된 이미지 안내는 대화 모델에 전달되지 않습니다.</small>}
          <small>
            연결된 이미지 {draft.images.filter((i) => !i.retired && i.characterId === person.id).length}장
            {person.expressionMode === 'off' && ' · 텍스트만 사용'}
          </small>
        </>
      )
    }
    case '프롬프트':
      return (
        <>
          <div className="editor-sample-block">
            <b>사용자 · {user}</b>
            <p>대표 · {primary?.name || draft.title || '이름 없음'}</p>
          </div>
          <p className="editor-prose">
            {render(draft.prompt || draft.title) || '작품 제목이나 메인 프롬프트를 입력하세요.'}
          </p>
          <ImagePreview text={draft.prompt} assets={draft.assets} />
          <small>
            작품 프롬프트의 치환 결과입니다. 채팅방별 지침과 기억을 포함한 입력은 대화 중 컨텍스트에서
            확인하세요.
          </small>
        </>
      )
    case '첫 장면': {
      const scene = draft.openings?.find((item) => item.id === sceneId)
      const opening = render(scene?.content ?? draft.greeting)
      const guidance = !scene && draft.components.some((c) => c.name === 'Guidance')
      return (
        <>
          <small>
            {scene?.title || '기본 장면'} · {user}
          </small>
          {opening || guidance ? (
            <RichText bot={draft} content={opening || '<Guidance />'} />
          ) : (
            <p className="hint">
              {scene
                ? '추가 장면에 첫 메시지를 입력하세요.'
                : '첫 메시지가 없으면 사용자의 입력으로 대화를 시작합니다.'}
            </p>
          )}
        </>
      )
    }
    case '내부 이미지': {
      const image = current(draft.images.filter((i) => !i.retired))
      if (!image) return <small>이미지를 추가하면 그림과 참조키를 확인할 수 있습니다.</small>
      return (
        <>
          <img className="editor-scene" src={image.url} alt={image.name} />
          <div className="editor-sample-block">
            <b>{draft.characters.find((c) => c.id === image.characterId)?.name || '작품 공통'}</b>
            <code>{'{{img::' + image.name + '}}'}</code>
            <code>{'![' + image.name + '](asset:' + image.name + ')'}</code>
          </div>
          {image.description && <p className="editor-prose">{image.description}</p>}
        </>
      )
    }
    case '로어북': {
      const entry = current(draft.lore)
      if (!entry) return <small>로어북 항목을 추가하면 키워드를 시험할 수 있습니다.</small>
      const hits = keywordHits(render(sample), entry.keywords.map(render))
      const reason = !entry.enabled
        ? '사용 안 함'
        : !entry.content.trim()
          ? '설정 내용이 비어 있습니다.'
          : entry.always
            ? '항상 포함'
            : hits.length
              ? '일치 · ' + hits.join(', ')
              : '일치하는 키워드 없음'
      return (
        <>
          <label className="field">
            시험 문장
            <textarea
              rows={4}
              placeholder="대화에 나올 문장을 입력하세요."
              value={sample}
              onChange={(e) => test(e.target.value)}
            />
          </label>
          <div className="editor-sample-block" role="status">
            <b>{entry.title || '제목 없음'}</b>
            <p>{reason}</p>
          </div>
          {entry.enabled && (entry.always || !!hits.length) && (
            <p className="editor-prose">{render(entry.content)}</p>
          )}
          <ImagePreview text={entry.content} assets={draft.assets} />
          <small>
            실제 대화에서는 최근 메시지 4개를 검색하며, 로어북 예산과 입력 한도에 따라 일부 내용이 제외될 수
            있습니다.
          </small>
        </>
      )
    }
    case 'JSX': {
      const component = current(draft.components)
      if (!component) return <small>컴포넌트를 추가하고 호출 예시를 입력하세요.</small>
      if (!jsxName.test(component.name)) return <small>영문 대문자로 시작하는 호출 이름을 입력하세요.</small>
      return <ComponentPreview key={component.id} component={component} bot={draft} />
    }
    case '이력': {
      if (!revision) return <small>저장한 버전을 선택하면 현재 초안과 비교할 수 있습니다.</small>
      const changed = changes(draft, revision.value)
      return (
        <>
          <div className="editor-sample-block">
            <b>{new Date(revision.date).toLocaleString('ko-KR')}</b>
            <p>
              {changed.length ? '현재 초안과 다른 항목 ' + changed.length + '개' : '현재 초안과 같습니다.'}
            </p>
          </div>
          <ul className="editor-diff">
            {sections.slice(0, -1).map((section) => (
              <li key={section} className="row">
                <b>{section}</b>
                {changed.includes(section) ? (
                  <strong>변경됨</strong>
                ) : (
                  <span className="row">
                    <Check size={14} />
                    동일
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )
    }
  }
})
