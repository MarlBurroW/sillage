import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocale, useTranslate } from '../../lib/i18n'
import { releaseSummary } from '../../lib/release-notes'
import { dismissToast, type AppUpdatedNotice } from '../../lib/toasts'
import { openWhatsNew } from '../../lib/whats-new'
import { Logo } from '../Logo'
import { Button, IconButton } from '../ui'

/** A patch release: its opening sentence, the notes one click away. */
export function AppUpdatedToast({ id, notice }: { id: string; notice: AppUpdatedNotice }) {
  const t = useTranslate()
  const language = useLocale()
  const [summary, setSummary] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    // The notes chunk is the window's: loaded here only for the sentence.
    void import('virtual:sillage-release-notes').then(({ default: notes }) => {
      const entry = notes.find((note) => note.version === notice.range.to)
      const body = language === 'fr' ? entry?.fr ?? entry?.en : entry?.en ?? entry?.fr
      if (live) setSummary(body ? releaseSummary(body) : null)
    }).catch(() => undefined)
    return () => { live = false }
  }, [notice.range.to, language])

  return (
    <div role="status" className="surface pointer-events-auto flex gap-3 rounded-xl border border-accent/40 p-3.5 shadow-pop">
      <Logo size={18} className="mt-0.5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-accent">{t('whatsNew.toast.title')}</p>
        <p className="mt-0.5 text-sm font-medium text-ink">Sillage {notice.range.to}</p>
        {summary ? <p className="mt-0.5 line-clamp-2 text-xs text-ink-faint">{summary}</p> : null}
        <div className="mt-2.5 flex gap-2">
          <Button
            size="sm"
            onClick={() => {
              dismissToast(id)
              openWhatsNew(notice.range)
            }}
          >
            {t('whatsNew.toast.open')}
          </Button>
        </div>
      </div>
      <IconButton size="sm" label={t('common.close')} onClick={() => dismissToast(id)}>
        <X size={14} />
      </IconButton>
    </div>
  )
}
