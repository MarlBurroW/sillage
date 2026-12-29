import { PanelEmptyState } from './PanelEmptyState'
import { Loader, Plus, Zap } from 'lucide-react'
import { useActions } from '../../lib/actions'
import { useTranslate } from '../../lib/i18n'
import { ActionList, useActionDialogs } from '../actions/ActionList'
import { PanelPage, usePhonePanel } from '../phone/PanelPage'
import { Banner, Button, EmptyState, PageNotice, PageState, PageStrip, ScreenButton, StripButton } from '../ui'

/**
 * Panel Actions tab holds the full list and creation controls. The header launcher shows the same
 * list without leaving current content.
 */
export function ActionsPane({ projectId, conversationId }: { projectId: string; conversationId?: string }) {
  const t = useTranslate()
  const query = useActions()
  const { data, error, isPending } = query
  const { handlers, create, dialogs, failure } = useActionDialogs(projectId)
  const actions = (data ?? []).filter((action) => action.projectId === projectId)
  const phone = usePhonePanel() !== null
  const where = t(conversationId ? 'actions.where.worktree' : 'actions.where.root')

  if (!phone) {
    return (
      <PanelPage title={t('panel.tab.actions')}>
        {actions.length > 0 ? (
          <PageStrip label={t('panel.tab.actions')}>
            <span className="min-w-0 flex-1 truncate text-xs text-ink-faint">{where}</span>
            <StripButton icon={<Plus />} label={t('actions.new')} onClick={create} />
          </PageStrip>
        ) : null}
        {failure ? <PageNotice tone="critical">{failure.message}</PageNotice> : null}
        <PageState query={query} rows={3} tall failed={t('actions.failed')} icon={<Zap size={22} />} empty={actions.length === 0 && {
          title: t('actions.empty.title'), text: t('actions.empty.description'),
          action: <Button size="sm" variant="secondary" icon={<Plus size={16} />} onClick={create}>{t('actions.new')}</Button>,
        }}>
          <ActionList actions={actions} conversationId={conversationId} handlers={handlers} />
        </PageState>
        {dialogs}
      </PanelPage>
    )
  }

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

      {dialogs}
    </div>
    </PanelPage>
  )
}
