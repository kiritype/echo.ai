import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// This manifest is shared by the development setup, release builder and offline worker.
export const modelDirectory = 'models/multilingual-e5-small'
export const modelRevision = '761b726dd34fb83930e26aab4e9ac3899aa1fa78'
export const modelFiles = [
  {
    name: 'model_int8.onnx',
    size: 118054593,
    sha256: '4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c',
  },
  {
    name: 'tokenizer.json',
    size: 17082730,
    sha256: '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
  },
  {
    name: 'tokenizer_config.json',
    size: 443,
    sha256: 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
  },
] as const

export function readModelFile(directory: string, file: (typeof modelFiles)[number]) {
  const path = join(directory, file.name)
  const stat = lstatSync(path)
  const failure = '로컬 기억 모델 파일 검증 실패 · ' + file.name
  if (!stat.isFile() || stat.size !== file.size) throw new Error(failure)
  const bytes = readFileSync(path)
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(failure)
  return bytes
}
