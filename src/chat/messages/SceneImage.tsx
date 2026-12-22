import { useEffect, useMemo, useState } from 'react'
import { ImagePlus, RefreshCw } from 'lucide-react'
import {
  usesSceneModel,
  type Illustration,
  type IllustrationConfig,
} from '../../../labs/illustrations/config.ts'
import { sceneDraft, sceneTextLimit } from '../../../labs/illustrations/excerpt.ts'
import { sceneConsentScope, sceneTarget } from '../../../labs/illustrations/model.ts'
import type { Appearance } from '../../../labs/illustrations/appearance.ts'
import { scenePrompt } from '../../../labs/illustrations/prompt.ts'
import { Appearances, type OpenPeople } from './Appearances.tsx'
import type { Room, Settings } from '../../../shared/types.ts'
import { request, errorText } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'

const pending = (item?: Illustration) => item?.status === 'running' || item?.status === 'queued'

export function useIllustrations(
  room: Room,
  enabled: boolean,
  settings: Settings,
  remote = false,
  openPeople?: OpenPeople,
) {
  const config = settings.illustration
  const { id, updated } = room
  const path = 'rooms/' + id + '/illustrations'
  const [result, setResult] = useState<{ id: string; updated: number; items: Illustration[] }>()
  const [error, setError] = useState('')
  const [refresh, reload] = useState(0)
  useEffect(() => {
    if (!enabled) {
      setResult(undefined)
      setError('')
      return
    }
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let loading = false
    async function read() {
      if (loading || controller.signal.aborted) return
      clearTimeout(timer)
      loading = true
      try {
        const items = await request<Illustration[]>(path, undefined, controller.signal)
        if (controller.signal.aborted) return
        setResult({ id, updated, items })
        setError('')
        if (items.some(pending)) timer = setTimeout(read, 1100)
      } catch (e) {
        if (!controller.signal.aborted) setError(errorText(e))
      } finally {
        loading = false
      }
    }
    void read()
    window.addEventListener('focus', read)
    return () => {
      clearTimeout(timer)
      controller.abort()
      window.removeEventListener('focus', read)
    }
  }, [path, id, updated, enabled, refresh])
  const items = result?.id === id && result.updated === updated ? result.items : undefined
  const byId = useMemo(() => new Map(items?.map((item) => [item.turnId, item])), [items])
  const last = enabled ? room.messages.findLastIndex((m) => m.role === 'assistant') : -1
  const answer = room.messages[last]?.content
  const saved = byId.get(room.messageIds?.[last] ?? '')?.prompt
  const scene = useMemo(() => saved ?? sceneDraft(answer ?? ''), [saved, answer])
  if (!enabled) return
  return {
    id,
    openPeople,
    scene,
    target: sceneTarget(settings)?.model,
    scope: sceneConsentScope(settings),
    config,
    path,
    updated,
    remote,
    items,
    byId,
    error,
    refresh: () => reload((n) => n + 1),
  }
}

type Scenes = NonNullable<ReturnType<typeof useIllustrations>>
type Props = { scenes: Scenes; turnId: string; content: string }
export function SceneImage({ scenes, turnId, content }: Props) {
  const { path, items, byId, config, remote } = scenes
  const item = byId.get(turnId)
  const [zoom, expand] = useState(false)
  const [editing, edit] = useState(false)
  const image = item?.image
  const src = '/api/' + path + '/' + image
  const waiting = pending(item)
  if (!items || (remote && !image && !waiting && !item?.error)) return null
  return (
    <div className="scene-image">
      {image && (
        <button className="scene-thumbnail" aria-label="장면 그림 확대" onClick={() => expand(true)}>
          <img
            loading="lazy"
            src={src}
            width={item.width}
            height={item.height}
            alt={item.prompt?.slice(0, 140) || '장면 일러스트'}
          />
        </button>
      )}
      <div className="row">
        {image && (
          <small>
            {item.width} × {item.height}
          </small>
        )}
        {waiting ? (
          <small role="status">
            {item?.status === 'queued' ? '그림 생성 대기 중…' : '장면을 그리는 중…'}
          </small>
        ) : (
          !remote && (
            <button className="scene-action" onClick={() => edit(true)}>
              {image ? <RefreshCw size={15} /> : <ImagePlus size={15} />}
              {image ? '다시 그리기' : '이 장면 그리기'}
            </button>
          )
        )}
      </div>
      {item?.error && (
        <small className="error" role="alert">
          {item.error}
        </small>
      )}
      {zoom && image && (
        <Modal title="장면 일러스트" width={1050} close={() => expand(false)}>
          <img className="scene-original" src={src} alt="장면 원본" />
          <small>{item.prompt}</small>
        </Modal>
      )}
      {editing && !remote && (
        <Modal title={image ? '다시 그리기' : '이 장면 그리기'} close={() => edit(false)}>
          {config?.checkpoint ? (
            <DrawForm
              scenes={scenes}
              turnId={turnId}
              content={content}
              config={config}
              close={() => edit(false)}
            />
          ) : (
            <p role="alert">
              전체 설정 → 실험실 → 장면 일러스트에서 ComfyUI에 연결하고 체크포인트를 선택하세요.
            </p>
          )}
        </Modal>
      )}
    </div>
  )
}

function DrawForm({
  scenes,
  turnId,
  content,
  config,
  close,
}: Props & { config: IllustrationConfig; close: () => void }) {
  const { path, items, byId, updated } = scenes
  const [original] = useState(() => ({ image: byId.get(turnId)?.image ?? null, baseUpdated: updated }))
  const [prompt, setPrompt] = useState(() => byId.get(turnId)?.prompt ?? sceneDraft(content))
  const [converted, setConverted] = useState(byId.get(turnId)?.prompt)
  const [previous, restore] = useState('')
  const [looks, setLooks] = useState<Appearance[]>([])
  const [includeLooks, setIncludeLooks] = useState(true)
  const [refresh, reload] = useState(0)
  const [converting, convertBusy] = useState(false)
  const [lookError, setLookError] = useState('')
  const [reference, select] = useState('')
  const [busy, submitting] = useState(false)
  const [error, fail] = useState('')
  const images = items?.filter((item) => item.image) ?? []
  useEffect(() => {
    const controller = new AbortController()
    request<Appearance[]>(path + '/looks', { turnId, baseUpdated: updated }, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setLooks(value)
          setLookError('')
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setLookError(errorText(e))
      })
    return () => controller.abort()
  }, [path, turnId, updated, refresh])
  async function convert() {
    if (converting || busy || !prompt.trim()) return
    convertBusy(true)
    fail('')
    try {
      const result = await request<{ prompt: string }>(path + '/prompt', {
        turnId,
        baseUpdated: original.baseUpdated,
        text: prompt,
        scope: scenes.scope,
      })
      restore(prompt)
      setPrompt(result.prompt)
      setConverted(result.prompt)
      reload((n) => n + 1)
    } catch (e) {
      fail(errorText(e))
    } finally {
      convertBusy(false)
    }
  }
  async function draw() {
    if (busy || !prompt.trim()) return
    submitting(true)
    try {
      await request(path, { ...original, turnId, prompt, reference: reference || undefined, includeLooks })
      scenes.refresh()
      close()
    } catch (e) {
      fail(errorText(e))
      scenes.refresh()
    } finally {
      submitting(false)
    }
  }
  return (
    <div className="stack scene-form">
      <small>
        ComfyUI · {config.checkpoint} · {config.width} × {config.height}
      </small>
      <label>
        장면 설명
        <textarea
          rows={5}
          maxLength={sceneTextLimit}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={busy || converting}
        />
      </label>
      {usesSceneModel(config) ? (
        <>
          <div className="row scene-convert">
            <button
              type="button"
              className="secondary"
              disabled={busy || converting || !prompt.trim() || converted === prompt || !scenes.target}
              onClick={convert}
            >
              {converting ? '태그 변환 중…' : '영어 태그로 변환'}
            </button>
            {previous && (
              <button
                type="button"
                disabled={busy || converting}
                onClick={() => {
                  setPrompt(previous)
                  restore('')
                }}
              >
                변환 전으로
              </button>
            )}
          </div>
          <small>
            {converted === prompt
              ? '이 태그로 그리면 언어 모델을 다시 호출하지 않습니다.'
              : scenes.target
                ? '변환할 때만 위 설명을 발췌해 ' +
                  scenes.target +
                  (scenes.scope ? ' (외부)' : ' (로컬)') +
                  '에 보냅니다.'
                : '실험실에서 이미지 프롬프트 모델을 확인하세요.'}
          </small>
        </>
      ) : (
        <small>배경과 인물, 행동을 영어로 적으면 SDXL이 이해하기 쉽습니다.</small>
      )}
      {looks.length > 0 && (
        <label className="row">
          <input type="checkbox" checked={includeLooks} onChange={(e) => setIncludeLooks(e.target.checked)} />
          저장한 외형 적용 · {looks.map((a) => a.name).join(', ')}
        </label>
      )}
      {lookError && (
        <small role="alert" className="error">
          {lookError}
        </small>
      )}
      <Appearances
        openPeople={scenes.openPeople}
        turnId={turnId}
        scene={prompt}
        preferred={looks[0]?.name}
        disabled={busy || converting}
        onChange={() => reload((n) => n + 1)}
      />
      {images.length > 0 && (
        <>
          <label>
            이 방의 참조 그림
            <select value={reference} onChange={(e) => select(e.target.value)} disabled={busy}>
              <option value="">사용 안 함</option>
              {images.map((entry, i) => (
                <option key={entry.image} value={entry.image}>
                  {entry.turnId === turnId ? '현재 그림' : '그림 ' + (i + 1)} · {entry.prompt?.slice(0, 48)}
                </option>
              ))}
            </select>
          </label>
          {reference && (
            <div className="row">
              <img width={94} src={'/api/' + path + '/' + reference} alt="참조할 그림" />
              <small>구도 참조 · 변형 강도 {config.denoise}</small>
            </div>
          )}
        </>
      )}
      <details>
        <summary>로컬 ComfyUI에 보낼 내용</summary>
        <p>{scenePrompt(config.positive, prompt, includeLooks ? looks : [])}</p>
        {config.negative && <p>제외할 요소 · {config.negative}</p>}
      </details>
      {original.image && <small>완성되면 현재 그림을 교체합니다. 대화 내용은 그대로 유지됩니다.</small>}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="row">
        <span className="spacer" />
        <button className="secondary" onClick={close}>
          취소
        </button>
        <button
          className="primary"
          onClick={draw}
          disabled={busy || converting || !prompt.trim() || !!lookError}
        >
          그림 생성
        </button>
      </div>
    </div>
  )
}
