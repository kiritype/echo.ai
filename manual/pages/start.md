# 시작하기

처음이라면 PC에서 [Echo AI를 실행](start.md#설치-및-실행)하고 [AI 첫 설정](start.md#ai-첫-설정)에서 Google AI Studio 또는 OpenRouter 중 하나를 연결하세요. 내 PC에서 모델을 실행하고 있다면 [로컬 모델 연결](start.md#모델-서버-준비하기)을 따라 하세요.

앱은 브라우저의 언어 설정을 따릅니다. 잠금·로그인 화면이나 **⋯ → 프로그램 설정**에서 [표시 언어](settings.md#표시-언어)를 한국어, English, 日本語 중 하나로 바꿀 수 있습니다.

- [**Google AI Studio로 시작하기** Gemini API 키 · 무료 등급 · 선불 충전](start.md#google-ai-studio로-시작하기)
- [**Vertex AI로 시작하기** Google Cloud 결제 · PC 인증](start.md#vertex-ai로-시작하기)
- [**OpenRouter로 시작하기** 여러 모델 · 브라우저 승인 · 충전](start.md#openrouter로-시작하기)

이 페이지 위쪽의 **Google AI Studio 첫 설정** 또는 **OpenRouter 첫 설정**을 누르면 선택한 서비스의 설정 화면만 순서대로 볼 수 있습니다. OpenRouter에서는 브라우저 승인과 기존 키 입력 중 한 가지를 선택하세요. **그림으로 따라하기**는 설치와 첫 대화를 포함한 이 장의 모든 화면을 보여 줍니다. 그림을 누르면 원본 크기로 볼 수 있습니다. 그림 속 모델 목록과 요금, 첫 답변은 예시입니다.

[AI 첫 설정](start.md#ai-첫-설정)에서 모델까지 골랐다면 [작품 등록](start.md#작품-등록하기) → [새 채팅 시작](start.md#작품과-내-역할-고르기) → [첫 답변 확인](start.md#첫-답변-확인하기) 순서로 진행하세요. 연결만 저장했다면 [모델 배정](start.md#모델-연결)부터 시작하세요.

## 설치 및 실행

처음 설치한다면 아래 순서로 진행하세요. 이미 사용 중이라면 [변경 기록](changelog.md)에서 새 기능을 확인하세요.

### Windows x64 실행 파일

1. [Windows용 ZIP 다운로드](https://github.com/kiritype/echo.ai/releases/latest/download/Echo-AI-windows-x64.zip)를 누르세요. [GitHub Releases](https://github.com/kiritype/echo.ai/releases/latest)에서 직접 찾을 때는 **Assets**에서 `Echo-AI-windows-x64.zip`을 고르세요.
2. 사용 중인 Echo가 있다면 우선 종료하고 [데이터 폴더 전체를 백업](start.md#이전-버전에서-옮겨-오기)하세요.
3. ZIP을 우클릭해 **압축 풀기**로 새 폴더에 모두 푸세요. `runtime` 폴더를 그대로 두고 그 옆의 **Echo.exe**를 더블클릭하세요.
4. Echo는 시스템 트레이에서 시작합니다. 작업 표시줄 시계 옆 **Echo AI** 아이콘을 우클릭해 **브라우저 열기**를 선택하세요. 아이콘이 안 보이면 `^`를 눌러 숨겨진 아이콘을 확인하세요.

트레이 아이콘을 더블클릭하거나 실행 중에 `Echo.exe`를 다시 열어도 새 일회용 링크로 기본 브라우저가 열립니다.

Echo에는 [오래된 기억을 찾는 의미 검색 모델](memory.md#과거-대화-검색)이 포함돼 있습니다. 외부 서비스를 연결하면 대화와 기억 정리에 쓸 모델을 PC에 따로 설치할 필요가 없습니다.

### 처음 열 때 보호 방식 선택하기

브라우저에 ‘내 데이터를 어떻게 보호할까요?’가 보이면 원하는 방식을 선택하고 **계속하기**를 누르세요. 이후 **전체 설정 → 보안 및 개인정보**에서 변경할 수 있습니다.

![처음 실행할 때 Windows 계정 보호, 비밀번호 보호, 이번 실행만 사용 중에서 선택하는 화면](../images/security-start.jpg)

| 사용 환경 | 추천 설정 |
| --- | --- |
| Windows 계정을 혼자 사용 | **개인 PC**를 선택하세요. API 키를 암호화해 기억할 수 있습니다. 대화도 보호하려면 **작품·대화·이미지와 앱 백업 암호화**를 켜세요. |
| 여러 사람이 같은 계정을 사용 | **비밀번호로 보호**를 선택하고 10자 이상의 비밀번호를 두 번 입력하세요. 앱이 잠기면 비밀번호로 열 수 있습니다. |
| 키를 저장하고 싶지 않음 | **키를 이번 실행에서만 사용**하면 서버를 종료할 때 키가 사라집니다. 대화는 암호화 없이 저장됩니다. 대화도 보호하려면 비밀번호 방식을 선택하고 **API 키 암호화 저장**을 끄세요. |

![비밀번호로 보호를 선택했다면 두 칸에 같은 비밀번호를 입력하고 잠금 시간을 정하세요.](../images/security-password.jpg)

> 비밀번호를 잊으면 암호화한 자료를 복구할 수 없습니다. 안전한 곳에 따로 보관하세요. 일회용 시작 링크는 5분 안에 여세요. 링크를 다른 사람에게 보내거나 화면 캡처에 포함하지 마세요.

## AI 첫 설정

새로 설치한 PC에서 보호 방식을 정하면 **AI 첫 설정**이 한 번 열립니다. **서비스 → 연결 → 모델 → 완료** 순서로 진행하세요. 이미 모델이 설정된 PC에서는 [전체 설정 → 모델 배정](start.md#모델-연결)에서 바꿀 수 있습니다. API 키 입력과 브라우저 승인은 Echo를 실행한 PC에서만 할 수 있습니다.

![Google AI Studio와 OpenRouter 중 사용할 서비스를 선택하세요. 로컬 모델과 Vertex AI는 다른 연결에서 엽니다.](../images/tutorial-start.jpg)

- Gemini를 직접 사용하려면 [Google AI Studio 연결](start.md#첫-설정에서-google-ai-studio-연결하기)을 선택하세요.
- 한 계정에서 여러 회사의 모델을 고르려면 [OpenRouter 연결](start.md#첫-설정에서-openrouter-연결하기)을 선택하세요.
- **다른 연결**의 [LM Studio·Strata](start.md#모델-서버-준비하기)와 [Vertex AI](start.md#vertex-ai로-시작하기)는 전체 설정의 연결 관리로 이동합니다.

### 나중에 설정하거나 이어서 시작하기

작품부터 준비하려면 **나중에 설정하기** 또는 오른쪽 위 **닫기**를 누르세요. 다음에 같은 브라우저로 열면 안내가 자동으로 뜨지 않습니다. 두 모델을 아직 지정하지 않았다면 대화 목록의 **내 작품**에서 돌아올 수 있습니다.

![서비스를 고르기 전에 닫았다면 내 작품에서 AI 연결하기를 누르세요. 작품 만들기와 가져오기도 이 화면에서 할 수 있습니다.](../images/google-welcome.jpg)

![서비스를 고른 뒤 닫았다면 이어서 설정을 누르세요. 다른 서비스를 쓰려면 연결 화면 아래에서 서비스 선택으로 돌아가세요.](../images/tutorial-resume.jpg)

브라우저는 마지막에 고른 서비스를 기억합니다. **설정 완료**를 누르기 전에 창을 닫으면 새로 입력한 키나 승인은 다시 준비하세요. 이미 저장한 연결은 등록한 키로 목록을 다시 조회할 수 있습니다. **키를 이번 실행에서만 사용**을 선택했다면 Echo를 종료한 뒤에는 **전체 설정 → 연결 관리**에서 키를 다시 입력하거나 승인하세요.

### 첫 설정에서 Google AI Studio 연결하기

1. **Google AI Studio → Google AI Studio에서 키 발급**을 누르세요. [키가 없다면 프로젝트를 선택해 만드세요](start.md#google-ai-studio에서-api-키-발급하기). 키를 발급한 프로젝트의 [무료 등급과 결제 여부](start.md#무료로-시작할지-결정하기)를 확인하세요.
2. 키를 복사하고 Echo로 돌아와 **Gemini API 키**에 붙여 넣으세요.
3. **모델 목록 조회**를 누른 뒤 [두 모델 선택](start.md#대화와-기억-모델-선택하기)으로 넘어가세요.

![Google AI Studio에서 복사한 키를 Gemini API 키에 붙여 넣고 모델 목록 조회를 누르세요.](../images/tutorial-google.jpg)

### 첫 설정에서 OpenRouter 연결하기

**OpenRouter**를 누르고 아래 두 방법 중 하나만 사용하세요. 유료 모델을 쓸 때는 [계정의 크레딧](start.md#openrouter-무료-모델과-크레딧-충전하기)도 확인하세요.

#### 브라우저로 승인

1. 필요하면 **승인 한도 및 만료일**을 펼쳐 한도와 기간을 정하세요. 사용 한도는 키의 지출을 제한합니다. 잔액 충전은 OpenRouter에서 따로 합니다.
2. **브라우저로 승인**을 누르세요. 창이 열리지 않으면 **OpenRouter 승인 화면 열기**를 누르세요. [승인 화면](https://openrouter.ai/docs/guides/overview/auth/oauth)에서 계정과 한도, 만료일을 확인하고 승인하세요.

![브라우저로 승인하기 전에 사용 한도를 5달러, 키 만료를 7일 후로 지정한 예입니다.](../images/tutorial-router.jpg)

3. Echo에서 **승인 완료**를 확인하고 **모델 목록 조회**를 누르세요. 키 입력은 생략하고 [두 모델을 선택](start.md#대화와-기억-모델-선택하기)하세요. 승인 시작 후 10분 안에 **설정 완료**까지 진행하세요.

![승인 완료가 보이면 모델 목록 조회를 누르세요. 승인이 만료되면 다시 입력을 눌러 새로 승인하세요.](../images/tutorial-approved.jpg)

#### 기존 키로 연결

[발급받은 키](start.md#openrouter-api-키-직접-입력하기)를 **OpenRouter API 키**에 붙여 넣고 **모델 목록 조회**를 누르세요.

![키가 있다면 브라우저 승인을 생략하고 아래쪽 OpenRouter API 키 입력란을 사용하세요.](../images/tutorial-key.jpg)

### 대화와 기억 모델 선택하기

목록을 조회할 때는 해당 서비스로 인증 정보가 전송됩니다. 작품과 대화는 전송하지 않으며 시험 답변도 생성하지 않습니다. 조회된 모델도 계정 등급과 지출 한도에 따라 사용이 제한될 수 있습니다.

- **대화 모델**은 메시지에 답하고 장면을 이어 갑니다. **기억·관계 모델**은 대화에서 요약과 사실, 인물 간 관계 변화를 정리합니다.
- 두 칸에서 모델을 **각각** 고르세요. 양쪽에서 같은 모델을 골라도 나중에 따로 변경할 수 있습니다. 선택한 모델 이름 아래의 ID로 버전과 제공사를 확인하세요.
- Google 직접 연결에서 [Gemini 3.7 Flash 요청은 3.8 Flash로 자동 전환](https://aistudio.google.com/docs/changelog#10-08-2026)됩니다. OpenRouter를 쓰면 해당 계정에서 조회한 목록을 기준으로 고르세요.

![대화는 Gemini 4 Carbon, 기억·관계는 Gemini 3.8 Flash로 선택한 예입니다. 모델을 바꾸면 위쪽의 대화 비용과 갱신까지 포함한 합계도 바뀝니다.](../images/tutorial-models.jpg)

![OpenRouter에서 대화는 Claude Sonnet 5.6, 기억·관계는 Claude Haiku 5.5로 고른 예입니다. 대화만 121.50원, 갱신까지 합쳐 123.03원으로 표시됩니다.](../images/tutorial-router-models.jpg)

### 예상 요금 읽기

**모델별 요금 비교**를 열면 이름이나 ID로 검색할 수 있습니다. 표에서 **대화 1회**나 **기억 1회**의 금액을 누르면 그 역할만 바뀝니다. **1토큰 · 원**과 **100만 토큰 · $** 표시로 입력·출력 단가를 비교하세요. 아래 분량은 예시입니다. 실제 입력과 출력 한도는 [모델 배정](settings.md#모델-배정)에서 따로 조정합니다.

| 요청 | 입력 토큰 | 출력 토큰 |
| --- | ---: | ---: |
| 대화 1회 | 20,000 | 5,000 |
| 기억·관계 갱신 1회 | 6,617 | 941 |

위 Google 예시의 환율과 단가에서는 대화만 **243.00원**, 기억·관계 갱신 **11.46원**, 합계 **254.46원**입니다. 기본 설정에서는 답변을 저장할 때마다 한 번 더 갱신합니다. [자동 갱신 주기](settings.md#자동-갱신과-생성-설정)나 방 설정을 바꾸면 갱신하는 턴에만 추가 요청이 발생합니다.

![Google AI Studio에서 Gemini 3.8 Flash, 4 Neon, 4 Carbon의 입력·출력 단가를 비교하세요. 대화 1회와 기억 1회 열에 선택한 모델이 표시됩니다.](../images/tutorial-google-compare.jpg)

![OpenRouter에서 100만 토큰당 달러 단가로 비교한 예입니다. 대화 1회와 기억 1회 열의 금액을 눌러 역할별 모델을 고르세요.](../images/tutorial-compare.jpg)

**미확인**은 단가를 알 수 없다는 뜻입니다. 출력에는 추론이 포함됩니다. 예상액에는 무료 한도, 캐시, Flex 할인, 검색료를 반영하지 않습니다. [비용 표시](settings.md#비용-표시)에서 원화 환율과 추가 비용률을 관리할 수 있습니다.

### 전송 동의와 설정 완료

1. 요금 비교표를 펼쳤다면 **비교 접기**를 누르세요. 아래로 내려가 [전송 항목](settings.md#내-pc와-외부-모델을-함께-쓰기)을 읽으세요. Google 직접 연결에서는 Google이, OpenRouter에서는 OpenRouter와 선택한 모델 제공사가 내용을 처리합니다.
2. 동의한다면 체크하고 **설정 완료**를 누르세요. 모델을 바꾸면 동의란이 해제되므로 다시 확인하세요. 연결과 배정이 함께 저장되고 모든 방의 다음 요청부터 적용됩니다.

![대화와 기억·관계에 각각 어떤 내용이 Google로 전송되는지 확인하세요. 동의하면 체크한 뒤 설정 완료를 누르세요.](../images/tutorial-google-consent.jpg)

![OpenRouter의 두 모델과 예상 요금, 외부 전송 범위를 확인하세요. 동의하면 체크한 뒤 설정 완료를 누르세요.](../images/tutorial-consent.jpg)

3. 작품이 없다면 **예시 작품으로 시작**을 눌러 ‘자정의 주파수’를 추가하고 [새 채팅](start.md#작품과-내-역할-고르기)을 시작하세요. **내 작품 보기**로 돌아가 [작품을 직접 만들거나 가져올](start.md#작품-등록하기) 수도 있습니다.

![완료 화면에서 저장한 대화 모델과 기억·관계 모델을 확인하고 내 작품 보기 또는 예시 작품으로 시작을 누르세요.](../images/tutorial-done.jpg)

![OpenRouter에 연결한 두 모델의 ID를 확인하세요. 예시 작품으로 시작을 누르면 ‘자정의 주파수’가 열립니다.](../images/tutorial-router-done.jpg)

## API 키와 충전

**Echo를 실행한 PC**에서 [Google AI Studio](start.md#google-ai-studio로-시작하기), [Vertex AI](start.md#vertex-ai로-시작하기), [OpenRouter](start.md#openrouter로-시작하기) 중 사용할 서비스의 안내를 따르세요. 결제와 충전은 각 서비스에서 진행합니다.

아래 그림은 **전체 설정 → 연결 관리**에서 직접 등록하는 경우입니다. [AI 첫 설정](start.md#ai-첫-설정)에서 이미 배정했다면 [첫 채팅](start.md#첫-채팅)으로 이동하세요. 키나 토큰은 해당 연결의 입력란에만 넣으세요. 채팅창이나 작품 원고에 붙여 넣거나 화면 캡처에 포함하지 마세요.

### Google AI Studio로 시작하기

Google 계정으로 Gemini를 직접 연결합니다. 키가 있다면 [무료 등급 확인](start.md#무료로-시작할지-결정하기), [크레딧 충전](start.md#결제-설정과-선불-크레딧-충전하기) 또는 [Echo에 키 등록](start.md#echo에-gemini-api-키-등록하기)부터 시작하세요.

#### Google AI Studio에서 API 키 발급하기

API 키는 Echo가 Gemini에 요청을 보낼 때 쓰는 인증 정보입니다. 구글 AI 스튜디오에서 사용 한도와 결제 상태를 확인할 때는 **키를 발급한 프로젝트**를 찾으세요.

1. [Google AI Studio의 API 키 목록](https://aistudio.google.com/api-keys)을 열고 Google 계정으로 로그인하세요. 처음이면 약관을 확인하고 동의합니다.
2. 기본 프로젝트와 키가 이미 보이면 **4번**으로 넘어가세요. 키가 없다면 **API 키 만들기**(Create API key)를 누르고 키 이름에 `Echo`처럼 알아보기 쉬운 이름을 적으세요.
3. 사용할 프로젝트를 선택하고 **키 만들기**를 누르세요. 프로젝트가 없다면 먼저 **프로젝트 만들기**로 새로 만드세요.
4. 키 옆의 프로젝트 이름을 확인하고 이 탭을 열어 두세요. [Echo에 키를 등록할 때](start.md#echo에-gemini-api-키-등록하기) 해당 키 옆의 **복사** 아이콘을 누르면 됩니다.

기존 Google Cloud 프로젝트가 안 보이면 [프로젝트 목록](https://aistudio.google.com/projects)에서 **Import projects**를 누르고 프로젝트를 검색해 선택한 뒤 **Import**를 누르세요. API 키 목록으로 돌아가 해당 프로젝트에 키를 만들 수 있습니다.

> 키가 노출됐다면 Google AI Studio에서 해당 키를 폐기하고 새 키로 교체하세요. [Google의 API 키 관리 안내](https://ai.google.dev/gemini-api/docs/api-key?hl=ko)

#### 무료로 시작할지 결정하기

- **무료로 시험하기** — API 키 목록에서 프로젝트의 결제 등급이 무료(Free)인지 확인하세요. [Gemini API 요금표](https://aistudio.google.com/docs/pricing?hl=ko#gemini-3.8-flash)에서 일반(Standard) 요금의 무료 등급(Free Tier)을 보세요. 입력과 출력이 모두 무료인 모델은 한도 안에서 충전 없이 [Echo에 연결](start.md#echo에-gemini-api-키-등록하기)할 수 있습니다.
- **유료로 사용하기** — 유료 전용 모델이나 더 높은 한도가 필요하면 아래에서 결제를 설정하세요. 유료 프로젝트에서는 같은 모델에도 유료 단가가 적용될 수 있습니다.

무료 사용 시 입력과 답변이 Google 제품 개선에 쓰일 수 있습니다. 민감한 내용은 빼고 예시 작품으로 시험하세요. [프로젝트 목록](https://aistudio.google.com/projects)에 **Verification needed**가 보이면 **Verify project → Verify device**를 누르고 휴대폰으로 [인증](https://aistudio.google.com/docs/verification)을 마치세요.

#### 결제 설정과 선불 크레딧 충전하기

결제는 **Google AI Studio**에서 진행합니다. 이미 결제 계정을 연결했다면 [결제 화면](https://aistudio.google.com/billing)에서 선불 잔액이나 후불 상태부터 확인하세요.

1. [API 키 목록](https://aistudio.google.com/api-keys)에서 사용할 키의 프로젝트를 찾고 **결제 등급**(Billing Tier) 열에서 **결제 설정**(Set up billing)을 누르세요.
2. 기존 Google Cloud 결제 계정을 선택하세요. 처음이면 국가와 약관을 확인하고 연락처와 결제 수단을 등록하세요.
3. **선불**(Prepay)로 충전하려면 화면에 표시된 금액과 결제 수단을 확인하고 결제하세요. 최소 금액은 계정과 지역에 따라 달라질 수 있습니다.
4. [Google AI Studio 결제(Billing)](https://aistudio.google.com/billing)에서 해당 계정의 **사용 가능한 크레딧**(Available credits)에 잔액이 반영되면 [Echo에 키를 등록](start.md#echo에-gemini-api-키-등록하기)하세요.

**추가 충전**이 필요하면 [결제 화면](https://aistudio.google.com/billing)에서 **크레딧 구매**(Buy credits)를 누르세요. 금액과 결제 수단을 확인하고 결제한 뒤 잔액을 다시 확인하세요. 같은 결제 계정에 연결된 프로젝트들이 잔액을 함께 씁니다.

- **자동 충전**(Auto-reload)은 선택 사항입니다. 잔액이 설정한 기준보다 낮아질 때 자동으로 결제하려는 경우에만 켜세요.
- **후불**(Postpay)로 표시되면 사용량에 따라 청구되므로 미리 충전할 필요가 없습니다. [Google의 결제 방식과 충전 안내](https://ai.google.dev/gemini-api/docs/billing?hl=ko)에서 계정별 조건을 확인하세요.

#### Echo에 Gemini API 키 등록하기

**AI 첫 설정**을 진행 중이라면 [Google AI Studio 연결 단계](start.md#첫-설정에서-google-ai-studio-연결하기)로 돌아가세요. 직접 등록할 때는 아래 순서로 진행합니다.

1. PC에서 오른쪽 위 톱니바퀴를 누르고 **전체 설정 → 연결 관리 → Google AI Studio**를 여세요. 휴대폰에서는 키를 등록할 수 없습니다.
2. [API 키 목록](https://aistudio.google.com/api-keys)에서 키 옆의 **복사** 아이콘을 누르고 Echo의 **Gemini API 키**에 붙여 넣으세요. **API 기본 주소**는 그대로 둡니다. 프로젝트 ID와 위치를 묻는다면 **Vertex AI**를 연 것이므로 **Google AI Studio**로 돌아가세요.
3. **목록 조회**를 누르세요. **연결 확인**과 모델 개수가 표시되면 오른쪽 아래 **저장**을 누르세요.

![Google AI Studio 연결에서 Gemini API 키를 넣고 모델 3개를 확인한 예입니다. 오른쪽 아래 저장을 누르세요.](../images/google-connect.jpg)

연결을 저장했다면 [Google AI Studio 모델을 배정하고 첫 채팅으로 이동하세요 →](start.md#모델-연결)

### Vertex AI로 시작하기

Vertex AI(버텍스 AI)로 Gemini를 쓰려면 Google Cloud에서 **프로젝트 ID와 위치**를 확인하세요. 아래 방법은 Echo를 실행하는 PC에서 Google 계정으로 인증하므로 별도의 API 키가 필요 없습니다.

#### Vertex AI용 Google Cloud 프로젝트와 결제 설정하기

1. [Google Cloud 프로젝트 선택](https://console.cloud.google.com/projectselector2/home/dashboard)에서 사용할 프로젝트를 고르거나 만드세요. **프로젝트 ID**를 복사해 두세요. 표시 이름이나 숫자로 된 프로젝트 번호와 구별하세요.
2. [결제 → 내 프로젝트](https://console.cloud.google.com/billing/projects?hl=ko)에서 이 프로젝트에 활성 결제 계정이 연결됐는지 확인하세요. 계정이 없다면 [결제 계정을 만들고](https://docs.cloud.google.com/billing/docs/how-to/create-billing-account?hl=ko) 결제 수단을 등록하세요. 연결이 필요하면 프로젝트 행의 **⋮ → 결제 변경**에서 [결제 계정을 선택](https://docs.cloud.google.com/billing/docs/how-to/modify-project?hl=ko)하세요.
3. 같은 프로젝트에서 [Vertex AI API 사용 설정](https://console.cloud.google.com/apis/enableflow?apiid=aiplatform.googleapis.com)을 여세요. 서비스가 `aiplatform.googleapis.com`인지 확인하고 **사용**을 누르세요. 이미 켜져 있으면 다음 단계로 넘어가세요. Google Cloud의 [시작 안내](https://docs.cloud.google.com/gemini/platform/models/start)에는 **Gemini platform**으로 표시됩니다.

> **비용은 Google Cloud 프로젝트에 청구됩니다.** Google AI Studio에서 충전한 선불 잔액은 여기에 쓸 수 없습니다. 첫 요청 전에 [모델별 요금](https://cloud.google.com/model-garden/pricing)과 [Cloud Billing 결제 방식](https://docs.cloud.google.com/billing/docs/how-to/billing-cycle)을 확인하세요.

#### PC에서 Google Cloud 기본 인증 설정하기

Echo를 실행하는 Windows 계정으로 [Google Cloud CLI](https://docs.cloud.google.com/sdk/docs/install-sdk?hl=ko)를 설치하고 터미널을 새로 여세요. 처음이라면 아래 명령으로 로그인하고 위에서 준비한 프로젝트를 선택하세요. 설치 중 이미 초기화를 마쳤다면 생략해도 됩니다.

```sh
gcloud init
```

이어서 아래 명령을 실행하세요. 브라우저에서 프로젝트 사용 권한이 있는 계정으로 로그인하고 승인하세요. 이 단계에서 Echo가 사용할 [애플리케이션 기본 인증 정보(ADC)](https://docs.cloud.google.com/docs/authentication/set-up-adc-local-dev-environment)를 PC에 저장합니다.

```sh
gcloud auth application-default login
```

#### Echo에 Vertex AI 연결하기

1. PC에서 **AI 첫 설정 → 다른 연결 → Vertex AI**를 누르세요. 이미 안내를 닫았다면 **전체 설정 → 연결 관리 → Vertex AI**를 여세요.
2. **프로젝트 ID**에 복사한 값을 넣으세요. **위치**는 예시처럼 `global`을 지원하는 모델이면 그대로 두세요. 처리 지역을 지정해야 한다면 [모델별 지원 위치](https://docs.cloud.google.com/gemini/platform/resources/locations)를 확인하고 지역 코드를 입력하세요.
3. **Google OAuth 액세스 토큰**은 비워 두세요. **목록 조회**를 눌러 모델 수를 확인하고 **저장**을 누르세요.

![Vertex AI에 예시 프로젝트 ID와 위치 global을 입력하고 기본 인증으로 목록을 조회한 화면입니다.](../images/vertex-connect.jpg)

![모델 배정에서 Vertex AI의 Gemini 3.8 Flash를 고르고 기억·관계에 대화와 동일을 켠 예입니다.](../images/vertex-models.jpg)

연결을 저장했다면 [Vertex AI 모델을 배정하고 첫 채팅으로 이동하세요 →](start.md#모델-연결)

### OpenRouter로 시작하기

[OpenRouter](https://openrouter.ai/)(오픈라우터)에서는 한 계정으로 여러 회사의 모델을 쓸 수 있습니다. 가입하거나 로그인한 뒤 충전과 Echo 연결에 같은 계정을 사용하세요.

#### OpenRouter 무료 모델과 크레딧 충전하기

- **무료로 시험하기** — [무료 모델 목록](https://openrouter.ai/models?max_price=0)에서 대화용 모델을 찾으세요. 모델 ID가 `:free`로 끝나면 [무료 요청 한도](https://openrouter.ai/docs/api_reference/limits) 안에서 충전 없이 시험할 수 있습니다. 사용할 모델 이름을 기억해 두세요.
- **유료 모델 사용하기** — [Credits](https://openrouter.ai/settings/credits)에서 **Add Credits**를 누르고 충전할 금액과 결제 수단을 선택하세요. 수수료와 최종 결제액을 확인한 뒤 결제하세요. 같은 화면에서 잔액이 늘었는지 확인하세요. [자동 충전](https://openrouter.ai/docs/faq)은 원하는 경우에만 켜세요.

#### Echo에서 OpenRouter 브라우저 승인하기

**AI 첫 설정**을 진행 중이라면 [OpenRouter 연결 단계](start.md#첫-설정에서-openrouter-연결하기)로 돌아가세요. 직접 등록하려면 PC에서 **전체 설정 → 연결 관리 → OpenRouter**를 여세요. 이미 키가 있거나 직접 발급하려면 [API 키 직접 입력](start.md#openrouter-api-키-직접-입력하기)으로 건너뛰세요.

1. 새 키의 지출을 제한하려면 **승인 한도 및 만료일**을 펼치세요. 예를 들어 **사용 한도**에 `5.00`, **키 만료**에 **7일 후**를 지정하면 이 키로 7일 동안 최대 5달러를 쓸 수 있습니다. **한도를 입력해도 잔액이 충전되지는 않습니다.**
2. **브라우저로 승인**을 누르세요. 창이 열리지 않으면 **OpenRouter 승인 화면 열기**를 누르세요. [OpenRouter 승인 화면](https://openrouter.ai/docs/guides/overview/auth/oauth)에서 로그인한 계정, 한도와 만료일을 확인하고 승인하세요.
3. Echo로 돌아와 **승인 완료**가 보이면 **목록 조회 → 저장**을 누르세요. 승인을 시작한 뒤 10분 안에 저장하세요. 승인한 키는 Echo가 받아 오므로 직접 입력할 필요가 없습니다.

![OpenRouter에서 새 키의 사용 한도와 만료일을 지정한 예시입니다. 브라우저로 승인 버튼 아래에는 직접 발급한 키를 넣는 칸이 있습니다.](../images/openrouter-connect.jpg)

브라우저 승인을 마쳤다면 [OpenRouter 모델 배정](start.md#모델-연결)으로 넘어가세요.

#### OpenRouter API 키 직접 입력하기

1. 기존 키를 복사해 뒀다면 다음 단계로 넘어가세요. 새로 발급받으려면 [OpenRouter의 API 키 관리](https://openrouter.ai/keys)에서 **Create Key**를 누르세요. 이름을 `Echo`처럼 알아보기 쉽게 적고 사용할 금액 한도를 정한 뒤 키를 만드세요.
2. 새 키는 [발급 직후에만 전체를 확인](https://openrouter.ai/docs/api_reference/authentication)할 수 있으니 바로 복사하세요. **AI 첫 설정**을 진행 중이라면 [기존 키로 연결](start.md#기존-키로-연결)로 돌아가세요. 직접 등록하려면 PC의 **전체 설정 → 연결 관리 → OpenRouter → API 키**에 붙여 넣으세요. **API 기본 주소**는 그대로 두세요.
3. **목록 조회**로 모델 수를 확인하고 **저장**을 누르세요. 키가 노출되면 OpenRouter에서 폐기하고 새로 발급하세요.

![직접 발급한 키를 사용한다면 API 키에 붙여 넣고 목록 조회 후 저장하세요.](../images/openrouter-key.jpg)

![OpenRouter에서 대화는 Claude Sonnet 5.6, 기억·관계는 Claude Haiku 5.5로 배정한 예입니다.](../images/openrouter-models.jpg)

연결을 저장했다면 [OpenRouter 모델을 배정하고 첫 채팅으로 이동하세요 →](start.md#모델-연결)

## 모델 연결

**AI 첫 설정**에서 **설정 완료**를 눌렀다면 [첫 채팅](start.md#첫-채팅)으로 넘어가세요. 아래는 **연결 관리**에서 [Google AI Studio](start.md#echo에-gemini-api-키-등록하기), [Vertex AI](start.md#echo에-vertex-ai-연결하기), [OpenRouter](start.md#echo에서-openrouter-브라우저-승인하기) 연결만 저장했거나 사용 중인 모델을 바꿀 때의 순서입니다.

### 대화 모델 배정과 외부 전송 동의

1. **모델 배정 → 대화 모델**을 누르고 **내 연결**에서 방금 저장한 연결을 고르세요. 목록이 비어 있으면 검색창 옆 **모델 목록 새로고침**을 누르세요.
2. 아래 표에서 내 연결에 맞는 대화용 모델을 확인하고 목록에서 선택하세요. 목록에는 내 계정에서 쓸 수 없는 모델이나 유료 모델도 표시될 수 있습니다.

| 내 연결 | 모델 고르기 |
| --- | --- |
| Google AI Studio | [내 등급에 맞는 모델](https://aistudio.google.com/docs/pricing?hl=ko#gemini-3.8-flash)을 골라 이름으로 검색하세요. 아래 예시에서는 대화에 **Gemini 4 Carbon**, 기억·관계에 **Gemini 3.8 Flash**를 씁니다. |
| Vertex AI | 프로젝트와 위치에서 사용 가능한 Gemini를 선택하세요. 예를 들어 `global`에서는 [Gemini 3.8 Flash](https://docs.cloud.google.com/gemini/platform/models/gemini/3-8-flash)를 검색하세요. 목록에서 찾지 못하면 **모델 ID 직접 입력**에 `gemini-3.8-flash`처럼 지원되는 ID를 입력하세요. |
| OpenRouter | 모델 이름을 검색하고 [가격](https://openrouter.ai/models)을 확인하세요. 무료로 쓰려면 ID 끝에 `:free`가 붙은 모델을 고르세요. |

3. **기억·관계**에서 **대화와 동일**을 끄고 모델을 선택하세요. 한 모델로 함께 바꾸고 싶다면 **대화와 동일**을 켜 두세요.
4. **외부 전송 범위 확인 후 동의하기**를 누르세요. 작품 지침, 페르소나, 대화와 기억 등 [전송 항목](settings.md#내-pc와-외부-모델을-함께-쓰기)을 확인하세요. OpenRouter는 실제 모델 제공사에도 내용을 전달하므로 [데이터 처리 방식](https://openrouter.ai/docs/guides/privacy/data-collection)과 [개인정보 설정](https://openrouter.ai/settings/privacy)을 확인하세요.
5. 동의하면 체크한 뒤 **설정 적용**을 누르세요. **설정을 저장했습니다**라는 안내가 뜨면 이후 새로 만드는 방에 선택한 모델이 배정됩니다. 이미 만든 방은 [방 설정 → 입출력](session.md#입출력)에서 **현재 기본값 복사**를 눌러 확인한 뒤 저장하세요.

![Google AI Studio의 기억·관계에서 대화와 동일을 끄고 Gemini 3.8 Flash를 선택한 화면입니다. 단가에는 계정의 무료 한도가 반영되지 않습니다.](../images/google-models.jpg)

![외부 모델로 전송되는 항목을 확인하고 동의한 뒤 설정 적용을 누르세요.](../images/google-consent.jpg)

> **메시지 한 번에 요청이 두 번 발생할 수 있습니다.** 기본 설정에서는 답변을 저장한 뒤 기억·관계 모델에 정리를 한 번 더 요청합니다. 두 요청 모두 사용량에 포함됩니다. [자동 갱신 주기](settings.md#자동-갱신과-생성-설정)를 바꾸거나 수동으로 전환할 수 있습니다.

이제 [작품을 등록하고 새 채팅을 시작하세요](start.md#첫-채팅). 연결이 되지 않으면 [Google AI Studio](troubleshooting.md#google-ai-studio-오류), [Vertex AI](troubleshooting.md#vertex-ai-오류), [OpenRouter](troubleshooting.md#openrouter-오류) 오류 안내를 확인하세요.

## 첫 채팅

### 작품 등록하기

**AI 첫 설정**의 완료 화면에서 **예시 작품으로 시작**을 누르면 아래 그림처럼 작품 정보가 열립니다. 다른 작품으로 시작하려면 **내 작품 보기**를 누르세요. **전체 설정**을 열어 두었다면 왼쪽 위 **돌아가기** 화살표를 눌러 대화 목록으로 이동하세요. 작품이 이미 있다면 바로 [새 채팅](start.md#작품과-내-역할-고르기)을 시작해도 됩니다.

- **예시로 따라 하기** — 작품이 하나도 없을 때 **예시 작품 ‘자정의 주파수’ 추가**를 누르세요. 작품 정보 창이 열리면 바로 **새 채팅**을 누를 수 있습니다.
- **직접 만들기** — **작품 만들기**를 누르고 [작품 편집기 매뉴얼](studio.md#작품-열기)에 따라 제목, 첫 장면과 작품 프롬프트를 작성하세요. 상단 **저장**을 누르고 **저장됨**이 보이면 대화 목록으로 돌아오세요.
- **파일에서 가져오기** — **작품 가져오기**에서 Echo 작품 ZIP, AtelierX 원고 ZIP 또는 원고 폴더를 선택하세요. [파일 선택부터 가져오기까지](studio.md#zip이나-원고-폴더에서-새-작품-만들기)는 편집기 매뉴얼에서 확인하세요.

![예시 작품 ‘자정의 주파수’를 추가한 뒤 작품 정보 창의 새 채팅을 누르세요.](../images/google-example.jpg)

### 작품과 내 역할 고르기

1. **작품 정보** 창이나 **내 작품** 카드에서 **새 채팅**을 누르세요. 휴대폰에서는 **작품** 탭에서 카드를 찾을 수 있습니다.
2. **이번 방의 페르소나**는 이야기 속 내 역할입니다. 예시에서는 기본으로 선택된 **여행자**를 그대로 두세요. [페르소나](characters.md#페르소나-만들기)와 [유저노트](characters.md#유저노트와-폴더-관리)는 나중에 준비해도 됩니다.
3. **첫 장면**이 여러 개면 목록에서 하나를 골라 미리 읽어 보세요. 장면이 하나면 선택 목록이 생략됩니다. **이 장면으로 시작**을 누르면 새 방이 열립니다.

![자정의 주파수에서 여행자로 시작하는 화면입니다. 오른쪽 아래 이 장면으로 시작을 누르세요.](../images/google-start.jpg)

선택한 페르소나와 노트는 새 방에 복사됩니다. 보관함의 원본을 나중에 바꿔도 이 방의 설정은 유지됩니다.

### 첫 답변 확인하기

방을 열자마자 보이는 첫 장면은 작품에 저장된 글입니다. **자정의 주파수**라면 아래 문장을 입력창에 붙여 넣고 오른쪽 **보내기** 화살표를 누르세요. 다른 작품이라면 첫 장면에 어울리는 인사나 질문을 보내세요.

```text
*다이얼을 돌린다.*
"이루나, 왜 하필 99.7이야?"
```

![입력창 아래에서 대화 모델을 확인하고 오른쪽의 보내기 화살표를 누르세요. 예시에서는 gemini-4-carbon을 씁니다.](../images/google-compose.jpg)

**내 메시지 아래에 새 답변이 나타나고 생성이 끝나면 첫 대화에 성공한 것입니다.** 답변 내용은 매번 달라질 수 있습니다.

![여행자의 질문 아래에 이루나의 첫 답변이 표시된 예시입니다.](../images/google-chat.jpg)

- **답변이 안 오면** [처리 현황](library.md#처리-현황)에서 진행 단계를 보고 [첫 대사만 보일 때](troubleshooting.md#첫-대사만-보이고-답변이-오지-않음)를 확인하세요.
- **한 번의 사용량**은 [토큰 영수증](chat.md#토큰-영수증)에서 대화와 기억 요청을 나눠 확인하세요. **이 작품의 사용 통계 보기**를 누르면 같은 작품의 다른 방과 비교할 수 있습니다. 전체 내역은 [⋯ → 사용 통계](settings.md#사용-통계)에서 확인하세요.
- **실제 청구 금액**은 [Google AI Studio 사용량](https://aistudio.google.com/usage), [Google Cloud 결제 보고서](https://docs.cloud.google.com/billing/docs/how-to/reports?hl=ko), [OpenRouter 활동 내역](https://openrouter.ai/activity)에서 확인하세요. Echo에 표시된 비용은 추정치입니다. OpenRouter는 화면 오른쪽 위의 [계정 잔액](settings.md#openrouter-잔액)을 눌러 새로고침할 수 있습니다.
- **이어서 대화하려면** 대화 목록의 **최근 세션**이나 휴대폰의 **세션** 탭에서 같은 방을 여세요. **새 채팅**을 다시 누르면 처음부터 별도 방에서 시작합니다.

PC에서는 `Enter`로 보내고 `Shift + Enter`로 줄을 바꿉니다. 모바일에서는 `Enter`로 줄을 바꿉니다. [행동과 대사 입력](chat.md#메시지-보내기), [등장인물 선택](session.md#등장인물), [기억 고정](chat.md#기억-고정)은 첫 대화를 마친 뒤 살펴보세요.

## 다른 시작 방법

LM Studio에서 모델을 실행하고 Echo에 연결해 보세요. OpenAI, Anthropic 등 다른 서비스는 [연결 관리](settings.md#연결-관리)를 참고하세요.

### 모델 서버 준비하기

내 PC에서 LM Studio를 쓴다면 채팅용 모델을 내려받아 로드하고 **Developer → Start server**로 [로컬 서버](https://lmstudio.ai/docs/developer/core/server)를 켜세요. 표시된 주소와 포트를 확인합니다.

| 용도 | 기본 주소 |
| --- | --- |
| Windows 실행 파일 | `http://127.0.0.1:3321/` · 포트가 이미 사용 중이면 다른 포트를 씁니다. 트레이의 **브라우저 열기**로 접속하세요. |
| LM Studio / Bionic의 [OpenAI 호환 API](https://lmstudio.ai/docs/developer/openai-compat) | `http://127.0.0.1:1234/v1` |
| Strata의 로컬 API | `http://127.0.0.1:8080/v1` |

### 연결을 등록하고 모델 배정하기

1. **AI 첫 설정 → 다른 연결**에서 **LM Studio**를 누르세요. 안내를 닫았다면 오른쪽 위 톱니바퀴에서 **전체 설정 → 연결 관리**를 여세요.
2. **LM Studio** 연결을 열고 서버 주소를 확인하세요. 로컬 서버에서 인증을 켠 경우에만 키가 필요합니다. **목록 조회**로 연결을 확인하세요. 주소나 키를 바꿨다면 **저장**을 누르세요. 변경한 항목이 없어 버튼이 비활성 상태라면 바로 다음 단계로 넘어가세요.
3. **모델 배정 → 대화 모델**을 누르고 **내 연결**에서 방금 확인한 연결을 선택하세요. 목록에서 실행 중인 모델을 고릅니다. 필요하면 **모델 목록 새로고침**을 누르거나 **모델 ID 직접 입력**으로 서버에 표시된 ID를 넣으세요.
4. 처음에는 **기억·관계**의 **대화와 동일**을 켜 두세요. 한 모델이 답변 작성과 기억 정리를 모두 맡습니다. **설정 적용**을 누르세요.

![연결 관리에서 LM Studio의 서버 주소와 인증 설정을 확인하고 모델 목록을 조회하는 화면](../images/menu-connect.jpg)

**세부 설정**에서 입력 한도와 최대 출력을 확인하세요. 입력과 출력을 합쳐 제한하는 모델에서 둘의 합이 로드한 크기를 넘으면 답변 생성이 실패할 수 있습니다. 예를 들어 8,192토큰으로 로드했다면 최대 출력이 3,072일 때 입력 한도는 5,120 이하로 잡으세요.

설정을 적용한 다음 [첫 채팅](start.md#첫-채팅)으로 돌아가세요.

## 백업

### 앱 메뉴와 프로그램 설정

대화 목록 오른쪽 위 **⋯ → 사용 설명서**를 누르세요. 채팅 중에는 상단의 **☰ 전체 메뉴**를 먼저 누르면 **⋯**, 전체 설정, 처리 현황이 있는 메뉴가 열립니다. 처음 설정하거나 잠금을 풀기 전에는 화면 상단의 **사용 설명서**를 바로 누를 수 있습니다. Windows판은 동봉한 설명서를 새 탭에서 엽니다. 같은 **앱 메뉴**에서 버전을 확인하고 **GitHub**, **오류 제보 및 제안**을 열 수 있습니다. 공개 이슈에는 개인 작품이나 대화, API 키, 실행 링크를 올리지 마세요.

![대화 목록 오른쪽 위 ⋯를 누르면 업데이트 확인, 사용 통계, 프로그램 설정과 사용 설명서가 보입니다.](../images/app-menu.jpg)

**⋯ → 프로그램 설정**에서 데이터 저장 위치를 확인하세요. Windows판에서는 **데이터 폴더 열기**로 탐색기에서 바로 찾을 수 있습니다. [백업](start.md#저장-위치와-백업)하기 전에 진행 중인 작업을 마치고 Echo를 종료하세요.

새 버전이 있다면 [업데이트 확인과 다운로드](settings.md#windows-업데이트-확인과-다운로드)에서 설치 방법을 확인하세요.

탭을 닫아도 서버는 계속 실행됩니다. 상단 파형 아이콘의 [처리 현황](library.md#처리-현황)에서 답변과 기억 저장이 끝났는지 확인한 뒤 트레이 아이콘을 우클릭해 **종료**를 누르세요.

### 저장 위치와 백업

Echo는 한 사람이 자신의 PC에서 쓰는 앱입니다. 로컬 서버를 외부에 공개하지 마세요. **전체 설정 → 보안 및 개인정보**의 **로컬 데이터**와 **API 키 보관**에서 각 항목의 암호화 상태를 따로 확인할 수 있습니다.

**백업할 때는** 처리 현황에서 답변 생성과 기억 저장이 끝났는지 확인한 뒤 서버를 종료하세요. 아래 **데이터 폴더 전체**를 복사해야 보안 설정과 암호화 키를 여는 데 필요한 정보, 이미지와 준비된 React 컴포넌트까지 보존됩니다. `security.json` 또는 데이터베이스만 골라서 복사하거나 서로 다른 시점의 파일을 섞지 마세요.

- Windows 실행 파일은 사용자별 `%LOCALAPPDATA%\EchoAI\data`에 저장합니다. 파일 탐색기 주소창에 이 경로를 붙여 넣으세요.

**복원할 때는** 백업 당시의 보호 방식을 확인하세요. **개인 PC**를 사용했다면 원래 PC의 같은 Windows 계정에서 여세요. 새 PC로 옮기려면 원래 PC에서 **비밀번호로 보호**로 바꾸고 변경을 마친 후 새로 백업하세요. 비밀번호 방식에서는 백업할 당시 사용한 비밀번호가 필요합니다.

**내보낸 작품 ZIP은 암호화되지 않습니다.** 암호화를 켜기 전에 이미 복사해 둔 파일과 백업도 그대로 남습니다. 새 설정으로 저장한 자료가 정상적으로 열리는지 확인하고 이전 자료는 별도로 보호하세요.

### 이전 버전에서 옮겨 오기

Windows판을 업데이트할 때는 시스템 트레이에서 **종료**를 누르고 데이터 폴더 전체를 백업하세요. 새 ZIP을 다른 폴더에 모두 풀고 같은 Windows 계정으로 새 **Echo.exe**를 실행하면 기존 작품과 대화, 보관함을 이어서 사용합니다. 기존 버전이 실행 중이면 해당 버전이 브라우저에서 열립니다.

업데이트 중 자료 형식이 바뀌면 이전 프로그램으로 새 자료를 열 수 없을 수 있습니다. 업데이트 전에 복사한 데이터 폴더는 별도로 보관하세요. 작품 ZIP에는 대화와 기억이 포함되지 않습니다.

업데이트 후 목록이 비어 있거나 이전 판으로 돌아가려면 [데이터 복구](troubleshooting.md#데이터-복구)를 먼저 읽어 보세요.
