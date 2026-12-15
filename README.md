# Echo AI

Echo AI는 한 사람이 자신의 PC에서 사용하는 한국어 AI 캐릭터 채팅 앱입니다. 같은 장면에서 다른 선택을 해 보고 싶다면 대화를 분기하세요. 원래 대화를 그대로 두고, 그때까지 쌓인 기억과 인물 관계를 새 채팅방에서 이어갈 수 있습니다.

[Windows 릴리스](https://github.com/kiritype/echo.ai/releases) · [첫 채팅 가이드](https://echo-ai-manual.kiritype.workers.dev/) · [모델 연결](https://echo-ai-manual.kiritype.workers.dev/settings) · [캐릭터 만들기](https://echo-ai-manual.kiritype.workers.dev/studio) · [기억과 관계](https://echo-ai-manual.kiritype.workers.dev/memory)

![Echo AI에서 예시 작품 ‘자정의 주파수’로 대화하며 등장인물과 최근 요약을 확인하는 화면](manual/images/conversation.jpg)

## 주요 기능

- **작품 만들기** — 한 작품에 여러 인물을 추가하고 각자의 성격과 말투를 정합니다. 첫 장면과 이미지를 등록하고, 키워드에 따라 세계관 설정을 불러오는 로어북을 만들 수 있습니다.
- **등장인물 선택** — 작품에서 인물을 그룹으로 묶고 채팅방마다 한 명씩 또는 그룹별로 켜고 끕니다.
- **작품 옮기기** — 이미지까지 담은 Echo 작품 ZIP으로 한 작품씩 저장하고 불러옵니다. AtelierX에서 내보낸 원고 폴더나 ZIP도 열 수 있습니다.
- **기억과 관계** — 대화가 쌓이면 줄거리와 중요한 사실을 자동으로 정리합니다. 인물의 태도가 언제, 어떤 대화에서 달라졌는지도 확인할 수 있습니다.
- **모델 선택** — LM Studio/Bionic, Strata, OpenRouter, Vertex AI의 Gemini, OpenAI, Google Gemini, Anthropic, OpenAI 호환 API를 지원합니다. 대화와 기억 정리에 서로 다른 모델을 쓰고 채팅 중 즐겨찾기와 최근 모델 사이를 전환할 수 있습니다.
- **내 보관함** — 페르소나와 유저노트를 폴더별로 정리하고 새 채팅에 가져옵니다.
- **백그라운드 처리** — 다른 방을 열거나 탭을 닫아도 로컬 서버가 실행 중이면 답변과 기억·관계 갱신이 이어집니다.
- **대화 화면 꾸미기** — Markdown과 제한된 HTML로 장면을 표현하고, 등록한 JSX 컴포넌트로 대화 안에 버튼이나 상태창을 넣습니다.

## Windows에서 시작하기

1. [GitHub Releases](https://github.com/kiritype/echo.ai/releases)에서 `Echo-AI-windows-x64.zip`을 받아 압축을 모두 풉니다.
2. **Echo.exe**를 더블클릭하면 기본 브라우저에서 앱이 열립니다. `runtime` 폴더에 실행 환경이 포함되어 있어 Node.js나 npm을 설치할 필요가 없습니다.
3. **전체 설정 → 연결 관리**에서 로컬 모델 서버나 외부 계정을 등록하고 **모델 배정**에서 대화 모델을 선택합니다. 모델은 별도로 준비하세요.
4. 대화 목록에서 작품을 만들거나 가져온 뒤 **새 채팅**을 누릅니다. 처음에는 예시 작품도 선택할 수 있습니다.

사용 중에는 실행 창을 열어 두세요. **사용 설명서**를 누르면 동봉된 매뉴얼을 볼 수 있습니다. 생성과 기억 저장이 끝나면 실행 창에서 **종료**를 누르세요.

## 소스에서 실행하기

개발 환경은 Node.js 24와 npm을 사용합니다.

```sh
git clone https://github.com/kiritype/echo.ai.git
cd echo.ai
npm ci
npm run build
npm start
```

[로컬 Echo](http://127.0.0.1:3210/)를 열고 위와 같이 모델과 작품을 준비하세요.

## 데이터와 개인정보

Windows 실행 파일은 `%LOCALAPPDATA%\EchoAI\data`에, 소스에서 실행한 앱은 기본적으로 저장소의 `data/`에 작품과 대화를 저장합니다. 기존 자료는 자동으로 옮겨지지 않습니다. [백업과 이전 방법](https://echo-ai-manual.kiritype.workers.dev/#저장-위치와-백업)을 확인하세요.

외부 API를 선택하면 해당 제공자에게 프롬프트와 대화, 기억 등이 전송됩니다. 로컬에서만 사용하려면 대화 생성과 기억 정리에 로컬 모델을 선택하세요.

## 개발과 문서

개발 서버는 `npm run dev`, 테스트는 `npm test`로 실행합니다. [웹 매뉴얼](https://echo-ai-manual.kiritype.workers.dev/)은 온라인에서 바로 읽을 수 있습니다. 원고 수정과 로컬 미리보기는 [매뉴얼 관리 가이드](manual/README.md)를 참고하세요.

[기여 방법과 커밋 규칙](CONTRIBUTING.md) · [Windows 빌드와 릴리스](docs/release.md) · [MIT 라이선스](LICENSE)
