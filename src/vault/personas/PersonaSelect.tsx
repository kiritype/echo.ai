import type { Vault, VaultItem } from '../../../shared/types.ts'

export function PersonaSelect({
  vault,
  item,
  change,
}: {
  vault: Vault
  item: VaultItem
  change: (id: string) => void
}) {
  return (
    <div className="row">
      {item.avatar && <img className="vault-photo" alt="" src={item.avatar} />}
      <select aria-label="사용할 페르소나" value={item.id} onChange={(e) => change(e.target.value)}>
        {vault.items
          .filter((p) => p.kind === 'persona')
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.userName} · {p.title}
              {p.id === vault.primaryId ? ' (대표)' : ''}
            </option>
          ))}
      </select>
    </div>
  )
}
