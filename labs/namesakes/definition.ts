import type { LabDefinition } from '../types.ts'

export const namesakes = {
  id: 'namesakes',
  name: '동명이인 구분',
  category: '캐릭터',
  description:
    '같은 작품이나 방에 동명이인이 있다면 켜세요. 이름 옆에 코드를 붙여 대화와 기억에서 인물을 구별합니다. 끄면 동명이인의 관계 기록은 모델에 보내지 않습니다.',
  defaultEnabled: false,
  scope: 'global',
} as const satisfies LabDefinition
