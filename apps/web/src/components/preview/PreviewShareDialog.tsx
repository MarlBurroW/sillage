import { Check, Copy, Link2 } from 'lucide-react'
import { useState } from 'react'
import { PREVIEW_SHARE_HOURS, type PreviewShareDto } from '@sillage/protocol'
import { copyText } from '../../lib/clipboard'
import { useCreatePreviewShare, usePreviewShares, useRevokePreviewShare } from '../../lib/previews'
import { formatDayTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { CopyKey, Banner, Button, FieldLabel, IconButton, ListCard, ListRow, PageNotice, Segmented } from '../ui'
import * as Sheet from '../ui/Sheet'

type Hours = (typeof PREVIEW_SHARE_HOURS)[number]

/**
 * Public demo links to a dev server, for people without a Sillage account: create one with a
 * lifetime, copy it, revoke it. The link only works while the server runs.
 */
export function PreviewShareDialog({ port, label, onClose }: { port: number; label: string; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: shares = [] } = usePreviewShares()
  const create = useCreatePreviewShare()
  const revoke = useRevokePreviewShare()
  const [hours, setHours] = useState<Hours>(24)
  const now = Date.now()
  const forPort = shares.filter((share) => share.port === port)
  const active = forPort.filter((share) => share.revokedAt === null && share.expiresAt > now)
  const ended = forPort.filter((share) => !active.includes(share))
  const lifetime = (
    <Segmented<string>
      fill={!phone}
      label={t('previewShare.lifetime')}
      value={String(hours)}
      onChange={(value) => setHours(Number(value) as Hours)}
      options={PREVIEW_SHARE_HOURS.map((value) => ({ value: String(value), label: t(`previewShare.hours.${value}`), text: t(`previewShare.hours.${value}`) }))}
    />
  )

  if (!phone) return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('previewShare.title')} hint={t('previewShare.description', { port, label })}
      submitLabel={t('previewShare.create')} busy={create.isPending} dirty={false} onSubmit={() => create.mutate({ port, hours })}>
      <div data-preview-share-dialog className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <FieldLabel>{t('previewShare.lifetime')}</FieldLabel>
          {lifetime}
        </div>
        <PageNotice box>{t('previewShare.warning')}</PageNotice>
        {create.error ? <PageNotice box tone="critical">{create.error.message}</PageNotice> : null}
        {revoke.error ? <PageNotice box tone="critical">{revoke.error.message}</PageNotice> : null}
        {active.length ? (
          <ListCard title={t('previewShare.active')} count={active.length} oneStop>
            {active.map((share) => <ShareLine key={share.id} share={share} onRevoke={() => revoke.mutate(share.id)} revoking={revoke.isPending && revoke.variables === share.id} />)}
          </ListCard>
        ) : null}
        {ended.length ? <ListCard title={t('previewShare.ended')} count={ended.length} oneStop>{ended.map((share) => <ShareLine key={share.id} share={share} />)}</ListCard> : null}
      </div>
    </FormDialog>
  )

  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content width="32rem" data-preview-share-dialog>
        <Sheet.Header title={t('previewShare.title')} icon={<Link2 size={18} />} />
        <Sheet.Body className="flex flex-col gap-4">
          <Sheet.Description className="text-xs text-ink-faint">{t('previewShare.description', { port, label })}</Sheet.Description>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-ink-soft">{t('previewShare.lifetime')}</span>
            {lifetime}
            <Button onClick={() => create.mutate({ port, hours })} disabled={create.isPending}>{t('previewShare.create')}</Button>
          </div>
          {create.error ? <Banner tone="critical">{create.error.message}</Banner> : null}
          <Banner tone="caution">{t('previewShare.warning')}</Banner>

          {active.length ? (
            <section className="flex flex-col gap-2" aria-label={t('previewShare.active')}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t('previewShare.active')}</h3>
              {active.map((share) => <ShareRow key={share.id} share={share} onRevoke={() => revoke.mutate(share.id)} revoking={revoke.isPending} />)}
            </section>
          ) : null}
          {ended.length ? (
            <section className="flex flex-col gap-2" aria-label={t('previewShare.ended')}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{t('previewShare.ended')}</h3>
              {ended.map((share) => <ShareRow key={share.id} share={share} />)}
            </section>
          ) : null}
        </Sheet.Body>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function shareStatus(share: PreviewShareDto, t: ReturnType<typeof useTranslate>): string {
  if (share.revokedAt !== null) return t('previewShare.revokedAt', { date: formatDayTime(share.revokedAt) })
  return t(share.expiresAt <= Date.now() ? 'previewShare.expiredAt' : 'previewShare.expiresAt', { date: formatDayTime(share.expiresAt) })
}

/** The same on larger screens, as a row of a list. An ended link has nothing left to copy nor to revoke. */
function ShareLine({ share, onRevoke, revoking }: { share: PreviewShareDto; onRevoke?: () => void; revoking?: boolean }) {
  const t = useTranslate()
  return (
    <ListRow data-preview-share off={!onRevoke} title={<span className="font-mono text-xs">{share.url.replace(/^https?:\/\/|\/$/g, '')}</span>} detail={shareStatus(share, t)}
      trailing={onRevoke ? <>
        <CopyKey text={share.url} label={t('previewShare.copy')} />
        <Button variant="danger" size="low" busy={revoking} onClick={onRevoke}>{t('previewShare.revoke')}</Button>
      </> : undefined} />
  )
}

function ShareRow({ share, onRevoke, revoking }: { share: PreviewShareDto; onRevoke?: () => void; revoking?: boolean }) {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  const status = shareStatus(share, t)
  return (
    <div data-preview-share className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className={onRevoke ? 'truncate font-mono text-xs text-ink' : 'truncate font-mono text-xs text-ink-faint line-through'}>{share.url}</p>
        <p className="text-2xs text-ink-faint">{status}</p>
      </div>
      {onRevoke ? (
        <>
          <IconButton label={copied ? t('previewShare.copied') : t('previewShare.copy')} size="sm"
            onClick={() => { void copyText(share.url).then((ok) => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500) } }) }}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </IconButton>
          <Button variant="ghost" disabled={revoking} onClick={onRevoke}>{t('previewShare.revoke')}</Button>
        </>
      ) : null}
    </div>
  )
}
