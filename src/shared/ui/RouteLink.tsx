import type { ComponentProps } from 'react'

type Props = Omit<ComponentProps<'a'>, 'href' | 'onClick'> & {
  to: string
  disabled?: boolean
  activate: () => void
}

// Normal activation uses the app's navigation guards. Leave modified clicks,
// middle clicks, copying and long presses entirely to the browser.
export function RouteLink({ to, activate, className, disabled, ...props }: Props) {
  if (disabled)
    return (
      <button type="button" className={className} title={props.title} disabled>
        {props.children}
      </button>
    )
  return (
    <a
      href={'/#' + to}
      className={'route-link ' + (className ?? '')}
      {...props}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return
        event.preventDefault()
        activate()
      }}
    />
  )
}
