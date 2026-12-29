import { useEffect, useRef, useState } from 'react'
import type { ExportItemDto, ExportItemsDto, ExportOptions } from '@sillage/protocol'
import { api } from '../../../lib/api'
import { exportUrl } from '../../../lib/conversation-export'
import { useTranslate } from '../../../lib/i18n'

/** What a draft can hold, a page at a time, narrowed by what is typed. */
export function useExportItems(draftId: string) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<ExportItemDto[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    request.current?.abort(); request.current = controller
    setItems([]); setNext(null); setLoading(true); setError('')
    const timer = setTimeout(() => {
      void api.get<ExportItemsDto>(exportUrl(draftId) + '/items?query=' + encodeURIComponent(query), controller.signal).then(page => {
        setItems(page.items); setNext(page.next); setLoading(false)
      }).catch(error => { if (!controller.signal.aborted) { setError(String(error.message)); setLoading(false) } })
    }, query ? 200 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [draftId, query])
  const loadMore = async () => {
    const controller = request.current
    if (!controller || controller.signal.aborted) return
    setLoading(true)
    try {
      const page = await api.get<ExportItemsDto>(exportUrl(draftId) + '/items?offset=' + next + '&query=' + encodeURIComponent(query), controller.signal)
      setItems(previous => [...previous, ...page.items]); setNext(page.next)
    } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : t('export.failed')) }
    finally { if (!controller.signal.aborted) setLoading(false) }
  }
  return { query, setQuery, items, more: next !== null, loading, error, loadMore }
}

const toggle = (list: string[], id: string) => list.includes(id) ? list.filter(value => value !== id) : [...list, id]

/** The choices made line by line, and how each line stands once they are applied. */
export function exportChoices(options: ExportOptions, setOptions: (options: ExportOptions) => void) {
  const patch = (value: Partial<ExportOptions>) => setOptions({ ...options, ...value })
  const setRange = (from: string | null, to: string | null) => patch({
    from, to,
    images: options.images.filter(id => (from === null || Number(id.split('.')[0]) >= Number(from)) && (to === null || Number(id.split('.')[0]) <= Number(to))),
  })
  return {
    patch,
    setRange,
    /** The passage starts or ends here: the other end gives way when it stands on the wrong side. */
    beginAt: (id: string) => setRange(id, options.to && Number(options.to) < Number(id) ? null : options.to),
    endAt: (id: string) => setRange(options.from && Number(options.from) > Number(id) ? null : options.from, id),
    state: (item: ExportItemDto) => {
      const excluded = options.excluded.includes(item.id)
      const outside = (options.from !== null && Number(item.id) < Number(options.from)) || (options.to !== null && Number(item.id) > Number(options.to))
      const override = options.toolOverrides[item.id]
      const hidden = item.kind === 'tool' && (override ?? options.tools).mode === 'hidden'
      return { excluded, outside, override, hidden, included: !excluded && !outside && !hidden }
    },
    toggleItem: (item: ExportItemDto) => patch({
      excluded: toggle(options.excluded, item.id),
      images: options.excluded.includes(item.id) ? options.images : options.images.filter(id => !item.images.some(image => image.id === id)),
    }),
    toggleImage: (id: string) => patch({ images: toggle(options.images, id) }),
    /** Its own settings for one call, or those of all again. */
    inherit: (item: ExportItemDto) => {
      const toolOverrides = { ...options.toolOverrides }
      if (toolOverrides[item.id]) delete toolOverrides[item.id]; else toolOverrides[item.id] = { ...options.tools }
      patch({ toolOverrides })
    },
    override: (id: string, value: ExportOptions['tools']) => patch({ toolOverrides: { ...options.toolOverrides, [id]: value } }),
  }
}
