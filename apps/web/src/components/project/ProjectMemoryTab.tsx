import type { MemoryMode, ProjectMemoryDto } from '@sillage/protocol'
import { Brain, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useMemoryBrowser, useProjectMemory, useSetMemoryMode } from '../../lib/memory'
import { MEMORY_HELP } from '../instructions/HowItWorks'
import { MemoryNotes } from '../instructions/MemoryNotes'
import { FormDialog } from '../settings/SettingsKit'
import { Button, ChoiceList, CodeBlock, FieldLabel, GroupHead, IconButton, NoMatch, PageNotice, PageState, RowCause, StripSearch, Unfold, type Choice } from '../ui'

/** The notes agents keep about a project, and where they live, on larger screens. */
export function ProjectMemoryTab({ projectId }: { projectId: string }) {
  const t = useTranslate()
  const memory = useProjectMemory(projectId)
  const { data } = memory
  const { files, query, search } = useMemoryBrowser(data?.files)
  const setMode = useSetMemoryMode(projectId)
  const [settings, setSettings] = useState(false)
  const kept = data?.mode === 'sillage'
  const count = kept ? data.files.length : undefined
  return (
    <section aria-label={t('project.memory.notes')} className="desk-group">
      <GroupHead title={t('project.memory.notes')} count={count || undefined} hint={<><p>{t('memory.browser.description')}</p><p className="mt-2">{t('memory.search.hint')}</p></>} action={<>
        {/* There before the answer: nothing jumps when it comes. */}
        {data && !kept ? null : <StripSearch label={t('memory.search')} value={query} onChange={search} disabled={!count} />}
        <IconButton size="sm" label={t('memory.options')} disabled={!data} onClick={() => setSettings(true)}><SlidersHorizontal size={16} /></IconButton>
      </>} />
      <PageState query={memory} rows={4} tall failed={t('memory.loadError')} icon={<Brain size={22} />}
        empty={data?.mode === 'native' ? {
          title: t('project.memory.native.title'),
          text: t(data.canEdit ? 'project.memory.native.text' : 'project.memory.native.member'),
          action: data.canEdit ? <>
            <Button size="sm" busy={setMode.isPending} onClick={() => setMode.mutate('sillage')}>{t('project.memory.native.keep')}</Button>
            {setMode.error ? <RowCause live tone="critical">{setMode.error.message}</RowCause> : null}
          </> : undefined,
        } : count === 0 && { title: t('memory.empty.title'), text: t('memory.empty.hint') }}>
        {({ canEdit }) => files.length ? <MemoryNotes projectId={projectId} files={files} canEdit={canEdit} /> : <NoMatch text={query} onClear={() => search('')} />}
      </PageState>
      {settings && data ? <MemorySettings memory={data} projectId={projectId} onClose={() => setSettings(false)} /> : null}
    </section>
  )
}

/** Where a project's notes live. A choice there changes what agents receive at their next start: it is made, then saved. */
function MemorySettings({ memory, projectId, onClose }: { memory: ProjectMemoryDto; projectId: string; onClose: () => void }) {
  const t = useTranslate()
  const save = useSetMemoryMode(projectId)
  const [mode, setMode] = useState<MemoryMode>(memory.mode)
  const modes: Choice<MemoryMode>[] = [
    { value: 'sillage', label: t('memory.mode.sillage'), hint: t('memory.mode.sillage.hint') },
    { value: 'native', label: t('memory.mode.native'), hint: t('memory.mode.native.hint') },
  ]
  return (
    <FormDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('memory.options')} busy={save.isPending} dirty={false}
      submitLabel={memory.canEdit ? t('common.save') : undefined} submitDisabled={mode === memory.mode}
      onSubmit={memory.canEdit ? () => save.mutate(mode, { onSuccess: onClose }) : undefined}>
      {memory.canEdit ? <ChoiceList label={t('memory.mode')} value={mode} options={modes} onChange={setMode} wrapHints />
        : <div><FieldLabel>{t('memory.mode')}</FieldLabel><p className="text-sm text-ink-soft">{t(`memory.mode.${memory.mode}`)}</p></div>}
      <div>
        <FieldLabel>{t('project.memory.folder')}</FieldLabel>
        <CodeBlock wrap code={memory.dir} label={t('project.memory.folder')} />
        {memory.importedFrom ? <p className="mt-2 text-xs text-ink-faint">{t('memory.imported', { dir: memory.importedFrom.dir, when: formatDate(memory.importedFrom.at) })}</p> : null}
      </div>
      <Unfold label={t('help.howItWorks')}><ul className="flex list-disc flex-col gap-1.5 pl-5 text-13 text-ink-soft">{MEMORY_HELP.map((key) => <li key={key}>{t(key)}</li>)}</ul></Unfold>
      {save.error ? <PageNotice box tone="critical">{save.error.message}</PageNotice> : null}
    </FormDialog>
  )
}
