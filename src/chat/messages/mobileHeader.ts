export const visibleHeader = { hidden: false, distance: 0 }

// The transcript starts below the overlaid room bar. Wait until real content
// has scrolled underneath them, then require less movement to get controls back.
export function scrollHeader(state: typeof visibleHeader, top: number, delta: number, inset: number) {
  if (!inset || top <= 0) return visibleHeader
  if (state.hidden) {
    const distance = Math.min(0, state.distance + delta)
    return top < inset || distance <= -10 ? visibleHeader : { hidden: true, distance }
  }
  const distance = Math.max(0, state.distance + delta)
  return top >= inset && distance >= 32 ? { hidden: true, distance: 0 } : { hidden: false, distance }
}
