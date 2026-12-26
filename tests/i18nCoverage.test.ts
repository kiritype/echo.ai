import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { dictionaries } from '../src/i18n/index.ts'

function argumentsOf(text: string) {
  return [...text.matchAll(/\{(\d+)\}/g)].map((match) => Number(match[1])).sort()
}

test('all locales have the same semantic keys and preserve placeholders', () => {
  assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'ja', 'ko'])
  const expected = Object.keys(dictionaries.ko).sort()
  for (const key of ['common.save', 'chat.send', 'relationship.save', 'settings.displayLanguage'])
    assert.ok(expected.includes(key), key)
  for (const [locale, messages] of Object.entries(dictionaries)) {
    assert.deepEqual(Object.keys(messages).sort(), expected, locale)
    const source = readFileSync(join('shared/i18n', locale + '.json'), 'utf8')
    const root = ts.parseJsonText(locale + '.json', source).statements[0].expression
    assert.ok(ts.isObjectLiteralExpression(root))
    assert.equal(root.properties.length, expected.length, 'Duplicate keys in ' + locale)
    for (const [key, value] of Object.entries(messages)) {
      assert.match(key, /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/)
      assert.ok(value.trim(), locale + ' ' + key)
      assert.deepEqual(
        argumentsOf(value),
        argumentsOf(dictionaries.ko[key as keyof typeof dictionaries.ko]),
        locale + ' ' + key,
      )
    }
  }
})

test('UI and shared display helpers use semantic keys and supply all arguments', () => {
  const entries: Record<string, string> = dictionaries.ko
  const errors: string[] = []
  for (const dir of ['src', 'shared']) {
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file)) continue
      const source = ts.createSourceFile(file, readFileSync(join(dir, file), 'utf8'), ts.ScriptTarget.Latest)
      function visit(node: ts.Node) {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          ['t', 'translate'].includes(node.expression.text)
        ) {
          const [key, ...args] = node.arguments
          if (key && ts.isStringLiteralLike(key)) {
            if (
              !Object.hasOwn(entries, key.text) ||
              argumentsOf(entries[key.text]).some((i) => i >= args.length)
            )
              errors.push(file + ' ' + key.text)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
  }
  assert.deepEqual(errors, [])
})
