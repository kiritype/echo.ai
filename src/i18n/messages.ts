import type { MessageKey } from '../../shared/i18n.ts'
import ko from '../../shared/i18n/ko.json' with { type: 'json' }

type Format = (key: MessageKey, ...args: string[]) => string

// Only these messages can arrive as rendered text in API responses, validators,
// archived job history or export reports. UI components use IDs directly.
const legacyKeys: MessageKey[] = [
  ...(Object.keys(ko) as MessageKey[]).filter((key) => key.startsWith('error.')),
  'chat.castChanged',
  'chat.conversationChanged',
  'chat.exportExternalImagesDisabled',
  'chat.exportHttpsImagesOnly',
  'chat.exportImageMissing',
  'chat.exportSavedImagesOnly',
  'chat.externalImagesDisabled',
  'chat.imageLoadFailed',
  'chat.invalidPromptVariable',
  'chat.noLinkedImage',
  'chat.pinsExceedLimit',
  'chat.previousExchangeUnavailable',
  'chat.unavailable',
  'chat.unsupportedPromptCondition',
  'common.chat',
  'common.chooseLocalImage',
  'common.concurrentChange',
  'common.connectionDeleted',
  'common.invalidPassword',
  'common.invalidServerResponse',
  'common.invalidUuid',
  'common.invalidVertexProject',
  'common.memory',
  'common.memoryAndRelationships',
  'common.missingCompatibleEndpoint',
  'common.missingNameOrTitle',
  'common.requestFailed',
  'common.tryAgainHint',
  'gallery.duplicateKey',
  'gallery.fileNameLength',
  'gallery.invalidNameCharacters',
  'gallery.invalidPathName',
  'gallery.loadFailed',
  'gallery.pathConflictPrefix',
  'gallery.pathLength',
  'gallery.unknownKey',
  'library.aliasLimit',
  'library.characterFile',
  'library.characterOnlyHint',
  'library.checkSource',
  'library.circularLoreDependency',
  'library.duplicateLoreDependency',
  'library.duplicateSource',
  'library.expressionsSuppressed',
  'library.incompleteLoreOrder',
  'library.inconsistentVariable',
  'library.invalidLoreSegment',
  'library.invalidVariableDefault',
  'library.invalidVariableOptions',
  'library.invalidVariableValue',
  'library.lorebookFile',
  'library.missingLoreDependency',
  'library.nameLength',
  'library.personaNameConflict',
  'library.personaTriggerConflict',
  'library.selfPlaceholderHint',
  'library.speakerPatternHint',
  'library.storySaveScope',
  'library.triggerConflictPrefix',
  'library.unsupportedLoreCondition',
  'library.variableLimit',
  'library.viewpointConflict',
  'setup.step.model',
  'usage.invalidCurrency',
  'usage.invalidExchangeRate',
  'usage.invalidSurcharge',
  'widgets.callsOnly',
  'widgets.componentTooLong',
  'widgets.duplicateColumn',
  'widgets.duplicateComponentName',
  'widgets.duplicateTupleField',
  'widgets.invalidFieldSuffix',
  'widgets.invalidPropName',
  'widgets.invalidPropType',
  'widgets.invalidTuple',
  'widgets.nestedPropUnreadable',
  'widgets.oneComponentOnly',
  'widgets.propSizeExceeded',
  'widgets.registeredCallHint',
  'widgets.tupleOrderPrefix',
  'widgets.unsupportedJsx',
]
const legacyCodes = new Map(legacyKeys.map((key) => [ko[key], key]))
const nested = new Set<MessageKey>([
  'error.job.memoryFailed',
  'error.memory.outputLimit',
  'error.response.expiredLauncher',
  'error.response.routerDetail',
  'error.response.routerStatus',
  'error.provider.googleResponse',
  'error.provider.response',
])

const formats = legacyKeys
  .filter((key) => ko[key].includes('{0}') && !ko[key].startsWith('{0} '))
  .map((key) => ({ key, parts: ko[key].split(/\{\d+\}/) }))

export function formatLegacyMessage(source: string, format: Format, depth = 0): string {
  if (depth > 4 || source.length > 8192) return source
  const code = legacyCodes.get(source)
  if (code) return format(code)
  const inner = (value: string) => formatLegacyMessage(value, format, depth + 1)
  for (const prefix of ['library.triggerConflictPrefix', 'gallery.pathConflictPrefix'] as const) {
    if (source.startsWith(ko[prefix])) return format(prefix) + source.slice(ko[prefix].length)
  }
  for (const { key, parts } of formats) {
    if (!source.startsWith(parts[0]) || !source.endsWith(parts.at(-1)!)) continue
    let offset = parts[0].length
    const values: string[] = []
    for (let i = 1; i < parts.length; i++) {
      const end = i === parts.length - 1 ? source.length - parts[i].length : source.indexOf(parts[i], offset)
      if (end <= offset) break
      values.push(source.slice(offset, end))
      offset = end + parts[i].length
    }
    if (values.length !== parts.length - 1) continue
    if (key === 'error.response.retrySeconds' && !/^\d+$/.test(values[0])) continue
    if (nested.has(key)) values.push(inner(values.pop()!))
    if (key === 'error.provider.rateLimited') values[0] = inner(values[0])
    return format(key, ...values)
  }
  // Only fields and roles defined by the application are localizable.
  const space = source.match(/^(대화|기억) 입력 공간이 부족합니다\. 총 출력 한도를 낮춰 주세요\.$/)
  if (space) return format('common.insufficientInputSpace', inner(space[1]))
  const limit = source.match(
    /^(대화|기억|기억·관계)( 모델의 총 출력 한도를 )([\d,]+)토큰 이하로 낮춰 주세요\.$/,
  )
  if (limit) return format('common.outputLimitExceeded', inner(limit[1]), limit[3])
  const size = source.match(
    /^(작품 전체 저장|캐릭터 파일|로어북 파일|파일) 한도 ([\d,.]+)MiB를 ([\d,]+)바이트 초과했습니다\.$/,
  )
  if (size) return format('common.sizeLimitExceeded', inner(size[1]), size[2], size[3])
  const empty = source.match(
    /^(OpenRouter[^.]+\.) (?:(출력 [\d,]+토큰 중 [\d,]+토큰을 추론에 썼습니다\.|추론만 수신했습니다\.) )?(모델 배정에서 기억에 쓰는 모델의 총 출력 한도를|채팅방 설정 → (?:입)?출력에서 (?:기억 )?총 출력 한도를) 늘려 보세요\./,
  )
  if (empty)
    return empty[2]
      ? format('error.provider.increaseAndLowerReasoning', inner(empty[1]), inner(empty[2]), inner(empty[3]))
      : format('error.provider.increaseOutput', inner(empty[1]), inner(empty[3]))
  const detail = source.match(
    /^(OpenRouter[^.]+\.) OpenRouter 로그에서 종료 사유와 요청 제한 여부를 확인하세요\.$/,
  )
  if (detail) return format('error.provider.checkRouterLog', inner(detail[1]))
  const field = source.match(/^([\w.]+) (.+)$/)
  if (field && !source.startsWith('OpenRouter ')) {
    const detail = legacyCodes.get(field[2])
    if (detail) return field[1] + ' ' + format(detail)
  }
  return source
}
