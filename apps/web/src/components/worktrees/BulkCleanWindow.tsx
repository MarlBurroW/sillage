import { Info } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { worktreeDisplayState, type ConversationDto, type WorktreeStatusDto } from '@sillage/protocol'
import { translate, useTranslate } from '../../lib/i18n'
import { pushToast } from '../../lib/toasts'
import { treeFigure } from '../../lib/worktrees'
import { WorktreeStateIcon } from '../WorktreeTag'
import { Button, CheckBox, FieldLabel, PageNotice } from '../ui'
import * as Sheet from '../ui/Sheet'
import { Choice } from './CleanWindow'
import { useBulkCleanup } from './use-cleanup'

/** Every finished tree of a project, ticked, on every screen but a phone's; what stayed in place is then listed here with its reason. */
export function BulkCleanWindow({ projectId, trees, base, byId, onClose }: { projectId: string; trees: WorktreeStatusDto[]; base: string | null; byId: Map<string, ConversationDto>; onClose: () => void }) {
  const t = useTranslate()
  const bulk = useBulkCleanup(projectId, trees, base, byId)
  const { ready, busy, chosen, branches, sessions, progress, items, error } = bulk
  const running = progress !== null
  const named = useId()
  const left = items?.filter((item) => item.outcome !== 'removed') ?? []
  const removed = (items?.length ?? 0) - left.length

  // All of them gone and nothing to explain: the page says the rest.
  const close = useRef(onClose)
  close.current = onClose
  const clear = items !== null && left.length === 0 && error === null
  useEffect(() => {
    if (!clear) return
    pushToast({ kind: 'said', about: 'trees-cleaned', text: treeFigure('worktrees.bulk.done', removed) }, { ttlMs: 4000 })
    close.current()
  }, [clear, removed])

  if (items !== null && !clear) return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content width="form" dirty={false}>
        <Sheet.Header title={t('worktrees.bulk.title')} />
        <Sheet.Body className="flex flex-col gap-4">
          {removed > 0 || !error ? <p role="status" className="text-sm text-ink">{treeFigure('worktrees.bulk.done', removed)}</p> : null}
          {error ? <PageNotice box tone="critical">{t('worktrees.bulk.stopped', { message: error })}</PageNotice> : null}
          {left.length > 0 ? (
            <div>
              <FieldLabel>{t('worktrees.bulk.leftTitle')}</FieldLabel>
              <ul className="desk-card">
                {left.map((item) => (
                  <li key={item.path} className="flex min-w-0 flex-col px-4 py-2 text-13">
                    <span className="truncate font-mono text-ink">{item.name}</span>
                    <span className="text-xs wrap-anywhere text-ink-faint">
                      {item.outcome === 'failed'
                        ? t('worktrees.bulk.failedItem', { message: item.message })
                        : item.reason === 'changed' && item.state
                          ? t('worktrees.bulk.reason.changed', { state: t(`worktrees.state.${item.state}`) })
                          : t(`worktrees.bulk.reason.${item.reason}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Sheet.Body>
        <Sheet.Footer><Sheet.Close asChild><Button variant="secondary" data-first="">{t('worktrees.bulk.close')}</Button></Sheet.Close></Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )

  return (
    <Sheet.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <Sheet.Content width="form" busy={running} dirty={false}>
        <Sheet.Header title={t('worktrees.bulk.title')} busy={running} />
        <Sheet.Body className="flex flex-col gap-4">
          <div>
            <FieldLabel hint={base ? t('worktrees.bulk.intro', { base }) : t('worktrees.bulk.introNoBase')}
              action={<Button type="button" size="low" variant="ghost" disabled={running} onClick={bulk.toggleAll}>{t(chosen.length === ready.length ? 'worktrees.bulk.none' : 'worktrees.bulk.all')}</Button>}>
              {treeFigure('worktrees.bulk.selected', chosen.length)}
            </FieldLabel>
            <ul className="desk-card py-1" aria-label={t('worktrees.bulk.list')}>
              {ready.map(({ tree, living }) => {
                const state = worktreeDisplayState(tree)
                const about = [tree.external ? t('worktrees.external') : null, state === 'merged' ? null : t(`worktrees.state.${state}`), living.length ? translate(living.length > 1 ? 'worktrees.bulk.living.many' : 'worktrees.bulk.living.one', { count: living.length }) : null].filter(Boolean).join(', ')
                return (
                  <li key={tree.path} className="border-0!">
                    <CheckBox checked={bulk.selected.has(tree.path)} disabled={running} onChange={(on) => bulk.toggle(tree.path, on)} aria-labelledby={`${named}-${tree.path}`} className="mx-0! grid! min-h-(--sg-control)! w-full px-4!">
                      <span className="flex min-w-0 items-center gap-2 text-13" title={tree.path}>
                        <WorktreeStateIcon state={state} size={14} />
                        <span id={`${named}-${tree.path}`} className="min-w-0 flex-1 truncate font-mono">{tree.name}</span>
                        {about ? <span className="max-w-[55%] shrink-0 truncate text-xs text-ink-faint">{about}</span> : null}
                      </span>
                    </CheckBox>
                  </li>
                )
              })}
            </ul>
          </div>
          {busy.length > 0 ? (
            <p className="flex items-start gap-1.5 text-xs text-ink-faint">
              <Info size={14} aria-hidden className="mt-px shrink-0" />
              <span className="min-w-0">{t('worktrees.bulk.busyTitle')} <span className="font-mono wrap-anywhere">{busy.map(({ tree }) => tree.name).join(', ')}</span></span>
            </p>
          ) : null}
          <div className="flex flex-col gap-1">
            {branches > 0 ? <CheckBox checked={bulk.deleteBranch} disabled={running} onChange={bulk.setDeleteBranch}>{treeFigure('worktrees.bulk.branches', branches)}</CheckBox> : null}
            {sessions > 0 ? (
              <CheckBox checked={bulk.archiveSessions} disabled={running} onChange={bulk.setArchiveSessions}>
                <Choice wraps label={treeFigure('worktrees.bulk.sessions', sessions)} detail={t('worktrees.bulk.sessionsHint')} />
              </CheckBox>
            ) : null}
            <CheckBox checked={bulk.stopServices} disabled={running} onChange={bulk.setStopServices}>{t('worktrees.bulk.services')}</CheckBox>
          </div>
        </Sheet.Body>
        <Sheet.Footer status={progress ? t('worktrees.bulk.progress', { done: progress.done, total: progress.total }) : undefined}>
          <Sheet.Close asChild><Button type="button" variant="ghost" disabled={running} data-first="">{t('common.cancel')}</Button></Sheet.Close>
          <Button busy={running} disabled={chosen.length === 0} onClick={() => void bulk.run()}>{treeFigure('worktrees.bulk.confirm', chosen.length)}</Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
