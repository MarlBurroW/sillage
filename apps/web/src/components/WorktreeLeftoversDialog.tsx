import { GitMerge } from 'lucide-react'
import type { WorktreeStatusDto } from '@sillage/protocol'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { Banner, Button, ConfirmDialog, InfoHint, PageNotice } from './ui'
import * as Sheet from './ui/Sheet'
import { useKeepLeftovers } from './worktrees/use-cleanup'

export interface LeftoversProps {
  projectId: string
  tree: WorktreeStatusDto
  base: string | null
  onClose: () => void
}

/** Files a merged tree still holds, shown before keeping them. */
export function WorktreeLeftoversDialog(props: LeftoversProps) {
  return usePhoneLayout() ? <PhoneLeftovers {...props} /> : <LeftoversWindow {...props} />
}

function PhoneLeftovers({ projectId, tree, base, onClose }: LeftoversProps) {
  const t = useTranslate()
  const { error, busy, hidden, run } = useKeepLeftovers(projectId, tree, onClose)

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('worktrees.leftovers.title', { name: tree.name })}
      confirmLabel={t('worktrees.leftovers.keep')}
      busy={busy}
      confirmDisabled={!tree.fingerprint}
      onConfirm={run}
    >
      <p>{t('worktrees.leftovers.intro', { base: base ?? 'HEAD' })}</p>
      <ul className="flex flex-col gap-1 rounded-sm pointer-fine:max-h-60 pointer-fine:overflow-y-auto border border-line bg-sunken/40 p-2 text-xs">
        {tree.files.map((file) => (
          <li key={file.path} className="flex min-w-0 items-baseline gap-2">
            <span className="w-16 shrink-0 text-ink-faint">{t(`worktrees.file.${file.kind}`)}</span>
            <span className="min-w-0 font-mono break-all text-ink">{file.path}</span>
          </li>
        ))}
        {hidden > 0 ? <li className="text-ink-faint">{t('worktrees.files.more', { count: hidden })}</li> : null}
      </ul>
      {!tree.fingerprint ? <p className="text-ink-faint">{t('worktrees.leftovers.tooMany')}</p> : null}
      {error ? <Banner>{t('worktrees.leftovers.failed', { message: error })}</Banner> : null}
    </ConfirmDialog>
  )
}

function LeftoversWindow({ projectId, tree, base, onClose }: LeftoversProps) {
  const t = useTranslate()
  const { error, busy, hidden, run } = useKeepLeftovers(projectId, tree, onClose)
  const title = t('worktrees.leftovers.title', { name: tree.name })
  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content width="form" busy={busy} dirty={false}>
        <Sheet.Header title={title} busy={busy} />
        <Sheet.Body className="flex flex-col gap-3">
          <p className="flex items-center gap-1.5 text-xs text-ink-faint">
            <GitMerge size={14} aria-hidden className="shrink-0 text-positive" />
            <span className="min-w-0">{t('worktrees.leftovers.short', { base: base ?? 'HEAD' })}</span>
            <InfoHint label={title}>{t('worktrees.leftovers.intro', { base: base ?? 'HEAD' })}</InfoHint>
          </p>
          <ul className="desk-card max-h-72 overflow-y-auto py-1">
            {tree.files.map((file) => (
              <li key={file.path} className="flex min-h-7 items-center gap-3 border-0! px-4 text-13">
                <span className="w-16 shrink-0 text-ink-faint">{t(`worktrees.file.${file.kind}`)}</span>
                <span className="min-w-0 font-mono wrap-anywhere text-ink">{file.path}</span>
              </li>
            ))}
            {hidden > 0 ? <li className="flex min-h-7 items-center border-0! px-4 text-13 text-ink-faint">{t('worktrees.files.more', { count: hidden })}</li> : null}
          </ul>
          {error ? <PageNotice box tone="critical">{t('worktrees.leftovers.failed', { message: error })}</PageNotice> : null}
        </Sheet.Body>
        <Sheet.Footer status={tree.fingerprint ? undefined : t('worktrees.leftovers.tooMany')}>
          <Sheet.Close asChild><Button type="button" variant={tree.fingerprint ? 'ghost' : 'secondary'} disabled={busy} data-first="">{t(tree.fingerprint ? 'common.cancel' : 'common.close')}</Button></Sheet.Close>
          {tree.fingerprint ? <Button busy={busy} onClick={run}>{t('worktrees.leftovers.keep')}</Button> : null}
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
