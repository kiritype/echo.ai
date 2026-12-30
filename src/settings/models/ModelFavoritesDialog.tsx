import { useLayoutEffect, useMemo, useState } from 'react'
import { RefreshCw, Search, Star } from 'lucide-react'
import { modelRef, sameModel, uniqueChoices } from '../../../shared/models/modelChoices.ts'
import { activeModel, connectedSettings } from '../../../shared/models/modelRoutes.ts'
import type { Library, ModelRef, Settings } from '../../../shared/types.ts'
import { t } from '../../i18n/index.ts'
import { errorText } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { useCatalogs } from './ModelConnections.tsx'
import { canRefreshModels, modelPickerRows, toggleModelFavorite } from './modelPickerRows.ts'
import { ProviderMark } from './ProviderMark.tsx'
import './ModelFavoritesDialog.css'

type Props = {
  library: Pick<Library, 'settings' | 'settingsRevision'>
  roomSettings: Settings
  onSave: (next: Settings, baseRevision?: string) => Promise<void>
  close: () => void
  onState: (state: 'clean' | 'dirty' | 'busy') => void
  remote?: boolean
}

const rowKey = (ref: ModelRef) => JSON.stringify([ref.connectionId, ref.model])

export function ModelFavoritesDialog({ library, roomSettings, onSave, close, onState, remote }: Props) {
  // Keep the draft scoped to the stars. Room assignments are suggestions, never part of the save.
  const [base] = useState(() => {
    const saved = connectedSettings(library.settings)
    const favorites = uniqueChoices(saved.connections, saved.modelFavorites ?? [])
    return { saved, favorites, revision: library.settingsRevision }
  })
  const { saved, revision } = base
  const [favorites, setFavorites] = useState(base.favorites)
  const [term, search] = useState('')
  const [limit, setLimit] = useState(60)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dirty =
    favorites.length !== base.favorites.length ||
    favorites.some((ref, i) => !sameModel(ref, base.favorites[i]))
  const stale = revision !== library.settingsRevision
  useLayoutEffect(() => {
    onState(saving ? 'busy' : dirty ? 'dirty' : 'clean')
  }, [saving, dirty, onState])

  // Only inspect saved connections and only after an explicit refresh. New catalog data is for browsing.
  const { catalogs, inspect, canInspect } = useCatalogs(
    (c) => !stale && canRefreshModels(c) && (!remote || saved.connections.includes(c)),
    saved,
    () => {},
  )
  const loading = saved.connections.some((c) => catalogs[c.id]?.loading)
  const rows = useMemo(() => {
    const current = [roomSettings, saved].flatMap((s) => [
      ...modelRef(s.chat),
      ...modelRef(activeModel(s, 'memory')),
    ])
    // Keep the initial stars and assignments in reach without moving rows under the pointer.
    const first = new Set([...base.favorites, ...current].map(rowKey))
    return saved.connections
      .flatMap((c) => modelPickerRows(saved, c, current, catalogs[c.id]?.options, true, term, favorites))
      .sort((a, b) => Number(first.has(rowKey(b.ref))) - Number(first.has(rowKey(a.ref))))
  }, [saved, base.favorites, roomSettings, catalogs, term, favorites])

  function dismiss() {
    if (!saving && (!dirty || confirm(t('navigation.confirmDiscard')))) close()
  }
  async function save() {
    if (!dirty || saving || stale) return
    setSaving(true)
    setError('')
    try {
      const latest = connectedSettings(library.settings)
      await onSave(
        {
          ...latest,
          modelFavorites: favorites,
          chat: { ...latest.chat, apiKey: '' },
          memory: { ...latest.memory, apiKey: '' },
        },
        revision,
      )
      close()
    } catch (e) {
      setError(errorText(e))
      setSaving(false)
    }
  }

  return (
    <Modal title={t('model.favorites.manage')} close={dismiss}>
      <div className="model-favorites-dialog pick-quick stack">
        <div className="row">
          <strong>{t('settings.navigation.models')}</strong>
          <span className="spacer" />
          <span className="row" role="status">
            <Star size={15} fill="currentColor" aria-hidden="true" />
            {t('common.favorite')} {favorites.length}
          </span>
        </div>
        <div className="pick-tools row">
          <label>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={term}
              aria-label={t('model.picker.search')}
              placeholder={t('model.picker.searchPlaceholder')}
              onChange={(e) => {
                search(e.target.value)
                setLimit(60)
              }}
            />
          </label>
          <button
            type="button"
            className="secondary"
            title={t('model.picker.refresh')}
            aria-label={t('model.picker.refresh')}
            disabled={saving || loading || !saved.connections.some(canInspect)}
            onClick={() => saved.connections.filter(canInspect).forEach((c) => void inspect(c))}
          >
            <RefreshCw size={16} />
          </button>
        </div>
        <div className="pick-shortlist" role="group" aria-label={t('common.favorite')}>
          {loading && (
            <p className="hint" role="status">
              {t('model.picker.loading')}
            </p>
          )}
          {saved.connections.map((c) => {
            const issue = catalogs[c.id]?.problem
            return issue ? (
              <p role="alert" className="error" key={c.id}>
                {c.name} · {issue}
              </p>
            ) : null
          })}
          {rows.slice(0, limit).map(({ c, ref }) => {
            const star = favorites.some((item) => sameModel(item, ref))
            const label = ref.model + ' · ' + c.name
            return (
              <button
                key={rowKey(ref)}
                type="button"
                className="model-favorite-row"
                aria-label={t('model.picker.favoriteNamed', label)}
                aria-pressed={star}
                disabled={saving}
                onClick={() => setFavorites(toggleModelFavorite(favorites, ref))}
              >
                <ProviderMark provider={c.provider} />
                <span>
                  {ref.model}
                  <small>{c.name}</small>
                </span>
                <Star size={18} fill={star ? 'currentColor' : 'none'} aria-hidden="true" />
              </button>
            )
          })}
          {!loading && !rows.length && (
            <p className="hint" role="status">
              {term ? t('model.picker.noMatches') : t('model.picker.noChatModels')}
            </p>
          )}
          {rows.length > limit && (
            <button type="button" className="secondary" onClick={() => setLimit(limit + 60)}>
              {t('model.picker.showMore', rows.length - limit)}
            </button>
          )}
        </div>
        {!saving && (stale || error) && (
          <p className="error" role="alert">
            {stale ? t('settings.save.draftRetained') : error}
          </p>
        )}
        <div className="actions">
          <button type="button" className="secondary" disabled={saving} onClick={close}>
            {dirty ? t('common.cancel') : t('common.back')}
          </button>
          {dirty && (
            <button type="button" className="primary" disabled={saving || stale} onClick={save}>
              {saving ? t('common.saving') : t('globalSettings.save')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
