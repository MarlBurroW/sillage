import { Info, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { NoticeRow } from '../../lib/notice-rows'
import { noticeText } from '../../lib/chat-fold'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { ClampedBlock, cx } from '../ui'
import { StepLine } from './StepLine'

export function NoticeGroup({ row }: { row: NoticeRow }) {
  const t = useTranslate()
  const warning = row.level === 'warning'
  const Icon = warning ? TriangleAlert : Info
  const count = row.entries.length
  const label = warning
    ? count === 1 ? t('notice.warning') : t('notice.warnings', { count })
    : count === 1 ? t('notice.info') : t('notice.infos', { count })
  const phone = usePhoneLayout()
  const [open, setOpen] = useState(false)
  if (!phone) return (
    <StepLine name={label} icon={<Icon size={14} aria-hidden="true" className={cx('shrink-0', warning ? 'text-caution' : 'text-ink-faint')} />}
      detail={count === 1 ? noticeText(row.entries[0]!.item) : null} open={open} onToggle={() => setOpen(!open)} onFound={setOpen} data-agent-notices={row.level}>
      <NoticeEntries row={row} />
    </StepLine>
  )
  return (
    <details className={cx('min-w-0 text-sm', warning && 'sg-notice sg-notice-caution px-3 py-1')} data-agent-notices={row.level}>
      <summary className={cx(
        'flex min-h-9 cursor-pointer list-none items-center gap-2 py-1 outline-none [&::-webkit-details-marker]:hidden focus-visible:ring-2 focus-visible:ring-accent',
        warning ? 'text-ink' : 'text-ink-soft',
      )}>
        <Icon size={15} className={cx('shrink-0', warning && 'text-caution')} aria-hidden="true" />
        <span>{label}</span>
        <span className="text-xs text-ink-faint">· {t('notice.details')}</span>
      </summary>
      <div className="mt-1 border-l border-line py-1 pl-3"><NoticeEntries row={row} /></div>
    </details>
  )
}

function NoticeEntries({ row }: { row: NoticeRow }) {
  const t = useTranslate()
  return (
    <div className="space-y-3 text-ink-soft">
      {row.entries.map(({ item, occurrences }) => (
        <div key={item.id} className="min-w-0">
          <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{noticeText(item)}</p>
          {occurrences > 1 && <p className="mt-1 text-xs text-ink-faint">{t('notice.occurrences', { count: occurrences })}</p>}
          {item.details != null && (
            <details className="mt-1 text-xs">
              <summary className="cursor-pointer">{t('notice.technicalDetails')}</summary>
              <ClampedBlock max="20rem" title={t('notice.technicalDetails')} className="mt-2">
                <pre className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {typeof item.details === 'string' ? item.details : JSON.stringify(item.details, null, 2)}
                </pre>
              </ClampedBlock>
            </details>
          )}
        </div>
      ))}
    </div>
  )
}
