import DOMPurify from 'dompurify'
import { sourceUrl } from '../../../shared/models/searchChat.ts'

// Only the layout, typography, logo and colour rules used by Google's suggestion strip.
// The sheet is parsed off-document and never adopted. Rebuild rules from known properties.
const properties = (
  'display align-items justify-content flex flex-shrink gap width height min-width max-width ' +
  'padding margin margin-left margin-right border border-radius border-color box-shadow ' +
  'font-family font-size font-weight line-height color background background-color ' +
  'overflow overflow-x scrollbar-width text-align text-decoration white-space user-select ' +
  '-webkit-tap-highlight-color position transform'
).split(' ')

function safeRules(rules: CSSRuleList, allowMedia = true) {
  let result = ''
  for (const rule of rules) {
    if (allowMedia && rule instanceof CSSMediaRule) {
      const query = rule.conditionText
      if (/^\(prefers-color-scheme:\s*(?:dark|light)\)$/.test(query))
        result += '@media ' + query + '{' + safeRules(rule.cssRules, false) + '}'
      continue
    }
    if (!(rule instanceof CSSStyleRule)) continue
    const selector = rule.selectorText
    if (!/^\.[\w-]+(?::(?:hover|active|focus|focus-visible|visited))?$/.test(selector)) continue
    let declarations = ''
    for (const key of properties) {
      const value = rule.style.getPropertyValue(key)
      if (!value || value.length > 256 || !/^[\w() ,.%#'"+-]+$/.test(value)) continue
      if (key === 'position' && !['relative', 'absolute', 'static'].includes(value)) continue
      // Reject every function outside these colour, gradient and offset primitives.
      if (
        value.replace(/\b(?:rgb|rgba|linear-gradient|translate|translateX|translateY)\(/g, '').includes('(')
      )
        continue
      declarations += key + ':' + value + ';'
    }
    if (declarations) result += selector + '{' + declarations + '}'
  }
  return result
}

function suggestionStyle(text: string) {
  if (/[\\]|@import/i.test(text) || !globalThis.CSSStyleSheet?.prototype.replaceSync) return ''
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(text)
  return safeRules(sheet.cssRules)
}

export function suggestionFragment(html: string) {
  if (!DOMPurify.isSupported || html.length > 65536) return
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORCE_BODY: true,
    ALLOWED_TAGS: ['style', 'div', 'span', 'a', 'svg', 'g', 'path'],
    ALLOWED_ATTR: ['class', 'href', 'width', 'height', 'viewBox', 'fill', 'fill-rule', 'clip-rule', 'd'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })
  if (!fragment) return
  for (const el of fragment.querySelectorAll('*')) {
    if (el.localName === 'style') {
      const css = suggestionStyle(el.textContent ?? '')
      if (css && el instanceof HTMLStyleElement) el.textContent = css
      else el.remove()
      continue
    }
    // SVG paint servers can reference URLs, even in otherwise inert path markup.
    const fill = el.getAttribute('fill')
    if (fill !== null && !/^(?:none|currentColor|#[\da-f]{3,8})$/i.test(fill)) el.removeAttribute('fill')
    if (!(el instanceof HTMLAnchorElement)) {
      el.removeAttribute('href')
      continue
    }
    const href = sourceUrl(el.getAttribute('href'))
    if (!href) el.removeAttribute('href')
    else {
      el.href = href
      el.target = '_blank'
      el.rel = 'noopener noreferrer'
    }
  }
  return fragment
}
