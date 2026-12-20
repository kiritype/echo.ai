import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { modelDirectory } from './embeddingModel.ts'

declare const ECHO_WORKER_FILE: string
const bundled = typeof ECHO_WORKER_FILE !== 'undefined'
const entry = resolve(import.meta.dirname, bundled ? ECHO_WORKER_FILE : 'embeddingWorker.ts')
const directory = resolve(import.meta.dirname, bundled ? '.' : '../..', modelDirectory)

export type EmbeddingDocument = { turn: number; text: string }
type Scores = Map<number, number>
type Pending = { resolve: (scores: Scores) => void; reject: (err: Error) => void }

/** Each unlocked app owns at most one lazy CPU worker. No transcript or vector is written to disk. */
export function createEmbeddings(modelFolder = directory) {
  let worker: Worker | undefined
  let serial = 0
  const pending = new Map<number, Pending>()

  function clear() {
    const old = worker
    worker = undefined
    for (const job of pending.values()) job.reject(new Error('로컬 기억 검색이 중단되었습니다.'))
    pending.clear()
    // Discard the entire worker, including tokenizer caches and any in-flight vectors.
    if (old) void old.terminate()
  }

  function start() {
    const thread = new Worker(entry, { workerData: modelFolder, execArgv: [] })
    worker = thread
    const failed = () => {
      if (worker === thread) clear()
    }
    thread.once('error', failed)
    thread.once('exit', failed)
    thread.on('message', ({ id, scores }: { id: number; scores?: Scores }) => {
      if (worker !== thread) return
      const job = pending.get(id)
      if (!job) return
      pending.delete(id)
      if (scores) job.resolve(scores)
      else job.reject(new Error('로컬 기억 검색에 실패했습니다.'))
      if (!pending.size) thread.unref()
    })
    return thread
  }

  async function score(ask: string, docs: EmbeddingDocument[]): Promise<Scores> {
    if (!ask.trim() || !docs.length) return new Map()
    const thread = worker ?? start()
    const id = ++serial
    thread.ref()
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      thread.postMessage({ id, ask, docs })
    })
  }

  return { score, clear }
}
