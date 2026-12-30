// Bookmarks from the released manual and earlier offline builds. Destinations
// use source slugs so the compiler can check both the chapter and the heading.
const vault = {
  '내-보관함': 'characters',
  '페르소나-만들기': 'characters#페르소나-만들기',
  '유저노트와-폴더-관리': 'characters#유저노트와-폴더-관리',
  '새-방에-복사하기': 'characters#새-방에-복사하기',
}

export const redirects = {
  start: {
    '소스에서-직접-실행하기': 'start#windows-x64-실행-파일',
    '실행-위치와-초기-작품-지정하기': 'start#저장-위치와-백업',
    '1-echo-실행하기': 'start#설치-및-실행',
    '2-모델-서버-준비하기': 'start#모델-서버-준비하기',
    '3-연결을-등록하고-모델-배정하기': 'start#연결을-등록하고-모델-배정하기',
    '4-작품과-내-역할-고르기': 'start#작품과-내-역할-고르기',
    '5-첫-답변-확인하기': 'start#첫-답변-확인하기',
    'windows-업데이트-확인과-다운로드': 'settings#windows-업데이트-확인과-다운로드',
    '문제가-생겼을-때': 'troubleshooting',
  },
  library: {
    ...vault,
    '대화-목록-둘러보기': 'library#대화-목록',
    '캐릭터-만들기': 'characters#캐릭터-만들기',
    '이미지-등록과-경로-관리': 'characters#이미지-등록과-경로-관리',
  },
  chat: {
    '채팅-검색': 'chat#대화-검색',
    '대화-원문-고정하기': 'chat#기억-고정',
    '원문-복사와-여기서-분기': 'chat#분기',
  },
  session: { 출력: 'session#입출력' },
  studio: {
    '3-프롬프트': 'studio#4-작품-프롬프트',
    '4-첫-장면': 'studio#3-첫-장면',
    '5-내부-이미지': 'studio#6-작품-이미지',
    '6-로어북': 'studio#5-로어북',
    '7-jsx': 'studio#7-jsx-컴포넌트',
    '8-이력': 'studio#8-변경-이력',
  },
  settings: {
    ...vault,
    실험실: 'labs',
    '모델-기능': 'labs#모델-기능',
    '세션-변수': 'labs#세션-변수',
    '동명이인-구분': 'labs#동명이인-구분',
    '처리-현황': 'library#처리-현황',
  },
}
