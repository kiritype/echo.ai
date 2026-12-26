// Browser-only display preferences. If storage is blocked, let the current
// React state work normally without persisting it to the shared server.
export function readDevicePreference(key: string) {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function saveDevicePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Disabled storage or a full quota must not block the login screen.
  }
}
