import type { Bot } from '../shared/types.ts'
import type { WidgetTuple } from '../shared/widgets/widgetTuple.ts'

export const tuple: WidgetTuple = {
  prop: 'd',
  version: 1,
  fields: [
    { name: 'date', type: 'string' },
    { name: 'time', type: 'string' },
    { name: 'location', type: 'string' },
    {
      name: 'contacts',
      type: [
        { name: 'id', type: 'uint' },
        { name: 'unread', type: 'uint' },
      ],
    },
  ],
}

export const phone = {
  id: 'test-phone',
  name: 'Phone',
  description: '응답 끝에 휴대폰 상태를 표시합니다.',
  tuple,
  code: `function Phone({d}) {
    const [, date, time, location, contacts] = d
    const names = { 3: '바다', 8: '별' }
    const [current, select] = useState(null)
    return <section>
      <strong>{location} · {date} · {time}</strong>
      {contacts.map(([id, unread]) => <button key={id} onClick={() => select(id)}>
        {names[id]} · 미확인 {unread}건
      </button>)}
      {current !== null && <button onClick={() => sendMessage(names[current] + '에게 답장한다.')}>답장</button>}
    </section>
  }`,
}

export const phoneCall = (location = '강당') =>
  `<Phone d={[1,"2026-04-03","09:10","${location}",[[3,2],[8,0]]]} />`

export const phoneWork: Bot = {
  id: 'cc0632cd-8d53-46dd-98f4-c7cf3f346362',
  title: '바닷가의 하루',
  prompt: '하루를 기록한다.',
  cover: '',
  tags: [],
  images: [],
  characters: [],
  description: '',
  greeting: '',
  components: [phone],
  stateWidget: { name: 'Phone', keywordProps: ['location'] },
  lore: ['강당', '해변', '정원', '09:10', '바다'].map((key, i) => ({
    id: 'entry' + i,
    title: '항목' + i,
    keywords: [key],
    content: '장소' + i,
    always: false,
    enabled: true,
    scanTurns: 8,
  })),
}
