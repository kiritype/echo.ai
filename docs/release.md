# Echo AI 릴리스 운영

## GitHub 최초 등록

`kiritype/echo.ai`의 기본 브랜치는 `main`입니다. 빈 저장소는 최초 커밋이 올라간 뒤 다른 브랜치를 만들 수 있습니다. 최초 등록 커밋도 `ci: Windows 릴리스와 매뉴얼 검증 추가`처럼 [커밋 규칙](../CONTRIBUTING.md)을 지켜 주세요. 검사기를 도입하기 전의 이력은 최초 푸시 검사에서 제외됩니다.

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

Windows x64에서 Node.js 24 x64와 .NET Framework 4.x C# 컴파일러를 사용합니다. 루트에서 다음 명령을 실행하세요.

```sh
npm ci
npm test
npm run package:windows
npm run smoke:windows
```

`release/`에 `Echo-AI-windows-x64.zip`과 같은 이름의 `.sha256` 파일이 생깁니다. 압축을 모두 풀고 `Echo.exe`를 열면 됩니다. 실행 환경과 사용 설명서가 들어 있으며, 모델과 사용자 DB는 포함되지 않습니다. 실행 파일에 코드 서명은 적용하지 않습니다.

스모크 테스트는 임시 경로에 압축을 풀고 PATH에서 Node.js를 제외합니다. 별도 DB로 실행 파일의 시작, 포트 충돌, 중복 실행, 이미지 처리, 모의 대화와 기억, 종료 및 재시작을 확인합니다. 배포 전에는 기본 브라우저 자동 열기, 실행 창의 **사용 설명서**와 **종료**, 새 버전에서 기존 자료 읽기도 별도로 확인하세요.

## GitHub Releases

1. `dev`에서 만든 작업 브랜치에서 `npm version 0.1.0 --no-git-tag-version`처럼 배포할 버전으로 `package.json`과 `package-lock.json`을 맞춥니다. 이미 버전이 맞으면 건너뜁니다. 변경은 PR로 통합합니다.
2. `dev → staging` PR 병합 후 Actions 실행의 `echo-windows-x64` 아티팩트로 배포 후보를 점검합니다. 브랜치 푸시와 수동 실행에서 생성하는 아티팩트는 14일간 보관합니다.
3. `staging → main` PR을 병합하고 배포할 커밋을 확인합니다. 아래는 버전 `0.1.0`을 실제 공개할 때 사용하는 예시입니다.

```sh
git fetch origin main --tags
git tag -a v0.1.0 origin/main -m "Echo AI v0.1.0"
git push origin refs/tags/v0.1.0
```

버전 태그를 새로 푸시하면 [Echo CI](../.github/workflows/ci.yml)가 태그 형식, npm 버전, `main` 포함 여부를 검사합니다. Linux에서 테스트·앱 빌드·Worker 배포 사전 검사를 실행하고 Windows에서 테스트·패키징·실행 검사를 진행합니다. 두 작업이 모두 통과하면 테스트한 ZIP과 SHA-256을 받아 해시와 태그 커밋을 다시 확인하고 [GitHub Release](https://cli.github.com/manual/gh_release_create)를 생성합니다.

공개 작업만 `contents: write` 권한을 사용합니다. PR이나 일반 브랜치 푸시, 수동 실행에서는 릴리스를 게시하지 않습니다. 실패한 작업은 원인을 확인하고 같은 태그의 실행을 재시도하세요. 코드 변경이 필요한 경우 새 버전을 사용하세요.

[웹 매뉴얼](https://echo-ai-manual.kiritype.workers.dev/)은 앱과 별도로 관리합니다. 운영자는 [직접 게시](../manual/README.md#cloudflare에-직접-게시하기)하거나 [Workers Builds](../manual/README.md#cloudflare-workers-builds-연결)를 연결해 `main` 푸시 때 게시할 수 있습니다. Windows 배포 태그는 필요하지 않습니다.
