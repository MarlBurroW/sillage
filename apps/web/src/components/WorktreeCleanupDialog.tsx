import type { WorktreeStatusDto } from '@sillage/protocol'
import { useTranslate } from '../lib/i18n'
import { usePhoneLayout } from '../lib/viewport'
import { treeFigure } from '../lib/worktrees'
import { Banner, ConfirmDialog, Switch, cx } from './ui'
import { CleanWindow } from './worktrees/CleanWindow'
import { useTreeCleanup } from './worktrees/use-cleanup'

export interface CleanupProps {
  projectId: string
  tree: WorktreeStatusDto
  base: string | null
  onClose: () => void
}

/** Cleanup confirmation explains losses and independently optional accompanying actions. */
export function WorktreeCleanupDialog(props: CleanupProps) {
  return usePhoneLayout() ? <PhoneCleanup {...props} /> : <CleanWindow {...props} />
}

function PhoneCleanup({ projectId, tree, base, onClose }: CleanupProps) {
  const t = useTranslate()
  const { plan, loading, planError, lost, destructive, error, run, busy, deleteBranch, setDeleteBranch, archiveSessions, setArchiveSessions, stopServices, setStopServices, cardDone, setCardDone } = useTreeCleanup(projectId, tree, base, onClose)

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('worktrees.clean.title', { name: tree.name })}
      confirmLabel={t('worktrees.clean.confirm')}
      tone={destructive ? 'critical' : 'accent'}
      busy={busy}
      confirmDisabled={!plan}
      onConfirm={run}
    >
      {!plan ? (
        planError ? <Banner>{t('worktrees.clean.failed', { message: planError.message })}</Banner> :
          <p className="text-ink-faint">{loading ? t('worktrees.clean.loading') : null}</p>
      ) : (
        <>
          <p>{plan.state === 'missing' ? t('worktrees.clean.missingFolder') : t('worktrees.clean.intro')}</p>
          {lost.length > 0 ? (
            <Banner tone="critical">
              <span className="font-medium">{t('worktrees.clean.lost')}</span>
              {' · '}
              {lost.join(' · ')}
            </Banner>
          ) : plan.state !== 'missing' ? (
            <p className="text-ink-faint">{t('worktrees.clean.nothingLost')}</p>
          ) : null}
          <ul className="flex flex-col gap-1.5">
            {plan.branch ? (
              <CleanupChoice
                label={plan.branchDeletable ? t('worktrees.clean.branch', { branch: plan.branch }) : t('worktrees.clean.branchBase')}
                checked={deleteBranch && plan.branchDeletable}
                disabled={!plan.branchDeletable}
                onChange={setDeleteBranch}
              />
            ) : null}
            {plan.conversations.length > 0 ? (
              <CleanupChoice
                label={treeFigure('worktrees.clean.sessions', plan.conversations.length)}
                detail={plan.conversations.map((c) => c.title).join(', ')}
                checked={archiveSessions}
                onChange={setArchiveSessions}
              />
            ) : null}
            {plan.services.length > 0 ? (
              <CleanupChoice
                label={treeFigure('worktrees.clean.services', plan.services.length)}
                detail={plan.services.map((s) => s.label).join(', ')}
                checked={stopServices}
                onChange={setStopServices}
              />
            ) : null}
            {plan.card ? (
              <CleanupChoice
                label={t('worktrees.clean.card', { number: plan.card.number })}
                detail={plan.card.title}
                checked={cardDone}
                onChange={setCardDone}
              />
            ) : null}
          </ul>
          {plan.terminals > 0 ? (
            <p className="text-ink-faint">{treeFigure('worktrees.clean.terminals', plan.terminals)}</p>
          ) : null}
          {error ? <Banner>{t('worktrees.clean.failed', { message: error })}</Banner> : null}
        </>
      )}
    </ConfirmDialog>
  )
}

function CleanupChoice({
  label,
  detail,
  checked,
  disabled = false,
  onChange,
}: {
  label: string
  detail?: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <li className="flex items-center gap-2">
      <Switch checked={checked} onCheckedChange={onChange} label={label} disabled={disabled} />
      <span className="min-w-0 flex-1">
        <span className={cx('block', disabled && 'text-ink-faint')}>{label}</span>
        {detail ? <span className="block truncate text-xs text-ink-faint" title={detail}>{detail}</span> : null}
      </span>
    </li>
  )
}
