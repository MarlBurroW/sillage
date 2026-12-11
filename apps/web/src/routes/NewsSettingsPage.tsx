import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ExternalLink, Plus, Rss, Search, Trash2 } from 'lucide-react'
import { NEWS_SUGGESTIONS, type NewsPreferences } from '@sillage/protocol'
import { Banner, Button, Field, IconButton, Switch, cx } from '../components/ui'
import { FormDialog, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { useNews, useNewsBrowser, usePreviewFeed, useUpdateNews } from '../lib/news'
import { useUserSettings } from '../lib/user-settings'
import { formatDate, formatDateTime } from '../lib/dates'
import { translateError, useTranslate } from '../lib/i18n'

export function NewsSettingsPage() {
  const t = useTranslate()
  const [params] = useSearchParams()
  const section = params.get('section') === 'sources' ? 'sources' : 'articles'
  const { data: settings, error } = useUserSettings()
  const { data: news, error: newsError } = useNews()
  const update = useUpdateNews()
  const preview = usePreviewFeed()
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const [testedUrl, setTestedUrl] = useState('')
  const prefs = settings?.news
  const articles = useNewsBrowser(news?.articles ?? [], (article) => `${article.title} ${article.source}`, 10)
  const sources = useNewsBrowser(prefs?.sources ?? [], (source) => `${source.url} ${news?.sources.find((entry) => entry.url === source.url)?.title ?? ''}`, 6)
  const search = (value: 'articles' | 'sources') => {
    const next = new URLSearchParams(params)
    next.set('section', value)
    return `?${next}`
  }
  const save = (next: NewsPreferences) => update.mutate(next)
  const test = () => {
    setTestedUrl(url.trim())
    preview.mutate(url.trim())
  }
  // Focus goes back to the header's button by itself: the dialog restores it on close.
  const closeForm = () => {
    setAdding(false)
    setUrl('')
    preview.reset()
  }
  const duplicate = prefs?.sources.some((source) => source.url === url.trim())
  const full = (prefs?.sources.length ?? 0) >= 20
  const add = () => {
    if (!prefs || !preview.data || url.trim() !== testedUrl || duplicate || full || update.isPending) return
    // Keep the preview and URL on failure so a retry never requires entering the feed again.
    update.mutate({ ...prefs, sources: [...prefs.sources, { url: testedUrl, enabled: true }] }, {
      onSuccess: () => { sources.search(''); sources.setPage(Math.floor(prefs.sources.length / 6)); closeForm() },
    })
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex shrink-0 flex-col gap-3">
        <SettingsHeader
          title={t('news.title')}
          description={t('news.description')}
          hint={<>{t('news.recentHint')} {t('news.rotation')}</>}
          action={prefs ? (
            <Button size="sm" icon={<Plus size={14} />} disabled={adding || full} onClick={() => setAdding(true)} data-news-add>{t('news.addSource')}</Button>
          ) : null}
        />
        {/* While the dialog is open, a failed save shows inside it, next to the source being added. */}
        {(error || newsError || (!adding && update.error)) ? <Banner tone="critical">{(error || newsError || update.error)?.message}</Banner> : null}
        {prefs ? (
          <SettingsGroup>
            <SettingsRow icon={<Rss size={16} />} title={t('news.enabled')}>
              <Switch label={t('news.enabled')} checked={prefs.enabled} disabled={update.isPending} onCheckedChange={(enabled) => save({ ...prefs, enabled })} />
            </SettingsRow>
          </SettingsGroup>
        ) : null}
        <nav aria-label={t('news.navigation')} className="grid grid-cols-2 border-b border-line">
          {(['articles', 'sources'] as const).map((value) => <Link key={value} to={{ search: search(value) }} aria-current={section === value ? 'page' : undefined}
            className={cx('flex min-h-11 items-center justify-center border-b-2 text-sm font-medium', section === value ? 'border-accent text-accent' : 'border-transparent text-ink-faint hover:text-ink')}>
            {t(value === 'articles' ? 'news.recent' : 'news.sources')}
          </Link>)}
        </nav>
      </div>
      {prefs ? <>
        <section aria-label={t('news.recent')} hidden={section !== 'articles'} className={cx('flex min-h-0 flex-1 flex-col', section !== 'articles' && 'hidden')}>
          <div className="shrink-0 space-y-3 py-3">
            <SearchInput label={t('news.search.articles')} value={articles.query} onChange={articles.search} />
            <Pages browser={articles} />
          </div>
          <div key={`${articles.page}:${articles.query}`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-1" data-news-articles>
            {!news?.articles.length ? <p className="text-sm text-ink-muted">{t(prefs.enabled ? 'news.noArticles' : 'news.disabledHint')}</p>
              : articles.count === 0 ? <p role="status" className="text-sm text-ink-muted">{t('news.search.empty')}</p> : (
                // Untitled on purpose: the tab already names the list, and a second region called the same would be ambiguous.
                <SettingsGroup>
                  {articles.items.map((article) => (
                    <SettingsRow key={article.url}
                      title={<a className="truncate text-ink-soft hover:text-accent" href={article.url} target="_blank" rel="noopener noreferrer">{article.title} <ExternalLink size={12} className="inline" /></a>}
                      detail={`${article.source}${article.publishedAt !== null ? ` · ${formatDate(article.publishedAt)}` : ''}`} />
                  ))}
                </SettingsGroup>
              )}
          </div>
        </section>
        <section aria-label={t('news.sources')} hidden={section !== 'sources'} className={cx('flex min-h-0 flex-1 flex-col', section !== 'sources' && 'hidden')}>
          <div className="shrink-0 space-y-3 py-3">
            <p className="text-xs text-ink-faint">{t('news.sourceCount', { count: prefs.sources.length })}</p>
            {prefs.sources.length > 0 ? <>
              <SearchInput label={t('news.search.sources')} value={sources.query} onChange={sources.search} />
              <Pages browser={sources} />
            </> : null}
          </div>
          <div key={`${sources.page}:${sources.query}`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-1" data-news-sources>
            {!prefs.sources.length ? <p className="text-sm text-ink-muted">{t('news.noSources')}</p>
              : sources.count === 0 ? <p role="status" className="text-sm text-ink-muted">{t('news.search.empty')}</p> : (
                <SettingsGroup>
                  {sources.items.map((source) => {
                    const status = news?.sources.find((entry) => entry.url === source.url)
                    const name = status?.title ?? source.url
                    // The feed's health goes behind the info icon; a failing feed is flagged by its icon.
                    const health = [
                      status?.error ? translateError(status.error, t('news.feedError')) : null,
                      status?.checkedAt ? t('news.checked', { date: formatDateTime(status.checkedAt, { dateStyle: 'short', timeStyle: 'short' }) }) : null,
                    ].filter(Boolean).join(' ')
                    return (
                      <SettingsRow key={source.url}
                        icon={<Rss size={16} className={cx(status?.error && 'text-caution')} />}
                        title={status?.title ?? new URL(source.url).hostname}
                        hintLabel={name}
                        hint={health || undefined}
                        detail={source.url}>
                        <Switch checked={source.enabled} label={t('news.sourceEnabled', { source: name })} disabled={update.isPending} onCheckedChange={(enabled) => save({ ...prefs, sources: prefs.sources.map((entry) => entry.url === source.url ? { ...entry, enabled } : entry) })} />
                        <IconButton size="sm" label={t('news.remove', { source: name })} disabled={update.isPending} onClick={() => save({ ...prefs, sources: prefs.sources.filter((entry) => entry.url !== source.url) })}><Trash2 size={15} /></IconButton>
                      </SettingsRow>
                    )
                  })}
                </SettingsGroup>
              )}
          </div>
        </section>
        <FormDialog
          open={adding}
          onOpenChange={(open) => { if (open) setAdding(true); else closeForm() }}
          title={t('news.addSource')}
          hint={t('news.addHint')}
          submitLabel={t(preview.isPending ? 'news.testing' : 'news.test')}
          busy={update.isPending}
          submitDisabled={!url.trim() || preview.isPending || duplicate || full}
          onSubmit={test}
        >
          <Field autoFocus label={t('news.add')} type="url" placeholder="https://example.com/feed.xml" value={url} onChange={(event) => { setUrl(event.target.value); preview.reset() }} required />
          <div className="flex flex-wrap gap-2">
            {NEWS_SUGGESTIONS.filter((suggestion) => !prefs.sources.some((source) => source.url === suggestion.url)).map((suggestion) => <Button key={suggestion.url} type="button" size="sm" variant="ghost" onClick={() => { setUrl(suggestion.url); preview.reset() }}><Plus size={13} />{suggestion.name}</Button>)}
          </div>
          {preview.error ? <Banner tone="critical">{preview.error.message}</Banner> : null}
          {update.error ? <Banner tone="critical">{update.error.message}</Banner> : null}
          {duplicate ? <p className="text-xs text-ink-muted">{t('news.duplicate')}</p> : null}
          {preview.data && testedUrl === url.trim() ? <div className="border-t border-line pt-3" data-news-preview>
            <p className="text-sm font-medium">{preview.data.title}</p>
            <ul className="my-2 space-y-1 text-xs text-ink-muted">{preview.data.articles.slice(0, 3).map((article) => <li key={article.url}>{article.title}</li>)}</ul>
            {!preview.data.articles.length ? <p className="my-2 text-xs text-ink-muted">{t('news.emptyFeed')}</p> : null}
            <Button type="button" size="sm" disabled={update.isPending || duplicate || full} onClick={add}>{t('news.addSource')}</Button>
          </div> : null}
        </FormDialog>
      </> : null}
    </div>
  )
}

function Pages({ browser }: { browser: { page: number; pages: number; count: number; setPage: (page: number) => void } }) {
  const t = useTranslate()
  return <div className="flex items-center justify-between gap-1">
    <p role="status" className="text-xs text-ink-faint">{t('news.page', { page: browser.page + 1, pages: browser.pages, count: browser.count })}</p>
    {browser.pages > 1 ? <div className="flex gap-1">
      <IconButton size="sm" label={t('news.previous')} disabled={browser.page === 0} onClick={() => browser.setPage(browser.page - 1)}><ChevronLeft size={16} /></IconButton>
      <IconButton size="sm" label={t('news.nextPage')} disabled={browser.page === browser.pages - 1} onClick={() => browser.setPage(browser.page + 1)}><ChevronRight size={16} /></IconButton>
    </div> : null}
  </div>
}

function SearchInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <div className="flex h-11 items-center gap-2 rounded-md border border-line bg-sunken px-3 focus-within:border-accent">
    <Search size={15} className="shrink-0 text-ink-faint" />
    <input type="search" aria-label={label} placeholder={label} value={value} onChange={(event) => onChange(event.target.value)}
      className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint" />
  </div>
}
