import { useEffect, useState } from 'react'
import type { Vault } from '../../shared/types.ts'
import { errorText, request } from '../shared/api/api.ts'

export function useVault() {
  const [vault, setVault] = useState<Vault>()
  const [error, warn] = useState('')
  useEffect(() => {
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
  }, [])
  return { vault, setVault, error, warn }
}
