import { Monitor, MonitorCheck, Network } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui'
import type { Palette } from './use-palette'

export function MachineSearch({ palette: { machines, input, machineMenu, blocks, setActiveKey } }: { palette: Palette }) {
  const t = useTranslate()
  const { links, searched, search } = machines
  if (!links.length) return null
  const send = (ids: string[]) => {
    search(ids)
    input.current?.focus()
  }
  return <Menu scrollable trigger={
    <IconButton ref={machineMenu} label={t('machines.searchMessages')} className="shrink-0" onKeyDown={event => {
      if (event.key !== 'Tab') return
      event.preventDefault()
      event.stopPropagation()
      input.current?.focus()
      setActiveKey(blocks.at(event.shiftKey ? -1 : 0)?.rows[0]?.key ?? null)
    }}>
      {searched ? <MonitorCheck size={16} className="text-accent" /> : <Monitor size={16} />}
    </IconButton>
  }>
    <MenuLabel>{t('machines.searchMessages')}</MenuLabel>
    {links.map(link =>
      <MenuItem key={link.id} icon={<Monitor size={16} />} onSelect={() => send([link.id])} opensField>
        <span className="max-w-56 truncate"><bdi>{link.name}</bdi>{link.project ? ' · ' + link.project : ''}</span>
      </MenuItem>)}
    {links.length > 1 ? <>
      <MenuSeparator />
      <MenuItem icon={<Network size={16} />} onSelect={() => send(links.map(link => link.id))} opensField>
        {t('machines.searchAll')}
      </MenuItem>
    </> : null}
  </Menu>
}

export function MachineSearchStatus({ machines }: Pick<Palette, 'machines'>) {
  const t = useTranslate()
  if (machines.pending) return null
  const text = machines.failed.length ? t('machines.searchFailed', { names: machines.failed.join(', ') })
    : machines.searched && !machines.hits.length ? t('machines.searchEmpty') : null
  return text ? <p role="status" className="px-3 py-2 text-sm text-ink-soft">{text}</p> : null
}
