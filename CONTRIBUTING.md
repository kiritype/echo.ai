# Echo AI에 기여하기

작은 변경부터 환영합니다. 오류를 제보할 때는 실행 방식, 운영체제, 재현 순서, 기대한 결과와 실제 결과를 적어 주세요. 작품이나 대화가 필요한 경우에는 예시 작품이나 직접 만든 짧은 예제를 사용하세요.

## 이슈 관리

기존 이슈를 먼저 검색한 뒤 같은 증상이 있으면 재현 환경과 버전을 덧붙여 주세요. 새 이슈는 [오류 제보 또는 기능 제안](https://github.com/kiritype/echo.ai/issues/new/choose) 양식을 사용합니다. 공개 이슈에는 API 키, 실행 링크, DB, 개인 작품과 대화 내용을 올리지 마세요.

개선할 동작 하나를 이슈 하나로 정리하고 **완료를 확인할 방법**을 적으세요. 작업을 시작할 때 이슈에 맡은 범위를 남기면 다른 사람과 작업이 겹치는 것을 줄일 수 있습니다.

| 단계 | 이슈 연결과 확인 |
| --- | --- |
| 작업 브랜치 → `dev` PR | 개별 커밋과 테스트를 올리고 PR 본문에 `Refs #123`을 적습니다. |
| `dev` → `staging` PR | 포함한 이슈를 `Refs #123`처럼 나열합니다. 병합 후 해당 커밋의 Windows ZIP에서 각 이슈의 완료 조건을 확인합니다. |
| `staging` → `main` PR | 검증한 커밋 SHA와 결과를 적고, 해결한 이슈마다 한 줄씩 `Closes #123`을 씁니다. 병합하면 해당 이슈가 닫힙니다. |
| 정식 릴리스 | 해당 이슈에 실제 배포 버전과 릴리스 링크를 남깁니다. |

## 개발 환경

Node.js 24.16.0 이상(최신 24.x 권장), npm, Git을 준비하세요. 처음에는 저장소를 복제하고 의존성을 설치합니다.

```sh
git clone https://github.com/kiritype/echo.ai.git
cd echo.ai
npm ci
npm run embeddings:prepare
```

`npm run embeddings:prepare`는 의미 검색용 multilingual-e5-small INT8과 토크나이저(약 135MB)를 받고 SHA-256으로 검증합니다. 같은 버전의 `model_int8.onnx`, `tokenizer.json`, `tokenizer_config.json`이 있다면 `npm run embeddings:prepare -- "파일이 있는 폴더"`로 준비하세요. 키워드 검색만 쓸 때는 이 단계를 생략할 수 있습니다.

### 소스에서 직접 실행하기

기본 저장 위치는 저장소의 `data/`입니다. Windows 배포본의 자료와 자동으로 동기화되지 않습니다. 개발할 때는 별도 폴더를 지정하세요. 다음은 PowerShell에서 개발 서버를 실행하는 예시입니다.

```powershell
$env:ECHO_DATA_DIR = "$PWD\tmp\dev-data"
npm run dev
```

빌드한 화면을 확인하려면 개발 서버를 종료한 뒤 같은 터미널에서 실행하세요.

```sh
npm run build
npm start
```

터미널에 표시되는 **일회용 시작 링크**를 브라우저에서 여세요. 링크는 5분 동안 한 번만 유효합니다. 새 링크는 같은 터미널에서 `Enter`를 눌러 받습니다. 서버는 `Ctrl+C`로 종료합니다. 코드를 바꾸지 않았다면 다음 실행부터는 `npm start`만 실행하세요.

실험 기능을 개발할 때는 [실험실 기능 추가하기](docs/labs.md)에서 등록 방법과 전역·방별 적용 범위, 호환성 검증을 확인하세요.

## 소스 위치

| 작업 | 시작할 위치 |
| --- | --- |
| 앱 시작, 화면 전환, 상단 메뉴 | [main.tsx](src/main.tsx), [앱 구성](src/app/App.tsx), [탐색](src/app/Navigation.tsx) |
| 대화 목록과 새 채팅 | [src/library](src/library) |
| 메시지, 채팅방 설정, 기억·관계, 컨텍스트 | [src/chat](src/chat)의 `messages`, `session`, `memory`, `context` |
| 채팅 전송과 편집 | [전송과 재생성](src/chat/useChatSubmission.tsx), [방 편집](src/chat/useRoomEdits.ts), [인물](src/chat/session/useCastEditor.tsx), [기억](src/chat/memory/useRoomMemory.ts) |
| 작품 편집 | [src/editor](src/editor)의 `sections`, `characters`, `lore`, `assets`, `preview` |
| 캐릭터, 이미지, 페르소나, 유저노트 원본 | [src/vault](src/vault)의 `characters`, `gallery`, `personas`, `notes` |
| 전체 설정과 JSX 위젯 | [src/settings](src/settings), [src/widgets](src/widgets) |
| 여러 화면에서 쓰는 UI, 요청 처리, 훅 | [src/shared](src/shared) |
| 표시 언어와 번역 | [언어 선택과 표시](src/i18n/index.ts), [한국어](shared/i18n/ko.json), [영어](shared/i18n/en.json), [일본어](shared/i18n/ja.json) |
| 서버와 브라우저가 함께 쓰는 타입과 규칙 | [shared](shared) |
| 대화·기억 모델의 입출력 토큰 초기값, 기억 범위 프리셋과 검색 한도 | [shared/defaults.ts](shared/defaults.ts) |
| 서버 시작과 API 등록 | [server/index.ts](server/index.ts), [server/app.ts](server/app.ts) |
| 방 설정 변경과 답변 확정 | [호환 처리와 검증](server/chat/roomPreferences.ts), [버전·변수·영수증 저장](server/chat/finalizeAnswer.ts), [작업 기록](server/chat/jobs.ts) |
| 제공자별 생성 요청과 응답 | [공통 전송](server/models/providers.ts), [형식별 모듈](server/models/generation), [오류 처리](server/models/providerErrors.ts) |
| 대화 생성, 기억 검색, 모델 연결 | [server/chat](server/chat), [server/memory](server/memory), [server/embeddings](server/embeddings), [server/models](server/models) |
| 저장, 보안, 작품과 미디어 | [server/storage](server/storage), [server/security](server/security), [server/works](server/works), [server/media](server/media) |

화면 전용 CSS는 해당 기능 폴더에 두고 [스타일 진입점](src/app/styles.ts)에서 한 번씩 불러옵니다. 전역 선택자가 있으므로 불러오는 순서를 바꾸면 다른 화면에도 영향을 줄 수 있습니다.

## 화면 문구와 번역

- 화면에서는 `t('chat.send')`처럼 기능과 의미로 키를 정합니다. 같은 작업에 공통으로 쓰는 문구는 `common.save`처럼 공유하고 문맥에 따라 뜻이 달라지면 별도 키를 둡니다. 표현만 고칠 때는 기존 키를 유지합니다.
- 세 언어 파일에 같은 키를 넣습니다. `t('common.modelName', name)`처럼 이름과 숫자는 인자로 전달하고 각 언어의 어순에 맞춰 `{0}`, `{1}`의 위치를 정합니다. 사용자 원문, 모델 ID, 저장 값은 그대로 유지합니다.
- 언어를 바꿀 때 함께 갱신해야 하는 화면에는 `MessageKey`를 보관하고 렌더링할 때 번역합니다. [기존 메시지 처리](src/i18n/messages.ts)는 서버가 이미 문장으로 반환한 오류나 저장된 이전 기록을 읽을 때 사용합니다.
- `node --test tests/i18n.test.ts tests/i18nCoverage.test.ts`로 언어 전환, 누락·중복 키와 치환값을 확인합니다.

## 브랜치와 PR

| 대상 | 허용하는 출발 브랜치 | 목적 |
| --- | --- | --- |
| `dev` | `feat/...`, `fix/...` 등 작업 브랜치 | 변경 통합과 회귀 검사 |
| `staging` | 같은 저장소의 `dev` | 배포 후보와 Windows 실행 파일 검증 |
| `main` | 같은 저장소의 `staging` | 안정 버전과 Windows 릴리스 |

1. 최신 `origin/dev`에서 이슈별 작업 브랜치를 만드세요. 포크에서 보낸 PR도 `dev`를 대상으로 합니다.
2. 이름은 아래 커밋 유형 중 하나 뒤에 `/`와 영문 소문자·숫자·하이픈으로 쓴 설명을 붙입니다. 이슈 번호를 넣으면 관련 변경을 찾기 쉽습니다. 예를 들어 `fix/room-123`, `docs/windows-start`를 사용할 수 있습니다.
3. PR 본문에 변경 이유, 사용자가 체감할 동작, 검증 결과를 적으세요. 화면을 바꿨다면 예시 데이터로 찍은 캡처를 첨부하고 관련 [매뉴얼](manual/README.md)도 수정하세요.
4. **Echo policy**, **Echo Linux**, **Echo Windows** 검사와 리뷰 대화 해결을 마친 뒤 **Create a merge commit**으로 병합합니다. 이렇게 하면 작업 브랜치의 개별 커밋이 `dev`에 그대로 남습니다. 승격 PR에서는 병합 결과의 파일이 출발 브랜치와 같은지도 검사합니다.

세 브랜치 모두 보호 규칙이 적용되어 직접 푸시, 강제 푸시와 삭제가 차단됩니다. 개인 프로젝트이므로 필수 승인 인원은 0명입니다. 관리자는 [릴리스 가이드](docs/release.md)에서 규칙 확인 방법을 볼 수 있습니다.

### 웹 매뉴얼과 모델 카탈로그

[웹 매뉴얼과 모델 카탈로그](manual/README.md#공개-자료-갱신)는 각각 `manual`, `catalog` 브랜치에 둡니다. 두 브랜치는 앱의 승격 절차와 분리하며 서로 병합하지 않습니다. 각 운영 브랜치에 푸시하면 해당 자료만 게시됩니다. 앱 변경에 수반되는 동봉 설명서와 내장 기본값은 앱 PR에서 검토하고 정식 공개 시점에 운영 브랜치와 대조하세요.

### 커밋하고 푸시하기

한 커밋에는 함께 동작하는 변경과 테스트를 묶어 주세요. 독립적으로 검토하거나 되돌릴 수 있는 변경은 커밋을 나눕니다. 아래는 이슈 #123을 작업하고 `dev` PR을 여는 예시입니다. 첫 두 명령은 작업 시작 전에 실행하세요.

```sh
git fetch origin dev
git switch --no-track -c fix/room-123 origin/dev
# 코드를 수정하고 검증한 뒤 변경한 파일을 골라 git add로 등록합니다.
git diff --cached --check
git diff --cached
git commit -m "fix(chat): 방을 다시 열 때 등장인물 선택 상태 복원"
git push -u origin HEAD:refs/heads/fix/room-123
```

GitHub [브랜치 비교](https://github.com/kiritype/echo.ai/compare)에서 **base**는 `dev`, **compare**는 본인이 푸시한 브랜치로 선택합니다. [이슈 관리](#이슈-관리) 표에 따라 PR 본문을 작성하세요.

로컬 `commit-msg` 훅은 커밋 제목을 확인합니다. 작업 브랜치에 푸시한 뒤 `dev` 대상 PR을 열면 CI가 브랜치 이름, PR 제목과 커밋 제목을 검사합니다. PR이 열린 상태에서 `dev`가 앞서면 최신 `origin/dev`를 작업 브랜치에 병합하고 같은 브랜치로 다시 푸시하세요. 배포 태그는 [정식 릴리스 절차](docs/release.md#github-releases)에서만 따로 올립니다.

## 커밋 메시지와 PR 제목

첫 줄은 [Conventional Commits](https://www.conventionalcommits.org/ko/v1.0.0/) 형식으로 **100자 이내**로 작성하세요. 한국어와 영어를 모두 사용할 수 있습니다.

```text
feat(chat): 그룹별 등장인물 선택 추가
fix: 앱 재시작 후 선택 상태 복원
docs(manual): Windows 실행 방법 설명
refactor(storage)!: 데이터 저장 경로 변경
```

- 유형은 `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert` 중에서 고릅니다.
- 괄호 안의 범위는 선택 사항입니다. 호환성이 깨지면 `!`를 붙이고 본문에 이전 방법을 적으세요. 유형이나 범위 뒤에 콜론과 공백 하나를 넣고 요약을 씁니다.
- 본문은 빈 줄 다음에 자유롭게 작성합니다. PR 제목과 PR에 포함된 각 커밋 제목을 검사합니다. 실제 병합 커밋과 Git의 기본 `Revert "…"` 제목은 예외입니다.
- 동일 저장소에서 Dependabot이 `dev`로 보내는 `dependabot/...` 브랜치는 이름만 예외입니다. 제목 규칙은 같습니다.

로컬에서 커밋 직전에 검사하려면 기존 Git 훅 경로를 확인하고 이 저장소에서 한 번 설정하세요. Linux와 macOS에서는 필요하면 먼저 `chmod +x .githooks/commit-msg`를 실행합니다.

```sh
git config --local core.hooksPath .githooks
```

## 검증과 기여 조건

```sh
npm test
npm run build
npm run manual:check
git diff --check
```

테스트는 별도 임시 DB와 모의 모델을 사용합니다. Windows 패키지를 변경했다면 `npm run package:windows`와 `npm run smoke:windows`도 실행하세요. 기여하는 코드는 프로젝트의 [MIT 라이선스](LICENSE)로 제공할 수 있어야 합니다. 외부 자료는 출처와 이용 조건을 확인하고 필요한 고지를 함께 제출해 주세요.

개인 작품, 채팅 기록, DB, API 키, 인증 파일, 일회용 시작 링크와 세션 쿠키는 커밋이나 이슈에 포함하지 마세요. 로그와 화면 캡처도 먼저 확인하세요. Windows ZIP과 매뉴얼 빌드 결과는 CI에서 생성합니다.
