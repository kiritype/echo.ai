# Echo AI에 기여하기

작은 변경부터 환영합니다. 오류를 제보할 때는 실행 방식, 운영체제, 재현 순서, 기대한 결과와 실제 결과를 적어 주세요. 작품이나 대화가 필요한 경우에는 예시 작품이나 직접 만든 짧은 예제를 사용하세요.

## 이슈 관리

기존 이슈를 먼저 검색한 뒤 같은 증상이 있으면 재현 환경과 버전을 덧붙여 주세요. 새 이슈는 [오류 제보 또는 기능 제안](https://github.com/kiritype/echo.ai/issues/new/choose) 양식을 사용합니다. 공개 이슈에는 API 키, 실행 링크, DB, 개인 작품과 대화 내용을 올리지 마세요.

작업 PR에서 `Refs #123`처럼 이슈를 연결합니다. 배포 후보에서 재현 순서를 다시 확인한 뒤 해결이 확인된 이슈를 `main` 승격 PR의 `Closes #123`으로 연결하세요. 릴리스 후 해당 이슈에 실제 배포 버전과 링크를 남깁니다.

## 개발 환경

Node.js 24.16.0 이상(최신 24.x 권장), npm, Git을 준비하고 저장소 루트에서 실행합니다. 별도 데이터 폴더가 필요하면 첫 실행 전에 아래 예시처럼 `ECHO_DATA_DIR`을 지정하세요.

```sh
npm ci
npm run dev
```

터미널에 표시된 일회용 시작 링크로 앱을 여세요. 새 링크가 필요하면 같은 터미널에서 `Enter`를 누르세요. 테스트는 별도 임시 DB와 모의 모델을 사용합니다. PowerShell에서 앱을 별도 데이터 폴더로 실행하는 예시입니다.

```powershell
$env:ECHO_DATA_DIR = "$PWD\tmp\dev-data"
npm run dev
```

## 브랜치와 PR

| 대상 | 허용하는 출발 브랜치 | 목적 |
| --- | --- | --- |
| `dev` | `feat/...`, `fix/...` 등 작업 브랜치 | 변경 통합과 회귀 검사 |
| `staging` | 같은 저장소의 `dev` | 배포 후보와 Windows 실행 파일 검증 |
| `main` | 같은 저장소의 `staging` | 안정 버전과 웹 매뉴얼 운영 |

1. 최신 `dev`에서 `git switch -c feat/character-search`처럼 작업 브랜치를 만드세요. 포크에서 보낸 PR도 `dev`를 대상으로 합니다.
2. 이름은 아래 커밋 유형 중 하나 뒤에 `/`와 영문 소문자·숫자·하이픈으로 쓴 설명을 붙입니다. 예를 들어 `fix/room-123`, `docs/windows-start`를 사용할 수 있습니다.
3. PR 본문에 변경 이유, 사용자가 체감할 동작, 검증 결과를 적으세요. 화면을 바꿨다면 예시 데이터로 찍은 캡처를 첨부하고 관련 [매뉴얼](manual/README.md)도 수정하세요.
4. 세 CI 검사와 리뷰 대화 해결을 마친 뒤 **Create a merge commit**으로 병합합니다. `dev` 대상 PR은 최신 `dev`를 반영하세요. 장기 브랜치 간에는 커밋 이력을 유지해 순서대로 승격합니다.

세 브랜치 모두 보호 규칙이 적용되어 직접 푸시, 강제 푸시와 삭제가 차단됩니다. 개인 프로젝트이므로 필수 승인 인원은 0명입니다. 관리자는 [릴리스 가이드](docs/release.md)에서 규칙 확인 방법을 볼 수 있습니다.

### 커밋하고 푸시하기

한 커밋에는 함께 동작하는 변경과 테스트를 묶어 주세요. `git diff --cached`로 공개할 파일과 내용을 확인하고, 작업 브랜치만 명시해서 푸시하세요. 아래 예시에서 첫 두 명령은 작업 시작 전에 실행합니다.

```sh
git fetch origin dev
git switch --no-track -c fix/room-123 origin/dev
# 코드를 수정하고 검증한 뒤 변경한 파일을 골라 git add로 등록합니다.
git diff --cached --check
git diff --cached
git commit -m "fix(chat): 방을 다시 열 때 등장인물 선택 상태 복원"
git push -u origin HEAD:refs/heads/fix/room-123
```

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

Windows 패키지를 변경했다면 `npm run package:windows`와 `npm run smoke:windows`도 실행하세요. 기여하는 코드는 프로젝트의 [MIT 라이선스](LICENSE)로 제공할 수 있어야 합니다. 외부 자료는 출처와 이용 조건을 확인하고 필요한 고지를 함께 제출해 주세요.

개인 작품, 채팅 기록, DB, API 키, 인증 파일, 일회용 시작 링크와 세션 쿠키는 커밋이나 이슈에 포함하지 마세요. 로그와 화면 캡처도 먼저 확인하세요. Windows ZIP과 매뉴얼 빌드 결과는 CI에서 생성합니다.
