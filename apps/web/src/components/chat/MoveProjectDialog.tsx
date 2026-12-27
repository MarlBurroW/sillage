import { useState } from 'react'
import type { ConversationDto } from '@sillage/protocol'
import { ProjectSelector } from '../ProjectSelector'
import { Banner, Button } from '../ui'
import * as Sheet from '../ui/Sheet'
import { useMoveConversation } from '../../lib/conversations'
import { useProjects } from '../../lib/projects'
import { useTranslate } from '../../lib/i18n'

export function MoveProjectDialog({ source, onClose }: { source: ConversationDto; onClose: () => void }) {
  const t = useTranslate()
  const { data: projects } = useProjects()
  const move = useMoveConversation()
  const [project, setProject] = useState('')
  const eligible = projects?.filter(item => item.id !== source.projectId && !item.archivedAt) ?? []
  const selected = eligible.find(item => item.id === project)
  return <Sheet.Root open onOpenChange={open => { if (!open && !move.isPending) onClose() }}>
    <Sheet.Content width="28rem" busy={move.isPending}>
      <Sheet.Header title={t('conversation.move.title')} busy={move.isPending} />
      <Sheet.Body className="flex flex-col gap-4">
        <Sheet.Description className="text-sm text-ink-soft">{t('conversation.move.description')}</Sheet.Description>
        <ProjectSelector label={t('conversation.move.project')} value={project} onChange={setProject}
          options={eligible.map(item => ({ value: item.id, label: item.name, project: item }))} disabled={move.isPending} />
        {selected?.visibility === 'shared' && <Banner>{t('conversation.move.shared')}</Banner>}
        <p className="text-xs text-ink-soft">{t('conversation.move.files')}</p>
        {move.error && <Banner tone="critical">{move.error.message}</Banner>}
      </Sheet.Body>
      <Sheet.Footer>
        <Sheet.Close asChild><Button variant="ghost" disabled={move.isPending}>{t('dialog.cancel')}</Button></Sheet.Close>
        <Button variant="primary" disabled={!project || move.isPending} onClick={() => move.mutate({ id: source.id, project }, { onSuccess: onClose })}>
          {move.isPending ? t('conversation.move.busy') : t('conversation.move.action')}
        </Button>
      </Sheet.Footer>
    </Sheet.Content>
  </Sheet.Root>
}

