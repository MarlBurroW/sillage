import { conversationPath, type ServiceAppAction, type ServiceAppDto, type ServiceDto } from '@sillage/protocol'
import { Bot, Play, RotateCw, Square, SquareTerminal, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { formatBytes } from '../../lib/format'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { CopyButton } from '../chat/CopyButton'
import { PortBadge } from '../PortBadge'
import { Button, cx, InfoHint, ListGroup, ListRow } from '../ui'
import { Pressable } from '../ui/Pressable'
import * as Sheet from '../ui/Sheet'

type Entry = { kind: 'app'; app: ServiceAppDto } | { kind: 'process'; process: ServiceDto }

/** A state of systemd, as the page of the larger screens says it. */
export interface AppState { key: MessageKey; dot: string }

/**
 * What runs because of Sillage, on a phone: one line each, with what tells them apart. Its command,
 * folder and journal, and the buttons that act on it, come up when it is tapped.
 */
export function ServicesList({ apps, launchers, commandsOf, helpersOf, loose, detached, duration, appState, busy, onApp, onStop }: {
  apps: ServiceAppDto[]
  launchers: ServiceDto[]
  commandsOf: (launcher: ServiceDto) => ServiceDto[]
  helpersOf: (launcher: ServiceDto) => ServiceDto[]
  /** Commands whose launcher does not show. */
  loose: ServiceDto[]
  detached: ServiceDto[]
  duration: (startedAt: number | null) => string | null
  appState: (state: string) => AppState | undefined
  busy: boolean
  onApp: (id: string, action: ServiceAppAction) => void
  onStop: (id: string) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState<string | null>(null)
  // By its address in the list, which is read again every few seconds: an open sheet follows it, and leaves with it.
  const entries: [string, Entry][] = [
    ...apps.map((app): [string, Entry] => [`app:${app.id}`, { kind: 'app', app }]),
    ...[...launchers.flatMap(commandsOf), ...loose, ...detached].map((process): [string, Entry] => [`process:${process.id}`, { kind: 'process', process }]),
  ]
  const shown = entries.find(([key]) => key === open)?.[1] ?? null
  const process = (entry: ServiceDto) => (
    <Line key={entry.id} onOpen={() => setOpen(`process:${entry.id}`)} icon={<Dot className={entry.kind === 'detached' ? 'bg-ink-faint' : 'bg-positive'} />}
      title={<code className="font-mono text-[0.9em]">{entry.command ?? entry.name}</code>}
      detail={[entry.kind === 'detached' ? entry.projectName : null, duration(entry.startedAt), formatBytes(entry.memoryBytes)]} ports={entry.ports} />
  )
  return (
    <div className="-mx-3">
      <Part title={t('services.apps.title')} hint={t('services.apps.description')} empty={t('services.apps.empty')}>
        {apps.map((app) => {
          const state = appState(app.state)
          return (
            <Line key={app.id} onOpen={() => setOpen(`app:${app.id}`)} icon={<Dot className={state?.dot ?? 'bg-ink-faint'} />} title={appName(app)}
              detail={[state ? t(state.key, { result: app.result }) : app.state, app.projectName, app.memoryBytes === null ? null : formatBytes(app.memoryBytes)]} ports={app.ports} />
          )
        })}
      </Part>
      <Part title={t('services.launchers.title')} hint={t('services.launchers.description')} empty={t('services.launchers.empty')}>
        {launchers.map((launcher) => {
          const agent = launcher.origin === 'agent'
          const helpers = helpersOf(launcher)
          const memory = [launcher, ...helpers].reduce((sum, entry) => sum + entry.memoryBytes, 0)
          const Icon = agent ? Bot : SquareTerminal
          return (
            <li key={launcher.id}>
              <ul>
                <Line to={launcher.conversationId ? conversationPath({ projectId: launcher.projectId, id: launcher.conversationId }) : undefined}
                  icon={<Icon aria-hidden size={24} strokeWidth={1.6} className="text-ink-faint" />}
                  title={launcher.conversationTitle ?? t(agent ? 'services.launcher.agent' : 'services.launcher.terminal')}
                  detail={[launcher.projectName, launcher.name, duration(launcher.startedAt), formatBytes(memory)]} />
                {commandsOf(launcher).map(process)}
              </ul>
            </li>
          )
        })}
        {loose.map(process)}
      </Part>
      {detached.length > 0 ? <Part title={t('services.detached.title')} hint={t('services.detached.description')}>{detached.map(process)}</Part> : null}

      <Sheet.Root open={shown !== null} onOpenChange={(next) => { if (!next) setOpen(null) }}>
        <Sheet.Content data-service-sheet>
          {shown ? <Details entry={shown} duration={duration} appState={appState} busy={busy} onApp={onApp} onStop={onStop} onLeave={() => setOpen(null)} /> : null}
        </Sheet.Content>
      </Sheet.Root>
    </div>
  )
}

const appName = (app: ServiceAppDto) => app.unit.replace(/^sillage-app-/, '').replace(/\.service$/, '')

function Dot({ className }: { className: string }) {
  return <span aria-hidden className="grid size-6 shrink-0 place-items-center"><i className={cx('size-2.5 rounded-full', className)} /></span>
}

function Part({ title, hint, empty, children }: { title: string; hint: string; empty?: string; children: ReactNode[] | ReactNode }) {
  const nothing = Array.isArray(children) && children.flat().length === 0
  return (
    <section aria-label={title}>
      <h2 className="list-heading"><span className="truncate">{title}</span><InfoHint label={title}>{hint}</InfoHint></h2>
      {nothing ? <p className="type-14 px-4 pt-1 pb-3 text-ink-faint">{empty}</p> : <ul>{children}</ul>}
    </section>
  )
}

function Line({ icon, title, detail, ports = [], to, onOpen }: { icon: ReactNode; title: ReactNode; detail: (string | null | undefined)[]; ports?: number[]; to?: string; onOpen?: () => void }) {
  return (
    <li>
      <Pressable to={to} onClick={onOpen} className="list-line w-full">
        {icon}
        <span className="list-line-text">
          <span className="list-line-title">{title}</span>
          <span className="list-line-detail"><span className="truncate">{detail.filter(Boolean).join(' · ')}</span></span>
        </span>
        {ports.length > 0 ? <span className="list-line-end">:{ports[0]}{ports.length > 1 ? <span>+{ports.length - 1}</span> : null}</span> : null}
      </Pressable>
    </li>
  )
}

/** All there is to know about it, and what can be done with it. */
function Details({ entry, duration, appState, busy, onApp, onStop, onLeave }: {
  entry: Entry
  duration: (startedAt: number | null) => string | null
  appState: (state: string) => AppState | undefined
  busy: boolean
  onApp: (id: string, action: ServiceAppAction) => void
  onStop: (id: string) => void
  onLeave: () => void
}) {
  const t = useTranslate()
  const about = entry.kind === 'app' ? entry.app : entry.process
  const logs = entry.kind === 'app' ? `journalctl --user -u ${entry.app.unit}` : null
  const state = entry.kind === 'app' ? appState(entry.app.state) : undefined
  const command = about.command ?? (entry.kind === 'process' ? entry.process.name : null)
  const act = (action: () => void) => { action(); onLeave() }
  const buttons: ReactNode[] = entry.kind === 'app' ? [
    entry.app.canReset ? <Button key="reset" variant="secondary" icon={<X size={15} />} disabled={busy} onClick={() => act(() => onApp(entry.app.id, 'reset'))}>{t('services.app.reset')}</Button> : null,
    entry.app.canStop ? <Button key="stop" variant="danger" icon={<Square size={14} />} disabled={busy} onClick={() => act(() => onApp(entry.app.id, 'stop'))}>{t('services.app.stop')}</Button> : null,
    entry.app.canRestart ? (
      <Button key="restart" variant="secondary" icon={entry.app.state === 'inactive' ? <Play size={15} /> : <RotateCw size={15} />} disabled={busy} onClick={() => act(() => onApp(entry.app.id, 'restart'))}>
        {t(entry.app.state === 'inactive' ? 'services.app.start' : 'services.app.restart')}
      </Button>
    ) : null,
  ] : [entry.process.canStop ? <Button key="stop" variant="danger" icon={<Square size={14} />} disabled={busy} onClick={() => act(() => onStop(entry.process.id))}>{t('services.stop')}</Button> : null]
  const actions = buttons.filter(Boolean)
  return <>
    <Sheet.Header title={entry.kind === 'app' ? appName(entry.app) : entry.process.name}
      detail={[entry.kind === 'app' && state ? t(state.key, { result: entry.app.result }) : null, duration(about.startedAt), about.memoryBytes === null ? null : formatBytes(about.memoryBytes)].filter(Boolean).join(' · ')} />
    <Sheet.Body className="flex flex-col gap-4">
      {entry.kind === 'app' && entry.app.description ? <p className="type-15 text-ink-soft">{entry.app.description}</p> : null}
      {command ? <Written label={t('services.command')} text={command} /> : null}
      {about.cwd ? <Written label={t('services.folder')} text={about.cwd} /> : null}
      {logs ? <Written label={t('services.journal')} text={logs} /> : null}
      <ListGroup>
        {about.projectId ? <ListRow to={`/p/${about.projectId}/sessions`} title={t('services.project')} value={about.projectName ?? undefined} onClick={onLeave} /> : null}
        {about.conversationId ? <ListRow to={conversationPath({ projectId: about.projectId, id: about.conversationId })} title={t('services.session')} value={about.conversationTitle ?? undefined} onClick={onLeave} /> : null}
        {about.ports.length > 0 ? <ListRow title={t('services.ports')} trailing={<span className="flex flex-wrap justify-end gap-1.5">{about.ports.map((port) => <PortBadge key={port} port={port} />)}</span>} /> : null}
        {entry.kind === 'process' ? <ListRow title="PID" value={entry.process.pid} /> : null}
        {entry.kind === 'process' && entry.process.processCount > 1 ? <ListRow title={t('services.processes')} detail={entry.process.processes.map((one) => one.count > 1 ? `${one.name} ×${one.count}` : one.name).join(', ')} value={entry.process.processCount} /> : null}
      </ListGroup>
      {entry.kind === 'app' && entry.app.enabled ? <p className="type-13 px-1 text-ink-faint">{t('services.app.enabledHint', { unit: entry.app.unit })}</p> : null}
      {entry.kind === 'process' && entry.process.kind === 'detached' ? <p className="type-13 px-1 text-ink-faint">{t(entry.process.stopsWithSillage ? 'services.stopsWithSillage' : 'services.shutdownUnknown')}</p> : null}
      {actions.length === 0 ? <p className="type-13 px-1 text-ink-faint">{t(entry.kind === 'app' ? 'services.app.readOnlyHint' : 'services.readOnlyHint')}</p> : null}
    </Sheet.Body>
    {actions.length > 0 ? <Sheet.Footer>{actions}</Sheet.Footer> : null}
  </>
}

/** A command or a path in full, ready to copy. */
function Written({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="type-13 px-1 pb-1 text-ink-faint">{label}</p>
      <div className="flex items-start gap-1 rounded-xl bg-sunken py-1 pl-3">
        <code className="min-w-0 flex-1 py-2 font-mono text-[calc(13*var(--sg-type))] leading-snug [overflow-wrap:anywhere]">{text}</code>
        <CopyButton bare text={text} label={label} />
      </div>
    </div>
  )
}
