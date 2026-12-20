// Capture the actual Echo build with a disposable library. No requests to model providers.
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import express from 'express'
import { createApp } from '../server/app.ts'
import { seedIds, seeds } from '../server/storage/seeds.ts'

mkdirSync('tmp', { recursive: true })
const directory = mkdtempSync('tmp/echo-manual-')
writeFileSync(directory + '/initial-library.json', JSON.stringify(seeds))
const server = express()
const { app, db } = createApp(directory)
const chatModel = 'example-chat-8b'
const memoryModel = 'example-memory-3b'
const { chat, memory } = db.settings
db.saveSettings({
  ...db.settings,
  chat: { ...chat, model: chatModel },
  memory: { ...memory, model: memoryModel },
  separate: true,
})
const desk = db.saveVault({ op: 'folder', name: '현대', kind: 'persona', revision: db.vault().revision })
db.saveVault({
  op: 'save',
  kind: 'persona',
  userName: '서하',
  title: '심야 방송 작가',
  folderId: desk.id,
  content: '라디오 방송 작가. 낯을 조금 가리지만 상대의 말에 귀를 기울인다.',
  avatar: '/art/frequency.webp',
  revision: desk.vault.revision,
})
db.saveVault({
  op: 'save',
  kind: 'note',
  title: '담백한 묘사',
  folderId: null,
  content: '대사와 함께 빛이나 소리처럼 구체적인 감각을 한 가지 곁들인다.',
  avatar: '',
  userName: '',
  revision: db.vault().revision,
})
const radio = db.bot(seedIds.frequency)
const guest = radio.characters[1]
const castDemo = process.argv.includes('--cast')
if (castDemo) for (const person of radio.characters) person.group = '방송국'
Object.assign(guest, { always: false, keywords: ['잡음꾼'], scanTurns: 3, includeOpening: false })
radio.images.push({
  id: 'signal-zero',
  name: '제로_수신',
  characterId: guest.id,
  url: guest.avatar,
  description: '신호를 가로챈 제로가 모습을 드러낼 때.',
})
radio.openings = [
  { id: 'roof', title: '옥상에서', content: '옥상 문틈으로 빗물이 스민다. 멀리 붉은 불빛이 두 번 깜빡였다.' },
]
db.saveBot(radio)
for (const id of [seedIds.frequency, seedIds.ivy, seedIds.luna]) db.favorite(id)
db.start(db.bot(seedIds.ivy))
db.start(db.bot(seedIds.sea))
const room = db.start(radio)
db.savePrefs(room, room.title, {
  ...room.prefs,
  ...(castDemo ? { disabledCharacterIds: [guest.id] } : {}),
  persona: '도시의 오래된 소리를 녹음하는 여행자.',
  note: '새로운 단서를 한 번에 하나씩 보여 주세요.',
  notes: [
    { id: 'note', title: '옥상에서', content: '안테나가 보이는 곳에서만 라디오를 켠다.', enabled: false },
  ],
})
const first = '99.7에서 들리는 빗소리는 어디서 온 거야?'
const answer =
  '라디오 너머에서 누군가 창문을 여는 소리가 났다. 방금까지 내 창을 두드리던 빗소리가 한 박자 늦게 스피커에서 흘러나왔다.\n\n**이루나** | "잘 들어 봐. 두 번째 빗방울이 떨어지기 전에, 기차가 지나가는 소리가 들리지 않아?"'
db.replaceAfter(room.id, room.count, [
  { role: 'user', content: first },
  { role: 'assistant', content: answer },
])
const firstRecord = {
  summary:
    '여행자가 자정의 99.7 MHz 방송을 들었다. 이루나는 빗소리 뒤에 숨은 기차 소리에 귀를 기울여 보라고 했다.',
  facts: [
    {
      id: randomUUID(),
      content: '99.7 MHz에서 들리는 비는 창밖보다 한 박자 늦다.',
      keywords: ['빗소리', '99.7'],
      pinned: true,
    },
  ],
  relations: [
    {
      id: randomUUID(),
      from: '이루나',
      to: '여행자',
      label: '호기심',
      detail: '빗소리의 차이를 알아챈 여행자에게 소리의 비밀을 묻는다.',
    },
  ],
}
db.saveMemory(db.room(room.id), { processed: 3, memory: firstRecord }, '첫 방송')
db.replaceAfter(room.id, 3, [
  { role: 'user', content: '들려. 역이 문을 닫기 전 마지막 열차 소리야. 이 방송은 우리 둘만의 비밀로 할게.' },
  {
    role: 'assistant',
    content:
      '잠시 정적이 흘렀다. 다이얼 옆의 작은 전구에 따뜻한 빛이 돌아왔다.\n\n**이루나** | "믿을게. 그럼 내일 자정, 그 역에서 기다려 줄래?"',
  },
])
db.saveMemory(
  db.room(room.id),
  {
    processed: 5,
    memory: {
      ...firstRecord,
      summary:
        firstRecord.summary +
        ' 여행자가 비밀을 지키겠다고 약속하자 이루나는 다음 날 자정에 폐역에서 만나자고 했다.',
      relations: [
        {
          ...firstRecord.relations[0],
          label: '신뢰',
          detail: '여행자의 약속을 믿고 폐역에서 만나자고 했다.',
        },
      ],
    },
  },
  '폐역에서의 약속',
)
db.replaceAfter(room.id, 5, [
  { role: 'user', content: '내일 같은 주파수로 다시 부를게.' },
  {
    role: 'assistant',
    content:
      '**이루나** | "좋아. 99.7, 잊지 마."\n\n마지막 음절이 잡음에 섞였다. 창밖에서 자정에 멈췄던 시계가 다시 움직이기 시작했다.',
  },
])

server.disable('x-powered-by')
server.use((req, res, next) => {
  if (req.method === 'GET' || /^\/api\/rooms\/[\w-]+\/(context|memory-context)$/.test(req.path)) return next()
  if (req.path === '/api/models')
    return res.json({
      models: [chatModel, memoryModel],
      options: [
        { id: chatModel, loaded: true, contextSize: 16384 },
        { id: memoryModel, loaded: false },
      ],
    })
  res.status(403).json({ error: '매뉴얼 촬영용 환경입니다. 실제 모델 호출과 저장은 꺼져 있습니다.' })
})
server.use(app)
server.use(express.static('dist'))
server.listen(3232, '127.0.0.1', () => {
  console.log('촬영 전용 · http://127.0.0.1:3232/#home · ' + directory)
  console.log('예시 채팅 · http://127.0.0.1:3232/#chat/' + room.id)
})
