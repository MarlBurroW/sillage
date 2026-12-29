import { Check, Info, SquareTerminal, TriangleAlert } from 'lucide-react'
import type { WorktreeStatusDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { treeFigure } from '../../lib/worktrees'
import { Button, CheckBox, PageNotice, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { useTreeCleanup } from './use-cleanup'

/** Cleaning one tree on every screen but a phone's: what goes for good, then what goes with it. The action is red as soon as something is lost. */
export function CleanWindow({ projectId, tree, base, onClose }: { projectId: string; tree: WorktreeStatusDto; base: string | null; onClose: () => void }) {
  const t = useTranslate()
  const cleanup = useTreeCleanup(projectId, tree, base, onClose)
  const { plan, planError, lost, error, busy } = cleanup
  const failed = error ?? (plan ? null : planError?.message) ?? null
  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content width="question" busy={busy} dirty={false} data-clean-tree={tree.name}>
        <Sheet.Header title={t('worktrees.clean.title', { name: tree.name })} busy={busy} />
        <Sheet.Body className="flex flex-col gap-4">
          <p className="font-mono text-xs wrap-anywhere text-ink-soft">{tree.path}</p>
          {plan ? <>
            {lost.length > 0 ? (
              <div className="flex gap-3 rounded-md border border-critical/40 p-3 text-13">
                <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-critical" />
                <div>
                  <p className="font-medium text-ink">{t('worktrees.clean.lost')}</p>
                  {lost.map((line) => <p key={line} className="text-ink-soft">{line}</p>)}
                </div>
              </div>
            ) : (
              <p className="flex items-start gap-1.5 text-xs text-ink-faint">
                {plan.state === 'missing' ? <Info size={14} aria-hidden className="mt-px shrink-0" /> : <Check size={14} aria-hidden className="mt-px shrink-0 text-positive" />}
                {plan.state === 'missing' ? t('worktrees.clean.missingFolder') : t('worktrees.clean.nothingLost')}
              </p>
            )}
            <div className="flex flex-col gap-1">
              {plan.branch ? (
                <CheckBox checked={cleanup.deleteBranch && plan.branchDeletable} disabled={!plan.branchDeletable || busy} onChange={cleanup.setDeleteBranch}>
                  <span className="wrap-anywhere">{plan.branchDeletable ? t('worktrees.clean.branch', { branch: plan.branch }) : t('worktrees.clean.branchBase')}</span>
                </CheckBox>
              ) : null}
              {plan.conversations.length > 0 ? (
                <CheckBox checked={cleanup.archiveSessions} disabled={busy} onChange={cleanup.setArchiveSessions}>
                  <Choice label={treeFigure('worktrees.clean.sessions', plan.conversations.length)} detail={plan.conversations.map((c) => c.title).join(', ')} />
                </CheckBox>
              ) : null}
              {plan.services.length > 0 ? (
                <CheckBox checked={cleanup.stopServices} disabled={busy} onChange={cleanup.setStopServices}>
                  <Choice label={treeFigure('worktrees.clean.services', plan.services.length)} detail={plan.services.map((s) => s.label).join(', ')} />
                </CheckBox>
              ) : null}
              {plan.card ? (
                <CheckBox checked={cleanup.cardDone} disabled={busy} onChange={cleanup.setCardDone}>
                  <Choice label={t('worktrees.clean.card', { number: plan.card.number })} detail={plan.card.title} />
                </CheckBox>
              ) : null}
            </div>
            {plan.terminals > 0 ? <p className="flex items-center gap-1.5 text-xs text-ink-faint"><SquareTerminal size={14} aria-hidden className="shrink-0" />{treeFigure('worktrees.clean.terminals', plan.terminals)}</p> : null}
          </> : null}
          {failed ? <PageNotice box tone="critical">{t('worktrees.clean.failed', { message: failed })}</PageNotice> : null}
        </Sheet.Body>
        <Sheet.Footer status={!plan && !planError ? t('worktrees.clean.loading') : undefined}>
          <Sheet.Close asChild><Button type="button" variant="ghost" disabled={busy} data-first="">{t('common.cancel')}</Button></Sheet.Close>
          <Button variant={cleanup.destructive ? 'danger' : 'primary'} busy={busy} disabled={!plan} onClick={cleanup.run}>{t('worktrees.clean.confirm')}</Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** What it applies to under its name: the titles of the sessions, of the card. */
export function Choice({ label, detail, wraps = false }: { label: string; detail?: string; wraps?: boolean }) {
  return <>
    <span className="block">{label}</span>
    {detail ? <span className={cx('block text-xs text-ink-faint', !wraps && 'truncate')} title={wraps ? undefined : detail}>{detail}</span> : null}
  </>
}
