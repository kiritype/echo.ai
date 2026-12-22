import type { LabDefinition } from '../types.ts'

export const illustrations = {
  id: 'illustrations',
  name: '장면 일러스트',
  category: '이미지',
  description: '이 PC의 ComfyUI로 답변에 그림을 더합니다. 사용할 채팅방에서 장면 일러스트를 따로 켜세요.',
  defaultEnabled: false,
  scope: 'global',
} as const satisfies LabDefinition
