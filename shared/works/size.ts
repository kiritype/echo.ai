const MiB = 1024 * 1024
export const workBodyLimit = 32 * MiB
const fileLimits = { 캐릭터: 6 * MiB, 로어북: 12 * MiB }

function checkSize(label: string, bytes: number, limit: number) {
  if (bytes <= limit) return
  const excess = (bytes - limit).toLocaleString('ko-KR')
  throw new Error(`${label} 한도 ${limit / MiB}MiB를 ${excess}바이트 초과했습니다.`)
}

export function checkImportSize(kind: keyof typeof fileLimits, bytes: number) {
  checkSize(kind + ' 파일', bytes, fileLimits[kind])
}

export function checkWorkSize(body: unknown) {
  checkSize('작품 전체 저장', new Blob([JSON.stringify(body)]).size, workBodyLimit)
}
