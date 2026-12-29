import {
  Bell, BookOpen, Bot, Columns3, Droplet, ExternalLink, Folder, GitBranch, GitPullRequest, KeyRound, Lock, Palette, PanelLeftClose, Pencil, Plug, Plus,
  RefreshCw, Search, Settings, SlidersHorizontal, SquarePen, Trash2, TriangleAlert, Zap,
} from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { resolveToken, useAppearance } from '../lib/appearance'
import { useTranslate } from '../lib/i18n'
import { AgentIcon } from './AgentIcon'
import { AppearanceControls } from './AppearanceControls'
import { FormDialog } from './settings/SettingsKit'
import {
  Badge, Banner, BarBones, BarPiece, Button, CheckBox, ChoiceList, CodeBlock, ConfirmDialog, ContextMenuItem, Count, DataTable, Field, FieldLabel, FieldRow, Figure, FormFoot,
  IconButton, IconLink, InfoHint, Input, ListBones, ListCard, ListCards, ListRow, LoadFailed, Menu, MenuCheckboxItem, MenuChoices, MenuItem, MenuLabel, MenuSeparator, MenuSub, Meter, MoreLine, NoMatch,
  NothingHere, NumberField, Page, PageBar, PageBody, PageContext, PageNotice, PageStrip, PickerButton, PickerDialog, Popover, PopoverHead, RowCause, SaveSay, Segmented, Select, SideDot, SideHead,
  SideHeading, SideLink, SideList, SideRow, SideScroll, StaleLine, StateTile, StripButton, StripSearch, StripSpace, Switch, TableGroup, TableName, Tag, TextArea, cx, type BarKey, type TableSort,
} from './ui'
import { SaidToast, ToastFrame } from './ToastFrame'
import * as Sheet from './ui/Sheet'

const PARTS = ['foundations', 'bars', 'lists', 'forms', 'states', 'layers', 'column'] as const
type Part = (typeof PARTS)[number]

const TREE = 'feat/offline-cache'

/**
 * Every part of a page on larger screens, with its states, on a page made of them: where a change to
 * one is looked at before it reaches the thirty pages that use it. `?part=` opens one of its tabs.
 */
export function DeskKit() {
  const t = useTranslate()
  const [params, setParams] = useSearchParams()
  const part = PARTS.find((one) => one === params.get('part')) ?? 'foundations'
  const [search, setSearch] = useState('')
  return (
    <Page data-desk-kit="">
      <PageBar mark={<Palette size={20} />} title={t('design.title')} hint={t('design.intro')}
        tabs={PARTS.map((value) => ({ value, label: t(`design.part.${value}`) }))} tab={part} onTab={(value) => setParams({ part: value }, { replace: true })} />
      {/* Under 640 px of page the tabs take this line, and the search goes on at the head of the content. */}
      {part === 'bars' ? <PageStrip label={t('design.button.search')}><StripSearch label={t('design.button.search')} value={search} onChange={setSearch} /></PageStrip> : null}
      <PageBody key={part}><Shown part={part} /></PageBody>
    </Page>
  )
}

function Shown({ part }: { part: Part }) {
  if (part === 'foundations') return <Foundations />
  if (part === 'bars') return <Bars />
  if (part === 'lists') return <Lists />
  if (part === 'forms') return <Forms />
  if (part === 'states') return <States />
  return part === 'layers' ? <Layers /> : <Column />
}

const Line = ({ className = 'gap-2', children }: { className?: string; children: ReactNode }) => <div className={cx('flex flex-wrap items-center', className)}>{children}</div>

// Complete class names: Tailwind reads them in the source, and generates nothing for one put together.
const SURFACES = [['canvas', 'bg-canvas', '--sg-canvas'], ['surface', 'bg-surface', '--sg-surface'], ['surface-high', 'bg-surface-high', '--sg-surface-high'], ['sunken', 'bg-sunken', '--sg-sunken']] as const
const INKS = [['ink', 'text-ink'], ['ink-soft', 'text-ink-soft'], ['ink-faint', 'text-ink-faint'], ['accent', 'text-accent'], ['positive', 'text-positive'], ['caution', 'text-caution'], ['critical', 'text-critical']] as const
const TYPES = [['11/16', 'text-11'], ['12/16', 'text-xs'], ['13/20', 'text-13'], ['14/20', 'text-sm'], ['16/24', 'text-base'], ['20/28', 'text-xl']] as const
const TONES = [undefined, 'accent', 'positive', 'caution', 'critical'] as const

function Foundations() {
  const t = useTranslate()
  // Read here so that the colours below are resolved again as the hue moves.
  const appearance = useAppearance()
  return (
    <ListCards>
      <ListCard title={t('design.surfaces.title')} hint={t('design.surfaces.description')} content="padded"><AppearanceControls appearance={appearance} /></ListCard>
      <ListCard title={t('design.section.surfaces')} content="padded">
        <div className="grid grid-cols-4 gap-4">
          {SURFACES.map(([name, className, token]) => (
            <div key={name} className="flex flex-col gap-1">
              <div className={`h-14 rounded-md border border-line ${className}`} />
              <span className="font-mono text-xs text-ink-soft">{name}</span>
              <span className="font-mono text-11 text-ink-faint">{resolveToken(token)}</span>
            </div>
          ))}
        </div>
      </ListCard>
      <ListCard title={t('design.section.textAndStatus')} content="padded">
        <div className="grid grid-cols-2 gap-x-8 gap-y-1">
          {INKS.map(([name, className]) => <p key={name} className={`text-sm ${className}`}>{t('design.sample.sentence')} <span className="font-mono text-xs">{name}</span></p>)}
        </div>
        <div className="flex flex-col gap-2">
          {TYPES.map(([size, className]) => <p key={size} className={className}>{t('design.sample.sentence')} <span className="font-mono text-xs text-ink-faint">{size}</span></p>)}
        </div>
        <Line>{TONES.map((tone) => <Tag key={tone ?? 'neutral'} tone={tone}>{tone ?? 'neutral'}</Tag>)}<Badge icon={<GitBranch size={12} />}>main</Badge><Count>3</Count><Count tone="caution">2</Count></Line>
      </ListCard>
      <ListCard title={t('design.section.buttons')} content="padded">
        <Line>
          <Button size="sm" icon={<Plus size={16} />}>{t('design.button.primary')}</Button>
          <Button size="sm" variant="secondary">{t('design.button.secondary')}</Button>
          <Button size="sm" variant="ghost">{t('design.button.ghost')}</Button>
          <Button size="sm" variant="danger" icon={<Trash2 size={16} />}>{t('design.button.danger')}</Button>
          <IconButton label={t('design.button.search')}><Search size={18} /></IconButton>
        </Line>
        <Line>
          <Button size="sm" busy icon={<Plus size={16} />}>{t('desk.save.saving')}</Button>
          <Button size="sm" busy variant="secondary">{t('desk.save.saving')}</Button>
          <Button size="sm" disabled>{t('design.button.disabled')}</Button>
          <Button size="sm" disabled variant="secondary">{t('design.button.disabled')}</Button>
        </Line>
        <Line>
          <Button size="low">{t('design.button.primary')}</Button>
          <Button size="low" variant="secondary" icon={<RefreshCw size={14} />}>{t('design.button.secondary')}</Button>
          <Button size="low" variant="ghost">{t('design.button.ghost')}</Button>
          <Button size="low" variant="danger">{t('design.button.danger')}</Button>
          <IconButton size="sm" label={t('design.button.search')}><Search size={16} /></IconButton>
          <IconLink size="sm" label={t('settings.title')} to="/settings"><SlidersHorizontal size={16} /></IconLink>
        </Line>
      </ListCard>
    </ListCards>
  )
}

/** A bar and what follows it, at a width of its own: the page around is not theirs to measure, nor to move to. */
const Frame = ({ width, children }: { width?: number; children: ReactNode }) => (
  <PageContext value={null}>
    <div className="overflow-hidden rounded-lg border border-line" style={{ width, maxWidth: '100%' }}>{children}</div>
  </PageContext>
)

function Bars() {
  const t = useTranslate()
  const [tab, setTab] = useState('running')
  const [search, setSearch] = useState('')
  const [view, setView] = useState('all')
  const tabs = [
    { value: 'running', label: t('wall.preset.running'), icon: <Zap size={16} />, count: 3 },
    { value: 'awaiting', label: t('board.column.todo'), icon: <Columns3 size={16} />, count: 1, tone: 'caution' as const },
    { value: 'closed', label: t('board.closed'), icon: <BookOpen size={16} /> },
  ]
  const keys: BarKey[] = [
    { id: 'pulls', icon: <GitPullRequest size={18} />, label: t('pulls.title'), count: 4, tone: 'positive' },
    { id: 'actions', icon: <Zap size={18} />, label: t('toolbar.tool.actions'), tone: 'critical', state: t('common.failed') },
    { id: 'find', icon: <Search size={18} />, label: t('shell.search'), shortcut: 'Ctrl F', pressed: true, pinned: true },
    { id: 'card', icon: <Columns3 size={18} />, label: t('board.options'), pinned: true },
  ]
  const bar = (
    <PageBar within mark={<AgentIcon agent="claude" size={20} />} title={t('design.sample.sentence')} count={12}
      context={<><BarPiece to="/design?part=bars">Nimbus</BarPiece><BarPiece icon={<GitBranch size={12} />} secondary wide>{TREE}</BarPiece><BarPiece tone="caution" secondary>#214</BarPiece></>}
      tabs={tabs} tab={tab} onTab={setTab} keys={keys} more={<MenuItem icon={<Settings size={16} />} onSelect={() => {}}>{t('toolbar.customize')}</MenuItem>}
      primary={{ icon: <Plus size={16} />, label: t('design.button.primary'), onSelect: () => {} }} />
  )
  const strip = (
    <PageStrip label={t('design.button.search')}>
      <StripSearch label={t('design.button.search')} value={search} onChange={setSearch} />
      <Segmented low label={t('shell.projects.filter')} value={view} onChange={setView} options={[{ value: 'all', label: t('shell.projects.filter.all'), count: 8 }, { value: 'others', label: t('shell.projects.filter.others') }]} />
      <StripButton icon={<Folder size={14} />} label={t('shell.projects.heading')} />
      <Menu align="start" trigger={<StripButton icon={<GitBranch size={14} />} label={t('board.options')} value={TREE} opens />}><MenuCheckboxItem checked onCheckedChange={() => {}}>{TREE}</MenuCheckboxItem></Menu>
      <StripSpace />
      <span className="desk-strip-say">{t('desk.save.modified')}</span>
      <IconButton size="sm" label={t('usage.refresh')}><RefreshCw size={16} /></IconButton>
    </PageStrip>
  )
  return (
    <ListCards>
      <Frame>{bar}{strip}</Frame>
      <Frame>
        <PageBar within mark={<Settings size={20} />} context={t('settings.title')} title={t('secrets.section.title')} count={3} hint={t('secrets.banner')} badge={<Tag tone="caution">{t('desk.save.modified')}</Tag>}
          keys={[{ id: 'github', icon: <ExternalLink size={18} />, label: t('pulls.github'), href: 'https://github.com' }]} primary={{ icon: <Plus size={16} />, label: t('design.button.secondary'), variant: 'secondary', state: t('desk.save.modified'), onSelect: () => {} }} />
        <PageBar within mark={<GitPullRequest size={20} />} title={t('pulls.title')} primary={{ icon: <GitBranch size={16} />, label: t('pulls.merge'), reason: t('pulls.merge.draft') }} />
        <PageBar within mark={<Columns3 size={20} />} title={t('benchmark.title')} primary={{ icon: <RefreshCw size={16} />, label: t('benchmark.rerun'), variant: 'secondary', hint: t('benchmark.rerun.hint'), onSelect: () => {} }} />
        <PageBar within mark={<BookOpen size={20} />} title="revue" primary={{ icon: null, label: t('skills.editor.save'), variant: 'secondary', onSelect: () => {} }} />
        <PageNotice action={<Button size="low" variant="secondary">{t('design.empty.reset')}</Button>}>{t('design.message.uncommittedWorktree')}</PageNotice>
        <PageNotice tone="critical" action={<Button size="low" variant="secondary">{t('crash.retry')}</Button>}>{t('design.message.invalidCredentials')}</PageNotice>
      </Frame>
      <Frame width={640}>{bar}{strip}</Frame>
      <Frame width={480}>{bar}{strip}</Frame>
      <Frame><BarBones /></Frame>
    </ListCards>
  )
}

const SERVERS = [
  { name: 'github', command: 'npx -y @modelcontextprotocol/server-github', kind: 'stdio', size: 128, used: 0.42 },
  { name: 'sentry', command: 'https://mcp.sentry.dev/mcp', kind: 'HTTP', size: 32, used: 0.81 },
  { name: 'postgres', command: 'npx -y @modelcontextprotocol/server-postgres', kind: 'stdio', size: 512, used: 0.96 },
]

function Lists() {
  const t = useTranslate()
  const [on, setOn] = useState(true)
  const [sort, setSort] = useState<TableSort<'name' | 'size'>>({ by: 'name', up: true })
  const [view, setView] = useState('all')
  const [search, setSearch] = useState('')
  const rows = useMemo(() => [...SERVERS].sort((a, b) => (sort.up ? 1 : -1) * (sort.by === 'name' ? a.name.localeCompare(b.name) : a.size - b.size)), [sort])
  const keys = <><IconButton size="sm" label={t('actions.edit')}><Pencil size={16} /></IconButton><IconButton size="sm" label={t('actions.delete')}><Trash2 size={16} /></IconButton></>
  const menu = <><ContextMenuItem icon={<Pencil size={16} />} onSelect={() => {}}>{t('actions.edit')}</ContextMenuItem><ContextMenuItem icon={<Trash2 size={16} />} tone="critical" onSelect={() => {}}>{t('actions.delete')}</ContextMenuItem></>
  return (
    <ListCards>
      <ListCard title={t('mcp.section.title')} count={3} hint={t('mcp.section.description')} action={<Button size="low" variant="ghost" icon={<Plus size={14} />}>{t('mcp.section.title')}</Button>}>
        <ListRow icon={<Plug size={16} />} title="github" tag={<Tag>stdio</Tag>} detail={<span className="truncate font-mono">{SERVERS[0]!.command}</span>} trailing={<><Switch checked={on} onCheckedChange={setOn} label="github" />{keys}</>} />
        <ListRow icon={<Plug size={16} />} title="sentry" tag={<Tag>HTTP</Tag>} detail={<span className="truncate font-mono">{SERVERS[1]!.command}</span>} trailing={<><Switch checked onCheckedChange={() => {}} label="sentry" />{keys}</>}
          below={<RowCause tone="critical" action={<Button size="low" variant="secondary">{t('crash.retry')}</Button>} output={{ label: t('common.showAll'), text: 'npm error code E401\nnpm error Unable to authenticate' }}>{t('design.message.invalidCredentials')}</RowCause>} />
        <ListRow icon={<Plug size={16} />} title="postgres" tag={<Tag>stdio</Tag>} off detail={<span className="truncate font-mono">{SERVERS[2]!.command}</span>} trailing={<><Switch checked={false} onCheckedChange={() => {}} label="postgres" />{keys}</>}
          below={<RowCause icon={<Lock size={14} />} command={{ code: 'nimbus mcp login postgres', label: t('mcp.transport.stdio') }}>{t('design.field.hostPathHint')}</RowCause>} />
        <ListRow icon={<ExternalLink size={16} />} title="nimbus.example" detail={t('design.card.description')} href="https://example.com/" />
      </ListCard>
      <ListCard oneStop views={<Segmented low label={t('shell.projects.filter')} value={view} onChange={setView} options={[{ value: 'all', label: t('shell.projects.filter.all'), count: 8 }, { value: 'others', label: t('shell.projects.filter.others') }]} />}
        action={<StripSearch label={t('design.button.search')} value={search} onChange={setSearch} />} foot={<MoreLine>{t('common.showAll')}</MoreLine>}>
        <ListRow icon={<Folder size={16} />} title={t('shell.projects.heading')} value="8" to="/design?part=lists" menu={menu} />
        <ListRow icon={<Folder size={16} />} title={t('design.sample.sentence')} detail={TREE} aria-current="true" onClick={() => {}} trailing={keys} />
        <ListRow icon={<Trash2 size={16} />} title={t('actions.delete')} critical onClick={() => {}} />
        <ListRow lead={<CheckBox checked={on} onChange={() => setOn(!on)} label="revue" />} title="revue" detail={t('design.card.description')} trailing={keys} />
        <NothingHere>{t('shell.projects.empty')}</NothingHere>
      </ListCard>
      <ListCard title={t('resources.title')} content="bare">
        <DataTable label={t('resources.title')} rows={rows} rowKey={(row) => row.name} name="name" sort={sort} onSort={setSort as (sort: TableSort<string>) => void}
          line={(row) => ({ onOpen: () => {}, current: row.name === 'sentry', menu })}
          columns={[
            { id: 'icon', label: t('mcp.transport.label'), silent: true, width: '1rem', cell: () => <Plug size={16} className="text-ink-soft" /> },
            { id: 'name', label: t('secrets.name.label'), width: 'minmax(0, 1fr)', sorts: true, cell: (row) => row.name },
            { id: 'kind', label: t('mcp.transport.label'), width: '6rem', from: 560, cell: (row) => <Tag>{row.kind}</Tag> },
            { id: 'used', label: t('storage.section.title'), width: '7rem', from: 700, cell: (row) => <Meter className="w-full" value={row.used} tone={row.used > 0.9 ? 'critical' : row.used > 0.8 ? 'caution' : undefined} /> },
            { id: 'size', label: t('resources.title'), width: '6rem', align: 'end', figures: true, sorts: true, cell: (row) => <span>{row.size}</span> },
            { id: 'keys', label: t('shell.conversation.actions'), silent: true, keys: 2, align: 'end', cell: () => keys },
          ]} />
      </ListCard>
      <ListCard title={t('mcp.section.title')} content="bare">
        <DataTable label={t('mcp.section.title')} tall head={false} rows={SERVERS} rowKey={(row) => row.name} name="name" line={() => ({ to: '/design?part=lists' })}
          before={(row) => row.kind === 'HTTP' ? <TableGroup label={t('project.visibility.shared')} hint={t('project.visibility.shared.hint')} /> : null} columns={[
          { id: 'name', label: t('secrets.name.label'), width: 'minmax(0, 1fr)', cell: (row) => <TableName name={row.name} detail={row.command} tag={<Tag secondary>{row.kind}</Tag>} /> },
          { id: 'state', label: t('resources.title'), width: '7rem', align: 'end', cell: () => <span className="text-positive">{t('storage.done')}</span> },
        ]} />
      </ListCard>
      <div className="grid grid-cols-3 gap-4">
        <Figure label={t('storage.section.title')} hint={t('storage.section.description')} value="52" unit="Go" detail={t('storage.free', { size: '38 Go' })}><Meter tall value={0.58} label={t('storage.section.title')} /></Figure>
        <Figure label={t('resources.title')} value="81" unit="%" tone="caution" detail="13,1 Go"><Meter tall tone="caution" value={0.81} label={t('resources.title')} /></Figure>
        <Figure label={t('services.title')} value="4" />
      </div>
    </ListCards>
  )
}

function Forms() {
  const t = useTranslate()
  const [text, setText] = useState('')
  const [agent, setAgent] = useState('claude')
  const [level, setLevel] = useState('private')
  const [count, setCount] = useState<number | null>(12)
  const [ticked, setTicked] = useState(true)
  const [saved, setSaved] = useState({ name: 'OPENAI_KEY', busy: false })
  const [name, setName] = useState(saved.name)
  const save = () => {
    setSaved({ ...saved, busy: true })
    setTimeout(() => setSaved({ name, busy: false }), 900)
  }
  const agents = [
    { value: 'claude', label: 'Claude Code', icon: <AgentIcon agent="claude" size={16} />, hint: 'Anthropic' },
    { value: 'codex', label: 'Codex', icon: <AgentIcon agent="codex" size={16} />, hint: 'OpenAI' },
    { value: 'gemini', label: 'Gemini CLI', icon: <Bot size={16} />, disabled: true },
  ]
  return (
    <ListCards>
      <ListCard title={t('settings.section.general')} foot={<FormFoot dirty={name !== saved.name} busy={saved.busy} onSave={save} onReset={() => setName(saved.name)} extra={<Button size="sm" variant="ghost">{t('actions.run')}</Button>} />}>
        <FieldRow label={t('secrets.name.label')} hint={t('secrets.name.hint')} error={name ? null : t('design.field.folderMissing')}><Input value={name} onChange={(event) => setName(event.target.value)} /></FieldRow>
        <FieldRow label={t('composer.setting.model')} detail={t('design.card.description')}><Select value={agent} onChange={setAgent} options={agents} /></FieldRow>
        <FieldRow fit label={t('radio.title')} status={<SaveSay state="saved" />}><Switch checked onCheckedChange={() => {}} label={t('radio.title')} /></FieldRow>
        <FieldRow fit label={t('storage.section.title')}><NumberField unit="Go" min={0} max={100} value={count} onChange={setCount} /></FieldRow>
        <FieldRow wide icon={<KeyRound size={16} />} label={t('secrets.value.label')} hint={t('secrets.value.hint')}><Input kind="code" defaultValue="/home/alex/projects/nimbus" /></FieldRow>
        <ListRow title={t('shell.projects.filter')} trailing={<Segmented low label={t('shell.projects.filter')} value={level} onChange={setLevel} options={[{ value: 'private', label: t('project.visibility.private') }, { value: 'shared', label: t('project.visibility.shared') }]} />} />
      </ListCard>
      <ListCard title={t('design.section.fields')} content="padded">
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('design.field.withIcon')} icon={<Search size={16} />} value={text} onChange={(event) => setText(event.target.value)} placeholder={t('design.field.searchPlaceholder')} />
          <Field label={t('design.field.withHint')} hint={t('design.field.hostPathHint')} defaultValue="/home" />
          <Field label={t('design.field.withError')} error={t('design.field.folderMissing')} defaultValue="/nope" />
          <Field label={t('design.button.disabled')} disabled defaultValue="/home" />
          <Select label="CLI" explain={t('design.field.hostPathHint')} value={agent} onChange={setAgent} options={agents} />
          <Field label={t('secrets.name.label')} explain={t('secrets.name.hint')} defaultValue="NIMBUS_TOKEN" />
          <div><FieldLabel hint={t('secrets.value.hint')} action={<Button size="low" variant="ghost">{t('design.empty.reset')}</Button>}>{t('secrets.value.label')}</FieldLabel><NumberField label={t('secrets.value.label')} unit="min" optional value={null} onChange={() => {}} /></div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <TextArea aria-label={t('design.field.withHint')} rows={3} placeholder={t('design.field.searchPlaceholder')} />
          <TextArea code aria-label={t('design.field.withError')} rows={3} invalid defaultValue={'---\ndescription: nimbus\n---'} />
        </div>
        <Line><Segmented label={t('project.visibility.shared')} value={level} onChange={setLevel} options={[{ value: 'private', label: t('project.visibility.private'), icon: <Lock size={16} /> }, { value: 'shared', label: t('project.visibility.shared') }]} /><Switch checked={false} onCheckedChange={() => {}} label="off" /><Switch checked onCheckedChange={() => {}} label="on" /><Switch checked disabled onCheckedChange={() => {}} label="disabled" /></Line>
        <Line className="gap-6"><CheckBox checked={ticked} onChange={setTicked}>{t('project.visibility.shared')}</CheckBox><CheckBox checked={false} onChange={() => {}}>{t('project.visibility.private')}</CheckBox><CheckBox checked="mixed" onChange={() => {}}>{t('shell.projects.filter.all')}</CheckBox><CheckBox checked disabled onChange={() => {}}>{t('design.button.disabled')}</CheckBox></Line>
        <ChoiceList label={t('project.visibility.shared')} value={level} onChange={setLevel} options={[
          { value: 'private', label: t('project.visibility.private'), hint: t('project.visibility.private.hint'), icon: <Lock size={16} /> },
          { value: 'shared', label: t('project.visibility.shared'), hint: t('project.visibility.shared.hint'), icon: <Folder size={16} /> },
        ]} />
        <ChoiceList across explain={t('review.launch.hint')} label={t('shell.projects.filter')} value={level} onChange={setLevel} options={[
          { value: 'private', label: t('project.visibility.private'), icon: <Lock size={16} /> }, { value: 'shared', label: t('project.visibility.shared'), icon: <Folder size={16} /> },
        ]} />
        <CodeBlock label={t('mcp.transport.stdio')} code="npx -y @modelcontextprotocol/server-github" />
        <CodeBlock label={t('mcp.section.title')} code={'{\n  "mcpServers": { "github": { "command": "npx" } }\n}'} />
      </ListCard>
    </ListCards>
  )
}

const failing = { dataUpdatedAt: Date.now() - 26 * 60_000, refetch: () => new Promise((resolve) => setTimeout(resolve, 1200)) }

function States() {
  const t = useTranslate()
  return (
    <ListCards>
      <div className="grid grid-cols-2 gap-4">
        <Frame><StateTile icon={<KeyRound size={20} />} title={t('secrets.empty.title')} text={t('secrets.empty.description')} action={<Button size="sm" icon={<Plus size={16} />}>{t('secrets.create.title')}</Button>} /></Frame>
        <Frame><LoadFailed icon={<KeyRound size={20} />} title={t('common.loadError')} retry={failing.refetch} /></Frame>
        <Frame><NoMatch text="radar" onClear={() => {}} /></Frame>
        <div className="flex flex-col gap-4"><ListBones rows={2} tall /><ListBones rows={1} /><ListBones rows={2} table="titled" /></div>
      </div>
      <div><StaleLine query={failing} /><ListCard><ListRow icon={<KeyRound size={16} />} title="OPENAI_KEY" detail={t('secrets.usedBy.none')} /></ListCard></div>
      <ListCard><ListRow title={t('secrets.section.title')} /><NothingHere>{t('secrets.empty.title')}</NothingHere></ListCard>
      <div className="flex flex-col gap-4">
        <PageNotice box action={<Button size="low" variant="secondary">{t('design.empty.reset')}</Button>}>{t('design.message.uncommittedWorktree')}</PageNotice>
        <PageNotice box tone="critical">{t('design.message.invalidCredentials')}</PageNotice>
        <PageNotice box tone="info" icon={<Lock size={16} className="text-ink-faint" />}>{t('secrets.adminOnly.title')}</PageNotice>
        <Banner tone="critical">{t('design.message.invalidCredentials')}</Banner>
        <Banner tone="caution">{t('design.message.uncommittedWorktree')}</Banner>
        <Banner tone="info">{t('design.message.runnerResumed')}</Banner>
      </div>
      <div className="grid grid-cols-2 items-start gap-4">
        <ToastFrame id="design" icon={<TriangleAlert size={16} />} tone="critical" title={t('toolbar.tool.actions')} headline={t('design.sample.sentence')} detail="Nimbus">
          <div className="desk-toast-keys"><Button size="low" variant="secondary">{t('actions.edit')}</Button><Button size="low" variant="ghost">{t('toast.later')}</Button></div>
        </ToastFrame>
        <div className="flex"><SaidToast text={t('shortcuts.nothingWaits')} /></div>
      </div>
    </ListCards>
  )
}

function Layers() {
  const t = useTranslate()
  const [open, setOpen] = useState<'form' | 'parts' | 'browse' | 'question' | 'picker' | 'panel' | null>(null)
  const [tab, setTab] = useState('general')
  const [name, setName] = useState('')
  const [size, setSize] = useState('all')
  const close = (next: boolean) => { if (!next) setOpen(null) }
  const windows = [['question', 416], ['form', 480], ['parts', 640], ['browse', 896]] as const
  const fields = <><Field name="name" label={t('secrets.name.label')} value={name} onChange={(event) => setName(event.target.value)} data-first="" /><Field label={t('secrets.value.label')} type="password" /></>
  return (
    <ListCards>
      <ListCard title={t('design.part.layers')} content="padded">
        <Line>{windows.map(([width, px]) => <Button key={width} size="sm" variant="secondary" data-window={width} onClick={() => setOpen(width)}>{px}</Button>)}
          <PickerButton label={t('composer.setting.model')} value="Opus 5.6" onClick={() => setOpen('picker')} />
        </Line>
        <Line>
          <Menu align="start" trigger={<Button size="sm" variant="secondary" data-menu="">{t('toolbar.more')}</Button>}>
            <MenuLabel>{t('shell.projects.heading')}</MenuLabel>
            <MenuItem icon={<Search size={16} />} shortcut="Ctrl K" onSelect={() => {}}>{t('shell.search')}</MenuItem>
            <MenuCheckboxItem checked onCheckedChange={() => {}}>{t('project.visibility.shared')}</MenuCheckboxItem>
            <MenuChoices label={t('storage.section.title')} value={size} onChange={setSize} options={[{ value: 'all', label: t('shell.projects.filter.all') }, { value: 'others', label: t('shell.projects.filter.others'), hint: t('design.card.description') }]} />
            <MenuSub icon={<Columns3 size={16} />} label={t('board.options')}><MenuItem onSelect={() => {}}>{t('board.column.todo')}</MenuItem></MenuSub>
            <MenuItem icon={<Pencil size={16} />} disabled onSelect={() => {}}>{t('actions.edit')}</MenuItem>
            <MenuSeparator />
            <MenuItem icon={<Trash2 size={16} />} tone="critical" onSelect={() => {}}>{t('actions.delete')}</MenuItem>
          </Menu>
          <Popover label={t('shell.projects.heading')} side="bottom" open={open === 'panel'} onOpenChange={(next) => setOpen(next ? 'panel' : null)} trigger={<Button size="sm" variant="secondary" data-panel="">{t('shell.projects.heading')}</Button>} className="w-80">
            <PopoverHead title={t('shell.projects.heading')}><IconButton size="sm" label={t('shell.search')}><Search size={16} /></IconButton></PopoverHead>
            <div className="px-3 pb-3"><StripSearch className="w-full!" label={t('shell.search')} value="" onChange={() => {}} /></div>
          </Popover>
          <span className="inline-flex items-center gap-1 text-sm">{t('design.surfaces.title')}<InfoHint label={t('design.surfaces.title')}>{t('design.surfaces.description')}</InfoHint></span>
        </Line>
      </ListCard>
      <FormDialog open={open === 'form'} onOpenChange={close} title={t('secrets.create.title')} hint={t('secrets.writeOnly')} submitLabel={t('secrets.create.action')} submitDisabled={!name} onSubmit={() => setOpen(null)}>{fields}</FormDialog>
      <ConfirmDialog open={open === 'question'} onOpenChange={close} onConfirm={() => setOpen(null)} tone="critical" title={t('secrets.delete.title', { name: 'OPENAI_KEY' })} confirmLabel={t('secrets.delete.confirm')}>{t('secrets.delete.body')}</ConfirmDialog>
      <Sheet.Root open={open === 'parts' || open === 'browse'} onOpenChange={close}>
        <Sheet.Content width={open === 'browse' ? 'browse' : 'parts'}>
          <Sheet.Header title={t('mcp.section.title')} tabs={[{ value: 'general', label: t('settings.section.general') }, { value: 'secrets', label: t('secrets.section.title'), count: 2 }]} tab={tab} onTab={setTab} />
          <Sheet.Body><Sheet.Panes value={tab} panes={{ general: <div className="flex flex-col gap-4">{fields}</div>, secrets: <NothingHere>{t('secrets.empty.title')}</NothingHere> }} /></Sheet.Body>
          <Sheet.Footer missing={name ? null : { text: t('secrets.name.label'), field: 'name' }}>
            <Sheet.Close asChild><Button size="sm" variant="ghost">{t('common.cancel')}</Button></Sheet.Close>
            <Button size="sm" onClick={() => setOpen(null)}>{t('common.save')}</Button>
          </Sheet.Footer>
        </Sheet.Content>
      </Sheet.Root>
      <PickerDialog open={open === 'picker'} onOpenChange={close} title={t('composer.setting.model')} search={t('design.button.search')} value="opus" onPick={() => {}} groups={[{ title: 'Anthropic', choices: [{ value: 'opus', label: 'Opus 5.6' }, { value: 'sonnet', label: 'Sonnet 5.6' }] }]} />
    </ListCards>
  )
}

function Column() {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const now = Date.now()
  const actions = <><IconButton size="sm" label={t('shell.conversation.details')}><GitBranch size={16} /></IconButton><IconButton size="sm" label={t('shell.conversation.actions')}><Pencil size={16} /></IconButton></>
  const running = <SideDot label={t('wall.preset.running')} color="var(--sg-accent)" />
  return (
    <div className="flex h-[36rem] w-[265px] flex-col border border-line bg-surface">
      <SideHead title="Nimbus"><IconButton size="sm" label={t('draft.title')}><SquarePen size={16} /></IconButton><IconButton size="sm" label={t('shell.column.fold')}><PanelLeftClose size={16} /></IconButton></SideHead>
      <div className="desk-side-search"><StripSearch label={t('settings.search')} value={search} onChange={setSearch} /></div>
      <SideScroll>
        <SideHeading count={4}>{t('shell.projects.heading')}</SideHeading>
        <SideList>
          <SideRow icon={<AgentIcon agent="claude" size={16} />} title={t('design.sample.sentence')} to="/design?part=column" current card={214} state={running} age={now - 120_000} actions={actions} />
          <SideRow icon={<AgentIcon agent="codex" size={16} />} title={t('design.sample.sentence')} onClick={() => {}} unread star={<Zap size={12} className="text-caution" />} tree={<GitBranch size={16} />} age={now - 7_200_000} actions={actions} />
          <SideRow icon={<AgentIcon agent="claude" size={16} />} title={t('board.options')} detail={<span className="truncate">{t('design.card.description')}</span>} onClick={() => {}} state={running} loop={<SideDot label="loop" color="var(--sg-loop)" />} age={now - 86_400_000} actions={actions} />
          <SideRow icon={<AgentIcon agent="grok" size={16} />} title={t('board.closed')} onClick={() => {}} faded age={now - 864_000_000} actions={actions} />
          <SideRow icon={<AgentIcon agent="claude" size={16} />} title={t('design.sample.sentence')} onClick={() => {}} card={12} age={now - 3_600_000} actions={actions}
            lines={<><span className="desk-side-detail">{t('design.card.description')}</span><span className="desk-side-detail">{t('design.surfaces.title')}</span></>} />
          <SideRow icon={<AgentIcon agent="codex" size={16} />} title="" naming={<input defaultValue={t('board.options')} aria-label={t('shell.rename')} className="nav-rename" />} />
        </SideList>
        <SideHeading>{t('settings.title')}</SideHeading>
        <SideList>
          <SideLink to="/design?part=column" icon={<Settings size={16} />} count={3}>{t('settings.section.general')}</SideLink>
          <SideLink to="/settings/apparence" icon={<Palette size={16} />}>{t('settings.section.appearance')}</SideLink>
          <SideLink to="/settings/notifications" icon={<Bell size={16} />} dot={<SideDot label="update" color="var(--sg-accent)" />}>{t('settings.section.notifications')}</SideLink>
          <SideLink to="/settings/fonctionnalites" icon={<Droplet size={16} />}>{t('design.surfaces.title')}</SideLink>
        </SideList>
      </SideScroll>
    </div>
  )
}
