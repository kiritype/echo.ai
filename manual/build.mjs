import { copyFile, readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { Marked } from 'marked'
import sharp from 'sharp'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Settings,
  SlidersHorizontal,
  BookOpen,
  Compass,
  Images,
  MessageCircle,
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
  ['start', '시작하기', '첫 채팅 가이드', BookOpen],
  ['library', '메뉴 안내', '대화 목록', Compass],
  ['characters', '메뉴 안내', '캐릭터와 이미지', Images],
  ['settings', '메뉴 안내', '전체 설정', Settings],
  ['chat', '메뉴 안내', '채팅 화면', MessageCircle],
  ['session', '메뉴 안내', '채팅방 설정', SlidersHorizontal],
  ['memory', '메뉴 안내', '기억과 관계', Users],
  ['studio', '제작하기', '작품 편집', WandSparkles],
].map(([slug, group, label, symbol], i) => ({
  slug,
  group,
  label,
  symbol,
  file: i ? slug + '.html' : 'index.html',
}))
const icon = (type, size = 18) =>
  renderToStaticMarkup(createElement(type, { size, 'aria-hidden': true, strokeWidth: 1.8 }))
const escape = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const images = new Map(),
  pages = [],
  references = []
for (const page of menu) {
  const source = (await readFile(join(dir, 'pages', page.slug + '.md'), 'utf8')).replaceAll('\r\n', '\n')
  const first = source.match(/^# ([^\n]+)\n\n/)
  if (!first) throw Error(page.slug + ': 문서 제목이 필요합니다.')
  const toc = [],
    anchors = new Set()
  const compiler = new Marked({
    gfm: true,
    renderer: {
      html() {
        throw Error(page.slug + ': HTML 예제는 코드 블록 안에 넣어 주세요.')
      },
      heading({ text, depth, tokens }) {
        if (depth < 2 || depth > 3) throw Error('지원하는 본문 제목은 ##, ###입니다.')
        const title = text.replace(/[*_`]/g, '')
        const id = title
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-|-$/g, '')
        if (!id || anchors.has(id)) throw Error(page.slug + ' 제목 확인 필요 ' + title)
        anchors.add(id)
        if (depth === 2) toc.push({ title, id })
        return '<h' + depth + ' id="' + id + '">' + this.parser.parseInline(tokens) + '</h' + depth + '>\n'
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
        if (!/^https:\/\/|^http:\/\/127\.0\.0\.1:3210\//.test(href)) throw Error('링크 확인 필요 ' + href)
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
  if (!toc.length || html.includes('**')) throw Error(page.slug + ' 제목 또는 강조 표시 확인 필요')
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
function renderPage(page, index) {
  const chapter = String(index + 1).padStart(2, '0')
  const side = menu
    .map(
      (item, i) =>
        (item.group !== menu[i - 1]?.group ? '<div class="group">' + item.group + '</div>' : '') +
        '<a href="' +
        item.file +
        '" ' +
        (item === menu[index] ? 'aria-current="page"' : '') +
        '>' +
        icon(item.symbol) +
        item.label +
        '</a>',
    )
    .join('')
  const toc = page.toc.map((h) => '<a href="#' + h.id + '">' + escape(h.title) + '</a>').join('')
  const parts = page.html.split(/(?=<h2 id=")/g)
  if (page.html.startsWith('<h2 ')) parts.unshift('')
  parts.forEach((section, i) => {
    const h = page.toc[i - 1]
    search.push({
      page: page.label,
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
    .replaceAll('<table>', '<div class="scroll-table"><table>')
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
    (next?.label ?? '첫 채팅 가이드') +
    '</span>' +
    icon(ArrowRight) +
    '</a>'
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(page.title)} · Echo AI 사용 설명서</title>
<link rel="icon" href="echo.svg"><link rel="stylesheet" href="manual.css">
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
</div></header>
<div class="layout">
<nav id="nav" aria-label="설명서 목차">${side}</nav>
<button id="shade" aria-label="목차 닫기"></button>
<main id="content">
<div class="chapter ${index ? '' : 'first'}"><div class="eyebrow">${page.group} <span>/</span> ${chapter}</div><h1>${escape(page.title)}</h1></div>
<details class="local-nav"><summary>이 페이지에서</summary>${toc}</details>
<article>${article}</article>
<footer>${footer}</footer>
</main>
<aside aria-label="이 페이지에서"><strong>${icon(List, 16)}이 페이지에서</strong>${toc}</aside>
</div>
<dialog id="search" aria-label="설명서 검색"><div class="search-bar">${icon(Search)}<input type="search" aria-label="설명서 검색어" placeholder="제목이나 내용으로 검색" autocomplete="off"><button aria-label="검색 닫기">${icon(X)}</button></div><div id="results"></div></dialog>
<dialog id="zoom" aria-label="화면 크게 보기"><button aria-label="확대 닫기">${icon(X, 22)}</button><img alt=""></dialog>
</body></html>`
}
const output = pages.map(renderPage)
await mkdir(join(out, 'images'), { recursive: true })
const assets = [
  ['manual.css', 'manual.css'],
  ['manual.js', 'manual.js'],
  ['../public/echo.svg', 'echo.svg'],
  ['../public/art/frequency.webp', 'radio.webp'],
  ['../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2', 'font.woff2'],
  ['../node_modules/pretendard/dist/LICENSE.txt', 'font-license.txt'],
]
// Fail closed on leftovers so removed chapters cannot be included in a published folder.
const expected = new Set([
  'images',
  'search-data.js',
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
