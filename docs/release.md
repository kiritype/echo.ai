# Echo AI 릴리스 운영

## 이슈에서 정식 배포까지

이슈별로 작업 브랜치를 만들고 작은 단위로 커밋합니다. [기여 안내](../CONTRIBUTING.md#이슈-관리)에 따라 PR마다 이슈를 연결하세요. 모든 병합은 **Create a merge commit**으로 진행합니다.

| 시점 | 자동으로 하는 일 | 다음 단계로 가기 전 확인 |
| --- | --- | --- |
| 작업 브랜치 → `dev` PR | 브랜치·제목·커밋 검사, Linux 테스트와 빌드, 동봉 매뉴얼과 내장 카탈로그 검사, Windows 패키징과 실행 검사 | 최신 `dev` 반영, 개별 커밋과 이슈의 완료 조건 검토 |
| `dev` → `staging` PR | 위 세 검사와 시험 병합 결과의 파일 비교 | 병합 후 `staging` 푸시로 만든 Windows ZIP과 커밋 SHA 확인 |
| `staging` → `main` PR | 같은 검사와 파일 비교 | 후보에서 확인한 이슈만 닫기, `main` CI 확인 |
| `main` 병합 커밋에 새 `vX.Y.Z` 태그 푸시 | 버전과 이력 확인, Linux·Windows 재검증, GitHub Release와 ZIP·체크섬 게시 | 공개 ZIP 다운로드와 검증, 이슈에 배포 버전과 링크 기록 |

승격할 때는 앞선 병합 때문에 커밋 SHA가 달라도 괜찮습니다. **Echo policy**는 PR의 출발 브랜치와 GitHub가 만든 시험 병합 커밋의 파일을 비교합니다. 차이가 있다면 승격을 멈추고 어떤 변경이 빠졌는지 확인한 뒤 `dev` PR부터 반영하세요.

## GitHub 보호 규칙 확인과 최초 등록

`kiritype/echo.ai`의 기본 브랜치는 `main`입니다. `main`, `staging`, `dev`에 보호 규칙이 적용되어 있습니다. 관리자는 GitHub CLI에 로그인한 뒤 `npm run github:setup -- --check`로 세 브랜치와 규칙을 확인하세요.

아래 절차는 최초 등록용입니다. 빈 저장소는 최초 커밋이 올라간 뒤 다른 브랜치를 만들 수 있습니다. 최초 등록 커밋도 `ci: Windows 릴리스와 매뉴얼 검증 추가`처럼 [커밋 규칙](../CONTRIBUTING.md)을 지켜 주세요. 검사기를 도입하기 전의 이력은 최초 푸시 검사에서 제외됩니다.

1. 첫 `main` 푸시 전에 변경 목록과 제외 파일을 검토하세요. Windows에서 훅을 처음 등록할 때는 `git add --chmod=+x .githooks/commit-msg`로 실행 비트를 함께 기록합니다.
2. GitHub Actions에서 **Echo policy**, **Echo Linux**, **Echo Windows**가 모두 성공했는지 확인합니다. 관리자 권한으로 GitHub CLI에 로그인하고 병합 커밋을 허용하세요.
3. 아래 명령으로 계획을 검토한 뒤 한 번 적용합니다. GitHub CLI는 현재 로그인한 계정을 사용합니다.

```sh
npm run github:setup
npm run github:setup -- --apply
npm run github:setup -- --check
```

기본 명령은 계획만 출력하고 `--check`는 원격 설정을 읽기만 합니다. `--apply`는 해당 저장소 ID와 최신 `main`의 검사 결과를 확인하고 없는 `staging`과 `dev`를 같은 커밋에서 생성합니다. 기존 브랜치 위치와 다른 규칙은 유지합니다. 같은 이름의 보호 규칙이 예상과 다르면 내용을 덮어쓰지 않고 중단합니다. 중단 후 같은 명령을 다시 실행할 수 있습니다.

세 브랜치에서 PR, 세 가지 GitHub Actions 검사, 리뷰 대화 해결을 요구하며 강제 푸시와 삭제를 막습니다. 승인 인원은 0명으로 설정했습니다. `dev`만 병합 전 최신 상태를 요구합니다. `dev → staging → main` 승격은 PR의 병합 결과를 검사하고 병합 커밋을 유지합니다. 설정은 [관리 스크립트](../scripts/setup-github.ts)와 [GitHub 규칙 API](https://docs.github.com/en/rest/repos/rules)를 참고하세요.

## Windows x64 패키지

Windows x64에서 Node.js 24.16.0 이상 x64와 .NET Framework 4.x C# 컴파일러를 사용합니다. 빌드에 사용한 Node.js가 그대로 동봉되므로 [Windows 종료 오류가 수정된 24.20.0](https://nodejs.org/en/blog/release/v24.20.0) 이상의 최신 24.x를 권장합니다. **개인 PC** 모드는 Windows PowerShell의 .NET Framework를 통해 현재 사용자의 DPAPI를 사용합니다. 루트에서 다음 명령을 실행하세요.

```sh
npm ci
npm test
npm run package:windows
npm run smoke:windows
```

`release/`에 `Echo-AI-windows-x64.zip`과 같은 이름의 `.sha256` 파일이 생깁니다. 압축을 모두 풀고 `Echo.exe`를 열면 됩니다. 실행 환경, 사용 설명서, 기억 검색용 multilingual-e5-small INT8과 CPU용 ONNX Runtime이 들어 있습니다. 대화 생성 모델과 사용자 DB는 포함되지 않습니다. 실행 파일에 코드 서명은 적용하지 않습니다.

`npm run package:windows`는 빌드 전에 [고정 버전과 SHA-256](../server/embeddings/embeddingModel.ts)을 확인하고 빠진 모델 파일을 공개 저장소에서 받습니다. 오프라인 빌드 시에는 먼저 `npm run embeddings:prepare -- "모델 파일 폴더"`로 세 파일을 준비하세요. 앱은 실행 중에 모델을 다운로드하지 않습니다. 스모크 테스트는 ZIP에 포함된 모델로 한국어 의역 검색을 검증합니다.

스모크 테스트는 임시 경로에 압축을 풀고 PATH에서 Node.js를 제외합니다. 별도 DB로 실행 파일의 시작, 포트 충돌, 중복 실행, 일회용 링크와 세션, 이미지 처리, 모의 대화와 기억, 종료 및 재시작을 확인합니다. 개인 PC 모드로 전환한 뒤 재시작해서 키 복원과 삭제를 검사하고, 비밀번호 모드에서 Windows 잠금 알림을 모의로 보내 잠금과 해제를 확인합니다.

배포 전에 별도 Windows 환경에서 다음 동작을 직접 확인하세요.

1. `Echo.exe`를 시작하면 실행 창이나 브라우저가 뜨지 않고 알림 영역에 **Echo AI** 아이콘이 하나만 나타납니다. 숨겨진 아이콘도 확인하세요.
2. 트레이 아이콘 우클릭 메뉴에는 **브라우저 열기**와 **종료**만 있습니다. **브라우저 열기**, 아이콘 더블클릭, `Echo.exe` 재실행으로 각각 새 일회용 링크가 열리고 서버는 하나만 실행됩니다.
3. 브라우저 오른쪽 위 **⋯ → 사용 설명서**로 동봉한 문서가 새 탭에 열립니다. **업데이트 확인**과 **프로그램 설정**도 같은 메뉴에서 확인하세요.
4. Windows를 실제로 잠갔다가 다시 열어 자동 잠금 설정대로 동작하는지 확인하세요. 브라우저 탭을 닫으면 서버가 유지되고 트레이의 **종료**를 누르면 서버와 아이콘이 사라집니다.
5. 이전 형식의 테스트 자료를 새 버전에서 읽고 재시작한 뒤에도 그대로 유지되는지 확인하세요.

암호화한 DB는 실행 중 메모리에서 사용하며 변경 사항을 AES-256-GCM으로 암호화한 스냅샷으로 교체합니다. 이전 버전으로 돌아가야 한다면 서버를 종료하고 해당 버전에서 백업해 둔 데이터 폴더 전체를 복원하세요.

## 배포 후보와 정식 버전

현재 배포 후보는 `staging`의 커밋 SHA로 구분합니다. 수정이 필요하면 작업 브랜치에서 시작해 다시 승격하고 새 후보를 검증하세요. 후보와 정식 패키지는 각각 빌드하므로 ZIP의 SHA-256은 달라질 수 있습니다. 각 빌드에 동봉한 체크섬을 사용하세요.

공개 시험판은 `X.Y.Z-rc.N` 형식으로 1부터 시작하는 후보 번호를 붙입니다. npm과 잠금 파일, 동봉 매뉴얼의 변경 기록에 정확한 버전을 적고 아래 정식 절차의 1~2단계를 거칩니다. 시험판 이슈는 열어 둡니다.

1. 검증한 커밋이 현재 `origin/staging`과 같고 같은 태그가 없는지 확인합니다. 해당 커밋에만 `vX.Y.Z-rc.N` 형식의 태그를 만들어 푸시합니다. 시험판은 `main`에 병합하지 않습니다.
2. 태그 CI는 버전과 staging 커밋을 확인하고 검증한 ZIP과 체크섬을 GitHub 사전 릴리스로 게시합니다. 공개 파일을 다시 내려받아 검사하고 Latest와 앱의 정식 업데이트 경로가 기존 버전을 유지하는지 확인합니다.
3. 릴리스 본문과 시험판 공지에 시험할 기능, 정식판과의 데이터 공유, 종료 후 전체 백업, 복원 방법과 제보 링크를 적습니다. 자세한 안내는 해당 태그의 변경 기록과 동봉 매뉴얼을 연결합니다.
4. 수정판은 다음 후보 번호를 사용합니다. 정식 전환 시 후보 접미사를 빼고 매뉴얼과 날짜를 갱신한 뒤 새 빌드로 정식 절차를 처음부터 진행합니다.

## GitHub Releases

`Echo.exe`는 **시작할 때 자동 확인**이 켜져 있으면 시작할 때 [GitHub 최신 릴리스 API](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)에서 `kiritype/echo.ai`의 정식 릴리스 하나를 조회합니다. 현재 버전은 빌드 시 `package.json`에서 실행 파일과 내장 서버에 함께 넣습니다. 숫자로 비교해 더 큰 `vX.Y.Z`만 다운로드 대상으로 표시하므로 같은 버전의 파일을 교체해도 업데이트로 표시되지 않습니다.

릴리스에는 `Echo-AI-windows-x64.zip`(최대 512 MiB)과 `Echo-AI-windows-x64.zip.sha256`이 각각 하나씩 필요합니다. 사용자가 **ZIP 받기**를 누르면 조회한 [파일 ID로 다운로드](https://docs.github.com/en/rest/releases/assets#get-a-release-asset)합니다. ZIP의 크기와 SHA-256을 검사하며 GitHub에서 제공하는 ZIP의 `digest`가 있다면 이 값도 일치해야 합니다. 해시 검사는 코드 서명을 대신하지 않습니다. 실행 중인 파일을 덮어쓰거나 새 버전을 자동 실행하지 않습니다.

`npm test`는 모의 GitHub 응답으로 버전 판정, 다운로드, 취소, 오류와 검증을 검사합니다. `npm run smoke:windows`의 `--probe` 모드에서는 자동 조회가 꺼집니다. 배포 후 이전 버전에서 [브라우저 오른쪽 위 앱 메뉴](../manual/images/app-menu.jpg)를 열고 **업데이트 확인 → ZIP 받기 → 폴더 열기**로 새 버전을 확인하세요. 같은 버전을 쓰고 있었다면 GitHub Releases에서 ZIP을 직접 받으세요.

배포 전에는 [이슈 관리 절차](../CONTRIBUTING.md#이슈-관리)에 따라 릴리스 대상 이슈를 같은 버전의 마일스톤에 묶습니다. 기존 자료를 읽지 못하거나 대화를 잃는 문제, 개인 자료 유출, 앱 시작 실패가 남아 있으면 공개를 보류하세요. 배포 후보에서 예시 작품과 기존 형식의 테스트 DB로 재현 순서를 확인하고, 방 전용 인물과 표정이 재시작 후 유지되며 작품 ZIP에는 포함되지 않는지도 점검합니다.

1. `dev`에서 만든 작업 브랜치에서 `npm version 0.1.1 --no-git-tag-version`처럼 배포할 버전으로 `package.json`과 `package-lock.json`을 맞춥니다. 이미 버전이 맞으면 건너뜁니다. 변경은 PR로 통합합니다.
2. `dev → staging` PR 병합 후 [Echo CI](https://github.com/kiritype/echo.ai/actions/workflows/ci.yml)의 `staging` 푸시 실행에서 `echo-windows-x64` 아티팩트를 받습니다. 안에 든 ZIP과 체크섬을 확인하고 위의 Windows 검사를 진행하세요. 아티팩트는 14일간 보관합니다. 검증한 SHA와 실행 링크는 `staging → main` PR에 남기세요. 검증 중 `staging`이 바뀌면 새 후보로 다시 확인합니다.
3. `staging → main` PR을 병합한 후 `main`의 CI 결과와 병합 SHA를 확인합니다. 아래의 `v0.1.1`은 예시이므로 매번 새 버전으로 바꾸세요.

```sh
git fetch origin main staging --tags
git log -1 --oneline origin/staging
git log -1 --oneline origin/main
git diff --exit-code origin/staging origin/main
git ls-remote --tags origin refs/tags/v0.1.1
```

출력된 `staging` 커밋이 검증한 후보와 같고 `main` 커밋이 확인한 병합 결과와 일치해야 합니다. 파일 차이와 기존 태그가 모두 없으면 해당 태그 하나만 푸시합니다.

```sh
git tag -a v0.1.1 origin/main -m "Echo AI v0.1.1"
git push origin refs/tags/v0.1.1
```

버전 태그를 새로 푸시하면 [Echo CI](../.github/workflows/ci.yml)가 태그 형식, npm 버전, `main` 포함 여부를 검사합니다. Linux에서 테스트·앱 빌드·동봉 매뉴얼 및 내장 카탈로그 검사를 실행하고 Windows에서 테스트·패키징·실행 검사를 진행합니다. 두 작업이 모두 통과하면 테스트한 ZIP과 SHA-256을 받아 해시와 태그 커밋을 다시 확인하고 [GitHub Release](https://cli.github.com/manual/gh_release_create)를 생성합니다.

공개 작업만 `contents: write` 권한을 사용합니다. PR이나 일반 브랜치 푸시, 수동 실행에서는 릴리스를 게시하지 않습니다. 일시적인 실패는 원인을 확인하고 같은 태그의 실행을 재시도하세요. 이미 공개한 태그를 이동하거나 파일을 교체하지 마세요. 코드나 배포 파일을 고칠 때는 새 버전으로 배포합니다. 예를 들어 `0.1.0`의 호환되는 오류 수정은 `0.1.1`, 기능 추가는 `0.2.0`으로 구분합니다.

## 웹 자료 운영

[웹 매뉴얼과 모델 카탈로그](../manual/README.md#공개-자료-갱신)는 독립적으로 게시합니다. 앱 후보를 만들 때 [동봉본 검증](../manual/README.md#앱-동봉본-검증)에 따라 기준 커밋과 차이를 확인합니다. 앱 브랜치 승격이나 태그 발행으로 웹 자료를 갱신하지 않습니다.

- 정식 공개 시점에 동봉본의 원고·캡처와 변경 기록을 `manual` 브랜치에 반영하고 검증 후 푸시합니다. [변경 기록](https://echoai.cftm.net/changelog)의 날짜와 버전, 시작하기와 채팅하기의 검색·링크·캡처 확대를 확인합니다.
- `catalog` 브랜치의 원고 하나에서 직결·OpenRouter 요금, 한도, 추론 단계, 서치챗과 [모델 기능](labs.md#모델-기능) 지원 근거와 검증 결과를 관리합니다. 앱 내장본과 `dist/model-catalog-v3.json`을 비교합니다. [v2](https://catalog.echoai.cftm.net/model-catalog-v2.json)는 `openrouter`, `cacheOptimization`과 최상위 `flex`를 제외하고 [v1](https://catalog.echoai.cftm.net/model-catalog-v1.json)은 `searchChat`도 제외합니다. 세 파일의 `revision`과 기준일 및 OpenRouter 목록의 독립 기준일을 대조하고 오류를 되돌릴 때도 새 `revision`을 사용합니다.
- 실험실의 공식 지원 확인일과 별도 검증일을 구분합니다. 로컬의 **적중 확인**과 **Flex 적용 확인** 기록은 공개하지 않습니다. 최적화의 검증일은 실제 답변 품질·비용·캐시 읽기량을 비교한 뒤에, Flex 검증일은 요청 등급·실제 적용 등급·요금을 대조한 뒤에 기록합니다.
- 형식별 앱에서 모델 목록을 새로고침하고 전체 설정을 저장해 추론 단계와 단가를 대조합니다. v2 이상에서 서치챗 지원 여부와 검색 단가를 확인합니다. v3에서는 실험실의 두 목록과 방별 선택을 대조하고, 지원이 중단된 방에서 기존 Flex 선택을 일반으로 되돌릴 수 있는지 확인합니다.
