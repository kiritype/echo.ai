const select = (selector) => document.querySelector(selector)
const page = document.documentElement
const menu = select('#hamburger')
function navigation(show) {
  menu.setAttribute('aria-expanded', String(show))
  menu.setAttribute('aria-label', show ? '목차 닫기' : '목차 열기')
  document.body.classList.toggle('show-nav', show)
  if (show) select('#nav a[aria-current]').focus()
}
menu.onclick = () => navigation(!document.body.classList.contains('show-nav'))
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
      let rank = 0
      for (const word of words) {
        if (heading.includes(word)) rank += 4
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
    group.textContent = item.page
    const title = document.createElement('strong')
    title.textContent = item.title
    link.append(group, title)
    if (words[0]) {
      const snippet = document.createElement('span')
      const pos = Math.max(0, item.text.toLowerCase().indexOf(words[0]) - 25)
      snippet.textContent = (pos ? '…' : '') + item.text.slice(pos, pos + 110)
      link.append(snippet)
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
  large = zoom.querySelector('img')
for (const link of document.querySelectorAll('.shot')) {
  link.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    large.src = link.href
    large.alt = link.querySelector('img').alt
    zoom.classList.remove('original')
    zoom.showModal()
    zoom.scrollTo(0, 0)
  }
}
large.onclick = () => zoom.classList.toggle('original')
for (const modal of [search, zoom]) {
  modal.querySelector('button').onclick = () => modal.close()
  modal.onclick = (e) => {
    if (e.target === modal) modal.close()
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
const heads = Array.from(document.querySelectorAll('article h2'))
const anchors = Array.from(document.querySelectorAll('aside a'))
function highlight() {
  const end = page.scrollTop + innerHeight >= page.scrollHeight - 2
  const position = end ? heads.length - 1 : heads.findLastIndex((el) => el.getBoundingClientRect().top <= 116)
  anchors.forEach((el, i) => el.classList.toggle('on', i === Math.max(position, 0)))
}
addEventListener('scroll', highlight, { passive: true })
highlight()
