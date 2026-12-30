# Echo 동봉 매뉴얼과 공개 자료 관리

여기 있는 [원고](pages/start.md)와 캡처는 Windows 앱에 동봉합니다. 공개 자료는 아래 두 브랜치에서 각각 관리합니다. 앱 빌드와 패키징은 저장소에 고정한 파일만 읽습니다.

| 자료 | 운영 브랜치와 원본 | 게시 위치 |
| --- | --- | --- |
| 웹 매뉴얼 | [manual](https://github.com/kiritype/echo.ai/tree/manual)의 `manual/pages/`, `manual/images/` | [사용 설명서](https://echoai.cftm.net/) |
| 직결·OpenRouter 한도와 단가, 추론 단계·서치챗, 자동 캐시와 Flex 지원 근거 및 전송 방식 | [catalog](https://github.com/kiritype/echo.ai/tree/catalog)의 `model-catalog.json` | 새 앱용 `model-catalog-v3.json` · [v2](https://catalog.echoai.cftm.net/model-catalog-v2.json) · [v1](https://catalog.echoai.cftm.net/model-catalog-v1.json) |

## 열기와 빌드

Node.js 24.16.0 이상을 사용합니다. 저장소 루트에서 처음 한 번 `npm ci`를 실행합니다.

| 명령 | 결과 |
| --- | --- |
| `npm run manual:build` | 원고와 캡처를 검사하고 `manual/dist/index.html`과 각 장의 HTML을 생성합니다. |
| `npm run manual:check` | 내장 카탈로그의 형식과 크기를 검사하고 오프라인 매뉴얼을 빌드합니다. |
| `npm run manual:preview` | 설명서를 빌드한 뒤 미리보기 서버를 시작합니다. 브라우저에서 [로컬 미리보기](http://127.0.0.1:3230/)를 여세요. |
| `npm run manual:demo` | 앱을 빌드한 뒤 [촬영 전용 Echo](http://127.0.0.1:3232/#home)를 제공합니다. 콘솔에 예시 채팅의 주소도 표시합니다. |

미리보기 서버를 켠 채 다른 터미널에서 다시 빌드했다면 브라우저를 새로고침하세요. 서버는 `Ctrl+C`로 종료합니다.

오프라인에서는 `manual/dist/index.html`을 직접 엽니다. 글꼴과 아이콘 사용 허가서, 스타일, 검색 색인, 그림이 모두 포함됩니다. 다른 위치로 옮길 때는 **빌드된 폴더 전체**를 함께 복사하세요. 외부 사이트의 도움말 링크를 열 때는 인터넷이 필요합니다.

## 공개 자료 갱신

각 운영 브랜치는 독립 이력을 가집니다. 기존 작업 폴더가 없으면 아래처럼 별도 폴더에서 추적합니다. 같은 이름의 로컬 브랜치가 이미 있다면 `git worktree list`에서 위치를 확인하세요.

```sh
git fetch origin manual catalog
git worktree add --track -b manual ../echo-manual origin/manual
git worktree add --track -b catalog ../echo-catalog origin/catalog
```

1. 해당 작업 폴더에서 `git status -sb`로 브랜치와 변경을 확인합니다. 깨끗한 상태에서 `git pull --ff-only`와 `npm ci`를 실행합니다.
2. [매뉴얼](https://github.com/kiritype/echo.ai/blob/manual/README.md)은 `npm run manual:check`와 `npm run manual:preview`로 검사합니다. [카탈로그](https://github.com/kiritype/echo.ai/blob/catalog/README.md)는 제공사 자료를 확인하고 `revision`을 올린 뒤 `npm test`와 `npm run catalog:check`로 검사합니다. 수정 전 공개본보다 기준일이 빨라지면 안 됩니다.
3. 공개할 변경만 검토해 커밋합니다. **운영 브랜치 푸시는 즉시 배포를 시작합니다.** 매뉴얼은 `git push origin manual`, 카탈로그는 `git push origin catalog`를 사용합니다.
4. Cloudflare에서 해당 커밋의 배포 성공을 확인합니다. 매뉴얼은 변경한 장과 검색·캡처 확대를 확인합니다. 카탈로그는 같은 원본으로 만든 v3·v2·v1의 `revision`과 `asOf`를 대조합니다. v2와 v1에서 `openrouter`, `cacheOptimization`과 최상위 `flex`가 빠지고, v1에서는 `searchChat`도 빠져야 합니다.
5. 앱에서 **모델 목록 새로고침** 후 **원격 확인**과 버전을 확인하고 **전체 설정 저장**을 누릅니다. 추론 단계와 단가를 대조하고 v2 이상에서 서치챗 지원 여부와 검색료를 확인합니다. v3에서는 [실험실](pages/labs.md)의 지원 모델 목록, 방별 선택과 전송 결과를 대조합니다.

[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/)의 **설정 → 빌드 → 브랜치 제어**에서 `echo-ai-manual`은 `manual`, `echo-ai-catalog`는 `catalog`만 운영 브랜치로 선택합니다. 양쪽 모두 미리보기 빌드를 끕니다. 루트는 `/`, 빌드 명령은 공란, 배포 명령은 `npx wrangler deploy`입니다. 각 브랜치의 Wrangler 설정이 빌드와 게시 범위를 지정합니다.

## 앱 동봉본 검증

앱의 [내장 기본값](../model-catalog.json)은 검증한 카탈로그 커밋에서 빌드한 `dist/model-catalog-v3.json`을 사용합니다. 편집용 원고와 앱 형식이 다릅니다. [검증 규칙](../server/models/referenceSchema.ts)과 512 KiB 제한을 지키세요. 기존 형식의 추론 단계와 단가는 카탈로그만 게시해도 변경할 수 있습니다.

OpenRouter의 공개 목록을 갱신할 때만 앱 루트에서 `node scripts/update-model-catalog.ts ../echo-catalog/model-catalog.json`을 실행하세요. 실제 원고 경로를 지정합니다. 일반 단가와 한도를 일괄 갱신하고 수동 Flex 가격과 기능별 검증 기록은 유지합니다. 기존 ID가 누락되면 저장을 중단하므로 목록과 지원 종료 여부를 확인하세요. 앱에서는 연결에서 확인한 값이 우선합니다.

v3에서 공식 지원과 앱 전송 방식이 맞으면 첫 시도를 허용합니다. Vertex AI 글로벌 모델별 `cacheOptimization`과 최상위 `flex` 목록을 [실험실 등록 안내](../docs/labs.md#모델-기능)와 대조하세요. 로컬 영수증으로 확인한 Flex 적용과 캐시 적중 기록은 카탈로그에 포함하지 않습니다.

v2 이상에서는 Google AI Studio나 Vertex AI가 기존 Google 검색 도구를 지원하는 새 모델을 제공하면 해당 모델 ID에 `searchChat`을 추가합니다.

- 검색어당 과금하면 `billing`을 `query`로, 검색을 수행한 요청당 과금하면 `request`로 지정합니다. `unitUsd`에는 1건당 달러 단가를 넣습니다. 지원을 중단할 때는 `searchChat`을 `false`로 지정합니다.
- Vertex AI의 지역 연결은 `vertexRegional`에 별도 지정이 없으면 `vertex`의 `searchChat`을 따릅니다. 지역에서만 검색을 막으려면 `vertexRegional`의 해당 모델에 `"searchChat": false`를 넣으세요.

새 제공사 인증 방식, 도구나 요청 형식, 새로운 종류의 추론 단계는 앱에서도 지원해야 합니다.

배포 후보를 만들 때 두 운영 브랜치의 확인한 커밋을 기록합니다. 카탈로그 작업 폴더에서 `npm run build`를 실행하고 검증한 v3를 앱 루트의 `model-catalog.json`에 반영합니다. 아래 명령은 JSON 값 전체를 대조합니다. 차기 버전 원고와 새 캡처를 보존하면서 필요한 변경만 반영하고 `npm run manual:check`를 실행합니다.

```sh
git diff origin/manual -- manual/pages manual/images manual/manual.css manual/manual.js manual/redirects.mjs manual/community.mjs
npm run catalog:check -- ../echo-catalog/dist/model-catalog-v3.json
```

## 원고와 캡처

정식 공개 시 웹 설명서와 Windows 동봉본의 원고와 캡처를 맞춥니다. 앱의 실행 방법은 Windows ZIP과 트레이 기준으로 유지하세요. 릴리스 번호는 GitHub Releases에서 관리하고, 사용자가 확인할 변경은 [변경 기록](pages/changelog.md) 맨 위에 날짜와 해당 기능 링크를 추가하세요. 최신 본문은 판명이나 버전 비교 없이 현재 메뉴를 안내합니다.

| 장 | 본문에 쓰는 캡처 파일명 (.jpg) |
| --- | --- |
| [시작하기](pages/start.md) | `security-start` · `security-password` · `tutorial-start` · `google-welcome` · `tutorial-resume` · `tutorial-google` · `tutorial-router` · `tutorial-approved` · `tutorial-key` · `tutorial-models` · `tutorial-router-models` · `tutorial-google-compare` · `tutorial-compare` · `tutorial-google-consent` · `tutorial-consent` · `tutorial-done` · `tutorial-router-done` · `google-connect` · `vertex-connect` · `vertex-models` · `openrouter-connect` · `openrouter-key` · `openrouter-models` · `google-models` · `google-consent` · `google-example` · `google-start` · `google-compose` · `google-chat` · `menu-connect` · `app-menu` |
| [대화](pages/library.md) | `menu-library` · `chat-navigation` · `home` · `menu-mobile` · `mobile-sessions` · `library-search` · `rooms` · `favorites` · `details` · `menu-scenes` · `mobile-start` · `menu-jobs` |
| [보관함](pages/characters.md) | `mobile-vault` · `actor-new` · `actor-markdown` · `actor-search` · `actor-activation` · `image-library` · `image-details` · `image-insert` · `image-template` · `cast-room` · `menu-profile` · `menu-user-notes` |
| [채팅하기](pages/chat.md) | `conversation` · `composer` · `mobile-chat` · `chat-names` · `chat-tools` · `draft-recovery` · `chat-edit` · `chat-retry` · `turn-find` · `turn-results` · `turn-names` · `turn-menu` · `chat-branch` · `token-receipt` · `recall-receipt` · `rename-session` |
| [채팅방 설정](pages/session.md) | `mobile-settings` · `speaker-format` · `speaker-bubbles` · `people-room` · `people-relations` · `people-register` · `output` · `output-options` · `persona` · `chunk-memory` · `pinned-turns` · `recall` · `prompt-override` · `notes` · `room` · `export-settings` · `session-export` · `export-ready` |
| [기억과 관계](pages/memory.md) | `context` · `extraction` · `memory-empty` · `memory` · `facts` · `fact-new` · `relations-empty` · `relations` · `timeline` · `memory-history` |
| [작품 편집](pages/studio.md) | `studio` · `studio-new` · `mobile-editor` · `menu-basic` · `menu-cast` · `cast-groups` · `gallery` · `menu-opening` · `menu-prompt` · `menu-lore` · `lore-test` · `menu-assets` · `menu-jsx` · `menu-versions` · `work-export` · `work-import` |
| [전체 설정](pages/settings.md) | `mobile-global` · `menu-models` · `model-limits` · `menu-connect` · `model-cost` · `menu-defaults` · `usage-overview` · `usage-models` · `program` · `menu-security-settings` · `security-lock` · `security-remote` · `mobile-login` · `labs` · `settings-transfer` |
| [문제 해결](pages/troubleshooting.md) | `menu-connect` · `room-retry` · `menu-jobs` · `program` · `studio-card` |

**그림으로 따라하기**의 순서는 각 장의 그림 배치 순서를 따릅니다. 첫 화면에서 시작해 이전·다음 버튼과 좌우 방향키로 끝까지 이동하고, 각 단계의 설명만 읽어도 어느 버튼을 눌러야 하는지 확인하세요. 그림을 다시 누르면 원본 크기로 볼 수 있습니다. 사진을 공유하는 장에서는 그 장의 작업에 맞게 설명을 따로 적으세요.

### 화면을 다시 찍을 때

시작하기에서는 [Google AI Studio](pages/start.md#google-ai-studio로-시작하기) · [Vertex AI](pages/start.md#vertex-ai로-시작하기) · [OpenRouter](pages/start.md#openrouter로-시작하기) 중 하나를 선택합니다. 각 안내에서 [공통 모델 배정](pages/start.md#모델-연결)으로 바로 이동할 수 있게 유지하세요.

`google-*`, `vertex-connect`, `openrouter-connect`는 별도의 빈 예시 환경에서 촬영하세요. 실제 계정, 키, 토큰이나 결제 정보를 사용하지 않습니다. 모델 목록과 대화·기억 요청에는 모의 응답을 사용하세요. Vertex AI는 예시 프로젝트 ID, `global`과 비어 있는 토큰 칸을 보여 주세요. OpenRouter는 승인 전에 한도와 만료일을 펼쳐 두세요. **예시 작품 ‘자정의 주파수’ 추가**에서 기본 여행자로 시작해 [첫 메시지](pages/start.md#첫-답변-확인하기)와 답변이 일치하도록 촬영합니다.

보안 및 프로그램 화면은 임시 데이터 폴더와 예시 계정 정보로 촬영하세요. `security-start`는 첫 실행 화면, `menu-security-settings`는 비밀번호 보호를 선택한 뒤 보안 및 개인정보 화면입니다. 입력한 비밀번호나 실행 링크가 사진에 노출되지 않도록 확인하세요.

캐릭터·이미지 화면은 별도 촬영용 데이터에서 **별빛 서고의 밤**을 사용합니다. 예제 인물 이슬의 `이슬/1` 폴더에 `94.png`와 `95.png`를 준비하고 [마크다운 예시](pages/characters.md)를 사용하세요. `cast-room`은 95번 그림이 대사 위에 나온 대화에서 **등장인물**을 고정하고 이슬과 백연을 켜고 카엘을 끈 화면입니다. 기본 촬영 모드와 다른 예제입니다.

`speaker-format`과 `speaker-bubbles`는 **자정의 주파수**의 가상 채팅방을 390 × 844에서 촬영합니다. 이루나의 대사 인식용 별칭에 `루나`를 넣고 방의 페르소나 사진과 이름을 지정합니다. 한 답변의 두 줄을 각각 `**루나 |**`와 `**제로 |**`로 시작하고 **방 설정 → 읽기**에서 `**NPC |**`를 선택합니다.

1. `npm run manual:demo`로 촬영용 앱을 시작하세요. `menu-cast`, `cast-groups`는 `npm run manual:demo -- --cast`로 시작하면 방송국 그룹과 제로를 끈 상태가 준비됩니다. [demo.ts](demo.ts)는 실행할 때마다 `tmp/` 아래에 별도 DB를 만들고 예시 작품과 대화, 두 시점의 기억과 관계를 넣습니다. 실제 데이터 폴더를 사용하지 않습니다.
2. 라이트 모드에서 1280 × 800 이상으로 창을 열고 **자정의 주파수**를 엽니다. 대화 도구는 **최근 세션**에서 방을 열고, 작품 편집은 **대화 목록 → 작품 카드 아래 편집**에서 확인하세요. 예시 모델 목록과 컨텍스트 미리보기는 사용할 수 있습니다. 모델 호출과 저장은 차단되며 대화, 모델 이름과 답변은 설명용입니다.
3. 브라우저의 페이지 또는 해당 메뉴 영역만 캡처합니다. 화면의 텍스트와 저장 버튼이 잘리지 않는지 확인하고 `manual/images/`에 JPEG로 저장합니다. `menu-mobile`, `mobile-*`, `session-export`는 390 × 844에서 휴대폰의 접근 범위에 맞춰 촬영합니다. 보안 화면에는 계정, 연결 주소, QR이나 일회용 코드를 노출하지 마세요. 고정한 턴, 청크와 영수증은 실제 외부 호출 없이 일관된 예시 입력과 사용량으로 준비하세요.
4. 빌드 후 목차, 검색(`/` 또는 `Ctrl+K`), 이미지 확대, 모바일 메뉴를 확인하세요. 320px에서 로고와 표를 확인하고 모바일 목차의 같은 장과 다른 장으로 각각 이동하세요. 이전 링크와 오프라인 검색도 확인하세요. 공개 전 원고와 화면에 실제 작품, 계정, 비밀키, 개인 대화가 없는지 검토하세요.

시작하기의 **Google AI Studio 첫 설정**과 **OpenRouter 첫 설정**은 같은 장에서 서비스별 그림을 골라 보여 줍니다. 촬영 순서나 파일명이 바뀌면 [빌드의 그림 순서](build.mjs)도 맞추세요. 브라우저 승인과 기존 키 입력은 둘 중 하나를 선택하는 단계입니다. 두 경로를 끝까지 넘긴 뒤 **그림으로 따라하기**를 열어 전체 순서가 처음부터 나오는지 확인하세요.

## 장 추가하기

실험실 기능은 [실험실](pages/labs.md) 메뉴에 모아 사용법, 지원 조건, 비용과 주의점을 설명하세요. 전체 설정과 방 설정 등 관련 장에서는 진입 경로와 해당 절의 링크를 안내합니다.

- `pages/`에 영문 파일명으로 Markdown 문서를 만드세요. 첫 줄은 `# 제목`이고 빈 줄 다음에 소개를 적습니다. `##`는 왼쪽 장별 목차, `##`와 `###`는 본문 목차에 표시합니다. 검색은 `####`까지 지원합니다. 같은 페이지의 제목은 서로 구별하세요.
- [build.mjs](build.mjs)의 `menu`에 확장자를 제외한 파일명, 원고 제목과 일치하는 표시 이름, 아이콘을 추가합니다. 첫 항목은 `index.html`이 됩니다.
- 다른 장으로 연결할 때는 `[캐릭터 만들기](characters.md#캐릭터-만들기)`처럼 같은 폴더의 원고와 제목을 지정하세요. 빌드할 때 문서와 제목의 존재를 확인하고 오프라인에서도 열리는 HTML 링크를 만듭니다.
- 기존 제목을 바꾸거나 다른 장으로 옮길 때는 [이전 링크 목록](redirects.mjs)에 원래 장과 제목 ID, 새 위치를 기록합니다. 본문에서는 새 위치를 직접 연결하세요.
- 화면은 `![화면에서 확인할 내용](../images/filename.jpg)`로 삽입합니다. 파일명은 영문 소문자, 숫자, 하이픈을 사용합니다. 설명은 이미지 아래에도 표시됩니다. HTML과 JSX 예제는 코드 블록에 넣습니다.
- 빌드는 등록된 장과 참조된 JPEG만 사용합니다. 목차 누락, 중복 제목, 잘못된 이미지와 예상 밖의 산출물이 있으면 실패합니다. 이전 장이나 이미지를 제거했다면 기존 `manual/dist`를 다른 곳에 옮기고 새로 빌드하세요.
- 화면 스타일은 [manual.css](manual.css), 검색과 확대 등은 [manual.js](manual.js)에서 관리합니다. 로컬 빌드와 미리보기 명령은 결과를 게시하지 않습니다.
