import { useEffect, useState } from 'react'
import { useLocale, useTranslate } from '../../lib/i18n'
import { releaseSummary } from '../../lib/release-notes'
import type { AppUpdatedNotice } from '../../lib/toasts'
import { openWhatsNew } from '../../lib/whats-new'
import { Logo } from '../Logo'
import { leaveWith, ToastFrame } from '../ToastFrame'
import { Button } from '../ui'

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

  const open = () => leaveWith(id, () => openWhatsNew(notice.range), { page: false })
  return (
    <ToastFrame
      id={id}
      icon={<Logo size={18} />}
      title={t('whatsNew.toast.title')}
      headline={`Sillage ${notice.range.to}`}
      detail={summary ? <span className="line-clamp-2 whitespace-normal">{summary}</span> : null}
      open={{ label: t('whatsNew.toast.open'), run: open }}
    >
      <div className="desk-toast-keys">
        <Button size="low" variant="secondary" onClick={open}>{t('whatsNew.toast.open')}</Button>
      </div>
    </ToastFrame>
  )
}
