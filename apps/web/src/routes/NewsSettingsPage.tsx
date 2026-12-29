import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ExternalLink, Plus, Rss, Trash2 } from 'lucide-react'
import type { NewsPreferences } from '@sillage/protocol'
import { SearchField } from '../components/phone/SearchField'
import { Banner, EmptyState, IconButton, PageTabs, Switch, TabStrip, cx } from '../components/ui'
import { AddSourceDialog, MAX_NEWS_SOURCES } from '../components/settings/AddSourceDialog'
import { DeskNews } from '../components/settings/DeskNews'
import { HeaderAction, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { useNews, useNewsBrowser, useUpdateNews } from '../lib/news'
import { useUserSettings } from '../lib/user-settings'
import { formatDate, formatDateTime } from '../lib/dates'
import { translateError, useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'

export function NewsSettingsPage() {
  const phone = usePhoneLayout()
  const prefs = useUserSettings().data?.news
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState(0)
  const Page = phone ? PhoneNews : DeskNews
  return (
    <>
      <Page onAdd={() => setAdding(true)} adding={adding} added={added} />
      {/* Beside the page rather than in it: an address being typed outlives a tablet's screen being split. */}
      {prefs ? <AddSourceDialog open={adding} onOpenChange={setAdding} prefs={prefs} onAdded={() => setAdded((count) => count + 1)} /> : null}
    </>
  )
}

function PhoneNews({ onAdd, adding, added }: { onAdd: () => void; adding: boolean; added: number }) {
  const t = useTranslate()
  const [params] = useSearchParams()
  const section = params.get('section') === 'sources' ? 'sources' : 'articles'
  const { data: settings, error } = useUserSettings()
  const { data: news, error: newsError } = useNews()
  const update = useUpdateNews()
  const prefs = settings?.news
  const articles = useNewsBrowser(news?.articles ?? [], (article) => `${article.title} ${article.source}`, 10)
  const sources = useNewsBrowser(prefs?.sources ?? [], (source) => `${source.url} ${news?.sources.find((entry) => entry.url === source.url)?.title ?? ''}`, 6)
  const search = (value: 'articles' | 'sources') => {
    const next = new URLSearchParams(params)
    if (value === 'articles') next.delete('section')
    else next.set('section', value)
    return `?${next}`
  }
  const save = (next: NewsPreferences) => update.mutate(next)
  const full = (prefs?.sources.length ?? 0) >= MAX_NEWS_SOURCES
  const { search: searchSources, setPage: turnSources } = sources
  // What was just added stands at the end of the list.
  useEffect(() => {
    if (!added || !prefs) return
    searchSources('')
    turnSources(Math.floor((prefs.sources.length - 1) / 6))
  }, [added]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SettingsHeader
        title={t('news.title')}
        description={t('news.description')}
        hint={<>{t('news.recentHint')} {t('news.rotation')}</>}
        action={prefs ? (
          <HeaderAction icon={<Plus size={14} />} label={t('news.addSource')} disabled={adding || full} onClick={onAdd} data-news-add />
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
      <PageTabs>
        <TabStrip label={t('news.navigation')} value={section} fill="even" look="segments" items={[
          { value: 'articles', label: t('news.recent'), to: { search: search('articles') } },
          { value: 'sources', label: t('news.sources'), to: { search: search('sources') } },
        ]} />
      </PageTabs>
      {prefs ? <>
        <section aria-label={t('news.recent')} hidden={section !== 'articles'}>
          {news?.articles.length ? <div className="space-y-3 pb-3">
            <SearchField label={t('news.search.articles')} value={articles.query} onChange={articles.search} />
            <Pages browser={articles} />
          </div> : null}
          <div data-news-articles>
            {!news?.articles.length ? <Nothing>{t(prefs.enabled ? 'news.noArticles' : 'news.disabledHint')}</Nothing>
              : articles.count === 0 ? <p role="status" className="text-sm text-ink-muted">{t('news.search.empty')}</p> : (
                // Untitled on purpose: the tab already names the list, and a second region called the same would be ambiguous.
                <SettingsGroup>
                  {articles.items.map((article) => (
                    <SettingsRow key={article.url}
                      title={<a className="line-clamp-2 text-ink-soft hover:text-accent" href={article.url} target="_blank" rel="noopener noreferrer">{article.title} <ExternalLink size={12} className="inline" /></a>}
                      detail={`${article.source}${article.publishedAt !== null ? ` · ${formatDate(article.publishedAt)}` : ''}`} />
                  ))}
                </SettingsGroup>
              )}
          </div>
        </section>
        <section aria-label={t('news.sources')} hidden={section !== 'sources'}>
          <div className="space-y-3 pb-3">
            <p className="text-xs text-ink-faint">{t('news.sourceCount', { count: prefs.sources.length })}</p>
            {prefs.sources.length > 0 ? <>
              <SearchField label={t('news.search.sources')} value={sources.query} onChange={sources.search} />
              <Pages browser={sources} />
            </> : null}
          </div>
          <div data-news-sources>
            {!prefs.sources.length ? <Nothing>{t('news.noSources')}</Nothing>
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
      </> : null}
    </div>
  )
}

function Nothing({ children }: { children: string }) {
  return <EmptyState icon={<Rss />} title={children} />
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
