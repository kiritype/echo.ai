# Echo 모델 카탈로그

`catalog` 브랜치의 [model-catalog.json](model-catalog.json) 한 곳에서 OpenRouter와 직결 모델의 제원, 가격, 공식 지원 근거와 검증 결과를 관리합니다. [원고 검사와 변환](source.mjs)을 거쳐 앱용 형식 3과 기존 앱용 [형식 2](https://catalog.echoai.cftm.net/model-catalog-v2.json), [형식 1](https://catalog.echoai.cftm.net/model-catalog-v1.json)을 함께 만듭니다. 앱에는 검증에 통과한 형식 3을 동봉합니다.

## 갱신 절차

1. `catalog` 브랜치에서 최신 원고와 형식별 공개본을 확인합니다.
2. [model-catalog.json](model-catalog.json)에서 제공사의 공식 자료로 확인한 값을 고칩니다. 공개 출처는 `sources`에 둡니다. 키나 계정 정보는 넣지 마세요.
3. `revision`을 직전 공개본보다 큰 정수로 올리고 `asOf`에는 기존 기준일보다 이르지 않은 확인일을 적습니다. 같은 날 여러 번 게시할 수 있습니다. 오류를 되돌릴 때도 새 번호를 씁니다. 원고는 `format: 1`을 유지하고 빌드가 앱별 `version`을 부여합니다.
4. Node.js 24에서 다음 명령을 실행합니다. 배포 사전 검사는 외부에 업로드하지 않습니다.

```sh
npm ci
npm test
npm run catalog:check
```

5. 변경을 검토하고 커밋한 뒤 `git push origin catalog`를 실행합니다. Cloudflare Workers Builds가 해당 브랜치에서 `echo-ai-catalog`를 빌드하고, 검사를 통과한 파일을 게시합니다.
6. 세 공개 JSON에서 번호와 기준일을 확인합니다. Echo에서 **전체 설정 → 모델 배정 → 모델 목록 새로고침**을 누른 뒤 **원격 확인**과 버전, 변경된 단계와 단가를 확인하고 **설정 적용**을 누릅니다. **실험실 → 모델 기능**에서 입력 캐시 최적화와 Flex 처리의 대상 모델을 확인합니다. 사용하려는 기능을 켠 뒤 해당 모델로 **채팅방 설정 → 입출력**을 확인합니다.

## 모델별 항목

- `routes` 안의 `google`, `vertex`, `vertexRegional`, `openai`, `anthropic`, `openrouter`에 해당 경로의 정확한 모델 ID를 씁니다. 최상위 `googleAliases`는 AI Studio 별칭에서 실제 ID로 연결합니다. 지역별 Vertex에 단계가 없으면 글로벌 단계를 따릅니다. 가격과 검증 결과는 경로와 ID 사이에서 상속하지 않습니다.
- `levels`에는 `minimal`, `low`, `medium`, `high`, `xhigh` 중 허용하는 값만 이 순서로 한 번씩 씁니다. 수동 선택을 중단하려면 빈 배열을 지정하세요. Anthropic에는 단가만 지정합니다.
- `pricing.standard`와 `pricing.flex`의 `input`, `output`, `cacheRead`, `cacheWrite`, `reasoning`은 텍스트 100만 토큰당 USD입니다. `request`는 요청당 USD입니다. 0은 무료, 생략은 미확인입니다. 조건별 요율은 `variable`로 표시합니다.
- 직결 모델에 적용 예정인 가격은 `pricing` 안의 `validUntil`과 `nextStandard`에 기록합니다. Flex 가격이 있다면 `nextFlex`도 필요합니다. 전환 시점은 마지막 적용일 다음 날 0시 UTC입니다. OpenRouter의 `pricing.flexValidUntil`은 해당 Flex 예상 요금만 만료시킵니다.

## OpenRouter 목록 갱신

원고의 `openrouterAsOf`는 [공개 목록](https://openrouter.ai/api/v1/models)의 독립 기준일입니다. 앱 저장소 루트에서 `node scripts/update-model-catalog.ts ../echo-catalog/model-catalog.json`을 실행합니다. 인수는 이 작업 폴더의 실제 원고 경로로 바꾸세요. 목록 조회에는 인증 정보를 보내지 않습니다.

텍스트 모델의 일반 단가와 한도를 갱신하고 직접 기록한 Flex 가격, 기능 검증 내역과 다른 경로를 보존합니다. 기존 ID가 사라지면 원고를 쓰기 전에 중단합니다. 목록 누락과 실제 지원 종료를 구분하고, 종료가 확인된 항목만 검토 후 정리하세요. 성공하면 `revision`과 두 기준일이 갱신됩니다. 이 작업 폴더에서 변경 내역과 위의 검사를 확인합니다. 앱에서 연결을 조회하면 해당 연결의 한도·단가·명시적 미지원이 우선합니다.

## 서치챗 지원 모델 변경하기

Google Search 도구를 같은 방식으로 지원하는 모델은 `google`, `vertex`, `vertexRegional`에서 해당 모델의 `searchChat`을 수정합니다. [AI Studio](https://aistudio.google.com/docs/google-search?generate-content=true#supported-models)와 [Google Cloud](https://docs.cloud.google.com/gemini/platform/models/tools/grounding/grounding-with-google-search)의 지원 모델 및 각 요금표를 따로 확인하세요.

| 원하는 동작 | 모델 항목에 넣을 값 |
| --- | --- |
| 검색어 1,000건당 14달러 | `"searchChat": { "billing": "query", "unitUsd": 0.014 }` |
| 검색한 요청 1,000건당 35달러 | `"searchChat": { "billing": "request", "unitUsd": 0.035 }` |
| 검색 지원 중단 | `"searchChat": false` |

`unitUsd`는 검색어 또는 검색한 요청 **한 건당** 달러 금액입니다. 지역별 Vertex 항목에서 생략하면 `vertex`의 검색 설정을 따릅니다. 지역별 지원을 해제할 때는 명시적으로 `false`를 넣습니다. 서치챗 변경은 방의 검색 스위치나 Flex 사용 권한을 켜지 않습니다. 새 제공자나 다른 검색 프로토콜을 쓰려면 앱에서 해당 연결을 구현해야 합니다.

## 공식 지원과 Echo 검증

모델의 `features` 아래에 기능별로 기록합니다. 항목을 생략하면 미확인입니다. 공식 지원이 확인되고 앱에서 해당 경로를 처리할 수 있으면 실험실에서 첫 시도가 가능합니다. 가격만으로 지원 여부를 판단하지 않습니다. 카탈로그 갱신은 실험실과 채팅방의 스위치를 켜지 않습니다.

| 기록 | 입력 방법 |
| --- | --- |
| 공식 지원 | `official`에 `unknown`, `supported`, `unsupported` 중 하나를 지정합니다. 지원·미지원 판정에는 `sources`에 등록한 HTTPS 주소를 `source`에, 확인일을 `checkedAt`에 씁니다. |
| 검증 대기 | `verification`을 `pending`으로 둡니다. 429·503이나 등급 누락은 성공의 근거가 되지 않습니다. |
| 검증 완료 | `verification`을 `verified`로 설정하고 `method`와 `verifiedAt`을 함께 씁니다. 모든 확인일은 원고 기준일까지의 실제 날짜입니다. |
| 재검증·중단 | 방식이 변경되면 `recheck`로 바꿉니다. `suspended: true`로 이력을 남기고 일시 중단할 수 있습니다. 공식 미지원, 재검증, 중단 중 하나라도 해당하면 이전 성공 기록이 있어도 허용하지 않습니다. |

- `flex`는 AI Studio, OpenAI, OpenRouter에서 공식 지원을 확인했거나 Echo로 검증한 정확한 모델 ID만 허용합니다. Vertex, 별칭과 `:free` 같은 변형은 제외합니다. 요청 등급과 실제 적용 등급이 모두 Flex인 성공 영수증(`receipt`) 또는 응답(`response`)을 확인하면 검증 결과를 기록합니다.
- 입력 캐시 최적화를 시도하려면 Vertex 글로벌의 `gemini-4-*` 모델에서 `automaticCache`의 공식 지원을 확인해야 합니다. `cacheOptimization`의 공식 지원 기록만으로는 허용하지 않습니다. 두 항목 중 하나라도 미지원·재검증·중단 상태이면 차단합니다.
- `cacheOptimization`의 실제 검증 방법은 [Interactions API](https://docs.cloud.google.com/gemini/platform/models/capabilities/interactions)를 사용한 비교(`interactions-comparison`)입니다. 같은 장면에서 답변 품질, 로어·기억, 재생성, 영수증, 캐시 읽기량과 비용을 대조하세요. 자동 캐시와 구간 지정 `prefix`는 사용량(`usage`), 쓰기 차단 `noWrite`는 응답(`response`)을 별도로 기록할 수 있습니다. 이 기록은 입력 캐시 최적화의 검증을 대신하지 않습니다.

앱용 형식 3에는 공식 지원으로 처음 시도할 수 있는 항목의 `checkedAt`을 `officialAt`으로 보냅니다. 캐시에서는 `automaticCache`의 확인일을 사용합니다. Echo에서 해당 기능을 검증했다면 `verifiedAt`만 보냅니다. 두 날짜를 함께 넣지 않습니다.

원고와 Git 이력은 공개됩니다. 영수증 원문, 개인 대화와 인증 정보는 넣지 마세요.

### Flex 공식 지원 근거 확인

- OpenAI는 [가격표](https://developers.openai.com/api/docs/pricing.md)의 텍스트 **Flex** 표에서 정확한 ID를 찾습니다. Batch 표만으로 지원을 추정하지 않습니다. 명시적 제외와 [서비스 종료일](https://developers.openai.com/api/docs/deprecations.md)을 확인하고 근거가 부족하면 `unknown`을 유지합니다.
- OpenRouter의 `source`가 [모델별 엔드포인트 조회](https://openrouter.ai/docs/api/api-reference/endpoints/list-all-endpoints-for-a-model)인 경우 `https://openrouter.ai/api/v1/models/{모델 ID}/endpoints`를 조회합니다. 예를 들어 [Gemini Carbon](https://openrouter.ai/api/v1/models/google/gemini-4-carbon/endpoints)의 모델 ID는 `google/gemini-4-carbon`입니다. ZDR 목록만으로 전체를 판정할 수 없습니다.
- 요청 ID와 응답 ID가 일치하고 각 경로의 등급·상태가 보고될 때 `service_tier: "flex"`와 `status: 0`이 함께 있는 항목을 지원으로 기록합니다. 활성 경로가 있지만 Flex 항목이 전혀 없는 모델은 확인일 현재 공개 Flex 미지원입니다. 비활성 Flex만 있거나 목록이 비었거나 ID가 다르면 미확인으로 둡니다. [등급 선택과 대체 경로](https://openrouter.ai/docs/guides/features/service-tiers)를 고려해 실제 적용은 따로 확인합니다.
- 한도·가격을 아직 이관하지 않은 신규 모델은 `features`만 기록할 수 있습니다. 공식 지원만 확인된 모델도 실험실 대상에 포함될 수 있습니다. 이 기록으로 오프라인 한도와 단가를 만들거나 연결의 모델 목록에 항목을 추가하지는 않습니다. 기능 확인일만 갱신할 때는 가격표 기준일 `openrouterAsOf`를 유지합니다.

## 배포 설정

저장소 루트의 [Wrangler 설정](wrangler.jsonc)이 `npm run build`로 [검증 규칙](schema.mjs)을 적용해 `dist/`에 다음 세 파일을 생성합니다. 각 형식에서 지원하지 않는 항목을 제외한 뒤 기준일만 남거나 비어 버린 모델과 해당 모델의 별칭도 뺍니다.

| 파일 | 포함 범위 |
| --- | --- |
| `model-catalog-v3.json` | 경로별 한도·요금·검색, OpenRouter 목록, 공식 지원과 검증 기록에서 생성한 `cacheOptimization`과 최상위 `flex` |
| `model-catalog-v2.json` | 형식 3에서 `openrouter`, `cacheOptimization`과 최상위 `flex` 제외 |
| `model-catalog-v1.json` | 형식 2에서 `searchChat`도 제외 |

Workers Builds의 프로덕션 브랜치는 `catalog`, 배포 명령은 `npx wrangler deploy`입니다. 다른 브랜치의 미리보기 빌드는 끕니다.

배포 빌드는 각 공개본과 대조해 버전 역행, 같은 번호로 내용 변경, 잘못된 형식과 512 KiB 초과를 거부합니다. 형식 3을 처음 게시할 때는 형식 3 경로에서 HTTP 404를 받고 형식 1·2 공개본을 검증했으며 새 번호가 두 공개본보다 모두 큰 경우에만 진행합니다. 배포가 실패하면 직전 공개본과 빌드 로그를 확인하세요. 검증된 앱 내장본에 반영하는 작업은 앱 릴리스 절차에서 별도로 진행합니다.
