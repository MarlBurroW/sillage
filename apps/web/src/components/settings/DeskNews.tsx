import type { NewsArticle, NewsPreferences, NewsSourceStatus } from '@sillage/protocol'
import { ExternalLink, Play, Plus, Rss, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { formatDateTime, formatShortDate, formatTime, formatWeekdayTime, relativeDate } from '../../lib/dates'
import { translateError, useTranslate, type MessageKey } from '../../lib/i18n'
import { useNews, useNewsBrowser, useUpdateNews } from '../../lib/news'
import { dayGroupOf, type DayGroup } from '../../lib/notifications'
import { useUserSettings } from '../../lib/user-settings'
import { Banner, Button, ConfirmDialog, Count, IconButton, ListCard, ListCards, ListRow, PageNotice, PageState, PageStrip, RowCause, StateTile, StripSearch, StripSpace, Switch, Tabs } from '../ui'
import { MAX_NEWS_SOURCES } from './AddSourceDialog'
import { LetterMark } from './LetterMark'
import { useSettingsTab } from './settings-tab'
import { SelfSaved, SettingsHeader } from './SettingsKit'

const DAYS: Record<DayGroup, MessageKey> = { today: 'notifications.day.today', yesterday: 'notifications.day.yesterday', week: 'notifications.day.week', older: 'notifications.day.older' }
/** The day is in the group's name: a line only says what is left to know. */
const WHEN: Record<DayGroup, (at: number) => string> = { today: formatTime, yesterday: formatTime, week: formatWeekdayTime, older: formatShortDate }

type Source = NewsPreferences['sources'][number]

/**
 * Settings › News on larger screens: what the feeds brought, by day, and the feeds themselves. All of
 * it scrolls, where a phone turns pages; the search and the switch stand in the strip of both tabs.
 */
export function DeskNews({ onAdd, added }: { onAdd: () => void; /** How many were added from here: each empties the search, which could hide it. */ added: number }) {
  const t = useTranslate()
  const [tab, open] = useSettingsTab(['articles', 'sources'])
  const settings = useUserSettings()
  const news = useNews()
  const update = useUpdateNews()
  const prefs = settings.data?.news
  const statusOf = useCallback((url: string) => news.data?.sources.find((entry) => entry.url === url), [news.data])
  const articles = useNewsBrowser(news.data?.articles ?? [], describeArticle, Number.POSITIVE_INFINITY)
  const sources = useNewsBrowser(prefs?.sources ?? [], useCallback((source: Source) => `${source.url} ${statusOf(source.url)?.title ?? ''}`, [statusOf]), Number.POSITIVE_INFINITY)
  const search = tab === 'articles' ? articles : sources
  const { search: searchSources } = sources
  useEffect(() => { if (added) searchSources('') }, [added]) // eslint-disable-line react-hooks/exhaustive-deps
  const full = (prefs?.sources.length ?? 0) >= MAX_NEWS_SOURCES
  const label = t(tab === 'articles' ? 'news.search.articles' : 'news.search.sources')

  return (
    <>
      <SettingsHeader title={t('news.title')} description={t('news.description')} hint={<>{t('news.recentHint')} {t('news.rotation')}</>}
        primary={prefs && !(tab === 'sources' && prefs.sources.length === 0) ? { icon: <Plus size={16} />, label: t('news.sources.add'), reason: full ? t('news.full', { count: MAX_NEWS_SOURCES }) : undefined, onSelect: onAdd, data: { 'data-news-add': '' } } : null}
        strip={prefs ? (
          <PageStrip label={t('news.title')}>
            <StripSearch key={tab} label={label} value={search.query} onChange={search.search} />
            <StripSpace />
            <SelfSaved save={update} />
            <label className="flex items-center gap-2 text-xs text-ink-soft">
              <span aria-hidden className="truncate">{t('news.enabled.short')}</span>
              <Switch label={t('news.enabled')} checked={prefs.enabled} disabled={update.isPending} onCheckedChange={(enabled) => update.mutate({ ...prefs, enabled })} />
            </label>
          </PageStrip>
        ) : undefined} />
      <Tabs label={t('news.navigation')} value={tab} onChange={open} tabs={[
        { value: 'articles', label: t('news.recent') },
        { value: 'sources', label: t('news.sources'), count: prefs?.sources.length || undefined },
      ]}>
        {update.error ? <PageNotice box tone="critical" className="mb-4">{update.error.message}</PageNotice> : null}
        {tab === 'articles' ? (
          <section aria-label={t('news.recent')} data-news-articles>
            {prefs?.enabled === false ? (
              <StateTile icon={<Rss size={22} />} title={t('news.paused')} text={t('news.paused.text')}
                action={<Button size="sm" icon={<Play size={16} />} busy={update.isPending} onClick={() => update.mutate({ ...prefs, enabled: true })}>{t('news.resume')}</Button>} />
            ) : (
              <PageState query={news} rows={6} tall titled failed={t('news.loadError')} icon={<Rss size={22} />}
                filter={articles.query.trim() && articles.count === 0 ? { text: articles.query.trim(), onClear: () => articles.search('') } : null}
                empty={articles.count === 0 && { title: t('news.noArticles.title'), text: t(prefs?.sources.length ? 'news.noArticles' : 'news.noSources') }}>
                <Articles articles={articles.items} sources={news.data?.sources ?? []} />
              </PageState>
            )}
          </section>
        ) : (
          <div data-news-sources>
            <PageState query={{ ...settings, data: prefs }} rows={4} tall failed={t('news.sources.loadError')} icon={<Rss size={22} />}
              filter={sources.query.trim() && sources.count === 0 ? { text: sources.query.trim(), onClear: () => sources.search('') } : null}
              empty={sources.count === 0 && { title: t('news.sources.none'), text: t('news.noSources'), action: <Button size="sm" icon={<Plus size={16} />} onClick={onAdd}>{t('news.sources.add')}</Button> }}>
              {(prefs) => (
                <ListCard title={t('news.sources')} aside={<Count>{t('news.sourceCount.of', { count: prefs.sources.length, max: MAX_NEWS_SOURCES })}</Count>}>
                  {sources.items.map((source) => <SourceRow key={source.url} source={source} status={statusOf(source.url)} prefs={prefs} />)}
                </ListCard>
              )}
            </PageState>
          </div>
        )}
      </Tabs>
    </>
  )
}

const describeArticle = (article: NewsArticle) => `${article.title} ${article.source}`

/** One feed keeps one colour, on both tabs: that of its address. */
function Articles({ articles, sources }: { articles: NewsArticle[]; sources: NewsSourceStatus[] }) {
  const t = useTranslate()
  const seed = (name: string) => sources.find((source) => source.title === name)?.url ?? name
  const groups = (['today', 'yesterday', 'week', 'older'] as const).map((day) => ({ day, rows: articles.filter((article) => (article.publishedAt === null ? 'older' : dayGroupOf(article.publishedAt)) === day) })).filter(({ rows }) => rows.length > 0)
  return (
    <ListCards>
      {groups.map(({ day, rows }) => (
        <ListCard key={day} title={t(DAYS[day])}>
          {rows.map((article) => (
            <ListRow key={article.url} icon={<LetterMark name={article.source} seed={seed(article.source)} />} title={article.title} href={article.url}
              detail={article.publishedAt === null ? article.source : `${article.source}, ${WHEN[day](article.publishedAt)}`}
              trailing={<ExternalLink size={16} aria-hidden className="desk-row-out text-ink-faint" />} />
          ))}
        </ListCard>
      ))}
    </ListCards>
  )
}

function SourceRow({ source, status, prefs }: { source: Source; status: NewsSourceStatus | undefined; prefs: NewsPreferences }) {
  const t = useTranslate()
  const save = useUpdateNews()
  const remove = useUpdateNews()
  const [asking, setAsking] = useState(false)
  const name = status?.title || hostOf(source.url)
  return (
    <ListRow icon={<LetterMark name={name} seed={source.url} />} title={name} off={!source.enabled}
      detail={<span className="truncate" title={status?.checkedAt ? t('news.checked', { date: formatDateTime(status.checkedAt, { dateStyle: 'short', timeStyle: 'short' }) }) : undefined}>
        {source.url.replace(/^https?:\/\//, '')}{status?.checkedAt ? `, ${t('news.checkedAgo', { when: relativeDate(status.checkedAt) })}` : ''}
      </span>}
      below={<>
        {status?.error && source.enabled ? <RowCause>{translateError(status.error, t('news.feedError'))}</RowCause> : null}
        {save.error ? <RowCause live tone="critical">{save.error.message}</RowCause> : null}
      </>}
      trailing={<>
        <Switch checked={source.enabled} label={t('news.sourceEnabled', { source: name })} disabled={save.isPending} onCheckedChange={(enabled) => save.mutate({ ...prefs, sources: prefs.sources.map((entry) => entry.url === source.url ? { ...entry, enabled } : entry) })} />
        <IconButton size="sm" label={t('news.remove', { source: name })} className="hover:text-critical" onClick={() => setAsking(true)}><Trash2 size={16} /></IconButton>
        <ConfirmDialog open={asking} onOpenChange={setAsking} tone="critical" title={t('news.remove.title', { source: name })} confirmLabel={t('news.remove.action')} busy={remove.isPending}
          onConfirm={() => remove.mutate({ ...prefs, sources: prefs.sources.filter((entry) => entry.url !== source.url) }, { onSuccess: () => setAsking(false) })}>
          <p>{t('news.remove.text')}</p>
          {remove.error ? <Banner>{remove.error.message}</Banner> : null}
        </ConfirmDialog>
      </>} />
  )
}

function hostOf(url: string): string {
  try { return new URL(url).hostname } catch { return url }
}
