import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { modelDirectory, modelFiles, readModelFile } from '../server/embeddings/embeddingModel.ts'
import { createEmbeddings } from '../server/embeddings/embeddings.ts'

const fixture = [
  { turn: 1, text: '회중시계는 비취 보관함 안에 있다.' },
  { turn: 2, text: '가을 운동회에서 릴레이 경주를 했다.' },
]
const query = '휴대용 시계를 담은 상자'

test('missing local files fail only when text needs scoring, without leaking request data', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'echo-missing-e5-'))
  const engine = createEmbeddings(folder)
  t.after(() => {
    engine.clear()
    rmSync(folder, { recursive: true, force: true })
  })
  assert.deepEqual(await engine.score(query, []), new Map())
  assert.deepEqual(await engine.score(' ', fixture), new Map())
  await assert.rejects(engine.score(query, fixture), (error: Error) => {
    assert.match(error.message, /기억 검색/)
    assert.doesNotMatch(error.message, /휴대용|회중시계|echo-missing-e5/)
    return true
  })
  const file = modelFiles[2]
  writeFileSync(join(folder, file.name), Buffer.alloc(file.size))
  assert.throws(() => readModelFile(folder, file), /검증 실패/)
})

test('locking rejects all outstanding work before any stale response can arrive', async () => {
  const engine = createEmbeddings()
  const first = engine.score(query, fixture)
  const second = engine.score('운동회', fixture)
  engine.clear()
  await Promise.all([assert.rejects(first, /중단/), assert.rejects(second, /중단/)])
  engine.clear()
})

test(
  'offline multilingual E5 scores only the current text and survives edits, branches and lock',
  {
    skip: !existsSync(modelDirectory) && 'Run npm run embeddings:prepare to enable local CPU inference.',
  },
  async (t) => {
    const engine = createEmbeddings()
    t.after(engine.clear)
    const [first, other] = await Promise.all([
      engine.score(query, fixture),
      engine.score('이어달리기를 한 행사', fixture),
    ])
    assert.ok(first.get(1)! > first.get(2)!)
    assert.ok(other.get(2)! > other.get(1)!)
    for (const value of [...first.values(), ...other.values()]) assert.ok(value >= -1 && value <= 1)

    // A different turn with the same content can reuse its vector, never the turn number.
    const branch = await engine.score(query, [{ turn: 5, text: fixture[0].text }])
    assert.deepEqual(branch, new Map([[5, first.get(1)]]))
    const edited = await engine.score(query, [{ turn: 1, text: fixture[1].text }])
    assert.deepEqual(edited, new Map([[1, first.get(2)]]))
    const long = '운동회 달리기 '.repeat(500)
    const truncated = await engine.score(long, [{ turn: 7, text: long }])
    assert.ok(Number.isFinite(truncated.get(7)))
    engine.clear()
    const fresh = await engine.score(query, fixture)
    assert.ok(Math.abs(first.get(1)! - fresh.get(1)!) < 1e-5)
  },
)
