const select = (selector) => document.querySelector(selector)
const page = document.documentElement
// Keep previously published bookmarks working on Workers and in file:// copies.
function followBookmark() {
  if (!location.hash) return
  let id
  try {
    id = decodeURIComponent(location.hash.slice(1))
  } catch {
    return
  }
  const link = document.getElementById(id)
  if (link?.classList.contains('legacy')) location.replace(link.href)
}
addEventListener('hashchange', followBookmark)
followBookmark()

const menu = select('#hamburger')
const nav = select('#nav')
const compact = matchMedia('(max-width: 760px)')
function navigation(show) {
  menu.setAttribute('aria-expanded', String(show))
  menu.setAttribute('aria-label', show ? '목차 닫기' : '목차 열기')
  document.body.classList.toggle('show-nav', show)
  select('main').inert = show
  if (show) select('#nav a[aria-current]').focus()
  else if (nav.contains(document.activeElement) && compact.matches) menu.focus()
}
menu.onclick = () => navigation(!document.body.classList.contains('show-nav'))
compact.addEventListener('change', () => navigation(false))
nav.onclick = (event) => {
  const button = event.target.closest('.expand')
  if (button) {
    const section = document.getElementById(button.getAttribute('aria-controls'))
    section.hidden = !section.hidden
    button.setAttribute('aria-expanded', String(!section.hidden))
  }
  if (compact.matches && event.target.closest('a')) navigation(false)
}
select('.local-nav').onclick = (event) => {
  if (event.target.closest('a')) event.currentTarget.open = false
}
select('#shade').onclick = () => {
  navigation(false)
  menu.focus()
}
try {
  page.dataset.theme = localStorage.getItem('echo-guide-theme') || 'light'
} catch {}
select('#theme').onclick = () => {
  page.dataset.theme = page.dataset.theme === 'dark' ? 'light' : 'dark'
  try {
    localStorage.setItem('echo-guide-theme', page.dataset.theme)
  } catch {}
}

const search = select('#search'),
  box = search.querySelector('input'),
  results = select('#results')
const normalize = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
function suggest() {
  const words = box.value.trim().split(/\s+/).map(normalize)
  const candidates = window.manualSections
    .flatMap((item) => {
      if (!words[0]) return item.url.includes('#') ? [] : [{ ...item, rank: 0 }]
      const heading = normalize(item.title),
        body = normalize(item.text)
      let rank = heading === normalize(box.value) ? 12 : 0
      for (const word of words) {
        if (heading.includes(word)) rank += 4
        else if (normalize(item.topic).includes(word)) rank += 2
        else if (body.includes(word)) rank++
        else if (!normalize(item.page).includes(word)) return []
      }
      return [{ ...item, rank }]
    })
    .sort((a, b) => b.rank - a.rank)
  results.replaceChildren()
  for (const item of candidates) {
    const link = document.createElement('a')
    link.href = item.url
    const group = document.createElement('small')
    group.textContent = [item.page, item.topic].filter(Boolean).join(' › ')
    const title = document.createElement('strong')
    title.textContent = item.title
    if (item.title !== item.page) link.append(group)
    link.append(title)
    if (words[0]) {
      const snippet = document.createElement('span')
      const body = item.text.startsWith(item.title) ? item.text.slice(item.title.length).trim() : item.text
      const pos = item.rank >= 4 ? 0 : Math.max(0, body.toLowerCase().indexOf(words[0]) - 25)
      snippet.textContent =
        (pos ? '…' : '') + body.slice(pos, pos + 110) + (body.length > pos + 110 ? '…' : '')
      if (body) link.append(snippet)
    }
    link.onclick = () => search.close()
    results.append(link)
  }
  if (!candidates.length) results.textContent = '검색 결과가 없습니다. 다른 검색어를 입력해 보세요.'
  results.scrollTop = 0
}
select('#find').onclick = () => {
  navigation(false)
  box.value = ''
  suggest()
  search.showModal()
  box.focus()
}
box.oninput = suggest
search.onkeydown = (e) => {
  const links = Array.from(results.querySelectorAll('a'))
  if (e.key === 'Enter' && e.target === box) {
    links[0]?.click()
    e.preventDefault()
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const i = links.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)
    if (i < 0) box.focus()
    else links[i]?.focus()
  }
}
const zoom = select('#zoom'),
  large = zoom.querySelector('img'),
  picture = zoom.querySelector('.picture'),
  previous = select('#previous'),
  following = select('#following'),
  chapterShots = Array.from(document.querySelectorAll('.shot'))
let shots = chapterShots
let guideTitle = ''
let slide = 0
function startGuide(index, sequence = chapterShots, title = select('h1').textContent) {
  shots = sequence
  guideTitle = title
  showShot(index)
}
function magnify(original) {
  zoom.classList.toggle('original', original)
  large.setAttribute('aria-label', original ? '화면에 맞추기' : '원본 크기로 보기')
  picture.scrollTo(0, 0)
}
function showShot(index) {
  const link = shots[index]
  if (!link) return
  slide = index
  const image = link.querySelector('img')
  large.src = image.src
  large.alt = image.alt
  magnify(false)
  select('#position').textContent = guideTitle + '  ·  ' + (index + 1) + ' / ' + shots.length
  select('#instruction').textContent = image.alt
  const control = document.activeElement
  previous.disabled = index === 0
  following.disabled = index + 1 === shots.length
  if (!zoom.open) zoom.showModal()
  if (control === previous && previous.disabled) following.focus()
  if (control === following && following.disabled) previous.focus()
}
const walkthrough = select('#walkthrough')
if (walkthrough) {
  select('.picture-guides').hidden = false
  walkthrough.onclick = () => startGuide(0)
  for (const button of document.querySelectorAll('[data-guide]')) {
    const sequence = button.dataset.guide.split(' ').map((path) =>
      chapterShots.find((link) => link.getAttribute('href') === path),
    )
    button.onclick = () => startGuide(0, sequence, button.textContent.trim())
  }
}
for (const [index, link] of chapterShots.entries()) {
  link.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    startGuide(index)
  }
}
previous.onclick = () => showShot(slide - 1)
following.onclick = () => showShot(slide + 1)
large.onclick = () => magnify(!zoom.classList.contains('original'))
zoom.onkeydown = (e) => {
  if (e.target === large && ['Enter', ' '].includes(e.key)) {
    e.preventDefault()
    large.click()
  }
  if (zoom.classList.contains('original') || e.altKey || e.metaKey || e.ctrlKey) return
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    showShot(slide + (e.key === 'ArrowRight' ? 1 : -1))
  }
}
for (const modal of [search, zoom]) {
  modal.querySelector('button').onclick = () => modal.close()
  modal.onclick = (e) => {
    if (e.target === modal || e.target === picture) modal.close()
  }
}
document.addEventListener('keydown', (e) => {
  if (search.open || zoom.open) return
  if (e.key === 'Escape') {
    navigation(false)
    return
  }
  if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
    e.preventDefault()
    select('#find').click()
  }
})
for (const button of document.querySelectorAll('.copy')) {
  button.onclick = async () => {
    const code = button.nextElementSibling.querySelector('code')
    try {
      await navigator.clipboard.writeText(code.textContent.trimEnd())
      button.classList.add('done')
      button.setAttribute('aria-label', '복사 완료')
      setTimeout(() => {
        button.classList.remove('done')
        button.setAttribute('aria-label', '코드 복사')
      }, 1600)
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      window.getSelection().removeAllRanges()
      window.getSelection().addRange(range)
      button.title = '선택한 내용을 복사하세요'
    }
  }
}
const heads = Array.from(document.querySelectorAll('article h2, article h3'))
const outline = select('aside')
const anchors = Array.from(outline.querySelectorAll('a'))
const topics = Array.from(document.querySelectorAll('.nav-chapter:has([aria-current]) .topics a'))
let current = -1
function highlight() {
  const end = page.scrollTop + innerHeight >= page.scrollHeight - 2
  const position = end
    ? heads.length - 1
    : Math.max(
        0,
        heads.findLastIndex((el) => el.getBoundingClientRect().top <= 116),
      )
  if (position === current) return
  current = position
  const active = anchors[position]
  anchors.forEach((el, i) => el.classList.toggle('on', i === position))
  const topic = anchors.slice(0, position + 1).findLast((el) => el.classList.contains('level-2'))
  topics.forEach((el) => el.classList.toggle('on', el.hash === topic.hash))
  const rect = active.getBoundingClientRect()
  const panel = outline.getBoundingClientRect()
  if (rect.top < panel.top || rect.bottom > panel.bottom) {
    outline.scrollTop += rect.top - panel.top - panel.height / 2
  }
}
addEventListener('scroll', highlight, { passive: true })
addEventListener('resize', () => {
  current = -1
  highlight()
})
highlight()
