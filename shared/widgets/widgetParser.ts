import { Parser } from 'acorn'
import jsx from 'acorn-jsx'
import { maxWidgetValues } from './widgetCall.ts'

// acorn-jsx extends the ESTree grammar, without exporting JSX node types.
export type Syntax = { type: string; [key: string]: any }
export type Scalar = string | number | boolean | null
export type DisplayValue = Scalar | DisplayValue[] | { [key: string]: DisplayValue }

const parser = Parser.extend(jsx())

export function requireSyntax(test: unknown, message = '지원하지 않는 JSX 문법입니다.'): asserts test {
  if (!test) throw new Error(message)
}

export function parse(source: string, call = false) {
  requireSyntax(source.length <= (call ? 20_000 : 100_000), '컴포넌트가 너무 깁니다.')
  const { body } = parser.parse(source, { ecmaVersion: 'latest', sourceType: 'module' })
  requireSyntax(body.length === 1, '한 번에 컴포넌트 하나만 작성하세요.')
  const statement: Syntax = body[0]
  if (statement.type === 'ExpressionStatement') return statement.expression as Syntax
  requireSyntax(!call, '컴포넌트 호출만 사용할 수 있어요.')
  if (statement.type === 'ExportDefaultDeclaration') return statement.declaration as Syntax
  if (statement.type === 'VariableDeclaration' && statement.declarations.length === 1) {
    return statement.declarations[0].init as Syntax
  }
  return statement
}

export function literal(node: Syntax): Scalar {
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument.type === 'Literal' &&
    typeof node.argument.value === 'number'
  )
    return -node.argument.value
  requireSyntax(
    node.type === 'Literal' &&
      (node.value === null || ['string', 'number', 'boolean'].includes(typeof node.value)),
    '속성에는 문자열, 숫자, 참·거짓만 넣을 수 있어요.',
  )
  return node.value
}

function readInvocation<T>(source: string, read: (node: Syntax) => T) {
  const element = parse(source, true)
  requireSyntax(
    element.type === 'JSXElement' &&
      !element.children.length &&
      element.openingElement.name.type === 'JSXIdentifier',
    '등록한 컴포넌트를 <이름 /> 형식으로 호출하세요.',
  )
  const props = new Map<string, T | true>()
  for (const attr of element.openingElement.attributes) {
    requireSyntax(attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier')
    props.set(attr.name.name, attr.value ? read(attr.value.expression ?? attr.value) : true)
  }
  return { name: String(element.openingElement.name.name), props }
}

export function invocation(source: string) {
  return readInvocation(source, literal)
}

// Reviewed React components and read-only summaries accept data, never JS expressions.
function dataLiteral(node: Syntax, depth = 0): DisplayValue {
  requireSyntax(node && depth <= 8, '중첩된 속성값을 읽을 수 없습니다.')
  if (node.type === 'ArrayExpression') {
    return node.elements.map((item: Syntax) => dataLiteral(item, depth + 1))
  }
  if (node.type === 'ObjectExpression') {
    return Object.fromEntries(
      node.properties.map((prop: Syntax) => {
        requireSyntax(prop.type === 'Property' && prop.kind === 'init' && !prop.computed && !prop.method)
        const key = prop.key.type === 'Identifier' ? prop.key.name : literal(prop.key)
        return [key, dataLiteral(prop.value, depth + 1)]
      }),
    )
  }
  const value = literal(node)
  // Some components receive a JSON document in one string attribute.
  if (!depth && typeof value === 'string' && /^\s*[\[{]/.test(value)) {
    try {
      return JSON.parse(value)
    } catch {
      // Preserve ordinary text starting with a bracket.
    }
  }
  return value
}

export function widgetInputs(source: string) {
  const input = readInvocation(source, dataLiteral)
  // Some local models end a Status object's last array one bracket early.
  // Retry only at the very end of the prop, then apply the same validation.
  const raw = input.props.get('data')
  if (input.name === 'Status' && typeof raw === 'string' && raw.trimStart().startsWith('{')) {
    const closed = raw.replace(/\]\s*\}\s*$/, ']]}').replace(/,\s*\}\s*$/, '}')
    if (closed !== raw) {
      try {
        input.props.set('data', JSON.parse(closed))
      } catch {
        // Leave any other malformed text untouched.
      }
    }
  }
  let remaining = maxWidgetValues
  function check(value: DisplayValue, depth = 0) {
    requireSyntax(--remaining >= 0 && depth <= 8, '표시할 속성값의 크기나 깊이가 한도를 넘습니다.')
    if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        requireSyntax(!['__proto__', 'constructor', 'prototype'].includes(key))
        check(item, depth + 1)
      }
    }
  }
  for (const [key, value] of input.props) {
    requireSyntax(
      !['__proto__', 'constructor', 'prototype', 'key', 'ref', 'dangerouslySetInnerHTML'].includes(key),
    )
    check(value)
  }
  return input
}
