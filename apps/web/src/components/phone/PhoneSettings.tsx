import { Search } from 'lucide-react'
import { useDeferredValue } from 'react'
import { formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { THEME_LABELS, useTheme } from '../../lib/theme'
import { sectionLabel, type Section } from '../../routes/SettingsPage'
import { EmptyState, ListGroup, ListRow } from '../ui'
import { UpdateDot } from '../UpdateDot'
import { PhoneScreen } from './PhoneScreen'
import { SearchField } from './SearchField'

/**
 * The root of the settings on a phone: every category as a row of a few blocks, with what it is set
 * to where a word says it. A search brings back the line that explains each one, which is where the
 * words it matched may be.
 */
export function PhoneSettings({ groups, query, onQuery, updates }: {
  groups: { title?: string; sections: Section[] }[]
  query: string
  onQuery: (query: string) => void
  updates: (section: Section) => boolean
}) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const [theme] = useTheme()
  const searching = useDeferredValue(query).trim() !== ''
  const values: Partial<Record<string, string>> = {
    compte: user?.displayName,
    apparence: t(THEME_LABELS[theme]),
    'a-propos': __APP_VERSION__,
  }
  return (
    <PhoneScreen title={t('settings.title')} memory="settings" contentClassName="px-4 pb-4" data-settings-list="">
      <SearchField label={t('settings.search')} value={query} onChange={onQuery} />
      {groups.length === 0 ? <EmptyState icon={<Search />} title={t('settings.search.empty')} /> : null}
      <nav aria-label={t('settings.title')}>
        {groups.map(({ title, sections }) => (
          <ListGroup key={title ?? ''} title={title} className={title ? 'mt-3' : 'mt-6'}>
            {sections.map((section) => (
              <ListRow key={section.to} to={`/settings/${section.to}`} icon={section.icon} title={sectionLabel(section, t)}
                detail={searching ? t(section.descriptionKey) : undefined}
                value={values[section.to]}
                trailing={updates(section) ? <span className="relative size-2"><UpdateDot /></span> : undefined} />
            ))}
          </ListGroup>
        ))}
      </nav>
      {/* Without it, « I cannot see the fix » is impossible to resolve: nothing says which build runs. */}
      <p className="type-12 mt-5 text-center text-ink-faint">
        {t('settings.buildInfo', { version: __APP_VERSION__ })}{' '}
        <time dateTime={__BUILD_TIME__}>{formatDateTime(__BUILD_TIME__)}</time>
      </p>
    </PhoneScreen>
  )
}
