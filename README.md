# Echo 모델 카탈로그

`catalog` 브랜치에서 모델별 추론 단계, 단가와 서치챗 지원 정보를 관리합니다. 빌드할 때 원고 하나로 [형식 2](https://catalog.echoai.cftm.net/model-catalog-v2.json)와 [Echo v0.1.5용 형식 1](https://catalog.echoai.cftm.net/model-catalog-v1.json)을 함께 만듭니다.

## 갱신 절차

1. `catalog` 브랜치에서 최신 원고와 두 형식의 공개본을 확인합니다.
2. [model-catalog.json](model-catalog.json)에서 제공사의 공식 자료로 확인한 값을 고칩니다. 공개 출처는 `sources`에 둡니다. 키나 계정 정보는 넣지 마세요.
3. `revision`을 직전 공개본보다 큰 정수로 올리고 `asOf`에는 기존 기준일보다 이르지 않은 확인일을 적습니다. 같은 날 여러 번 게시할 수 있습니다. 오류를 되돌릴 때도 새 번호를 씁니다. 원고의 `version`은 파일 형식 번호이므로 2를 유지합니다.
4. Node.js 24에서 다음 명령을 실행합니다. 배포 사전 검사는 외부에 업로드하지 않습니다.

```sh
npm ci
npm test
npm run catalog:check
```

5. 변경을 검토하고 커밋한 뒤 `git push origin catalog`를 실행합니다. Cloudflare Workers Builds가 해당 브랜치에서 `echo-ai-catalog`를 빌드하고, 검사를 통과한 파일을 게시합니다.
6. 두 공개 JSON에서 번호와 기준일을 확인합니다. Echo에서 **전체 설정 → 모델 배정 → 모델 목록 새로고침**을 누른 뒤 **원격 확인**과 버전, 변경된 단계와 단가를 확인하고 **설정 적용**을 누릅니다. 서치챗은 해당 모델로 **채팅방 설정 → 입출력**을 열어 지원 여부를 확인합니다.

## 모델별 항목

- `google`, `vertex`, `vertexRegional`, `openai`, `anthropic`에 제공자가 반환하는 모델 ID를 씁니다. `googleAliases`는 AI Studio의 별칭에서 `google`의 실제 ID로 바로 연결합니다. 지역별 Vertex에 단계가 없으면 `vertex`의 단계를 따릅니다.
- `levels`에는 `minimal`, `low`, `medium`, `high`, `xhigh` 중 허용하는 값만 이 순서로 한 번씩 씁니다. 수동 선택을 중단하려면 빈 배열을 지정하세요. Anthropic에는 단가만 지정합니다.
- `rates`와 `flexRates`의 `input`, `output`은 텍스트 100만 토큰당 USD 요금입니다. 조건별 요율은 `variable`로 표시합니다. 단가만으로 Flex 사용 권한이 생기지 않습니다.
- 적용 예정인 가격이 있으면 기존 가격의 마지막 적용일 `validUntil`과 `nextRates`를 함께 씁니다. Flex 가격이 있다면 `nextFlexRates`도 필요합니다. 전환 시점은 다음 날 0시 UTC입니다.

## 서치챗 지원 모델 변경하기

Google Search 도구를 같은 방식으로 지원하는 모델은 `google`, `vertex`, `vertexRegional`에서 해당 모델의 `searchChat`을 수정합니다. [AI Studio](https://aistudio.google.com/docs/google-search?generate-content=true#supported-models)와 [Google Cloud](https://docs.cloud.google.com/gemini/platform/models/tools/grounding/grounding-with-google-search)의 지원 모델 및 각 요금표를 따로 확인하세요.

| 원하는 동작 | 모델 항목에 넣을 값 |
| --- | --- |
| 검색어 1,000건당 14달러 | `"searchChat": { "billing": "query", "unitUsd": 0.014 }` |
| 검색한 요청 1,000건당 35달러 | `"searchChat": { "billing": "request", "unitUsd": 0.035 }` |
| 검색 지원 중단 | `"searchChat": false` |

`unitUsd`는 검색어 또는 검색한 요청 **한 건당** 달러 금액입니다. 지역별 Vertex 항목에서 생략하면 `vertex`의 검색 설정을 따릅니다. 지역별 지원을 해제할 때는 명시적으로 `false`를 넣습니다. 서치챗 변경은 방의 검색 스위치나 Flex 사용 권한을 켜지 않습니다. 새 제공자나 다른 검색 프로토콜을 쓰려면 앱에서 해당 연결을 구현해야 합니다.

## 배포 설정

저장소 루트의 [Wrangler 설정](wrangler.jsonc)이 `npm run build`로 [검증 규칙](schema.mjs)을 적용해 `dist/model-catalog-v2.json`과 `dist/model-catalog-v1.json`을 생성합니다. 형식 1에서는 `searchChat`, 검색 정보만 있는 모델과 해당 모델을 가리키는 별칭을 제외합니다. Workers Builds의 프로덕션 브랜치는 `catalog`, 배포 명령은 `npx wrangler deploy`입니다. 다른 브랜치의 미리보기 빌드는 끕니다.

배포 빌드는 두 공개본과 대조해 버전 역행, 같은 번호로 내용 변경, 잘못된 형식과 512 KiB 초과를 거부합니다. 형식 2를 처음 게시할 때는 형식 2 경로에서 HTTP 404를 받고 형식 1 공개본을 검증했으며 새 번호가 더 큰 경우에만 진행합니다. 배포가 실패하면 직전 공개본과 빌드 로그를 확인하세요. 검증된 앱 내장본에 반영하는 작업은 앱 릴리스 절차에서 별도로 진행합니다.
