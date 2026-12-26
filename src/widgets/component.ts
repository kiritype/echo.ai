import { t } from '../i18n/index.ts'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { statusFields } from '../../shared/widgets/statusFields.ts'
import type { WidgetTuple } from '../../shared/widgets/widgetTuple.ts'
import {
  invocation,
  literal,
  parse,
  requireSyntax,
  widgetInputs,
  type Scalar,
  type Syntax,
} from '../../shared/widgets/widgetParser.ts'
export { invocation, widgetInputs, type DisplayValue } from '../../shared/widgets/widgetParser.ts'

type Component = { name: string; code: string; tuple?: WidgetTuple }
export type WidgetState = Map<string, Scalar>

const tags = new Set(
  'div span section article strong em small b i h1 h2 h3 h4 p ul ol li button progress meter br hr details summary'.split(
    ' ',
  ),
)
const attributes = new Set('title value max min open disabled aria-label'.split(' '))
const styles = new Set(
  (
    'color backgroundColor background accentColor border borderRadius fontSize fontWeight textAlign ' +
    'width height maxWidth display gap margin padding alignItems justifyContent flexDirection opacity lineHeight'
  ).split(' '),
)

export function renderWidget(source: string, components: Component[], state: WidgetState) {
  try {
    return { kind: 'interactive' as const, ...renderComponent(source, components, state) }
  } catch (error) {
    const { name, props } = widgetInputs(source)
    const component = components.find((item) => item.name === name)
    requireSyntax(component, t('widgets.unknownComponentPrefix') + name)
    const fields = component.tuple ? statusFields(props, component.tuple) : undefined
    return {
      kind: 'summary' as const,
      name,
      props,
      fields,
      reason: component.tuple
        ? t('widgets.arrayNeedsReact')
        : error instanceof Error
          ? error.message
          : t('widgets.invalidJsx'),
    }
  }
}

// Interpret a small, side-effect-free expression vocabulary. Neither chat
// messages nor component source are ever passed to eval or injected as JS.
export function renderComponent(source: string, components: Component[], state: WidgetState) {
  const { name, props } = invocation(source)
  const component = components.find((item) => item.name === name)
  requireSyntax(component, t('widgets.unknownComponentPrefix') + name)
  requireSyntax(!component.tuple, t('widgets.tupleNeedsReact'))
  const root = parse(component.code)
  const values = new Map<string, Scalar>()
  const setters = new Map<string, string>()
  const actions: [string, Scalar][] = []
  let propsName = 'props'
  let budget = 100_000

  function value(node: Syntax): Scalar {
    const result = evaluate(node)
    budget -= String(result).length + 1
    requireSyntax(budget >= 0, t('widgets.expressionTooLong'))
    return result
  }

  function evaluate(node: Syntax): Scalar {
    switch (node.type) {
      case 'Identifier':
        requireSyntax(values.has(node.name), t('widgets.unknownVariablePrefix') + node.name)
        return values.get(node.name)!
      case 'MemberExpression':
        requireSyntax(!node.computed && node.object.type === 'Identifier' && node.object.name === propsName)
        return props.get(node.property.name) ?? null
      case 'ConditionalExpression':
        return value(node.test) ? value(node.consequent) : value(node.alternate)
      case 'UnaryExpression':
        if (node.operator === '!') return !value(node.argument)
        return literal(node)
      case 'BinaryExpression': {
        const a = value(node.left)
        const b = value(node.right)
        switch (node.operator) {
          case '+':
            return typeof a === 'string' || typeof b === 'string' ? String(a) + b : Number(a) + Number(b)
          case '-':
            return Number(a) - Number(b)
          case '*':
            return Number(a) * Number(b)
          case '/':
            return Number(a) / Number(b)
          case '>':
            return Number(a) > Number(b)
          case '<':
            return Number(a) < Number(b)
          case '>=':
            return Number(a) >= Number(b)
          case '<=':
            return Number(a) <= Number(b)
          case '===':
            return a === b
          case '!==':
            return a !== b
          default:
            throw new Error(t('widgets.unsupportedOperator'))
        }
      }
      default:
        return literal(node)
    }
  }

  function declare({ id, init }: Syntax) {
    if (id.type === 'Identifier') {
      values.set(id.name, value(init))
      return
    }
    const callee = init?.callee
    requireSyntax(
      id.type === 'ArrayPattern' &&
        id.elements.length === 2 &&
        id.elements.every((item: Syntax) => item?.type === 'Identifier') &&
        init?.type === 'CallExpression' &&
        init.arguments.length === 1 &&
        (callee.name === 'useState' ||
          (callee.object?.name === 'React' && callee.property?.name === 'useState')),
    )
    const [key, setter] = id.elements
    values.set(key.name, state.has(key.name) ? state.get(key.name)! : value(init.arguments[0]))
    setters.set(setter.name, key.name)
  }

  function render(node: Syntax): ReactNode {
    if (node.type === 'JSXText') return node.value
    if (node.type === 'JSXExpressionContainer') return render(node.expression)
    if (node.type === 'LogicalExpression' && node.operator === '&&')
      return value(node.left) && render(node.right)
    if (node.type === 'ConditionalExpression')
      return render(value(node.test) ? node.consequent : node.alternate)
    if (node.type === 'JSXFragment') return node.children.map(render)
    if (node.type !== 'JSXElement') return value(node)
    const { name: tag, attributes: attrs } = node.openingElement
    requireSyntax(tags.has(tag.name), t('widgets.unsupportedTagPrefix') + tag.name)
    const output: Record<string, unknown> = {}
    for (const attr of attrs) {
      requireSyntax(attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier')
      const key = attr.name.name
      const expr = attr.value?.expression
      if (key === 'onClick') {
        const call = expr?.body
        const target = setters.get(call?.callee?.name)
        requireSyntax(
          tag.name === 'button' &&
            expr?.type === 'ArrowFunctionExpression' &&
            call?.type === 'CallExpression' &&
            target &&
            call.arguments.length === 1,
          t('widgets.buttonHandlerHint'),
        )
        output['data-action'] = actions.push([target, value(call.arguments[0])]) - 1
      } else if (key === 'style') {
        requireSyntax(expr?.type === 'ObjectExpression')
        const style: Record<string, Scalar> = {}
        for (const prop of expr.properties) {
          requireSyntax(prop.type === 'Property' && styles.has(prop.key.name))
          const v = value(prop.value)
          requireSyntax(!/[;{}\\]|url\s*\(/i.test(String(v)))
          style[prop.key.name] = v
        }
        output.style = style
      } else {
        requireSyntax(attributes.has(key), t('widgets.unsupportedPropPrefix') + key)
        output[key] = attr.value ? value(expr ?? attr.value) : true
      }
    }
    return createElement(tag.name, output, ...node.children.map(render))
  }

  let tree = root
  if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(root.type)) {
    const param = root.params[0]
    if (param?.type === 'Identifier') propsName = param.name
    else if (param) {
      requireSyntax(param.type === 'ObjectPattern')
      for (const prop of param.properties) {
        requireSyntax(prop.type === 'Property' && prop.key.type === 'Identifier')
        const key = prop.key.name
        const fallback = prop.value.type === 'AssignmentPattern' ? literal(prop.value.right) : null
        values.set(key, props.get(key) ?? fallback)
      }
    }
    tree = root.body
    if (tree.type === 'BlockStatement') {
      const statements = tree.body.slice()
      const last = statements.pop()
      requireSyntax(last?.type === 'ReturnStatement' && last.argument, t('widgets.returnJsxHint'))
      for (const statement of statements) {
        requireSyntax(statement.type === 'VariableDeclaration')
        statement.declarations.forEach(declare)
      }
      tree = last.argument
    }
  } else {
    requireSyntax(root.type === 'JSXElement' || root.type === 'JSXFragment')
    props.forEach((v, key) => values.set(key, v))
  }
  return { name, html: renderToStaticMarkup(render(tree)), actions }
}
