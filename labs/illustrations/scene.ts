import type { IllustrationConfig } from './config.ts'

// "signal" asks only whether to draw. "excerpt" needs no extra writer tokens.
export type SceneMode = IllustrationConfig['mode'] | 'signal' | 'excerpt'
type Mode = SceneMode
export function sceneInstruction(mode: Mode) {
  if (mode === 'manual' || mode === 'excerpt') return ''
  if (mode === 'signal') return '그릴 만한 장면 전환·행동에만 끝에 [[DRAW]]를 붙이세요.'
  const when = mode === 'ai' ? '장면 전환·주요 행동이 있을 때만' : '항상'
  return when + ' 답변 끝에 [[ECHO_SCENE: 영어 시각 태그]] 한 줄. 배경·인물·행동·빛만 60단어 이내.'
}

// Buffer only a potential control suffix. The rest of the answer still
// streams normally even when the provider splits a delimiter across chunks.
export function sceneStream(mode: Mode, emit: (delta: string) => void) {
  let pending = ''
  const marker = mode === 'signal' ? '[[DRAW]]' : '[[ECHO_SCENE:'
  const passthrough = mode === 'manual' || mode === 'excerpt'
  return {
    delta(chunk: string) {
      if (passthrough) return emit(chunk)
      pending += chunk
      const at = pending.indexOf(marker)
      let end = at < 0 ? pending.length : at
      if (at < 0)
        for (let n = Math.min(pending.length, marker.length - 1); n > 0; n--) {
          if (pending.endsWith(marker.slice(0, n))) {
            end -= n
            break
          }
        }
      if (end) emit(pending.slice(0, end))
      pending = pending.slice(end)
    },
    finish(text: string): { answer: string; scene?: string; draw?: boolean } {
      if (passthrough) return { answer: text }
      const match =
        mode === 'signal'
          ? /\[\[DRAW\]\]\s*$/.exec(text)
          : /\[\[ECHO_SCENE:\s*([^\[\]\r\n]{1,1000})\]\]\s*$/.exec(text)
      const answer = match && text.slice(0, match.index).trimEnd()
      const scene = match?.[1]?.trim()
      if (!answer || (mode !== 'signal' && !scene)) {
        if (pending) emit(pending)
        return { answer: text }
      }
      const extra = pending.lastIndexOf(marker)
      if (extra > 0) emit(pending.slice(0, extra))
      return mode === 'signal' ? { answer, draw: true } : { answer, scene }
    },
  }
}
