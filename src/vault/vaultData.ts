import { useEffect, useState } from 'react'
import type { Vault } from '../../shared/types.ts'
import { errorText, request } from '../shared/api/api.ts'

export function useVault(paused = false) {
  const [vault, setVault] = useState<Vault>()
  const [error, warn] = useState('')
  useEffect(() => {
    // The new chat dialog can add a persona even if no room is created.
    if (paused) return
    let active = true
    request<Vault>('vault').then(
      (data) => {
        if (active) setVault(data)
      },
      (e) => {
        if (active) warn(errorText(e))
      },
    )
    return () => {
      active = false
    }
  }, [paused])
  return { vault, setVault, error, warn }
}
