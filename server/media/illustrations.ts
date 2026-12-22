import { randomUUID } from 'node:crypto'
import type { Express, Request } from 'express'
import { z } from 'zod'
import { illustrationMode, usesSceneModel, type IllustrationConfig } from '../../labs/illustrations/config.ts'
import { sceneDraft, sceneTextLimit } from '../../labs/illustrations/excerpt.ts'
import type { SceneMode } from '../../labs/illustrations/scene.ts'
import { sceneConsentScope } from '../../labs/illustrations/model.ts'
import type { JobManager } from '../chat/jobs.ts'
import { recordSceneImage } from '../chat/sceneUsage.ts'
import { createSceneWriter } from './sceneWriter.ts'
import { scenePrompt } from '../../labs/illustrations/prompt.ts'
import { sceneAppearances } from './appearances.ts'
import { comfyPort } from '../../labs/illustrations/schema.ts'
import type { Room, Settings } from '../../shared/types.ts'
import { uuidSchema } from '../../shared/validation.ts'
import { SaveConflict, type Store } from '../storage/store.ts'
import { generateComfy, inspectComfy } from './comfy.ts'
import { sceneFiles } from './sceneFiles.ts'

const requestSchema = z.strictObject({
  turnId: uuidSchema,
  baseUpdated: z.int(),
  image: uuidSchema.nullable(),
  reference: uuidSchema.optional(),
  includeLooks: z.boolean().optional(),
  prompt: z.string().trim().min(1).max(sceneTextLimit),
})
type Draw = z.infer<typeof requestSchema>

const route = '/api/rooms/:id/illustrations'
const changed = '답변이나 그림이 변경되었습니다. 채팅방을 다시 열어 확인하세요.'
const stopped = '그림 생성이 중단됐습니다. 필요하면 다시 그려 주세요.'
export function registerIllustrations(
  app: Express,
  store: Store,
  jobs: JobManager,
  root: string,
  key?: Buffer,
  paired?: (req: Request) => boolean,
) {
  const files = sceneFiles(store, root, key)
  const writer = createSceneWriter(store, jobs)
  let controller = new AbortController()
  let running: string | undefined
  let count = 0
  let queue = Promise.resolve()
  // Never replay a request on startup. A prior server may have submitted it.
  const interrupt = 'UPDATE scene_illustrations SET request_id=NULL,error=? WHERE request_id IS NOT NULL'
  if (store.db.prepare('SELECT 1 FROM scene_illustrations WHERE request_id IS NOT NULL LIMIT 1').get())
    store.write(() => store.db.prepare(interrupt).run(stopped))

  function enabled(id: string) {
    if (!store.settings.labs?.illustrations) return false
    return !!store.db
      .prepare("SELECT 1 FROM rooms WHERE id=? AND json_extract(prefs,'$.illustrations')=1")
      .get(id)
  }
  function requireRoom(roomId: string) {
    if (!enabled(roomId)) throw Error('실험실과 해당 채팅방에서 장면 일러스트를 켜세요.')
  }
  function local(req: Request) {
    if (paired?.(req)) throw Error('ComfyUI 연결과 직접 생성은 이 PC에서만 가능합니다.')
  }
  function owns(roomId: string, image: string) {
    return store.db
      .prepare(
        `SELECT 1 FROM scene_illustrations i
      JOIN turns t ON t.id=i.turn_id WHERE t.room_id=? AND i.image=?`,
      )
      .get(roomId, image)
  }
  function plan(room: Room, s: Settings): SceneMode {
    const mode = illustrationMode(s, room.prefs)
    if (mode === 'manual') return mode
    const gap = s.illustration?.minTurns ?? 1
    if (
      gap > 1 &&
      store.db
        .prepare(
          `SELECT 1 FROM turns t JOIN scene_auto_turns a ON a.turn_id=t.id
      WHERE t.room_id=? AND t.position>? LIMIT 1`,
        )
        .get(room.id, room.count + 1 - 2 * gap)
    )
      return 'manual'
    if (usesSceneModel(s.illustration)) return mode === 'ai' ? 'signal' : 'excerpt'
    return mode
  }
  function sourceText(id: string, turnId: string) {
    const row = store.db
      .prepare("SELECT content FROM turns WHERE id=? AND room_id=? AND role='assistant'")
      .get(turnId, id)
    if (!row) throw new SaveConflict(changed)
    return String(row.content)
  }
  function looks(id: string, turnId: string) {
    return sceneAppearances(store, id, sourceText(id, turnId)).slice(0, 4)
  }
  function queueDraw(roomId: string, draw: Draw, config: IllustrationConfig, auto?: Settings) {
    const { turnId, reference, prompt } = draw
    if (!config.checkpoint) throw Error('실험실에서 체크포인트를 선택하세요.')
    const latest = store.db
      .prepare(
        `SELECT i.image,i.request_id,r.updated FROM turns t
      JOIN rooms r ON r.id=t.room_id LEFT JOIN scene_illustrations i ON t.id=i.turn_id
      WHERE t.id=? AND t.room_id=? AND t.role='assistant'`,
      )
      .get(turnId, roomId)
    if (!latest || latest.updated !== draw.baseUpdated || latest.image !== draw.image)
      throw new SaveConflict(changed)
    if (latest.request_id) throw new SaveConflict('이 답변의 그림을 이미 만들고 있습니다.')
    if (reference && !owns(roomId, reference)) throw new SaveConflict('참조 그림을 다시 선택하세요.')
    if (count >= 12) throw Error('그림 생성 대기열이 가득 찼습니다. 잠시 후 다시 시도하세요.')
    const token = randomUUID()
    const { signal } = controller
    store.write(() => {
      store.db
        .prepare(
          `INSERT INTO scene_illustrations(turn_id,request_id) VALUES (?,?)
      ON CONFLICT(turn_id) DO UPDATE SET request_id=excluded.request_id,error=NULL`,
        )
        .run(turnId, token)
      if (auto) store.db.prepare('INSERT OR IGNORE INTO scene_auto_turns(turn_id) VALUES(?)').run(turnId)
    })
    const current = () =>
      !signal.aborted &&
      store.db.isOpen &&
      !!store.db
        .prepare('SELECT 1 FROM scene_illustrations WHERE turn_id=? AND request_id=?')
        .get(turnId, token)
    async function run() {
      if (!current()) return
      running = token
      try {
        const source = reference && owns(roomId, reference) ? await files.read(reference) : undefined
        if (!current()) return
        if ((reference && !source) || !enabled(roomId)) throw Error(stopped)
        const tags =
          auto && usesSceneModel(config)
            ? await writer.write({
                roomId,
                turnId,
                settings: auto,
                text: prompt,
                signal,
                current: () => current() && enabled(roomId),
              })
            : prompt
        if (!current()) return
        if (!enabled(roomId)) throw Error(stopped)
        const finalPrompt = draw.includeLooks === false ? tags : scenePrompt('', tags, looks(roomId, turnId))
        const bytes = await generateComfy(config, finalPrompt, signal, source)
        if (!current()) return
        files.save(bytes, (image) => {
          store.db
            .prepare(
              `UPDATE scene_illustrations SET image=?,width=?,height=?,prompt=?,
            request_id=NULL,error=NULL WHERE turn_id=? AND request_id=?`,
            )
            .run(image, config.width, config.height, tags, turnId, token)
          recordSceneImage(store.db, roomId, Date.now(), config.checkpoint)
        })
      } catch (error) {
        if (!current()) return
        const message =
          error instanceof Error && /[가-힣]/.test(error.message)
            ? error.message
            : '그림을 만들거나 저장하지 못했습니다. ComfyUI와 저장 공간을 확인하세요.'
        store.write(() =>
          store.db
            .prepare(
              'UPDATE scene_illustrations SET request_id=NULL,error=? WHERE turn_id=? AND request_id=?',
            )
            .run(message, turnId, token),
        )
      }
    }
    count++
    queue = queue
      .then(run)
      .catch(() => {
        // A locked or failed store must not block subsequent jobs.
        console.warn('장면 일러스트 처리 결과를 기록하지 못했습니다.')
      })
      .finally(() => {
        count--
        running = undefined
      })
  }

  app.post('/api/illustrations/check', async (req, res) => {
    local(req)
    const { port } = z.strictObject({ port: comfyPort }).parse(req.body)
    res.json(await inspectComfy(port, controller.signal))
  })
  app.get(route, (req, res) => {
    const id = req.params.id
    requireRoom(id)
    const rows = store.db
      .prepare(
        `SELECT turn_id AS turnId,image,width,height,prompt,error,request_id
      FROM scene_illustrations i JOIN turns t ON t.id=i.turn_id WHERE t.room_id=? ORDER BY t.position`,
      )
      .all(id)
    res.json(
      rows.map(({ request_id, error, image, width, height, prompt, turnId }) => ({
        turnId,
        ...(image && { image, width, height, prompt }),
        ...(error
          ? { status: 'failed', error }
          : request_id
            ? { status: request_id === running ? 'running' : 'queued' }
            : {}),
      })),
    )
  })
  app.post(route, (req, res) => {
    local(req)
    requireRoom(req.params.id)
    const config = store.settings.illustration
    if (!config?.checkpoint) throw Error('실험실에서 체크포인트를 선택하세요.')
    queueDraw(req.params.id, requestSchema.parse(req.body), config)
    res.status(202).json({ queued: true })
  })
  const turnRequest = z.strictObject({ turnId: uuidSchema, baseUpdated: z.int() })
  app.post(route + '/looks', (req, res) => {
    local(req)
    const roomId = uuidSchema.parse(req.params.id)
    requireRoom(roomId)
    const { turnId, baseUpdated } = turnRequest.parse(req.body)
    if (!store.roomUnchanged({ id: roomId, updated: baseUpdated })) throw new SaveConflict(changed)
    res.json(looks(roomId, turnId))
  })
  app.post(route + '/prompt', async (req, res) => {
    local(req)
    const roomId = uuidSchema.parse(req.params.id)
    requireRoom(roomId)
    const { turnId, baseUpdated, text, scope } = turnRequest
      .extend({ text: z.string().trim().min(1).max(sceneTextLimit), scope: z.string().max(5000).default('') })
      .parse(req.body)
    if (scope !== sceneConsentScope(store.settings))
      throw new SaveConflict('이미지 프롬프트의 전송 대상이 바뀌었습니다. 전체 설정을 다시 확인하세요.')
    const current = () => store.roomUnchanged({ id: roomId, updated: baseUpdated }) && enabled(roomId)
    if (!current()) throw new SaveConflict(changed)
    sourceText(roomId, turnId)
    const prompt = await writer.write({
      roomId,
      turnId,
      settings: store.settings,
      text,
      signal: controller.signal,
      current,
    })
    res.json({ prompt })
  })
  app.get(route + '/:image', async (req, res) => {
    const id = uuidSchema.parse(req.params.id)
    const image = uuidSchema.parse(req.params.image)
    requireRoom(id)
    if (!owns(id, image)) return res.sendStatus(404)
    const signal = controller.signal
    const data = await files.read(image)
    if (signal.aborted || !enabled(id) || !owns(id, image)) return res.sendStatus(404)
    res.type('png').send(data)
  })
  return {
    plan,
    get busy() {
      return count > 0 || writer.busy
    },
    stop() {
      controller.abort()
      controller = new AbortController()
      if (count && store.db.isOpen) store.write(() => store.db.prepare(interrupt).run(stopped))
    },
    cancelWaiting(roomId?: string) {
      if (!count) return
      const condition = roomId ? ' AND turn_id IN (SELECT id FROM turns WHERE room_id=?)' : ''
      store.write(() =>
        store.db
          .prepare(interrupt + ' AND request_id<>?' + condition)
          .run(stopped, running ?? '', ...(roomId ? [roomId] : [])),
      )
    },
    auto(room: Room, settings: Settings, mode: SceneMode, scene?: string, draw = false) {
      if (mode === 'manual' || !enabled(room.id)) return
      const turnId = room.messageIds?.at(-1)
      const text = room.messages.at(-1)?.content ?? ''
      const prompt =
        mode === 'excerpt' || (mode === 'signal' && draw)
          ? text
          : scene || (mode === 'always' ? sceneDraft(text) : '')
      if (!turnId || !prompt) return
      queueDraw(
        room.id,
        { turnId, baseUpdated: room.updated, image: null, prompt },
        settings.illustration!,
        settings,
      )
    },
  }
}
