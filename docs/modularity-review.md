# Echo AI 모듈 구조와 확장성 검토

2026-12-30 · 0.1.8 개발 중인 앱 작업 트리 · 정적 분석과 코드 검토

**0.1.8의 리팩토링 일곱 건을 로컬에 구현했다.** 저장소와 인물 등록 사이의 실행 의존 순환 한 곳을 없앴다. 이후 동명이인 검색과 인물 이력 연결을 분리해 타입까지 포함한 순환을 세 곳에서 한 곳으로 줄였다. 답변 확정, 방 설정 검증, 모델 요청과 채팅 편집은 아래 모듈에서 관리한다. 방 데이터 형식과 외부 API, 사용자 조작은 유지했다. 이슈는 릴리스 검증을 위해 열어 두었다.

## 무엇이 달라졌나

| 이슈 | 변경한 경계 | 확인한 동작 |
| --- | --- | --- |
| [#211](https://github.com/kiritype/echo.ai/issues/211) 인물 등록 | [SaveConflict](../server/storage/saveConflict.ts)를 독립시켰다. [저장소](../server/storage/store.ts)는 기존 경로에서 같은 클래스를 다시 내보낸다. [인물 등록](../server/works/promotePerson.ts)은 저장소를 타입으로만 가져온다. | [자동 등록](../tests/discoveredPeople.test.ts), [수동 승격](../tests/promotePerson.test.ts), [충돌 처리](../tests/answerStorage.test.ts)와 관계 연결이 유지된다. |
| [#212](https://github.com/kiritype/echo.ai/issues/212) 답변 확정 | [요청 준비](../server/app.ts)에서 만든 계획을 [응답 처리](../server/chat/generation.ts)가 [답변 확정](../server/chat/finalizeAnswer.ts)에 전달한다. 전송과 재생성이 [작업 실행기](../server/chat/jobs.ts)의 같은 트랜잭션을 사용한다. | [통합 테스트](../tests/api.test.ts)에서 영수증 저장을 실패시키면 이전 후보 선택·새 문답·변수 변경·저장 완료 표시가 함께 취소된다. 청구된 실패 사용량은 한 번 남는다. 자동 기억 갱신만 실패하면 답변과 변수는 유지된다. |
| [#213](https://github.com/kiritype/echo.ai/issues/213) 방 설정 | [설정 변경](../server/chat/roomPreferences.ts)에서 [입력 형식](../server/storage/schema.ts), 생략·초기화, 인물·로어 참조 및 모델별 설정을 확인한다. API 경로는 작업 중 여부와 변경 시각을 확인하고 저장한다. | 생략한 값과 명시적으로 비운 값을 구분한다. 원본에서 사라진 대상을 가리키는 기존 링크를 유지하면서 같은 대상으로의 새 연결은 거부한다. [모델](../tests/roomModels.test.ts), [동시 편집](../tests/editProtection.test.ts), [휴대폰](../tests/remote.test.ts)을 확인했다. |
| [#214](https://github.com/kiritype/echo.ai/issues/214) 제공자 처리 | [공통 전송](../server/models/providers.ts)이 연결에 맞는 [요청·응답 처리 방식](../server/models/generation/protocol.ts)을 선택한다. [제공자 오류](../server/models/providerErrors.ts)와 형식마다 달라지는 요청·응답 해석을 분리했다. | 로컬에서 기존 구현과 요청 경로·본문 308개 조합, 응답 166개 사례를 대조했다. [제공자](../tests/providers.test.ts)·[토큰 사용량](../tests/providerUsage.test.ts)과 검색·Flex·캐시를 모의 응답으로 확인했다. |
| [#215](https://github.com/kiritype/echo.ai/issues/215) 채팅 상태 | [채팅 화면](../src/chat/Chat.tsx)은 탭과 화면 상태를 조합한다. [전송·재생성](../src/chat/useChatSubmission.tsx), [방 편집](../src/chat/useRoomEdits.ts), [인물](../src/chat/session/useCastEditor.tsx), [기억](../src/chat/memory/useRoomMemory.ts)을 분리했다. | 임시 방에서 PC·모바일 전송, 재생성 지침, 후보 선택 후 다음 턴, 취소 시 초안 복구, 인물 전환, 기억 저장·취소와 방 전환을 확인했다. |
| [#216](https://github.com/kiritype/echo.ai/issues/216) 동명이인 구분 | [공용 타입](../shared/characters/namesakeMemory.ts)에 검색 대상, 판별에 쓰는 점수와 기록 필드, 턴별 기록 귀속 정보를 둔다. [검색](../labs/namesakes/recall.ts)과 [기록](../labs/namesakes/recording.ts)은 서버 모듈을 가져오지 않는다. | [검색](../tests/recallPeople.test.ts)·[기억 귀속](../tests/factLifecycle.test.ts) 등 관련 테스트 67건이 전후 모두 통과했다. 기존 서버의 타입 내보내기를 유지했고 검색·기록 관련 네 파일의 변환된 JavaScript가 일치했다. |
| [#217](https://github.com/kiritype/echo.ai/issues/217) 관계 이력 | [자동 등록](../server/works/discoveredPeople.ts)과 [수동 등록](../server/works/promotePerson.ts)에서 [이력 연결과 해제](../server/storage/personHistory.ts)를 직접 호출한다. 기존 호출자가 트랜잭션을 관리한다. | 기존 함수 본문과 일치한다. [인물 등록](../tests/promotePerson.test.ts)·[답변 기억](../tests/answerMemory.test.ts) 등 관련 테스트 37건이 전후 모두 통과했다. |

### 확장할 때 지킬 저장 순서

1. 원래 방은 충돌 검사에 사용한다. 후보를 반영했거나 재생성을 위해 되감은 상태는 요청 구성에만 쓴다.
2. 전송 시에는 이전 후보와 새 문답을, 재생성 시에는 해당 버전을 저장한다. 같은 트랜잭션에서 선택된 버전에 변수 결과와 영수증을 연결하고 작업이 저장됐다고 기록한다.
3. 확정 후 검색 출처를 반영하고 필요하면 기억 갱신을 별도로 실행한다. 앞으로 턴에 종속되는 상태를 추가할 때는 확정과 함께 [재생성·분기·삭제 복원](../tests/sessionVariableStore.test.ts)도 확인한다.

### 모델 제공자별 수정 위치

| 연결 | 요청 본문과 응답 형식 |
| --- | --- |
| Google AI Studio·Vertex AI | [Gemini](../server/models/generation/gemini.ts). Vertex AI의 캐시 최적화는 [Interactions](../server/models/vertexInteractions.ts)의 별도 완료 조건을 지킨다. |
| Anthropic 직결 | [Messages](../server/models/generation/anthropic.ts). 캐시 생성·읽기와 일반 입력을 합치며 초기 출력량과 최종 보고를 구분한다. |
| OpenAI·OpenRouter·LM Studio·Strata·사용자 지정 | [Chat Completions](../server/models/generation/chatCompletions.ts). OpenRouter를 거치는 Gemini와 Claude도 이 경로다. 검색·추론·사용량의 연결별 차이를 유지한다. |

새 연결을 추가하면 공통 전송의 `protocols`에서 형식을 지정한다. 연결 주소·인증·취소·시간 제한은 공통 전송에서, 응답 조각·종료 사유·토큰 수는 각 형식에서 다룬다. 모델 목록 조회와 가격 카탈로그는 별도 수명 주기를 유지한다.

## 세션 변수에서 확인한 확장 지점

[실험실 등록부](../labs/registry.ts)가 기본값·허용 키·방별 상속을 맡고 [설정 화면](../src/settings/labs/LabsPanel.tsx)이 목록을 읽는다. 새 스위치를 추가하는 비용은 작다. 실제로 무엇을 전송하고 어느 시점의 값을 보여 줄지는 각 기능에서 결정한다. [등록 지침](labs.md)과 [세션 변수 동작](session-variables.md)을 함께 보면 다음 기능의 수정 범위를 예측할 수 있다.

| 새 요구 | 재사용할 경계 | 확인할 동작 |
| --- | --- | --- |
| 현재값 표시 또는 입력 양식 추가 | [공유 규칙](../shared/chat/sessionVariables.ts)과 [방 편집기](../src/chat/session/variables/VariableEditor.tsx). [방 페이지](../shared/chat/transcriptPage.ts)는 메시지 ID로 결과를 합친다. | 과거 답변은 당시 표시문을 쓴다. 이름을 바꾸거나 페이지를 다시 읽어도 숫자가 바뀌지 않는다. 세 언어와 좁은 화면에서 [표시 테스트](../tests/sessionVariableUi.test.ts)를 확인한다. |
| 변수 조건으로 로어를 추가·제한 | [요청 준비](../server/chat/context.ts)에서 같은 시작값을 만들고 [로어 선정](../shared/works/lore.ts)과 [입력 예산](../server/memory/memory.ts)에 전달한다. | 조건을 통과한 뒤에도 그룹·의존성·예산이 적용된다. 미리보기와 실제 요청이 같고, 현재 답변의 변화는 다음 요청부터 반영된다. [문맥 테스트](../tests/sessionVariableContext.test.ts)에서 확인한다. |
| 인벤토리와 같이 턴마다 바뀌는 상태 추가 | [사건 검증](../server/chat/variableEvents.ts)은 모델 제안을 해석하고, [변수 저장](../server/storage/sessionVariables.ts)은 실제 전송 입력·버전별 결과·수동 변경을 구분한다. [답변 조회](../server/storage/answerVersions.ts)에서 해당 버전의 결과를 읽는다. | 같은 턴을 3개에서 시작해 성공 시 2개, 거절 시 3개가 번갈아 나온다. 이전 수동 보정, 일시 정지 중 재생성, 과거 후보 분기와 마지막 문답 삭제까지 점검한다. |
| 지원 모델에만 기능 노출 | [모델 목록](../shared/models/labModels.ts)·[카탈로그 검증](../server/models/referenceSchema.ts)·[로컬 사용 근거](../server/storage/labEvidence.ts)를 구분한다. | 모델 이름이 같아도 연결 경로가 다르면 근거가 섞이지 않는다. [로컬 근거](../tests/labEvidence.test.ts)·[카탈로그](../tests/modelReference.test.ts)에서 확인한다. |

특히 **대체 후보에서 분기**할 때는 [분기 경로](../server/app.ts)가 앞부분을 복사한 뒤 답변을 추가하고 `copyVariableAlternative`를 따로 호출한다. 향후 상태가 하나 더 생기면 이 단계에서 누락될 수 있다. 일반 분기와 후보 분기가 같은 저장 진입점을 사용하고, 앞부분과 마지막 답변의 원본 ID를 명확히 구분하게 하는 것이 다음 개선이다. 첫 답변의 ID를 첫 버전 ID로 쓰는 기존 규칙은 유지한다.

## 의존 관계의 실제 범위

앱 핵심은 `src`·`server`·`shared`·`labs`로 잡았다. TypeScript 파일 사이에서 같은 출발지와 도착지는 한 번만 센다. **값**은 타입 전용으로 표시되지 않은 가져오기·다시 내보내기를 뜻한다. 각 파일을 불러오는 횟수나 실제 실행 경로는 이 수치에서 알 수 없다.

<!-- metrics start -->
| 영역 | TS·TSX 파일 | 폴더 간 의존 수와 그중 값 의존 수 |
| --- | ---: | --- |
| 브라우저 `src` | 211 | shared 417 중 276 · labs 12 중 12 |
| 서버 `server` | 85 | shared 255 중 187 · labs 8 중 8 |
| 공용 `shared` | 62 | labs 4 중 3 |
| 실험실 `labs` | 9 | shared 6 중 3 · server 0 |

앱 핵심은 353개에서 367개 파일로 늘었다. 내부 의존은 1,751개에서 1,827개로, 값 의존은 1,420개에서 1,464개로 늘었다. 서버 9개, 브라우저 4개, 공용 1개 모듈을 분리하며 파일 사이에 연결이 추가됐다. 브라우저와 서버 사이의 직접 의존은 양방향 모두 0개다. 실험실에서 서버로 향하던 직접 참조는 타입을 포함해 2개에서 0개로 줄었다.

| 파일 | 변경 전 줄 수 | 변경 후 줄 수 | 직접 가져오는 앱 파일 수 변화 |
| --- | ---: | ---: | ---: |
| [Chat.tsx](../src/chat/Chat.tsx) | 1,067 | 731 | 44 → 39 |
| [providers.ts](../server/models/providers.ts) | 988 | 540 | 11 → 13 |
| [app.ts](../server/app.ts) | 951 | 815 | 43 → 35 |
| [store.ts](../server/storage/store.ts) | 1,267 | 1,271 | 32 → 33 |

위 표의 직접 가져오기는 값 의존만 센다. 테스트 142개 파일, 스크립트 6개, Windows 3개, 매뉴얼 1개를 더한 전체 519개 파일에서는 2,484개 연결 중 2,028개가 값 의존이다. [공용 타입](../shared/types.ts)을 직접 가져오는 앱 파일은 값 78개와 타입 전용 137개이고 [번역 진입점](../src/i18n/index.ts)의 값 의존은 173개다.
<!-- metrics end -->

**실행 코드만 보면 순환은 0곳이다.** 타입을 포함한 순환은 세 곳에서 한 곳으로 줄었다.

- #216에서 실험실과 [서버 인물 검색](../server/memory/recallPeople.ts)의 순환을 해소했다. [기억 기록](../server/memory/facts.ts)으로 향하는 별도 타입 참조도 정리했다.
- #217에서 저장소·자동 등록·수동 등록·[인물 목록](../server/works/people.ts)의 순환을 해소했다.
- 공용 타입·모델·로어·영수증 17개 파일의 순환은 [#218](https://github.com/kiritype/echo.ai/issues/218)에 기록했다. 마일스톤은 미지정이며 이번 작업에서 해당 코드는 변경하지 않았다.

## 다음 변경까지 유지할 경계

- **화면**에서 방 전환 뒤에도 유지해야 하는 초안은 [작업 저장소](../src/app/jobs.tsx)에서 방별로 관리한다. 현재 시도와 확인창은 전송 훅이 관리한다. [후보 조회와 표시](../src/chat/messages/AnswerVersions.tsx)는 확정 전까지 저장된 방의 편집 기준을 바꾸지 않는다. [작품 편집](../src/editor/lore/LoreEditor.tsx)·[보관함](../src/vault)·[라이브러리](../src/library)에서 인물을 다룰 때도 원본과 방 사본의 저장 대상은 구분한다.
- **모델과 기억**에서는 위 형식별 모듈, [기억 추출](../server/memory/extraction.ts)과 [임베딩 작업자](../server/embeddings/embeddings.ts)의 수명과 실패 처리를 각각 유지한다. [영수증 표시](../src/chat/context/TokenReceipts.tsx)를 바꿀 때는 청구·적중률 계산을 공용 코드와 대조한다.
- **위젯과 애드온**에서는 현재 별도 애드온 로더가 없다. [입력 구문 분석](../shared/widgets/widgetParser.ts), [제한된 표시](../src/widgets/component.ts), [사전 준비](../scripts/prepare-widgets.ts), [프레임 통신](../src/widgets/ReactWidget.tsx)이 나뉜다. 여러 작품에서 쓰는 상태창은 표시용 필드와 양식만 넘기는 방식부터 검토한다. 실험실 등록부에 사용자 스크립트 실행이나 DB 쓰기 권한을 더할 이유는 없다. [위젯 런타임](../tests/widgetRuntime.test.ts)과 [본문 이미지](../tests/replyImages.test.ts)의 표시 제한을 함께 확인한다.
- **접속과 저장**에서는 [잠금·해제](../server/security/security.ts)와 [페어링 경로](../server/security/remote.ts)의 별도 허용 목록을 유지한다. 새 설정을 저장할 때 기존 방 설정 요청으로 충분한지 먼저 확인한다. 전용 경로가 필요하면 PC와 휴대폰에서 허용할 동작과 개정 확인을 각각 검증한다. 파일 분할이 이 정책을 바꾸지 않아야 한다.
- **빌드와 배포**에서는 [Windows 실행기](../packaging/windows/Launcher.cs)와 [Node 진입점](../packaging/windows/entry.ts)이 표준 입출력으로 주고받는 명령, [빌드](../packaging/windows/build.mjs)의 별도 임베딩 작업자와 [실행 검사](../packaging/windows/smoke.mjs)를 함께 본다. [카탈로그 검사](../scripts/check-model-catalog.ts)와 앱이 같은 검증 규칙을 쓰는 구조를 유지한다. [오프라인 매뉴얼](../manual/build.mjs)에 장을 추가하면 메뉴와 페이지를 함께 확인한다. [CI](../.github/workflows/ci.yml)의 Linux 검사와 Windows 패키지 검사, [Git 정책](../scripts/git-policy.mjs)의 역할을 분리해 둔다.
- **테스트**에서는 [API 통합 테스트](../tests/api.test.ts)에 모의 모델과 HTTP 흐름이 모여 있다. 다음에 영역별로 옮길 때 준비 함수와 모의 응답 대기열을 테스트별로 새로 만들고, 검증은 경로에 맞게 나눈다. 버전 복원은 임시 DB, 초안·표시문은 화면, 취소와 충돌은 HTTP 경계가 맞다. CI에는 우선 새 값 순환과 브라우저·서버 직접 참조 증가만 검사하는 방안을 권한다. 줄 수 제한은 두지 않는다.

## 측정 범위와 재현

앱 저장소의 추적 파일과 무시되지 않은 새 파일 중 디스크에 있는 일반 파일을 기준으로 삼았다. 별도 작업 트리·개인 자료·의존 패키지·빌드 산출물은 제외했다. TS·TSX 외에도 CSS 59개, JS·MJS 9개, C# 3개와 설정·정적 자산·문서·워크플로의 경계를 검토했다. 전체 테스트 파일은 `*.test.ts` 139개다. `npm test`로 947건 중 946건이 통과했고 Windows 외 환경용 1건을 건너뛰었다.

`npm run build`도 통과했다. Vite가 알린 기본 화면 스크립트는 압축 전 약 2.02MB, gzip 기준 약 582KB다. PDF 처리와 글꼴처럼 별도로 빌드된 파일도 있다. 실제 첫 화면의 지연은 측정하지 않았다. 초기 로딩을 개선할 때는 처음부터 필요한 모듈과 사용자가 도구를 열어야 필요한 모듈을 구분하고, 변경 전후 같은 기기에서 첫 대화가 가능해지는 시점과 요청량을 비교한다.

저장소 루트에서 `node scripts/check-modularity.mjs --check server/app.ts src/chat/Chat.tsx server/models/providers.ts server/storage/store.ts`를 실행하면 위 파일들의 현재 수치도 확인할 수 있다. [분석 스크립트](../scripts/check-modularity.mjs)는 Git의 파일 목록과 설치된 TypeScript 구문 분석기를 읽고 소스는 변경하지 않는다. `--check`를 주면 앱 내부에 값 의존 순환이 있을 때 종료 코드 1을 반환한다.

- 상대 경로에 확장자를 명시한 TS·TSX 가져오기·다시 내보내기, 문자열로 지정한 동적 가져오기와 타입 가져오기를 센다. 한 쌍에 두 종류가 있으면 값 의존을 우선한다. 외부 패키지·빌드 경로·HTTP·작업자·프레임 통신은 그래프에 들어가지 않는다.
- `all`은 전체, `values`는 그중 값 의존이다. 파일별 `importedBy`와 `imports`는 앱 안에서의 값 의존 유입과 유출, `typeOnlyUsers`는 타입 전용 유입이다. 줄 수는 끝 공백을 제거한 뒤 내부 빈 줄과 주석을 포함한다.
