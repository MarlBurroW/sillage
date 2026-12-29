import { NEWS_SUGGESTIONS, type NewsPreferences } from '@sillage/protocol'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { usePreviewFeed, useUpdateNews } from '../../lib/news'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, Button, Field } from '../ui'
import { FormDialog } from './SettingsKit'

/** As many as the server follows for one account. */
export const MAX_NEWS_SOURCES = 20

/** A feed is read before it is kept: what is added is what was just seen. */
export function AddSourceDialog({ open, onOpenChange, prefs, onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; prefs: NewsPreferences; onAdded?: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const update = useUpdateNews()
  const preview = usePreviewFeed()
  const [url, setUrl] = useState('')
  const [testedUrl, setTestedUrl] = useState('')
  const duplicate = prefs.sources.some((source) => source.url === url.trim())
  const full = prefs.sources.length >= MAX_NEWS_SOURCES
  const test = () => {
    setTestedUrl(url.trim())
    preview.mutate(url.trim())
  }
  // Focus goes back to the header's button by itself: the dialog restores it on close.
  const close = () => {
    onOpenChange(false)
    setUrl('')
    preview.reset()
    update.reset()
  }
  const add = () => {
    if (!preview.data || url.trim() !== testedUrl || duplicate || full || update.isPending) return
    // Keep the preview and URL on failure so a retry never requires entering the feed again.
    update.mutate({ ...prefs, sources: [...prefs.sources, { url: testedUrl, enabled: true }] }, { onSuccess: () => { onAdded?.(); close() } })
  }
  const seen = preview.data && testedUrl === url.trim() ? preview.data : null
  /** On larger screens the window has one main button, which first tests, then adds. */
  const adds = !phone && seen !== null
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => { if (next) onOpenChange(true); else close() }}
      title={t(phone ? 'news.addSource' : 'news.sources.add')}
      hint={t('news.addHint')}
      submitLabel={t(adds ? 'news.addSource' : preview.isPending ? 'news.testing' : 'news.test')}
      busy={update.isPending || (!phone && preview.isPending)}
      submitDisabled={!url.trim() || preview.isPending || duplicate || full}
      initialFocus="field"
      onSubmit={adds ? add : test}
    >
      <Field autoFocus label={t('news.add')} type="url" placeholder="https://example.com/feed.xml" value={url} onChange={(event) => { setUrl(event.target.value); preview.reset() }} required
        error={!phone && duplicate ? t('news.duplicate') : undefined} />
      <div className="flex flex-wrap gap-2">
        {NEWS_SUGGESTIONS.filter((suggestion) => !prefs.sources.some((source) => source.url === suggestion.url)).map((suggestion) => <Button key={suggestion.url} type="button" size={phone ? 'sm' : 'low'} variant={phone ? 'ghost' : 'secondary'} onClick={() => { setUrl(suggestion.url); preview.reset() }}><Plus size={phone ? 13 : 14} />{suggestion.name}</Button>)}
      </div>
      {preview.error ? <Banner tone="critical">{preview.error.message}</Banner> : null}
      {update.error ? <Banner tone="critical">{update.error.message}</Banner> : null}
      {phone && duplicate ? <p className="text-xs text-ink-muted">{t('news.duplicate')}</p> : null}
      {seen ? <div className="border-t border-line pt-3" data-news-preview>
        <p className="text-sm font-medium">{seen.title}</p>
        <ul className="my-2 space-y-1 text-xs text-ink-muted">{seen.articles.slice(0, 3).map((article) => <li key={article.url}>{article.title}</li>)}</ul>
        {!seen.articles.length ? <p className="my-2 text-xs text-ink-muted">{t('news.emptyFeed')}</p> : null}
        {phone ? <Button type="button" size="sm" disabled={update.isPending || duplicate || full} onClick={add}>{t('news.addSource')}</Button> : null}
      </div> : null}
    </FormDialog>
  )
}
