import { createWriteStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
  modelDirectory,
  modelFiles,
  modelRevision,
  readModelFile,
} from '../server/embeddings/embeddingModel.ts'

// Only this build-time command may download a model. The app never calls it.
const source = process.argv[2]
const target = resolve(import.meta.dirname, '..', modelDirectory)
mkdirSync(target, { recursive: true })
async function* blocks(file: (typeof modelFiles)[number]) {
  if (source) {
    // An explicit mirror is local only, even if a file is missing or corrupt.
    yield readModelFile(source, file)
    return
  }
  const name = (file.name.endsWith('.onnx') ? 'onnx/' : '') + file.name
  const url = `https://huggingface.co/Xenova/multilingual-e5-small/resolve/${modelRevision}/${name}`
  const response = await fetch(url, { signal: AbortSignal.timeout(240000) })
  if (!response.ok || !response.body) throw new Error(file.name + ' 다운로드 실패 · ' + response.status)
  const reader = response.body.getReader()
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > file.size) throw new Error(file.name + ' 크기 초과')
      yield value
    }
  } finally {
    await reader.cancel()
  }
}

for (const file of modelFiles) {
  const path = join(target, file.name)
  if (existsSync(path)) readModelFile(target, file)
  else {
    const stage = mkdtempSync(join(target, '.prepare-'))
    const temp = join(stage, file.name)
    try {
      await pipeline(blocks(file), createWriteStream(temp, { flags: 'wx' }))
      readModelFile(stage, file)
      renameSync(temp, path)
    } finally {
      rmSync(temp, { force: true })
      rmdirSync(stage)
    }
  }
  console.log('SHA-256 확인 · ' + file.name)
}
