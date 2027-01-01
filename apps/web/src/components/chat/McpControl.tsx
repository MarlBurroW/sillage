import { ArrowUpRight, ChevronDown, KeyRound, LoaderCircle, PlugZap } from 'lucide-react'
import { useContext, useRef, type ComponentPropsWithRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BUILTIN_MCP_SERVER_NAME, type AgentKind, type McpServer, type McpServerStatus } from '@sillage/protocol'
import { formatCount } from '../../lib/format'
import { translate, useTranslate } from '../../lib/i18n'
import { useMcpOAuth, usesOAuth } from '../../lib/mcp'
import { useMcpReconnect } from '../../lib/mcp-reconnect'
import { usePhoneLayout } from '../../lib/viewport'
import { MCP_STATE_ICONS, MCP_STATE_LABELS, MCP_STATE_TONES } from '../mcp-server-state'
import { Button, CutText, FieldContext, IconButton, InfoHint, KeyTip, Menu, MenuCheckboxItem, MenuLabel, MenuSeparator, Switch, cx, inputClass } from '../ui'
import { SettingsSurface } from './ComposerSettings'
import { SettingsHeading, SettingsList } from './SettingsPanel'

/**
 * Conversation MCP servers and Claude strict isolation. Together they answer which tools the agent
 * uses; separating them would require two settings to understand actual CLI inventory. Also show
 * CLI-declared servers Sillage cannot configure: hiding them made None appear despite seven
 * available tools, true about controlled settings but false about loaded tools. Offer strictMcp
 * only for Claude and say so. Codex has no equivalent: config.toml and its embedded server remain,
 * so offering the same switch would falsely promise isolation.
 */

export interface McpControlProps {
  /** `field`: the same menu under a field, for a line of settings (`FieldRow`). */
  presentation?: 'menu' | 'panel' | 'field'
  /** The session whose failed servers can be tried again, and its CLI. Absent in a draft. */
  conversationId?: string
  agent?: AgentKind
  /** Sillage registry, the only servers this control can toggle. */
  servers: (McpServer | Pick<McpServer, 'id' | 'name' | 'projectId' | 'enabled'>)[]
  /** A linked machine exposes names and switches, never transports or local sign-in actions. */
  remote?: boolean
  /**
   * CLI-reported session inventory. Idle conversations have no process and fall back to configured
   * state for lack of better information.
   */
  inventory: McpServerStatus[]
  selected: string[]
  onSelectedChange: (ids: string[]) => void
  /**
   * Sillage MCP server or null if the instance does not mount it. Null removes rather than disables
   * the row: visible ineffective controls invite troubleshooting, while absence correctly indicates
   * an unavailable feature.
   */
  sillage: boolean | null
  onSillageChange: (enabled: boolean) => void
  /** Null for Codex, which has no configurable isolation. */
  strict: boolean | null
  onStrictChange: (strict: boolean) => void
  /**
   * An added agent accepts servers it may never start, and does not say so: each row states what is
   * known, and none counts as loaded.
   */
  unconfirmed?: boolean
  disabled?: boolean
}

export function McpControl(props: McpControlProps) {
  return props.remote ? <McpControlView {...props} /> : <LocalMcpControl {...props} />
}

function LocalMcpControl(props: McpControlProps) {
  const oauth = useMcpOAuth()
  const retry = useMcpReconnect(props.conversationId, props.agent)
  return <McpControlView {...props} oauth={oauth} retry={retry} />
}

function McpControlView({
  presentation = 'menu',
  servers,
  inventory,
  selected,
  onSelectedChange,
  sillage,
  onSillageChange,
  strict,
  onStrictChange,
  unconfirmed = false,
  disabled = false,
  oauth,
  retry,
}: McpControlProps & { oauth?: ReturnType<typeof useMcpOAuth>; retry?: ReturnType<typeof useMcpReconnect> }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const noField = useRef<HTMLTextAreaElement>(null)
  const CheckboxItem = presentation === 'panel' ? McpSwitch : MenuCheckboxItem
  const Separator = presentation === 'panel' ? McpDivider : MenuSeparator
  const active = new Set(selected)
  const external = inventory.filter((server) => server.external)
  // Project servers apply to every conversation of their project: no checkbox, an inert row that
  // says so, like CLI-declared servers.
  const global = servers.filter((server) => server.projectId === null)
  const ofProject = servers.filter((server) => server.projectId !== null)
  const toolsByName = new Map(inventory.map((server) => [server.name, server.tools.length]))
  const stateOf = (name: string) => {
    const status = unconfirmed ? inventory.find((server) => server.name === name) : undefined
    return status ? <ServerState status={status} /> : null
  }
  // Servers this conversation would receive but cannot until the account signs in.
  const signInNeeded = servers.filter((server) => oauth && server.enabled && 'transport' in server && usesOAuth(server) && !oauth.connected(server.id)
    && (server.projectId !== null || active.has(server.id)))

  const toggle = (id: string, checked: boolean) => {
    // Rebuild in registry order rather than appending: order resolves tool-name collisions and must
    // not depend on click sequence.
    const next = new Set(active)
    if (checked) next.add(id)
    else next.delete(id)
    onSelectedChange(global.filter((server) => next.has(server.id)).map((server) => server.id))
  }

  const items = (
    <>
      {sillage === null ? null : (
        <>
          <CheckboxItem
            checked={sillage}
            onCheckedChange={onSillageChange}
            disabled={disabled || strict === true}
          >
            <span className="flex flex-col">
              <span>{t('composer.mcp.builtin')}</span>
              <span className="text-[0.6875rem] text-ink-faint">
                {t('composer.mcp.builtin.hint')}
              </span>
              {stateOf(BUILTIN_MCP_SERVER_NAME)}
            </span>
          </CheckboxItem>
          <Separator />
        </>
      )}

      {servers.length === 0 ? (
        <p className="px-2.5 py-2 text-xs text-ink-faint">{t('composer.mcp.empty')}</p>
      ) : (
        <>
          {/* Headings are needed only to distinguish sections; a lone section needs no name. */}
          {global.length > 0 && (external.length > 0 || ofProject.length > 0) ? <MenuLabel>{t('composer.mcp.global')}</MenuLabel> : null}
          {global.map((server) => (
            <CheckboxItem
              key={server.id}
              checked={active.has(server.id)}
              onCheckedChange={(checked) => toggle(server.id, checked)}
              disabled={disabled || !server.enabled}
            >
              <span className={cx('flex min-w-0 flex-1 items-baseline gap-x-2', unconfirmed && 'flex-wrap')}>
                <span className="min-w-0 truncate">{server.name}</span>
                <ToolCount count={toolsByName.get(server.name)} />
                {stateOf(server.name)}
              </span>
            </CheckboxItem>
          ))}
          {/* Why these are not simply on, unlike global skills. */}
          {global.length > 0 ? <p className="px-2.5 pb-1 text-[0.6875rem] text-ink-faint">{t('composer.mcp.global.hint')}</p> : null}
        </>
      )}

      {ofProject.length > 0 ? (
        <>
          {global.length > 0 ? <Separator /> : null}
          <MenuLabel>{t('composer.mcp.project')}</MenuLabel>
          {ofProject.map((server) => (
            <div
              key={server.id}
              className={cx('flex items-baseline gap-x-2 rounded-md px-2.5 py-1.5 text-sm', unconfirmed && 'flex-wrap', server.enabled ? 'text-ink' : 'text-ink-faint line-through')}
            >
              <span className="min-w-0 flex-1 truncate">{server.name}</span>
              <ToolCount count={toolsByName.get(server.name)} />
              {stateOf(server.name)}
            </div>
          ))}
          <p className="px-2.5 pb-1 text-[0.6875rem] text-ink-faint">{t('composer.mcp.project.hint')}</p>
        </>
      ) : null}

      {signInNeeded.length > 0 ? (
        <>
          <Separator />
          {signInNeeded.map((server) => (
            // A plain button rather than a menu item: the panel presentation has no menu around it,
            // and the menu may stay open while the provider page loads in another tab.
            <button
              key={server.id}
              type="button"
              disabled={oauth?.waitingFor === server.id}
              onClick={() => oauth?.signIn(server.id)}
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-caution hover:bg-accent-wash focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 roomy:disabled:opacity-45"
            >
              <KeyRound size={14} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {oauth?.waitingFor === server.id ? t('mcp.oauth.waiting') : t('composer.mcp.signIn', { name: server.name })}
              </span>
            </button>
          ))}
          {signInNeeded.map((server) => oauth?.errorFor(server.id)
            ? <p key={`${server.id}-error`} className="px-2.5 pb-1 text-[0.6875rem] text-critical">{oauth?.errorFor(server.id)}</p>
            : null)}
        </>
      ) : null}

      {external.length > 0 ? (
        <>
          <Separator />
          <MenuLabel>{t('composer.mcp.fromCli')}</MenuLabel>
          {external.map((server) => (
            // Use an inert row rather than disabled checkbox, which would imply Sillage could
            // eventually configure a server it never declared.
            <div
              key={server.name}
              className="flex items-baseline gap-2 rounded-md px-2.5 py-1.5 text-sm text-ink-faint"
            >
              <span className="min-w-0 flex-1 truncate">{server.name}</span>
              <ToolCount count={server.tools.length} />
            </div>
          ))}
          <p className="px-2.5 pb-1 text-[0.6875rem] text-ink-faint">
            {t('composer.mcp.fromCli.hint')}
          </p>
        </>
      ) : null}

      {strict === null ? null : (
        <>
          <Separator />
          <CheckboxItem checked={strict} onCheckedChange={onStrictChange} disabled={disabled}>
            <span className="flex flex-col">
              <span>{t('composer.mcp.strict')}</span>
              <span className="text-[0.6875rem] text-ink-faint">{t('composer.mcp.strict.hint')}</span>
            </span>
          </CheckboxItem>
        </>
      )}

      {oauth ? <>
      <Separator />
      <Link
        to="/settings/mcp"
        className="flex min-h-11 items-center rounded-md px-2.5 py-2 text-sm text-ink-soft hover:bg-accent-wash hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        {t('composer.mcp.manage')}
      </Link>
      </> : null}
    </>
  )

  // Icon/count badge rather than named selector: inventory is glanceable and needs less space than
  // per-turn settings.
  const known = { selected, sillage, strict, inventory, unconfirmed }
  const summary = mcpSaid(known)
  const count = mcpCount(known)
  const fieldCount = {
    on: global.filter((server) => active.has(server.id)).length + ofProject.filter((server) => server.enabled).length + (sillage === true && strict !== true ? 1 : 0),
    all: servers.length + (sillage === null ? 0 : 1),
  }

  if (phone) return presentation === 'panel' ? <div>{items}</div> : (
    <Menu align="end" trigger={presentation === 'field' ? <McpField disabled={disabled} {...fieldCount} /> : <McpKey disabled={disabled} summary={summary} count={count} />}>
      {items}
    </Menu>
  )

  /** What the session says of a server: why it failed, else its tools, else its state. */
  const reported = (name: string, on: boolean): { words: string; failed: boolean } | null => {
    const status = inventory.find((server) => server.name === name)
    if (!status) return null
    const failed = on && status.state === 'failed'
    if (failed || unconfirmed) return { words: status.error ?? t(MCP_STATE_LABELS[status.state]), failed }
    const count = status.tools.length
    if (count > 0) return { words: t(count > 1 ? 'composer.mcp.tools.many' : 'composer.mcp.tools.one', { count }), failed }
    // That it was given to the session is what its switch says already.
    return status.state === 'configured' ? null : { words: t(MCP_STATE_LABELS[status.state]), failed }
  }
  /** One server: its name, what is known of it, and what makes it answer when it does not. */
  const row = ({ name, id, on = true, onChange, off = false }: { name: string; id?: string; on?: boolean; onChange?: (on: boolean) => void; off?: boolean }) => {
    const status = reported(name, on)
    const signIn = on && id !== undefined && signInNeeded.some((server) => server.id === id)
    const waiting = retry?.pending(name) || (id !== undefined && oauth?.waitingFor === id)
    const failed = status?.failed === true
    const said = waiting ? t(retry?.pending(name) ? 'panel.mcp.reconnecting' : 'mcp.oauth.waiting')
      : (id !== undefined ? oauth?.errorFor(id) : null) ?? retry?.errorFor(name)
        ?? (!on ? t('composer.mcp.off') : signIn ? t(MCP_STATE_LABELS['needs-auth']) : status?.words ?? null)
    const tone = waiting || !on ? undefined : signIn ? 'caution' : failed || (id !== undefined && oauth?.errorFor(id)) || retry?.errorFor(name) ? 'critical' : undefined
    return (
      <div key={id ?? name} className="set-server">
        <span className="set-name">
          <CutText text={name} className={cx('font-medium', on ? 'text-ink' : 'text-ink-soft')} />
          {said ? <CutText text={said} className={cx('set-hint', tone === 'caution' ? 'text-caution' : tone === 'critical' && 'text-critical')} /> : null}
        </span>
        {waiting ? <LoaderCircle size={14} aria-hidden="true" className="shrink-0 text-ink-faint motion-safe:animate-spin" />
          : signIn ? <Button size="low" variant="secondary" aria-label={t('composer.mcp.signIn', { name })} onClick={() => oauth?.signIn(id!)}>{t('composer.mcp.connect')}</Button>
          : failed && retry?.reconnect ? <Button size="low" variant="secondary" aria-label={t('composer.mcp.reconnect.name', { name })} onClick={() => retry?.reconnect!(name)}>{t('panel.mcp.reconnect')}</Button>
          : null}
        {onChange ? <Switch label={name} checked={on} disabled={off} onCheckedChange={onChange} /> : null}
      </div>
    )
  }
  /** Said once in a list whose servers come from one place. */
  const titled = (title: string, hint: string, rows: ReactNode) => (
    <section>
      <h3 className="set-title">{title}<InfoHint label={title}>{hint}</InfoHint></h3>
      {rows}
    </section>
  )
  const builtin = sillage === true && strict !== true ? reported(BUILTIN_MCP_SERVER_NAME, true) : null
  const rows = (
    <>
      {sillage === null ? null : (
        <div className="set-server">
          <span className="set-name">
            <span className="truncate font-medium text-ink">{t('composer.mcp.builtin')}</span>
            {builtin ? <CutText text={builtin.words} className={cx('set-hint', builtin.failed && 'text-critical')} /> : null}
          </span>
          <InfoHint label={t('composer.mcp.builtin')}>{t('composer.mcp.builtin.hint')}</InfoHint>
          <Switch label={t('composer.mcp.builtin')} checked={sillage && strict !== true} disabled={disabled || strict === true} onCheckedChange={onSillageChange} />
        </div>
      )}
      {servers.length === 0 && external.length === 0 ? <p className="set-none">{t('composer.mcp.empty')}</p> : null}
      {global.length > 0 ? titled(t('composer.mcp.global'), t('composer.mcp.global.hint'),
        global.map((server) => row({ name: server.name, id: server.id, on: active.has(server.id), onChange: (on) => toggle(server.id, on), off: disabled || !server.enabled }))) : null}
      {ofProject.length > 0 ? titled(t('composer.mcp.project'), t('composer.mcp.project.hint'), ofProject.map((server) => row({ name: server.name, id: server.id, on: server.enabled }))) : null}
      {external.length > 0 ? titled(t('composer.mcp.fromCli'), t('composer.mcp.fromCli.hint'), external.map((server) => row({ name: server.name }))) : null}
      {strict === null ? null : (
        <div className="set-server">
          <span className="set-name whitespace-normal! text-ink-soft">{t('composer.mcp.strict')}</span>
          <InfoHint label={t('composer.mcp.strict')}>{t('composer.mcp.strict.hint')}</InfoHint>
          <Switch label={t('composer.mcp.strict')} checked={strict} disabled={disabled} onCheckedChange={onStrictChange} />
        </div>
      )}
    </>
  )
  if (presentation === 'panel') return rows
  return (
    <SettingsSurface label={t('cliDefaults.mcp.label')} inputRef={noField} disabled={disabled} size="list" side={presentation === 'field' ? 'bottom' : 'top'}
      trigger={presentation === 'field' ? <McpField {...fieldCount} /> : <McpKey disabled={disabled} summary={summary} count={count} />}>
      {(close) => (
        <>
          <SettingsHeading title={t('cliDefaults.mcp.label')} onClose={() => close()} action={<span className="set-meta pr-1.5">{count > 0 ? summary : null}</span>} />
          <SettingsList rows=".set-server" tall>{rows}</SettingsList>
          {oauth ? <footer className="set-foot">
            <Link to="/settings/mcp" onClick={() => close()} className="set-opt"><ArrowUpRight size={16} className="set-icon" />{t('composer.mcp.manage')}</Link>
          </footer> : null}
        </>
      )}
    </SettingsSurface>
  )
}

/** The key under the composer: how many the session has, never none, which would look like a failure. */
function McpKey({ summary, count, className, title: _title, ...props }: ComponentPropsWithRef<'button'> & { summary: string; count: number }) {
  const t = useTranslate()
  return (
    <IconButton {...props} size="sm" label={t('composer.mcp.label', { summary })} title={<KeyTip label={t('cliDefaults.mcp.label')} detail={summary} />} data-mcp-key="" className={cx('relative tabular-nums', className)}>
      <PlugZap size={16} aria-hidden="true" />
      {count > 0 ? <span aria-hidden className="composer-count">{count}</span> : null}
    </IconButton>
  )
}

/** How many of the servers one could have are on, drawn as the selects of the lines around it. */
function McpField({ on, all, ...props }: ComponentPropsWithRef<'button'> & { on: number; all: number }) {
  const t = useTranslate()
  const row = useContext(FieldContext)
  const summary = t('composer.mcp.some', { on: formatCount(on), all: formatCount(all) })
  return (
    <button {...props} type="button" id={row?.id} aria-label={t('composer.mcp.label', { summary })}
      className={cx(inputClass, 'flex w-full items-center justify-between gap-2 text-left tabular-nums data-[state=open]:border-accent data-[state=open]:shadow-(--sg-field-ring)')}>
      {summary}
      <ChevronDown size={16} aria-hidden="true" className="text-ink-faint" />
    </button>
  )
}

type Counted = Pick<McpControlProps, 'selected' | 'sillage' | 'strict' | 'inventory' | 'unconfirmed'>

/**
 * Count Sillage before CLI response too: it provides tools, and omitting it would claim None despite
 * project memory on startup. strictMcp overrides activation: only declared servers are allowed,
 * excluding Sillage with the others. An added agent was given what its session lists, but for what
 * failed.
 */
function configuredServers({ selected, sillage, strict, inventory, unconfirmed }: Counted): number {
  if (unconfirmed && inventory.length > 0) return inventory.filter((server) => server.state !== 'failed').length
  return selected.length + (sillage === true && strict !== true ? 1 : 0)
}

/** What the session says it loaded, which an added agent never does. */
function loadedServers({ inventory, unconfirmed }: Counted): number {
  return unconfirmed ? 0 : inventory.length
}

/** The figure beside the control: what the session loaded, or what it will load. */
export function mcpCount(props: Counted): number {
  return loadedServers(props) || configuredServers(props)
}

/** The same in words, beside a name that says what is counted. */
export function mcpSaid(props: Counted): string {
  return mcpSummary(configuredServers(props), loadedServers(props))
}

/** Menu choices as ordinary controls within the panel. */
function McpSwitch({ checked, onCheckedChange, disabled, children }: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm text-ink-soft hover:bg-accent-wash focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45"
    >
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
      <span aria-hidden className={cx('flex h-5 w-8 shrink-0 items-center rounded-full p-0.5', checked ? 'justify-end bg-accent' : 'bg-line-strong')}>
        <span className="size-4 rounded-full bg-surface" />
      </span>
    </button>
  )
}

function McpDivider() { return <div className="my-2 h-px bg-line" /> }

/** The reason of a failure rather than the word, as in the side panel. */
function ServerState({ status: { state, error } }: { status: McpServerStatus }) {
  const t = useTranslate()
  return (
    // Under the name, and no wider than a phone: a menu grows with its longest line.
    <span className={cx('w-full text-[0.6875rem]', MCP_STATE_TONES[state])}>
      <span className="flex max-w-[min(22rem,75vw)] items-center gap-1">
        <span aria-hidden className="shrink-0">{MCP_STATE_ICONS[state]}</span>
        <span className="min-w-0 wrap-anywhere">{error ?? t(MCP_STATE_LABELS[state])}</span>
      </span>
    </span>
  )
}

/** Absent until CLI response: zero tools would look like failure. */
function ToolCount({ count }: { count: number | undefined }) {
  const t = useTranslate()
  if (count === undefined || count === 0) return null

  return (
    <span className="shrink-0 text-[0.6875rem] tabular-nums text-ink-faint">
      {t(count > 1 ? 'composer.mcp.tools.many' : 'composer.mcp.tools.one', { count })}
    </span>
  )
}

/**
 * Composer summary for the collapsed trigger. Once available count actual session inventory,
 * including CLI servers undeclared in Sillage, rather than configuration. Idle conversations lack
 * inventory and fall back to configured counts. Compute during render rather than module
 * initialization so labels follow language changes.
 */
function mcpSummary(configured: number, loaded: number): string {
  if (loaded > 0) {
    return translate(loaded > 1 ? 'composer.mcp.loaded.many' : 'composer.mcp.loaded.one', {
      count: loaded,
    })
  }
  if (configured === 0) return translate('composer.mcp.none')
  return translate(configured > 1 ? 'composer.mcp.count.many' : 'composer.mcp.count.one', {
    count: configured,
  })
}
