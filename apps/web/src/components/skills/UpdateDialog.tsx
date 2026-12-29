import { SkillLoading } from './SkillLoading'
import { Check, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { LibrarySkillDto } from '@sillage/protocol'
import { parseUnifiedDiff } from '../../lib/diff'
import { useTranslate } from '../../lib/i18n'
import { shortCommit, useApplySkillUpdate, useSkillUpdate } from '../../lib/skill-sources'
import { DiffHunks } from '../DiffHunks'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, Button, CheckBox, ListBones, LoadFailed, PageNotice, StateTile } from '../ui'
import * as Sheet from '../ui/Sheet'

/**
 * Preview updates before applying: installed skill left, source right. Show local edits as content
 * to be lost and explain the warning plainly.
 */
export function UpdateDialog({
  open,
  onClose,
  skill,
  canWrite,
}: {
  open: boolean
  onClose: () => void
  skill: LibrarySkillDto
  canWrite: boolean
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data, isFetching, error, refetch } = useSkillUpdate(skill.id, open)
  const apply = useApplySkillUpdate()
  const [overwrite, setOverwrite] = useState(false)
  const close = () => { setOverwrite(false); onClose() }
  const modified = data?.skill.locallyModified ?? skill.locallyModified
  const files = useMemo(() => (data ? parseUnifiedDiff(data.patch) : []), [data])

  if (!phone) return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next && !apply.isPending) close() }}>
      <Sheet.Content width="browse" busy={apply.isPending} dirty={false} aria-describedby={undefined}>
        <Sheet.Header title={t('skills.update.title', { name: skill.name })} busy={apply.isPending}
          detail={data ? <span className="font-mono">{[skill.origin?.sourceName, `${shortCommit(data.fromCommit)} → ${shortCommit(data.toCommit)}`].filter(Boolean).join(' · ')}</span> : null} />
        <Sheet.Body tabIndex={0} data-first="" className="flex flex-col gap-3 outline-none">
          {modified ? <PageNotice box>{t('skills.update.overwrite')}</PageNotice> : null}
          {!data ? error ? <LoadFailed title={t('skills.desk.updateFailed')} error={error} retry={refetch} /> : <ListBones rows={3} label={t('skills.loading.diff')} />
            : files.length === 0 ? <StateTile icon={<Check size={22} />} title={t('skills.update.none')} /> : null}
          {data ? files.map((file) => (
            <details open key={file.path} className="group shrink-0 overflow-hidden rounded-lg border border-line">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 font-mono text-xs transition-colors group-open:border-b group-open:border-line hover:bg-surface-high focus-visible:-outline-offset-2">
                <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-ink-faint group-open:rotate-90" />
                <span className="min-w-0 truncate text-ink-soft" title={file.path}>{file.path}</span>
                <span className="ml-auto shrink-0 text-positive tabular-nums">+{file.added}</span>
                <span className="ml-1 shrink-0 text-critical tabular-nums">−{file.removed}</span>
              </summary>
              {file.status === 'binary' ? <p className="px-3 py-2 text-xs text-ink-faint">{t('skills.update.binary')}</p> : <DiffHunks hunks={file.hunks} path={file.path} />}
            </details>
          )) : null}
          {apply.error ? <PageNotice box tone="critical">{apply.error.message}</PageNotice> : null}
        </Sheet.Body>
        <Sheet.Footer>
          {modified && canWrite ? <CheckBox className="mr-auto text-13" checked={overwrite} disabled={apply.isPending} onChange={setOverwrite}>{t('skills.update.confirmOverwrite')}</CheckBox> : null}
          <Sheet.Close asChild><Button size="sm" variant={canWrite ? 'ghost' : 'secondary'} disabled={apply.isPending}>{t(canWrite ? 'common.cancel' : 'common.close')}</Button></Sheet.Close>
          {canWrite ? <Button size="sm" busy={apply.isPending} disabled={!data || isFetching || !!error || files.length === 0 || (modified && !overwrite)} onClick={() => apply.mutate(skill.id, { onSuccess: close })}>{t('skills.update.apply')}</Button> : null}
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )

  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next && !apply.isPending) close() }}>
      <Sheet.Content size="full" width="60rem" busy={apply.isPending} className="h-[85dvh]">
        <Sheet.Header title={t('skills.update.title', { name: skill.name })} busy={apply.isPending} detail={data ? (
          <span className="font-mono">{skill.origin?.sourceName ?? ''} · {shortCommit(data.fromCommit)} → {shortCommit(data.toCommit)}</span>
        ) : null} />

        <Sheet.Body className="px-4 sm:px-5">
          {modified ? <Banner tone="caution">{t('skills.update.overwrite')}</Banner> : null}
          {error instanceof Error ? <Banner>{error.message}</Banner> : null}
          {isFetching ? <SkillLoading label={t('skills.loading.diff')} rows={2} /> : null}
          {data && files.length === 0 ? <p className="text-sm text-ink-faint">{t('skills.update.none')}</p> : null}
          {files.map((file) => (
            <details open key={file.path} className="my-3 overflow-hidden rounded-md border border-line">
              <summary className="cursor-pointer break-words border-b border-line bg-sunken px-3 py-2 font-mono text-xs">
                <span className="text-ink-soft">{file.path}</span>
                <span className="ml-3 text-positive">+{file.added}</span>
                <span className="ml-2 text-critical">−{file.removed}</span>
              </summary>
              {file.status === 'binary' ? (
                <p className="px-3 py-2 text-xs text-ink-faint">{t('skills.update.binary')}</p>
              ) : (
                <DiffHunks hunks={file.hunks} path={file.path} />
              )}
            </details>
          ))}
        </Sheet.Body>

        <Sheet.Footer className="flex-col items-stretch">
          {apply.error instanceof Error ? <Banner>{apply.error.message}</Banner> : null}
          {modified && canWrite ? <label className="flex items-start gap-2 text-sm text-ink-soft">
            <input type="checkbox" checked={overwrite} disabled={apply.isPending} onChange={(event) => setOverwrite(event.target.checked)} className="mt-1 size-4 shrink-0 accent-accent" />
            {t('skills.update.confirmOverwrite')}
          </label> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" disabled={apply.isPending} onClick={close}>{t('skills.dialog.cancel')}</Button>
            {canWrite ? (
              <Button busy={apply.isPending} disabled={!data || isFetching || !!error || apply.isPending || (modified && !overwrite)} onClick={() => apply.mutate(skill.id, { onSuccess: close })}>
                {apply.isPending ? t('skills.update.applying') : t('skills.update.apply')}
              </Button>
            ) : null}
          </div>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}
