import { copyFile, readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { Marked } from 'marked'
import sharp from 'sharp'
import { community } from './community.mjs'
import { redirects } from './redirects.mjs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Settings,
  FlaskConical,
  SlidersHorizontal,
  BookOpen,
  Compass,
  ChevronDown,
  LifeBuoy,
  History,
  Images,
  MessageCircle,
  ExternalLink,
  Users,
  WandSparkles,
  Search,
  Menu,
  X,
  ArrowRight,
  ArrowLeft,
  ZoomIn,
  Copy,
  List,
  Check,
  Sun,
  Moon,
} from 'lucide-react'

const dir = fileURLToPath(new URL('.', import.meta.url))
const out = join(dir, 'dist')
const menu = [
  ['start', '시작하기', BookOpen],
  ['library', '대화', Compass],
  ['characters', '보관함', Images],
  ['chat', '채팅하기', MessageCircle],
  ['session', '채팅방 설정', SlidersHorizontal],
  ['memory', '기억과 관계', Users],
  ['studio', '작품 편집', WandSparkles],
  ['settings', '전체 설정', Settings],
  ['labs', '실험실', FlaskConical],
  ['troubleshooting', '문제 해결', LifeBuoy],
  ['changelog', '변경 기록', History],
].map(([slug, label, symbol], i) => ({
  slug,
  label,
  symbol,
  file: i ? slug + '.html' : 'index.html',
}))
const icon = (type, size = 18) =>
  renderToStaticMarkup(createElement(type, { size, 'aria-hidden': true, strokeWidth: 1.8 }))
const escape = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function communityLinks(showNames) {
  const links = community.map(({ name, label, href, path }) => {
    const title = escape(label + ' (새 탭)')
    const logo = `<svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="${path}"/></svg>`
    const text = showNames ? escape(name) + icon(ExternalLink, 15) : ''
    return `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer" aria-label="${title}" title="${title}">${logo}${text}</a>`
  })
  return `<div class="community-links">${links.join('')}</div>`
}

const images = new Map(),
  pages = [],
  references = []
for (const page of menu) {
  const source = (await readFile(join(dir, 'pages', page.slug + '.md'), 'utf8')).replaceAll('\r\n', '\n')
  const first = source.match(/^# ([^\n]+)\n\n/)
  if (first?.[1] !== page.label) throw Error(page.slug + ': 목차와 문서 제목을 확인하세요.')
  const toc = [],
    anchors = new Set()
  const compiler = new Marked({
    gfm: true,
    renderer: {
      html() {
        throw Error(page.slug + ': HTML 예제는 코드 블록 안에 넣어 주세요.')
      },
      heading({ text, depth, tokens }) {
        if (depth < 2 || depth > 4) throw Error('지원하는 본문 제목은 ##, ###, ####입니다.')
        const title = text.replace(/[*_`]/g, '')
        const id = title
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-|-$/g, '')
        if (!id || anchors.has(id)) throw Error(page.slug + ' 제목 확인 필요 ' + title)
        anchors.add(id)
        toc.push({ title, id, depth })
        return '<h' + depth + ' id="' + id + '">' + this.parser.parseInline(tokens) + '</h' + depth + '>\n'
      },
      table({ header, rows }) {
        if (header.length < 3) return false
        const labels = header.map((cell) => this.parser.parseInline(cell.tokens))
        const head = labels.map((text) => `<th scope="col">${text}</th>`).join('')
        const body = rows
          .map((row) => {
            const cells = row.map(
              (cell, i) =>
                `<td data-label="${escape(header[i].text)}"><span>${this.parser.parseInline(cell.tokens)}</span></td>`,
            )
            return '<tr>' + cells.join('') + '</tr>'
          })
          .join('')
        return `<table class="multi"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
      },
      image({ href, text }) {
        const name = href.match(/^\.\.\/images\/([a-z0-9-]+\.jpg)$/)?.[1]
        if (!name || !text.trim()) throw Error('이미지 경로 또는 설명 확인 필요 ' + href)
        images.set(name, true)
        return (
          '<a class="shot" href="images/' +
          name +
          '" aria-label="' +
          escape(text) +
          ' 크게 보기"><img src="images/' +
          name +
          '" alt="' +
          escape(text) +
          '" loading="lazy" data-size="' +
          name +
          '"><span>' +
          icon(ZoomIn, 16) +
          '</span></a><span class="caption">' +
          escape(text) +
          '</span>'
        )
      },
      link({ href, tokens }) {
        // Keep links usable in the Markdown sources, on Workers and in the offline manual.
        const local = /^([a-z0-9-]+)\.md(?:#([\p{L}\p{N}-]+))?$/u.exec(href)
        if (local) {
          const [, slug, anchor] = local
          const target = menu.find((item) => item.slug === slug)
          if (!target) throw Error(page.slug + ' 문서 링크 확인 필요 ' + href)
          if (anchor) references.push({ from: page.slug, slug, anchor })
          const url = target.file + (anchor ? '#' + anchor : '')
          return '<a href="' + escape(url) + '">' + this.parser.parseInline(tokens) + '</a>'
        }
        if (!/^https:\/\//.test(href)) throw Error('링크 확인 필요 ' + href)
        return (
          '<a href="' +
          escape(href) +
          '" target="_blank" rel="noopener noreferrer">' +
          this.parser.parseInline(tokens) +
          '</a>'
        )
      },
    },
  })
  const html = compiler.parse(source.slice(first[0].length))
  if (toc[0]?.depth !== 2 || html.includes('**') || html.includes('<del>'))
    throw Error(page.slug + ' 제목 또는 강조 표시 확인 필요')
  pages.push({ ...page, title: first[1], toc, html, anchors })
}
for (const { from, slug, anchor } of references) {
  if (!pages.find((p) => p.slug === slug)?.anchors.has(anchor))
    throw Error(from + ' 문서의 제목 링크 확인 필요 ' + slug + '#' + anchor)
}
const files = await readdir(join(dir, 'pages'))
for (const name of files)
  if (name.endsWith('.md') && !menu.some((m) => m.slug + '.md' === name))
    throw Error('목차에 미등록된 문서 ' + name)
for (const name of images.keys()) {
  const { width, height, format } = await sharp(join(dir, 'images', name)).metadata()
  if (!width || !height || format !== 'jpeg') throw Error(name + ' 이미지 확인 필요')
  images.set(name, { width, height })
}

const search = []
// Use the chapter's own images and captions for the two shorter setup tours.
function pictureGuides(page, index) {
  if (!page.html.includes('class="shot"')) return ''
  const routes = [
    ['Google AI Studio', ['start', 'google', 'models', 'google-compare', 'google-consent', 'done']],
    ['OpenRouter', ['start', 'router', 'approved', 'key', 'router-models', 'compare', 'consent', 'router-done']],
  ]
  const choices = index
    ? ''
    : routes.map(([name, steps]) => {
        const paths = steps.map((step) => 'images/tutorial-' + step + '.jpg')
        for (const path of paths) {
          if (!page.html.includes(`class="shot" href="${path}"`)) throw Error(name + ' 안내 그림 누락 ' + path)
        }
        return `<button data-guide="${paths.join(' ')}">${name} 첫 설정 ${icon(ArrowRight, 16)}</button>`
      }).join('')
  return `<div class="picture-guides" role="group" aria-label="그림으로 따라하기" hidden>
    <button id="walkthrough">${icon(Images)}그림으로 따라하기 ${icon(ArrowRight, 16)}</button>${choices}</div>`
}
function renderPage(page, index) {
  const chapter = String(index + 1).padStart(2, '0')
  const side = pages
    .map((item) => {
      const current = item === page
      const links = item.toc
        .filter((h) => h.depth === 2)
        .map((h) => `<a href="${current ? '' : item.file}#${h.id}">${escape(h.title)}</a>`)
        .join('')
      return `<div class="nav-chapter">
      <div class="nav-row"><a href="${item.file}"${current ? ' aria-current="page"' : ''}>${icon(item.symbol)}${item.label}</a>
      <button class="expand" aria-label="${item.label} 하위 목차" aria-controls="topics-${item.slug}" aria-expanded="${current}">${icon(ChevronDown, 16)}</button></div>
      <div class="topics" id="topics-${item.slug}"${current ? '' : ' hidden'}>${links}</div></div>`
    })
    .join('')
  const moved = Object.entries(redirects[page.slug] ?? {})
    .map(([old, destination]) => {
      const [slug, id] = destination.split('#')
      const target = pages.find((item) => item.slug === slug)
      if (page.anchors.has(old) || !target || (id && !target.anchors.has(id))) {
        throw Error(page.slug + '#' + old + ' 이전 링크 확인 필요 ' + destination)
      }
      const url = (target === page ? '' : target.file) + (id ? '#' + id : '')
      return `<a class="legacy" id="${old}" href="${url}">${target.label}에서 이어 보기 ${icon(ArrowRight, 16)}</a>`
    })
    .join('')
  const toc = page.toc
    .filter((h) => h.depth <= 3)
    .map((h) => `<a href="#${h.id}" class="level-${h.depth}">${escape(h.title)}</a>`)
    .join('')
  const steps = index
    ? ''
    : '<div class="steps" aria-label="시작 순서">' +
      page.toc
        .filter((h) => h.depth === 2)
        .map((h, i) => `<a href="#${h.id}"><span>${i + 1}</span>${escape(h.title)}</a>`)
        .join('') +
      '</div>'
  const parts = page.html.split(/(?=<h[234] id=")/g)
  if (page.html.startsWith('<h')) parts.unshift('')
  let topic = ''
  parts.forEach((section, i) => {
    const h = page.toc[i - 1]
    if (h?.depth === 2) topic = h.title
    search.push({
      page: page.label,
      topic: h?.depth > 2 ? topic : '',
      title: h?.title ?? page.title,
      url: page.file + (h ? '#' + h.id : ''),
      text: section
        .replace(/<[^>]+>/g, ' ')
        .replace(/&\w+;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    })
  })
  const article = page.html
    .replace(/data-size="([\w-]+\.jpg)"/g, (_, name) => {
      const { width, height } = images.get(name)
      return 'width="' + width + '" height="' + height + '"'
    })
    .replaceAll('<table', '<div class="scroll-table"><table')
    .replaceAll('</table>', '</table></div>')
    .replaceAll(
      '<pre>',
      '<div class="code-block"><button aria-label="코드 복사" class="copy">' +
        icon(Copy, 16) +
        icon(Check, 16) +
        '</button><pre>',
    )
    .replaceAll('</pre>', '</pre></div>')
  const prev = menu[index - 1],
    next = menu[index + 1]
  const footer =
    (prev
      ? '<a href="' +
        prev.file +
        '">' +
        icon(ArrowLeft) +
        '<span><small>이전</small>' +
        prev.label +
        '</span></a>'
      : '') +
    '<a class="next" href="' +
    (next?.file ?? 'index.html') +
    '"><span><small>' +
    (next ? '다음' : '처음으로') +
    '</small>' +
    (next?.label ?? menu[0].label) +
    '</span>' +
    icon(ArrowRight) +
    '</a>'
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(page.title)} · Echo AI 사용 설명서</title>
<link rel="icon" href="echo.svg"><link rel="stylesheet" href="manual.css">
<link rel="license" href="icons-license.txt"><link rel="license" href="font-license.txt">
<script src="search-data.js" defer></script><script src="manual.js" defer></script>
</head>
<body>
<a class="skip" href="#content">본문으로 이동</a>
<header><div class="bar">
<button id="hamburger" aria-expanded="false" aria-controls="nav" aria-label="목차 열기">${icon(Menu, 22)}</button>
<a class="brand" href="index.html"><img src="echo.svg" width="30" height="30" alt="">echo<span>.ai</span></a>
<span class="manual-title">사용 설명서</span>
<button id="find" aria-label="설명서 검색">${icon(Search, 17)}<span>설명서 검색</span><kbd>/</kbd></button>
<button id="theme" aria-label="테마 전환">${icon(Moon, 19)}${icon(Sun, 19)}</button>
${communityLinks(false)}
</div></header>
<div class="layout">
<nav id="nav" aria-label="설명서 목차">
<div class="group">사용 설명서</div>${side}
${communityLinks(true)}
</nav>
<button id="shade" aria-label="목차 닫기"></button>
<main id="content">
${moved}
<div class="chapter ${index ? '' : 'first'}"><div class="eyebrow"><a href="index.html">Echo AI</a> <span>/</span> ${chapter}</div><h1>${escape(page.title)}</h1></div>
${steps}
<details class="local-nav"><summary>이 페이지에서</summary>${toc}</details>
${pictureGuides(page, index)}
<article>${article}</article>
<footer>${footer}</footer>
</main>
<aside aria-label="이 페이지에서"><strong>${icon(List, 16)}이 페이지에서</strong>${toc}</aside>
</div>
<dialog id="search" aria-label="설명서 검색"><div class="search-bar">${icon(Search)}<input type="search" aria-label="설명서 검색어" placeholder="제목이나 내용으로 검색" autocomplete="off"><button aria-label="검색 닫기">${icon(X)}</button></div><div id="results"></div></dialog>
<dialog id="zoom" aria-label="화면 크게 보기">
<button aria-label="확대 닫기" class="close">${icon(X, 22)}</button>
<div class="picture"><img alt="" tabindex="0" role="button" aria-label="원본 크기로 보기"></div>
<div class="sequence">
  <button id="previous" aria-label="이전 그림">${icon(ArrowLeft, 22)}</button>
  <div aria-live="polite" aria-atomic="true"><strong id="position"></strong><p id="instruction"></p></div>
  <button id="following" aria-label="다음 그림">${icon(ArrowRight, 22)}</button>
</div>
</dialog>
</body></html>`
}
const output = pages.map(renderPage)
// Workers serves index.html at / and other chapters without the .html suffix.
const urls = pages.map(
  ({ file, slug }) => 'https://echoai.cftm.net/' + (file === 'index.html' ? '' : encodeURIComponent(slug)),
)
if (new Set(urls).size !== pages.length) throw Error('목차에 중복된 사이트맵 주소가 있습니다.')
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${escape(url)}</loc></url>`).join('\n')}
</urlset>
`
await mkdir(join(out, 'images'), { recursive: true })
const assets = [
  ['manual.css', 'manual.css'],
  ['manual.js', 'manual.js'],
  ['../public/echo.svg', 'echo.svg'],
  ['../public/art/frequency.webp', 'radio.webp'],
  ['../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2', 'font.woff2'],
  ['../node_modules/pretendard/dist/LICENSE.txt', 'font-license.txt'],
  ['../node_modules/lucide-react/LICENSE', 'icons-license.txt'],
]
// Fail closed on leftovers so removed chapters cannot be included in a published folder.
const expected = new Set([
  'images',
  'search-data.js',
  'sitemap.xml',
  ...pages.map((p) => p.file),
  ...assets.map(([, file]) => file),
])
for (const [folder, names] of [
  [out, expected],
  [join(out, 'images'), images],
]) {
  for (const file of await readdir(folder, { withFileTypes: true })) {
    if (
      !names.has(file.name) ||
      !(folder === out && file.name === 'images' ? file.isDirectory() : file.isFile())
    ) {
      throw Error(
        '이전 빌드에 다른 파일이 있습니다. manual/dist 폴더를 다른 곳으로 옮긴 후 다시 빌드하세요. ' +
          file.name,
      )
    }
  }
}
for (const [path, name] of assets) await copyFile(join(dir, path), join(out, name))
for (const name of images.keys()) await copyFile(join(dir, 'images', name), join(out, 'images', name))
await writeFile(join(out, 'search-data.js'), 'window.manualSections=' + JSON.stringify(search))
for (const [index, page] of pages.entries()) await writeFile(join(out, page.file), output[index])
await writeFile(join(out, 'sitemap.xml'), sitemap)
console.log(
  'Echo 설명서 · 문서 ' +
    pages.length +
    '개 · 검색 항목 ' +
    search.length +
    '개 · 캡처 ' +
    images.size +
    '장 · ' +
    join(out, 'index.html'),
)
