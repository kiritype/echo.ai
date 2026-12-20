export function enterSends(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'keyCode'>,
  mobile: boolean,
) {
  // Some IMEs clear isComposing before the keydown that commits the last syllable.
  return !mobile && event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229
}
