// Use the rendered controls as the index. The same dialog may contain quick
// actions as well as the full editor, which owns the data-scope-target anchors.
export function focusScopeTarget(container: HTMLElement, target: string): boolean {
  const anchors = Array.from(container.querySelectorAll<HTMLElement>('[data-scope-target], [data-option]'))
  const anchor =
    anchors.find((el) => el.dataset.scopeTarget === target) ??
    anchors.find((el) => el.dataset.option === target)
  if (!anchor) return false
  const field = 'input:enabled:not([hidden], [type="hidden"]), textarea:enabled, select:enabled'
  // A tier can be supported for just one of the two roles. Skip the Standard
  // button inside the other role's explanation, even when it is selected.
  const button = 'button:enabled:not(.model-unavailable *)'
  const control = anchor.matches(field)
    ? anchor
    : (anchor.querySelector<HTMLElement>('textarea:enabled, ' + button + '[aria-pressed="true"]') ??
      anchor.querySelector<HTMLElement>(field) ??
      anchor.querySelector<HTMLElement>(button + ', a[href]') ??
      anchor.querySelector<HTMLElement>('summary') ??
      anchor)
  for (let el: HTMLElement | null = control; el && el !== container; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true
  }
  // A read-only explanation is a valid destination for unavailable options.
  if (control === anchor && !anchor.matches(field)) anchor.tabIndex = -1
  control.focus({ preventScroll: true })
  control.scrollIntoView({ block: 'center', inline: 'nearest' })
  return true
}
