import { Bell, Clock, Columns3, Cpu, Ellipsis, Folder, Info, Palette, PencilLine, Radio, Search, Settings, Trash2, Zap } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '../lib/i18n'
import { Button, EmptyState, ListGroup, ListRow, Menu, MenuItem, RoundButton, Screen, ScreenButton, ScreenHeader, ScrollArea, Switch, TabStrip, Tile, TileGrid } from './ui'
import * as Sheet from './ui/Sheet'

/** The parts of the phone's screens on one page, in the form the design catalog takes there. */
export function PhoneKit() {
  const t = useTranslate()
  const [filter, setFilter] = useState('running')
  const [column, setColumn] = useState('todo')
  const [on, setOn] = useState(true)
  const [open, setOpen] = useState(false)
  const tiles = (
    <TileGrid>
      <Tile icon={<Search />} label={t('shell.search')} onClick={() => {}} />
      <Tile icon={<Zap />} label={t('toolbar.tool.actions')} count={2} onClick={() => {}} />
      <Tile icon={<Info />} label={t('shell.conversation.details')} onClick={() => {}} />
      <Tile icon={<Columns3 />} label={t('shell.projects.heading')} active onClick={() => {}} />
    </TileGrid>
  )
  const rows = (
    <ListGroup>
      <ListRow icon={<PencilLine className="text-caution" />} title={<span className="font-mono type-14">feat/offline-cache</span>} value={t('git.changes.title')} chevron onClick={() => setOpen(true)} />
      <ListRow icon={<Cpu />} title={t('composer.setting.model')} value="Opus 5.6" chevron onClick={() => setOpen(true)} />
      <ListRow icon={<Radio />} title={t('radio.title')} trailing={<Switch checked={on} onCheckedChange={setOn} label={t('radio.title')} />} />
      <ListRow icon={<Palette />} title={t('settings.section.appearance')} detail={t('design.surfaces.title')} value={t('theme.dark')} to="/settings/apparence" />
      <ListRow icon={<Settings />} title={t('settings.title')} to="/settings" />
      <ListRow icon={<Trash2 />} title={t('actions.delete')} critical onClick={() => {}} />
    </ListGroup>
  )
  return (
    <Screen data-phone-kit>
      <ScreenHeader large title={t('design.title')} actions={<>
        <ScreenButton label={t('shell.search')}><Search /></ScreenButton>
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis /></ScreenButton>}>
          <MenuItem onSelect={() => setOpen(true)}>{t('composer.insert.session')}</MenuItem>
        </Menu>
      </>} />
      <ScrollArea memory="design">
        <TabStrip look="chips" label={t('wall.views.label')} className="px-4" value={filter} onChange={setFilter} items={[
          { value: 'running', label: t('wall.preset.running'), count: 3 },
          { value: 'awaiting', label: t('board.column.todo'), count: 1 },
          { value: 'closed', label: t('board.closed'), count: 12 },
          { value: 'details', label: t('shell.conversation.details') },
          { value: 'history', label: t('panel.tab.history') },
        ]} />
        <div className="list-heading">{t('shell.overview.heading')}</div>
        <button type="button" className="list-line w-full" data-current>
          <Folder size={24} strokeWidth={1.6} />
          <span className="list-line-text">
            <span className="list-line-title">{t('design.sample.sentence')}</span>
            <span className="list-line-detail"><PencilLine size={13} className="text-caution" /><span className="truncate">feat/offline-cache · #2</span></span>
          </span>
          <span className="list-line-end">12:31</span>
        </button>
        <button type="button" className="list-line w-full" data-unread>
          <Clock size={24} strokeWidth={1.6} />
          <span className="list-line-text">
            <span className="list-line-title">{t('design.sample.sentence')}</span>
            <span className="list-line-detail"><span className="truncate">{t('design.card.description')}</span></span>
          </span>
          <span className="list-line-end">12:31<i className="list-line-dot" /></span>
        </button>
        <TabStrip look="segments" label={t('board.column.todo')} className="mx-3 my-3" value={column} onChange={setColumn} items={[
          { value: 'todo', label: t('board.column.todo'), count: 4 },
          { value: 'running', label: t('wall.preset.running'), count: 3 },
          { value: 'done', label: t('storage.done'), count: 11 },
        ]} />
        <div className="flex flex-col gap-3 px-4">{tiles}{rows}</div>
        <div className="pill-surface mx-2.5 mt-4 flex h-12 items-center px-4 type-16 text-ink-faint">{t('composer.placeholder.write')}</div>
        <EmptyState icon={<Bell />} title={t('design.empty.title')} description={t('design.empty.description')} action={<Button variant="secondary">{t('design.empty.reset')}</Button>} />
      </ScrollArea>
      <RoundButton label={t('draft.title')} onClick={() => setOpen(true)} />
      <Sheet.Root open={open} onOpenChange={setOpen}>
        <Sheet.Content>
          <Sheet.Header title={t('composer.insert.session')} action={<Sheet.Action>{t('design.empty.reset')}</Sheet.Action>} />
          <Sheet.Body className="flex flex-col gap-3">{tiles}{rows}</Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
    </Screen>
  )
}
