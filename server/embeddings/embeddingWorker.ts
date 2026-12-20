import { createHash } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { parentPort, workerData } from 'node:worker_threads'
import { Tokenizer } from '@huggingface/tokenizers'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import { modelFiles, readModelFile } from './embeddingModel.ts'
import type { EmbeddingDocument } from './embeddings.ts'

type Request = { id: number; ask: string; docs: EmbeddingDocument[] }
const dimensions = 384
const maximum = 512
const cacheSize = 4096 // Six MiB of vectors, with a SHA-256 key per distinct passage.

async function run() {
  const port = parentPort!
  const [weights, vocab, config] = modelFiles
  const tokenizer = new Tokenizer(
    JSON.parse(readModelFile(workerData, vocab).toString('utf8')),
    JSON.parse(readModelFile(workerData, config).toString('utf8')),
  )
  const session = await InferenceSession.create(readModelFile(workerData, weights), {
    executionProviders: ['cpu'],
    executionMode: 'sequential',
    intraOpNumThreads: Math.min(4, availableParallelism()),
    interOpNumThreads: 1,
    graphOptimizationLevel: 'all',
  })

  async function embed(text: string, query: boolean) {
    const ids = tokenizer.encode((query ? 'query: ' : 'passage: ') + text).ids
    if (ids[0] !== 0 || ids.at(-1) !== 2) throw new Error('잘못된 E5 토큰')
    if (ids.length > maximum) {
      ids.length = maximum
      ids[maximum - 1] = 2
    }
    const n = ids.length
    const int = (values: BigInt64Array) => new Tensor('int64', values, [1, n])
    const inputs = {
      input_ids: int(BigInt64Array.from(ids, BigInt)),
      attention_mask: int(new BigInt64Array(n).fill(1n)),
      token_type_ids: int(new BigInt64Array(n)),
    }
    let outputs: InferenceSession.ReturnType | undefined
    try {
      outputs = await session.run(inputs)
      const values = outputs.last_hidden_state.data
      if (!(values instanceof Float32Array) || values.length !== n * dimensions)
        throw new Error('E5 출력 오류')
      // No padding: pool over the full attention mask, then normalize for cosine similarity.
      const v = new Float32Array(dimensions)
      for (let i = 0; i < values.length; i++) v[i % dimensions] += values[i]
      let norm = 0
      for (let i = 0; i < dimensions; i++) {
        v[i] /= n
        norm += v[i] * v[i]
      }
      if (!Number.isFinite(norm) || !norm) throw new Error('E5 벡터 오류')
      norm = Math.sqrt(norm)
      for (let i = 0; i < dimensions; i++) v[i] /= norm
      return v
    } finally {
      for (const tensor of Object.values(inputs)) tensor.dispose()
      if (outputs) for (const tensor of Object.values(outputs)) tensor.dispose()
    }
  }

  // A turn number is not a cache key: text can change after a retry or on a branch.
  const passages = new Map<string, Float32Array>()
  async function score({ ask, docs }: Request) {
    const query = await embed(ask, true)
    const scores = new Map<number, number>()
    for (const { turn, text } of docs) {
      const key = createHash('sha256').update(text).digest('hex')
      let vector = passages.get(key)
      if (vector) passages.delete(key)
      else vector = await embed(text, false)
      passages.set(key, vector)
      if (passages.size > cacheSize) passages.delete(passages.keys().next().value!)
      let cosine = 0
      for (let i = 0; i < dimensions; i++) cosine += query[i] * vector[i]
      scores.set(turn, Math.max(-1, Math.min(1, cosine)))
    }
    return scores
  }

  let queue = Promise.resolve()
  port.on('message', (job: Request) => {
    queue = queue.then(async () => {
      try {
        port.postMessage({ id: job.id, scores: await score(job) })
      } catch {
        // Never forward exceptions from the tokenizer/native library with user text or paths.
        port.postMessage({ id: job.id })
      }
    })
  })
}

void run()
