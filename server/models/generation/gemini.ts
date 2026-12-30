import type { TokenUsage } from '../../../shared/chat/tokenReceipt.ts'
import { roomCacheMode } from '../../../shared/models/promptCache.ts'
import { supportsEffort } from '../../../shared/models/reasoning.ts'
import { ProviderError, generationError, type ServerError } from '../providerErrors.ts'
import type { GroundingMetadata } from '../searchChat.ts'
import { interactionsRequest, InteractionsStream, InteractionsError } from '../vertexInteractions.ts'
import {
  checkFlex,
  count,
  packetReader,
  receiveTier,
  updateInput,
  updateOutput,
  type GenerationInput,
  type GenerationProtocol,
} from './protocol.ts'

export const studioModelId = /^[\w-][\w.-]*$/

type TextPart = { text?: string; thought?: boolean }
type Packet = {
  service_tier?: unknown
  error?: ServerError
  type?: string
  candidates?: {
    content?: { parts?: TextPart[] }
    finishReason?: string
    groundingMetadata?: GroundingMetadata
  }[]
  usageMetadata?: {
    serviceTier?: unknown
    promptTokenCount?: number
    cachedContentTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
    totalTokenCount?: number
    toolUsePromptTokenCount?: number
  }
  promptFeedback?: { blockReason?: string }
}

function recordUsage(counts: TokenUsage, packet: Packet) {
  const meta = packet.usageMetadata
  if (!meta) return
  updateInput(counts, meta.promptTokenCount, meta.cachedContentTokenCount)
  const visible = meta.candidatesTokenCount
  const reasoning = meta.thoughtsTokenCount
  const tool = meta.toolUsePromptTokenCount ?? 0
  if (count(visible) && count(reasoning)) {
    updateOutput(counts, visible + reasoning, reasoning)
  } else if (count(meta.totalTokenCount) && count(counts.input) && count(tool)) {
    const generated = meta.totalTokenCount - counts.input - tool
    if (generated >= (visible ?? reasoning ?? 0)) updateOutput(counts, generated, reasoning)
  } else if (count(visible) || count(reasoning)) {
    delete counts.output
    delete counts.reasoning
    delete counts.visible
    if (count(reasoning)) counts.reasoning = reasoning
  }
  if (count(visible)) counts.visible = visible
}

function emptyError(reachedLimit: boolean) {
  if (reachedLimit)
    return new ProviderError(
      'Gemini가 답변을 쓰기 전에 출력 한도에 도달했습니다. 총 출력 한도를 늘리거나 추론 수준을 낮춰 보세요.',
    )
}

// AI Studio and Vertex share generateContent, but differ in model IDs,
// grounding tool spelling, and the location of the reported service tier.
export function gemini({
  config,
  model,
  system,
  messages,
  schema,
  cache,
  tier,
  search,
}: GenerationInput): GenerationProtocol {
  const { provider, temperature, maxTokens, reasoningEffort } = config
  const effort = supportsEffort(config, reasoningEffort, config.info) ? reasoningEffort : undefined
  const mode = !schema && roomCacheMode(config, cache?.preference)
  const raw =
    provider === 'vertex'
      ? model.replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '')
      : model.replace(/^models\//, '')
  if (provider === 'vertex' && !/^[\w-][\w.@-]*$/.test(raw))
    throw new ProviderError('Vertex AI의 Gemini 모델 ID를 확인하세요.')
  if (provider === 'google' && !studioModelId.test(raw))
    throw new ProviderError('Google AI Studio의 모델 목록에서 Gemini 모델 ID를 확인하세요.')
  const name = encodeURIComponent(raw)
  return {
    path: `/models/${name}:streamGenerateContent?alt=sse`,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      ...(mode === 'no-write' && { cacheControl: { mode: 'OFF' } }),
      contents: messages.map(({ role, content }) => ({
        role: role === 'assistant' ? 'model' : 'user',
        parts: [{ text: content }],
      })),
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        ...(effort ? { thinkingConfig: { thinkingLevel: effort.toUpperCase() } } : {}),
        ...(schema ? { responseMimeType: 'application/json', responseJsonSchema: schema } : {}),
      },
      ...(search && { tools: [provider === 'vertex' ? { googleSearch: {} } : { google_search: {} }] }),
      ...(tier?.requested === 'flex' && { service_tier: 'flex' }),
    },
    onHeaders(headers) {
      if (provider === 'google' && tier) receiveTier(tier, headers.get('x-gemini-service-tier'))
    },
    consume: packetReader<Packet>((packet) => {
      const candidate = packet.candidates?.[0]
      search?.observe(candidate?.groundingMetadata)
      receiveTier(tier, provider === 'google' ? packet.usageMetadata?.serviceTier : packet.service_tier)
      checkFlex(tier, packet.error?.code)
      if (packet.error || packet.type === 'error') throw generationError()
      if (packet.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY')
        throw new ProviderError('Google에서 이 요청에 대한 응답을 제한했습니다.')
      return {
        text: candidate?.content?.parts
          ?.filter((p) => !p.thought)
          .map((p) => p.text)
          .join(''),
        done: !!candidate?.finishReason,
        finish: candidate?.finishReason,
      }
    }, recordUsage),
    emptyError,
  }
}

// The Interactions stream must end with interaction.completed, even when
// the transport itself reports success or sends an SSE [DONE] marker.
export function vertexInteractions({ config, system, messages, cache }: GenerationInput): GenerationProtocol {
  const decoder = new InteractionsStream()
  return {
    ...interactionsRequest(config, system, messages, cache?.prefixLength ?? 0),
    explicitCompletion: true,
    consume(packet, stream) {
      let part
      try {
        part = decoder.consume(packet)
      } catch (error) {
        if (error instanceof InteractionsError && error.usage) stream.report(error.usage)
        throw generationError()
      }
      if (part.usage) Object.assign(stream.counts, part.usage)
      return { text: part.text, done: part.done, finish: part.limit ? 'MAX_TOKENS' : undefined }
    },
    emptyError,
  }
}
