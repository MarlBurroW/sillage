import type { SessionView } from '@sillage/protocol'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { viewName } from '../../lib/session-views'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { shortcutKeys } from '../../lib/shortcuts'
import { Button, Caps, ConfirmDialog, Field } from '../ui'
import * as Sheet from '../ui/Sheet'
import { NewViewDialog } from './NewViewDialog'
import { WallCardSettings } from './WallCardSettings'
import { WallIndicatorSettings } from './WallIndicatorSettings'
import type { Wall } from './use-wall'

/** What the wall asks or sets in a window of its own. */
export type WallWindowKind = 'create' | 'rename' | 'delete' | 'help' | 'cards' | 'indicators'

/** The windows of the wall itself, one at a time. The sessions in front of it are `WallSession`s. */
export function WallDialogs({ wall, shown, onShow }: { wall: Wall; shown: WallWindowKind | null; onShow: (kind: WallWindowKind | null) => void }) {
  const t = useTranslate()
  const { view, sample } = wall
  const phone = usePhoneLayout()
  const given = (kind: WallWindowKind) => ({ open: shown === kind, onOpenChange: (open: boolean) => onShow(open ? kind : null) })
  return (
    <>
      <WallIndicatorSettings {...given('indicators')} />
      <WallCardSettings {...given('cards')} sample={sample} tree={sample ? wall.trees.get(sample.id) ?? null : null} />

      <NewViewDialog {...given('create')} seed={wall.seedQuery} facts={wall.facts} now={wall.now} projects={wall.projectList}
        onCreate={(name, query) => {
          onShow(null)
          wall.addView(name, query)
        }} />

      <RenameView {...given('rename')} view={view} onRename={wall.renameView} />

      <ConfirmDialog {...given('delete')} open={shown === 'delete' && view !== null} title={t('wall.views.deleteTitle', { name: view ? viewName(view, t) : '' })}
        confirmLabel={t('wall.views.delete')} tone="critical"
        onConfirm={() => {
          onShow(null)
          if (view) wall.deleteView(view.id)
        }}>
        <p>{t('wall.views.deleteHint')}</p>
      </ConfirmDialog>

      {!phone ? <QueryHelp {...given('help')} /> : <ConfirmDialog {...given('help')} title={t('wall.help.title')} confirmLabel={t('common.close')} showCancel={false} size="wide" onConfirm={() => onShow(null)}>
        <p>{t('wall.help.intro')}</p>
        <table className="wall-help">
          <tbody>
            {HELP_ROWS.map(([example, key]) => <tr key={example}><td><code>{example}</code></td><td>{t(key)}</td></tr>)}
          </tbody>
        </table>
        <p className="text-xs text-ink-faint">{t('wall.help.keyboard')}</p>
      </ConfirmDialog>}
    </>
  )
}

/** The language of the queries, then the keys of the wall. */
function QueryHelp({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width="parts" aria-describedby={undefined}>
        <Sheet.Header title={t('wall.help.title')} />
        <Sheet.Body className="flex flex-col gap-4">
          <p className="text-sm text-ink-soft">{t('wall.help.intro')}</p>
          <table className="wall-help">
            <tbody>
              {HELP_ROWS.map(([example, key]) => <tr key={example}><td><code>{example}</code></td><td>{t(key)}</td></tr>)}
            </tbody>
          </table>
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-soft">
            <li className="flex items-center gap-1.5"><Caps keys="/" />{t('wall.help.key.query')}</li>
            <li className="flex items-center gap-1.5"><Caps keys="1" />{t('wall.help.key.to')}<Caps keys="9" />{t('wall.help.key.open')}</li>
            <li className="flex items-center gap-1.5"><Caps keys={shortcutKeys('leaveLayer')} />{t('wall.help.key.close')}</li>
            <li className="flex items-center gap-1.5"><Caps keys={shortcutKeys('nextWaiting')} />{t('wall.help.key.next')}</li>
          </ul>
        </Sheet.Body>
        <Sheet.Footer><Sheet.Close asChild><Button size="sm" data-first="">{t('common.close')}</Button></Sheet.Close></Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function RenameView({ open, onOpenChange, view, onRename }: { open: boolean; onOpenChange: (open: boolean) => void; view: SessionView | null; onRename: (id: string, name: string) => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [name, setName] = useState('')
  // Reset during render when the window opens: an effect would show the previous name for a frame.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open && view) setName(viewName(view, t))
  }
  const rename = () => {
    if (view) onRename(view.id, name.trim())
    onOpenChange(false)
  }
  const shown = open && view !== null
  if (!phone) return (
    <FormDialog open={shown} onOpenChange={onOpenChange} title={t('wall.views.renameTitle')} submitLabel={t('wall.views.rename')} width="question"
      missing={!name.trim() && { text: t('wall.views.needsName'), field: 'view-name' }} onSubmit={rename}>
      <Field name="view-name" label={t('wall.views.name')} value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoFocus />
    </FormDialog>
  )
  return (
    <ConfirmDialog open={shown} onOpenChange={onOpenChange} title={t('wall.views.renameTitle')} confirmLabel={t('wall.views.rename')}
      confirmDisabled={!name.trim()} onConfirm={rename}>
      <Field label={t('wall.views.name')} value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoFocus />
    </ConfirmDialog>
  )
}

const HELP_ROWS = [
  ['is:running', 'wall.help.running'],
  ['is:attention', 'wall.help.attention'],
  ['is:error', 'wall.help.error'],
  ['is:unread', 'wall.help.unread'],
  ['project:sillage,bardak', 'wall.help.project'],
  ['cli:claude', 'wall.help.cli'],
  ['worktree:dirty', 'wall.help.worktree'],
  ['active:30m', 'wall.help.active'],
  ['limit:6', 'wall.help.limit'],
  ['sort:activity', 'wall.help.sort'],
  ['-cli:codex', 'wall.help.negation'],
  ['"page services"', 'wall.help.text'],
] as const
