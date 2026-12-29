import { useState } from 'react'
import notes from 'virtual:sillage-release-notes'
import { useLocale, useTranslate, type Locale } from '../../lib/i18n'
import { inRange, type WhatsNewRange } from '../../lib/whats-new'
import { ReleaseNote } from '../ReleaseNote'
import { Badge } from '../ui'

const RELEASES_URL = 'https://github.com/MarlBurroW/sillage/releases'

/** Notes of every release in the range: the newest open, the others folded to their first sentence. */
export function Releases({ range }: { range: WhatsNewRange }) {
  const t = useTranslate()
  const language = useLocale()
  const written = notes.filter((entry) => inRange(entry.version, range))
  // The installed release always has a row, even when its notes were not written in the repository.
  const releases = written.some((entry) => entry.version === range.to) ? written : [{ version: range.to }, ...written]
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([range.to]))
  const foldable = releases.length > 1

  return (
    <div className="flex flex-col gap-3">
      {releases.map((entry) => (
        <ReleaseNote
          key={entry.version}
          release={{
            tag: `v${entry.version}`,
            name: `Sillage ${entry.version}`,
            publishedAt: '',
            body: notesIn(entry, language) ?? t('whatsNew.notesOnGithub', { url: `${RELEASES_URL}/tag/v${entry.version}` }),
            htmlUrl: `${RELEASES_URL}/tag/v${entry.version}`,
          }}
          badge={entry.version === range.to ? <Badge tone="positive">{t('releaseNotes.badge.installed')}</Badge> : null}
          open={!foldable || open.has(entry.version)}
          onToggle={foldable ? () => setOpen((current) => {
            const next = new Set(current)
            if (!next.delete(entry.version)) next.add(entry.version)
            return next
          }) : undefined}
        />
      ))}
    </div>
  )
}

/** The reader's language, else the other one: a release written in one language only still shows. */
function notesIn(entry: { en?: string; fr?: string }, language: Locale): string | undefined {
  return language === 'fr' ? entry.fr ?? entry.en : entry.en ?? entry.fr
}
