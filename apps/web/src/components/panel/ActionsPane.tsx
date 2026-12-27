import { PanelEmptyState } from './PanelEmptyState'
import { Loader, Plus, Zap } from 'lucide-react'
import { useActions } from '../../lib/actions'
import { useTranslate } from '../../lib/i18n'
import { ActionList, useActionDialogs } from '../actions/ActionList'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Banner, Button, EmptyState, ScreenButton } from '../ui'

/**
 * Panel Actions tab holds the full list and creation controls. The header launcher shows the same
 * list without leaving current content.
 */
export function ActionsPane({ projectId, conversationId }: { projectId: string; conversationId?: string }) {
  const t = useTranslate()
  const { data, error, isPending } = useActions()
  const { handlers, create, dialogs, failure } = useActionDialogs(projectId)
  const actions = (data ?? []).filter((action) => action.projectId === projectId)
  const phone = usePhonePanel() !== null
  const where = t(conversationId ? 'actions.where.worktree' : 'actions.where.root')

  return (
    <PanelPage title={t('panel.tab.actions')} detail={actions.length > 0 ? <span className="truncate">{where}</span> : null}
      actions={actions.length > 0 ? <ScreenButton label={t('actions.new')} onClick={create}><Plus aria-hidden /></ScreenButton> : null}>
    <div className="flex min-h-0 flex-1 flex-col">
      {error ?? failure ? (
        <div className="p-2">
          <Banner>{(error ?? failure)?.message}</Banner>
        </div>
      ) : null}

      {isPending ? (
        <p className="flex items-center gap-1.5 px-3 py-3 text-xs text-ink-faint">
          <Loader size={12} className="animate-spin" />
          {t('actions.loading')}
        </p>
      ) : actions.length === 0 ? (
        <PanelEmptyState>
          <EmptyState
            icon={<Zap size={22} />}
            title={t('actions.empty.title')}
            description={t('actions.empty.description')}
            action={
              <Button size="sm" icon={<Plus size={14} />} onClick={create}>
                {t('actions.new')}
              </Button>
            }
          />
        </PanelEmptyState>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ActionList actions={actions} conversationId={conversationId} handlers={handlers} />
        </div>
      )}

      {actions.length > 0 && !phone ? (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-line py-1 pr-1.5 pl-3">
          <p className="min-w-0 truncate text-[0.6875rem] text-ink-faint">
            {where}
          </p>
          <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={create}>
            {t('actions.new')}
          </Button>
        </footer>
      ) : null}

      {dialogs}
    </div>
    </PanelPage>
  )
}
