import assert from 'node:assert/strict'
import test from 'node:test'
import { richBlocks } from '../shared/chat/replyMarkdown.ts'

test('a complete HTML document keeps its structure without registering Markdown image requests', () => {
  const doc = [
    '<!doctype html><html><head><style>summary {color: blue}</style></head>',
    '<body><details><summary>열기</summary>',
    '',
    '![그림](https://example.org/a.avif)',
    '',
    '</details></body></html>',
  ].join('\n')
  assert.deepEqual(richBlocks(doc, [], () => assert.fail()), [{ html: doc }])
})

test('only closed HTML fences render, alongside normal Markdown and literal examples', () => {
  const card = '<section style="color: blue"><strong>오늘</strong></section>'
  const fence = '~~~html\n' + card
  assert.match(richBlocks(fence, [])[0].html!, /&lt;section/)
  const parts = richBlocks('**시작**\n\n' + fence + '\n~~~\n\n끝', [])
  assert.equal(parts.length, 3)
  assert.match(parts[0].html!, /<strong>시작/)
  assert.equal(parts[1].html, card)
  assert.match(parts[2].html!, /끝/)
})
