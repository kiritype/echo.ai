# Echo 웹 매뉴얼

이 브랜치에서 [Echo 사용 설명서](https://echoai.cftm.net/)를 관리합니다. **`manual` 브랜치에 푸시하면 운영 사이트가 자동으로 갱신됩니다.** 게시 전에 공개할 원고와 캡처만 커밋했는지 확인하세요.

## 작업과 검증

전용 작업 폴더가 필요하면 아래 명령으로 이 브랜치만 복제합니다.

```sh
git clone --branch manual --single-branch https://github.com/kiritype/echo.ai.git echo-manual
cd echo-manual
npm ci
```

Node.js 24.16.0 이상의 24.x와 npm을 사용합니다. 이미 작업 폴더가 있다면 `git branch --show-current`가 `manual`인지 확인하고 `git pull --ff-only`로 최신 내용을 받으세요.

| 명령 | 확인할 내용 |
| --- | --- |
| `npm run manual:build` | 원고의 내부 링크와 그림을 검사한 뒤 `manual/dist/`에 HTML, 검색 색인, 사이트맵과 정적 파일을 만듭니다. |
| `npm run manual:preview` | 빌드와 서버 시작 후 브라우저에서 [로컬 미리보기](http://127.0.0.1:3230/)를 여세요. 서버는 Ctrl+C로 종료합니다. |
| `npm run manual:check` | Wrangler가 빌드와 배포 파일 구성을 검사합니다. 이 명령은 게시하지 않습니다. |

원고는 [manual/pages](manual/pages/)에, 예시 화면은 [manual/images](manual/images/)에 둡니다. 새 장은 [빌드 스크립트](manual/build.mjs)의 `menu`에 등록하세요. 제목을 변경하거나 다른 장으로 옮기면 [이전 링크 목록](manual/redirects.mjs)을 갱신합니다. 정식 릴리스의 변경 사항은 [변경 기록](manual/pages/changelog.md)에 버전, 날짜와 함께 적습니다.

공개용 화면에는 예시 데이터만 사용하세요. 수정 후 첫 화면, 변경한 장의 검색 결과, 모바일 목차, 그림 확대와 링크를 확인합니다. 오프라인 열람은 `manual/dist/` 전체를 복사한 뒤 `index.html`을 열면 됩니다.

## 자동 게시

Cloudflare Workers Builds에서 `kiritype/echo.ai`의 프로덕션 브랜치를 `manual`로 지정합니다. Worker 이름은 `echo-ai-manual`, 빌드 루트는 저장소 루트입니다. 별도 빌드 명령을 비워 두면 배포 명령 `npx wrangler deploy`가 [Wrangler 설정](wrangler.jsonc)에 따라 빌드하고 `manual/dist/`만 게시합니다.

검증한 변경을 커밋한 뒤 `git push origin manual`로 게시합니다. Cloudflare에서 해당 커밋의 운영 배포 성공을 확인하고 [첫 화면](https://echoai.cftm.net/)과 [변경 기록](https://echoai.cftm.net/changelog), 수정한 페이지를 확인하세요. 수정이 필요한 경우 해당 변경을 되돌리는 새 커밋을 검증해 다시 푸시합니다.

## Google Search Console

빌드할 때마다 목차에서 [사이트맵](https://echoai.cftm.net/sitemap.xml)을 생성합니다. 시작하기는 `/`, 나머지 장은 `/changelog`처럼 확장자 없는 공개 주소로 한 번씩 포함합니다. [로컬 미리보기](http://127.0.0.1:3230/sitemap.xml)에서도 사이트맵 안의 주소는 운영 사이트를 가리킵니다.

처음 게시한 뒤 사이트맵과 각 장이 리디렉션 없이 열리는지 확인하세요. 사이트 소유자가 [Search Console의 사이트맵 보고서](https://support.google.com/webmasters/answer/7451001?hl=ko)에서 `https://echoai.cftm.net/sitemap.xml`을 제출하면 Google이 주기적으로 다시 읽습니다.
