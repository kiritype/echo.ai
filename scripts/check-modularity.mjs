// Read-only measurements for docs/modularity-review.md. Run from the app checkout root.
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { posix as path } from 'node:path'
import ts from 'typescript'

const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
const files = [...new Set(tracked.split('\0'))].filter(
  (f) => f && lstatSync(f, { throwIfNoEntry: false })?.isFile(),
)
const source = new Map(files.filter((f) => /\.tsx?$/.test(f)).map((f) => [f, readFileSync(f, 'utf8')]))
const area = (file) => file.split('/')[0]
const app = (file) => /^(src|server|shared|labs)\//.test(file)
const lines = (file) => source.get(file).trimEnd().split('\n').length
const edges = new Map()

// A pair with both value and type imports counts once as a value edge.
for (const [from, body] of source) {
  const file = ts.createSourceFile(from, body, ts.ScriptTarget.Latest)
  function visit(node) {
    let literal,
      typeOnly = false
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      literal = node.moduleSpecifier
      const clause = node.importClause ?? node
      const list = (clause.namedBindings ?? clause.exportClause)?.elements
      typeOnly = clause.isTypeOnly || (!clause.name && list?.length && list.every((x) => x.isTypeOnly))
    } else if (ts.isImportTypeNode(node)) {
      literal = node.argument.literal
      typeOnly = true
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      literal = node.arguments[0]
    }
    if (literal && ts.isStringLiteralLike(literal) && literal.text.startsWith('.')) {
      const to = path.join(path.dirname(from), literal.text)
      const key = from + '\0' + to
      if (source.has(to) && (!typeOnly || !edges.has(key)))
        edges.set(key, { from, to, typeOnly: Boolean(typeOnly) })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
}

// Strongly connected components. A singleton counts only if it imports itself.
function cycles(graph) {
  const out = new Map([...source.keys()].map((f) => [f, []]))
  for (const { from, to } of graph) out.get(from).push(to)
  const index = new Map(),
    low = new Map(),
    active = new Set(),
    stack = [],
    groups = []
  function visit(file) {
    index.set(file, index.size)
    low.set(file, index.get(file))
    stack.push(file)
    active.add(file)
    for (const next of out.get(file)) {
      if (!index.has(next)) {
        visit(next)
        low.set(file, Math.min(low.get(file), low.get(next)))
      } else if (active.has(next)) low.set(file, Math.min(low.get(file), index.get(next)))
    }
    if (low.get(file) !== index.get(file)) return
    const group = []
    do {
      const item = stack.pop()
      active.delete(item)
      group.push(item)
    } while (group.at(-1) !== file)
    if (group.length > 1 || out.get(file).includes(file)) groups.push(group.sort())
  }
  for (const file of out.keys()) if (!index.has(file)) visit(file)
  return groups
}

const all = [...edges.values()]
const modules = [...source.keys()]
const core = modules.filter(app)
const internal = all.filter(({ from, to }) => app(from) && app(to))
const runtime = (graph) => graph.filter((edge) => !edge.typeOnly)
const totals = (graph) => ({ all: graph.length, values: runtime(graph).length })
const counts = {}
for (const file of modules) counts[area(file)] = (counts[area(file)] ?? 0) + 1
console.log('TS/TSX', counts)
console.log('All', modules.length, totals(all), 'App', core.length, totals(internal))
console.log('Test suites', files.filter((f) => /^tests\/.*\.test\.ts$/.test(f)).length)
console.log(
  'Other files',
  Object.fromEntries(
    ['.css', '.js', '.mjs', '.cs'].map((ext) => [ext, files.filter((f) => f.endsWith(ext)).length]),
  ),
)
console.log(
  'Routes in app.ts',
  source.get('server/app.ts').match(/\bapp\.(post|get|put|patch|delete)\(/g)?.length ?? 0,
)
const boundaries = new Map()
for (const edge of all) {
  if (area(edge.from) === area(edge.to)) continue
  const pair = area(edge.from) + ' -> ' + area(edge.to)
  if (!boundaries.has(pair)) boundaries.set(pair, [])
  boundaries.get(pair).push(edge)
}
for (const [pair, graph] of [...boundaries.entries()].sort(([a], [b]) => a.localeCompare(b)))
  console.log(pair, totals(graph))
const runtimeCycles = cycles(runtime(internal))
console.log('App cycles with value edges', runtimeCycles)
if (process.argv.includes('--check') && runtimeCycles.length) process.exitCode = 1
console.log('Cycles including types', cycles(all))
const rows = core.map((file) => {
  const incoming = totals(internal.filter((e) => e.to === file))
  const outgoing = totals(internal.filter((e) => e.from === file))
  return {
    file,
    lines: lines(file),
    importedBy: incoming.values,
    imports: outgoing.values,
    typeOnlyUsers: incoming.all - incoming.values,
  }
})
for (const column of ['lines', 'importedBy', 'imports']) {
  console.table(rows.toSorted((a, b) => b[column] - a[column] || a.file.localeCompare(b.file)).slice(0, 8))
}
const selected = new Set(process.argv.slice(2).filter((arg) => !arg.startsWith('--')))
if (selected.size) console.table(rows.filter((row) => selected.has(row.file)))
