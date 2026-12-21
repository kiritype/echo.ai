// 배포 기본값. 저장된 모델별 한도와 채팅방 설정이 우선한다.
// 기억 모델을 공유하면 전역 대화 모델의 출력 한도를 사용한다.
export const chatDefaults = { input: 100_000, output: 8000, temperature: 0.8 }
export const memoryDefaults = { input: 8192, output: 1536, temperature: 0.2, separate: false, interval: 1 }

// 최근 대화 원문 / 이전 청크 전문 / 더 오래된 검색 결과 상한(턴) / 검색 감도(%)
export const recallPresets = [
  { label: '간결하게', historyTurns: 4, chunkTurns: 4, limit: 6, sensitivity: 25 },
  { label: '기본', historyTurns: 6, chunkTurns: 6, limit: 8, sensitivity: 50 },
  { label: '넉넉하게', historyTurns: 10, chunkTurns: 10, limit: 12, sensitivity: 75 },
]
const standard = recallPresets[1]
export const defaultHistoryTurns = standard.historyTurns
export const defaultChunkTurns = standard.chunkTurns
export const defaultSensitivity = standard.sensitivity
export const defaultRecall = { enabled: true, limit: standard.limit, budget: 4096 }
export const maxRecallTurns = Math.max(...recallPresets.map((preset) => preset.limit))
export const maxOnceTurns = 10

// 프리셋을 바꿔도 유지하는 새 방의 초기값
export const defaultSearchMode = 'hybrid'
export const defaultFactLimit = 20
export const defaultSummaryLength = 300 // 턴당 글자 수
export const defaultLoreBudget = 4000 // 작품에 지정한 값이 없을 때의 글자 수
export const readingDefaults = { fontSize: 15, lineHeight: 1.95, dialogue: true }
