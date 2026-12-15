# Echo 웹 매뉴얼 관리

[공개 웹 매뉴얼](https://echoai.cftm.net/)은 Cloudflare Workers에서 제공하는 정적 사이트입니다. 사용자용 원고는 [첫 채팅 가이드](pages/start.md)에서 시작합니다. 원고와 캡처를 수정한 뒤 다시 빌드하세요.

## 열기와 빌드

Node.js 24.16.0 이상을 사용합니다. 저장소 루트에서 처음 한 번 `npm ci`를 실행합니다.

| 명령 | 결과 |
| --- | --- |
| `npm run manual:build` | 원고와 캡처를 검사하고 `manual/dist/index.html`과 각 장의 HTML을 생성합니다. |
| `npm run manual:check` | Wrangler가 매뉴얼을 빌드하고 배포할 정적 파일을 검사합니다. 업로드하지 않습니다. |
| `npm run manual:preview` | 설명서를 빌드한 뒤 미리보기 서버를 시작합니다. 브라우저에서 [로컬 미리보기](http://127.0.0.1:3230/)를 여세요. |
| `npm run manual:demo` | 앱을 빌드한 뒤 [촬영 전용 Echo](http://127.0.0.1:3232/#home)를 제공합니다. 콘솔에 예시 채팅의 주소도 표시합니다. |

미리보기 서버를 켠 채 다른 터미널에서 다시 빌드했다면 브라우저를 새로고침하세요. 서버는 `Ctrl+C`로 종료합니다.

오프라인에서는 `manual/dist/index.html`을 직접 엽니다. 글꼴과 사용 허가서, 스타일, 검색 색인, 그림이 모두 포함됩니다. 다른 위치로 옮길 때는 **빌드된 폴더 전체**를 함께 복사하세요. 외부 사이트의 도움말 링크를 열 때는 인터넷이 필요합니다.

## Cloudflare에 직접 게시하기

저장소 루트에서 `npm run manual:check`로 배포할 파일을 확인합니다. [Wrangler 설정](../wrangler.jsonc)은 `manual/dist/`만 배포합니다. 이 디렉터리에 이전 빌드의 파일이 남아 있으면 먼저 별도 폴더로 옮기세요.

운영자가 직접 게시하려면 `npx wrangler whoami`로 대상 계정을 확인하고 다음 명령을 실행합니다. 이 명령은 공개 사이트를 갱신합니다.

```sh
npx wrangler deploy --strict
```

배포 후 [첫 화면](https://echoai.cftm.net/)과 [채팅 가이드](https://echoai.cftm.net/chat)에서 검색, 목차 이동과 화면 확대를 확인합니다.

## Cloudflare Workers Builds 연결

[echoai.cftm.net](https://echoai.cftm.net/)은 `echo-ai-manual` Worker의 사용자 지정 도메인입니다. 도메인은 Cloudflare 대시보드에서 관리합니다. 직접 게시와 자동 게시 모두 같은 Wrangler 설정을 사용합니다.

| 항목 | 설정 |
| --- | --- |
| Git 저장소 | `kiritype/echo.ai` |
| Worker 이름 | `echo-ai-manual` |
| 프로덕션 브랜치 | `main` |
| 빌드 루트 | 저장소 루트 |
| Node.js | 24 (`.nvmrc`) |
| Build command | 비워 둡니다. Wrangler가 `npm run manual:build`를 실행합니다. |
| Deploy command | `npx wrangler deploy` |
| Preview builds | 꺼짐 |

`main`에 푸시하면 Workers Builds가 배포 명령을 실행하고 Wrangler가 매뉴얼을 새로 빌드합니다. Cloudflare 대시보드의 **설정 → 빌드**에서 위 값을 확인할 수 있습니다. 배포 범위는 `manual/dist/`뿐입니다. 로컬 앱 서버와 데이터 폴더는 포함되지 않습니다.

GitHub Actions는 PR과 주요 브랜치에서 `npm run manual:check`로 검증합니다. 실제 게시를 담당하는 Workers Builds와 별도로 동작하므로 GitHub에 Cloudflare 토큰을 저장할 필요가 없습니다. 공개 후 첫 화면, `/chat`, 검색, 캡처 확대를 확인하세요.

[Workers Builds 설정](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [빌드 브랜치](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/) · [Workers 정적 파일](https://developers.cloudflare.com/workers/static-assets/)

## 원고와 캡처

| 원고 | 설명 | 촬영 위치와 이미지 파일명 (.jpg) |
| --- | --- | --- |
| [start](pages/start.md) | 설치부터 첫 답변까지 | 최초 설정 `security-start` · 연결 관리 `connect` · 작품 `details` · 작성 중인 질문 `composer` · 대화 `conversation` |
| [library](pages/library.md) | 대화 목록과 검색, 즐겨찾기 | 모든 대화 `library` · 최근 채팅 `home` · 작품 `details` · 새 채팅 `scenes` · 작품 선택 `rooms` · 즐겨찾기 `favorites` |
| [characters](pages/characters.md) | 전역 캐릭터와 이미지 | 마크다운 `actor-markdown` · 이미지 관리 `image-library` · URL과 사용처 `image-details` · 선택 창 `image-insert` · 폴더 출력 양식 `image-template` · 대화와 등장인물 `cast-room` |
| [settings](pages/settings.md) | 전체 설정 | 보안 및 개인정보 `security-settings` · 모델 배정 `models` · 기본 프롬프트 `defaults` · 페르소나 `profile` · 유저노트 `user-notes` · 처리 현황 `jobs` |
| [chat](pages/chat.md) | 채팅과 메시지 도구 | 예시 대화 `conversation` · 메시지 메뉴 `message` · 검색 `search` · 등장인물 켜기와 끄기 `cast-room` |
| [session](pages/session.md) | 채팅방 설정 | 등장인물 `cast-room` · 출력 `output` · 페르소나 `persona` · 기억 `recall` · 노트 `notes` · 설정 `room` |
| [memory](pages/memory.md) | 요약, 장기 기억, 인물 관계, 입력 미리보기 | 기억 관리 `memory`, `facts` · 관계도 `relations`, `timeline` · 컨텍스트 `context`, `extraction` |
| [studio](pages/studio.md) | 작품 관리와 편집 | 작품 관리 `studio` · 작품 내보내기 `work-export` · 작품 가져오기 `work-import` · 기본 정보 `basic` · 등장인물 `cast`, `cast-groups`, `gallery` · 프롬프트 `prompt` · 첫 장면 `opening` · 내부 이미지 `assets` · 로어북 `lore` · JSX `jsx` · 이력 `versions` |

### 화면을 다시 찍을 때

보안 화면 두 장은 임시 데이터 폴더를 지정한 일반 앱에서 촬영하세요. `security-start`는 첫 실행 화면, `security-settings`는 비밀번호 보호를 선택한 뒤 보안 및 개인정보 화면입니다. 입력한 비밀번호나 실행 링크가 사진에 노출되지 않도록 확인하세요.

전역 캐릭터·이미지 화면 여섯 장은 별도 촬영용 데이터에서 **별빛 서고의 밤**을 사용합니다. 예제 인물 이슬의 `이슬/1` 폴더에 `94.png`와 `95.png`를 준비하고 [마크다운 예시](pages/characters.md)를 사용하세요. `cast-room`은 95번 그림이 대사 위에 나온 대화에서 **등장인물**을 고정하고 이슬과 백연을 켜고 카엘을 끈 화면입니다. 기본 촬영 모드와 다른 예제입니다.

1. `npm run manual:demo`로 촬영용 앱을 시작하세요. `cast`, `cast-groups`는 `npm run manual:demo -- --cast`로 시작하면 방송국 그룹과 제로를 끈 상태가 준비됩니다. [demo.ts](demo.ts)는 실행할 때마다 `tmp/` 아래에 별도 DB를 만들고 예시 작품과 대화, 두 시점의 기억과 관계를 넣습니다. 실제 데이터 폴더를 사용하지 않습니다.
2. 창 크기를 1280 × 720, 라이트 모드로 맞추고 **자정의 주파수**를 엽니다. 대화 도구는 **최근 채팅**에서, 작품 편집은 **대화 목록 → 작품 선택 → 작품 편집**에서 확인하세요. 예시 모델 목록과 컨텍스트 미리보기는 사용할 수 있습니다. 모델 호출과 저장은 차단되며 대화, 모델 이름과 답변은 설명용입니다.
3. 브라우저의 페이지 또는 해당 메뉴 영역만 캡처합니다. 화면의 텍스트와 저장 버튼이 잘리지 않는지 확인하고 `manual/images/`에 JPEG로 저장합니다. 같은 화면을 여러 장에서 사용하면 기존 파일을 교체하세요.
4. 빌드 후 목차, 검색(`/` 또는 `Ctrl+K`), 이미지 확대, 모바일 메뉴를 확인하세요. 공개 전 원고와 화면에 실제 작품, 계정, 비밀키, 개인 대화가 없는지 검토하세요.

## 장 추가하기

- `pages/`에 영문 파일명으로 Markdown 문서를 만드세요. 첫 줄은 `# 제목`이고 빈 줄 다음에 소개를 적습니다. `##`가 페이지 목차와 검색 단위입니다. 하위 제목은 `###`로 작성하고 같은 페이지 안에서 제목을 구분하세요.
- [build.mjs](build.mjs)의 `menu`에 확장자를 제외한 파일명, 그룹, 표시 이름, 아이콘을 추가합니다. 첫 항목은 `index.html`이 됩니다.
- 다른 장으로 연결할 때는 `[캐릭터 만들기](characters.md#캐릭터-만들기)`처럼 같은 폴더의 원고와 제목을 지정하세요. 빌드할 때 문서와 제목의 존재를 확인하고 오프라인에서도 열리는 HTML 링크를 만듭니다.
- 화면은 `![화면에서 확인할 내용](../images/filename.jpg)`로 삽입합니다. 파일명은 영문 소문자, 숫자, 하이픈을 사용합니다. 설명은 이미지 아래에도 표시됩니다. HTML과 JSX 예제는 코드 블록에 넣습니다.
- 빌드는 등록된 장과 참조된 JPEG만 사용합니다. 목차 누락, 중복 제목, 잘못된 이미지와 예상 밖의 산출물이 있으면 실패합니다. 이전 장이나 이미지를 제거했다면 기존 `manual/dist`를 다른 곳에 옮기고 새로 빌드하세요.
- 화면 스타일은 [manual.css](manual.css), 검색과 확대 등은 [manual.js](manual.js)에서 관리합니다. 로컬 빌드와 미리보기 명령은 결과를 게시하지 않습니다.
