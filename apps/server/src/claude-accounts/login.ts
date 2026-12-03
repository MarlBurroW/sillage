import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, type IPty } from 'node-pty'
import { launchOf } from '../agents/launch.js'
import { claudeSecretKind, type ClaudeLoginErrorCode, type ClaudeLoginStatusDto } from '@sillage/protocol'
import { agentProcessEnv } from '../agents/process-env.js'
import type { ClaudeAccountStore } from './store.js'
import { detach } from '../detach.js'

/** Guided Claude subscription login through `claude setup-token` in a pseudo-terminal. No nonterminal subscription flow exists: setup-token opens browsers or prints authorization URLs, waits for pasted codes, then prints tokens. Probed on 2.1.296 under `script`: URLs use OSC 8 links followed by 'Paste code here if prompted'; wrong codes yield 'OAuth error: Invalid code … Press Enter to retry'; configuration directories remain untouched. Sillage mirrors this dialogue. Use disposable configuration directories to avoid reading or writing host authentication; tokens exist only in memory until encrypted into accounts created at that point. One login is enough: the same token feeds sessions and the usage gauge (see `ClaudeUsageReader.readForToken`). A second `claude auth login` once supplied the gauge, at the cost of a second page and code.

The host mode renews the machine's own sign-in instead, which conversations without an account use: `claude auth login --claudeai` against the real configuration, since that is what it must replace. Probed on 2.1.334 in a disposable directory: same URL, prompt and OSC 8 link as setup-token; a wrong code prints `Couldn't log in: <reason>` and exits 1, unlike setup-token which offers a retry; success prints `Login successful.` and exits 0; neither a wrong code nor a kill touched existing `.credentials.json`. No token is printed and none is read: the CLI stores it itself, and copying OAuth credentials once rotated and broke the host login. */

/** Close waiting CLIs after this timeout when nobody pasted codes. */
const LOGIN_TIMEOUT_MS = 15 * 60 * 1000
/** Time allowed for Anthropic code verification and token output. */
const CODE_TIMEOUT_MS = 3 * 60 * 1000
/** Separate code input from validating Enter so CLIs do not read them as one paste. */
const ENTER_DELAY_MS = 300
/** CLI output retained for explaining failures, with tokens redacted. */
const DIAGNOSTIC_TAIL = 400
/** Two URL shapes. Up to 2.1.329: `https://claude.com/cai/oauth/authorize?…&state=…`, every parameter spelled out. From 2.1.330 (probed on 2.1.330–2.1.333): `https://claude.ai/oauth/authorize?<opaque id>`, with no `state`. Matching only the first left the login waiting for a URL that never came. */
const URL_PATTERN = /https:\/\/(?:[a-z0-9-]+\.)*claude\.(?:ai|com)\/[^\s\x07\x1b"']*oauth\/authorize\?[^\s\x07\x1b"']+/g
/** A long URL is complete once it reaches its final `state`; a short one is a single opaque id. */
const COMPLETE_URL = /[?&]state=[A-Za-z0-9_-]+$|\?[A-Za-z0-9_-]+$/
const TOKEN_PREFIX = 'sk-ant-oat01-'
const TOKEN_CHARS = /[A-Za-z0-9_-]/
/** Setup tokens are roughly a hundred characters; shorter values are truncated. */
const TOKEN_MIN_LENGTH = 60
/** Patterns stop where CLIs resume control: 'Press Enter to retry', 'Retrying…'. */
const ERROR_PATTERN = /OAuth\s*error:\s*(.*?)(?=[\s\x00]*(?:Press\s*Enter|Retrying|$))/i
/** Opener the CLI runs instead of a browser. setup-token opens one itself with a localhost-callback URL besides printing the manual one: on Desktop that tab appeared on the user's machine, asked for nothing, and consumed the flow, so the code from Sillage's own link was then refused (October 2026). `true` does nothing and exits 0; Windows has no such command, and an automatic completion there is still caught (see `consume`). */
const NO_BROWSER: Record<string, string> = process.platform === 'win32' ? {} : { BROWSER: 'true' }
/** `auth login` exits on a refused code; each refusal starts a fresh CLI with a new link, up to this many. */
const HOST_RESTARTS = 5
/** `auth login`'s reason for refusing, printed on stderr before it exits 1. */
const HOST_REFUSAL = /Couldn't log in:\s*([^\n\x00]*)/

type Mode = Login['status']['kind']

interface Login {
  ownerId: string
  /** Account label to create; unused by host logins. */
  label: string
  pty: IPty
  /** Disposable directory of an account login; null for the host, whose real configuration is the target. */
  configDir: string | null
  /** Accumulated terminal-cleaned output for reading prompts and tokens. */
  output: string
  /** Same output raw, retaining full URLs inside link targets. */
  raw: string
  status: ClaudeLoginStatusDto
  timer: NodeJS.Timeout
  /** Current code-verification timeout, when present. */
  checking: { since: number; timer: NodeJS.Timeout } | null
  /** Set by `finish`: subsequent CLI exits are expected. */
  closing: boolean
  /** Host logins: CLIs started again after a refused code. */
  restarts: number
}

/** Authorization URLs read from raw output rather than cleaned text. OSC 8 targets hold complete URLs while visible text wraps at terminal width. Cleaning first discarded targets and left incomplete `%3`, reencoded as `%253`, producing invalid OAuth requests (observed 2026-10-13). Keep only complete occurrences (see `COMPLETE_URL`). */
export function authUrlFrom(raw: string): string | null {
  const complete = [...raw.matchAll(URL_PATTERN)].map((match) => match[0]).filter((url) => COMPLETE_URL.test(url))
  // Keep the latest: codes from other flows cause CLIs to reopen authorization
  // with new URLs that must be displayed.
  return complete[complete.length - 1] ?? null
}

/** What distinguishes flows: the `state` of long URLs, the whole URL for short ones, whose opaque id changes with each flow. */
function flowOf(url: string | null): string | null {
  return url ? (/[?&]state=([A-Za-z0-9_-]+)/.exec(url)?.[1] ?? url) : null
}

/** Replaces terminal control (colors, cursor movements, OSC 8 links) with markers and removes carriage returns. Markers rather than deletion preserve boundaries between colored tokens and subsequent text when colors reset. */
const MARK = '\x00'
export function plain(chunk: string): string {
  return chunk
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, MARK)
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, MARK)
    .replace(/\x1b[()][A-Za-z0-9]/g, MARK)
    .replace(/[\x0e\x0f\x07\r]/g, '')
}

/** Reassembles printed tokens across line wraps. Ink wraps hundred-character tokens within boxes; follow prefixes across spaces/newlines until other characters, including color-reset markers. Longest wins because redraws repeat tokens, sometimes truncated. */
export function tokenFrom(output: string): string | null {
  let best: string | null = null
  for (let at = output.indexOf(TOKEN_PREFIX); at !== -1; at = output.indexOf(TOKEN_PREFIX, at + 1)) {
    let token = TOKEN_PREFIX
    for (let i = at + TOKEN_PREFIX.length; i < output.length; i += 1) {
      const char = output[i]!
      if (TOKEN_CHARS.test(char)) token += char
      else if (char === ' ' || char === '\n' || char === '\t') continue
      else break
    }
    if (token.length >= TOKEN_MIN_LENGTH && (best === null || token.length > best.length)) best = token
  }
  return best
}

/** English fallbacks for logs and screens without the code's translation. */
const FAILURES: Record<ClaudeLoginErrorCode, string> = {
  refused: 'Code refused.',
  otherFlow: 'This code came from another authorization page.',
  cliExited: 'The CLI stopped without finishing.',
  checkTimeout: 'The CLI did not finish within three minutes.',
  noUrl: 'The CLI printed no authorization URL.',
  timeout: 'Nobody pasted the code in time: sign-in abandoned.',
  cancelled: 'Sign-in cancelled.',
  shutdown: 'Server stopped.',
}

/** Readable token-free output tail shown when CLIs fail to finish. */
function diagnostic(output: string): string {
  return output
    .replace(/sk-ant-oat01-[A-Za-z0-9_-]*/g, 'sk-ant-oat01-…')
    // Remove markers and remaining control bytes so errors are readable and serializable.
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(-DIAGNOSTIC_TAIL)
}

export class ClaudeLoginService {
  private readonly logins = new Map<string, Login>()
  private readonly hostSignedIn: Array<() => Promise<void>> = []

  constructor(
    private readonly store: ClaudeAccountStore,
    private readonly binary: () => Promise<string>,
  ) {}

  /** Runs once a host login succeeded, before screens see `done`: status refresh, runner release. */
  onHostSignedIn(listener: () => Promise<void>): void {
    this.hostSignedIn.push(listener)
  }

  status(ownerId: string, loginId: string): ClaudeLoginStatusDto | undefined {
    const login = this.logins.get(loginId)
    return login && login.ownerId === ownerId ? login.status : undefined
  }

  /** Starts an additional-account login: CLIs and waits for URLs or earlier failures. */
  start(ownerId: string, label: string): Promise<ClaudeLoginStatusDto> {
    return this.begin(ownerId, label, 'account')
  }

  /** Renews the host CLI sign-in. The caller checks the admin right. One at a time: two CLIs writing the same credentials would race, so a new start replaces a pending one, whoever opened it. */
  async startHost(ownerId: string): Promise<ClaudeLoginStatusDto> {
    for (const [loginId, login] of this.logins) {
      if (login.status.kind === 'host' && !login.closing) await this.finish(loginId, 'cancelled')
    }
    return this.begin(ownerId, '', 'host')
  }

  private async begin(ownerId: string, label: string, kind: Mode): Promise<ClaudeLoginStatusDto> {
    const loginId = randomUUID()
    const { pty, configDir } = await this.spawnCli(kind)
    const login: Login = {
      ownerId,
      label,
      pty,
      configDir,
      output: '',
      raw: '',
      status: { loginId, kind, state: 'starting', authUrl: null, errorCode: null, error: null, account: null },
      timer: setTimeout(() => this.finish(loginId, 'timeout'), LOGIN_TIMEOUT_MS),
      checking: null,
      closing: false,
      restarts: 0,
    }
    this.logins.set(loginId, login)
    this.attach(loginId, pty)

    // URLs arrive within a second; longer means CLIs failed to start or
    // printed something else; output is the only clue.
    await this.until(loginId, (current) => current.status.state !== 'starting', 20_000).catch(() => {
      detach(this.finish(loginId, 'noUrl', diagnostic(login.output) || null), 'Claude sign-in completion')
    })
    return login.status
  }

  /** Writes codes to CLIs; read subsequent progress through `status`. Tokens normally arrive in seconds but exchanges may stall, and three-minute HTTP waits would be cut off. Failures retain output tails, the only clue to expected input. */
  submitCode(ownerId: string, loginId: string, code: string): ClaudeLoginStatusDto | undefined {
    const login = this.logins.get(loginId)
    if (!login || login.ownerId !== ownerId) return undefined
    // A finished login has no CLI left to read the code.
    if (login.closing || login.status.state === 'done' || login.status.state === 'checking' || login.status.state === 'starting') {
      return login.status
    }

    // After rejection, CLIs await Enter to reopen prompts (probed): send it before
    // the next code. Strip pasted whitespace and newlines,
    // which the CLI would reject unchanged.
    // A host login restarted after a refusal has a fresh prompt already.
    if (login.status.state === 'failed' && login.status.kind === 'account') login.pty.write('\r')
    login.status = { ...login.status, state: 'checking', errorCode: null, error: null }
    const since = login.output.length
    // Write code and Enter separately with a delay: together, CLIs treat long codes
    // as pastes including Enter, leaving nothing validated
    // and screens silent. Probed on 2.1.296: 91 characters plus Enter in one write
    // produced no reaction; two writes submitted successfully. Short codes worked,
    // explaining successful invalid-code trials.
    login.pty.write(code.replace(/\s+/g, ''))
    setTimeout(() => {
      if (login.checking) login.pty.write('\r')
    }, ENTER_DELAY_MS)

    const timer = setTimeout(() => {
      if (!login.checking) return
      login.checking = null
      login.status = { ...login.status, state: 'failed', errorCode: 'checkTimeout', error: diagnostic(login.output.slice(since)) || null }
    }, CODE_TIMEOUT_MS)
    login.checking = { since, timer }
    // Streams may already have completed between writing and waiting.
    this.settle(loginId)
    return login.status
  }

  /** Fresh CLI: inside its own disposable directory for an account, on the machine's configuration for the host. */
  private async spawnCli(kind: Mode): Promise<{ pty: IPty; configDir: string | null }> {
    const configDir = kind === 'account' ? await mkdtemp(join(tmpdir(), 'sillage-claude-login-')) : null
    const launch = launchOf(await this.binary())
    const args = kind === 'account' ? ['setup-token'] : ['auth', 'login', '--claudeai']
    const pty = spawn(launch.command, [...launch.args, ...args], {
      name: 'xterm-256color',
      // Wide terminals keep URLs and tokens on fewer lines; both are reassembled anyway.
      cols: 400,
      rows: 40,
      cwd: configDir ?? homedir(),
      env: agentProcessEnv({ ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}), TERM: 'xterm-256color', ...NO_BROWSER }) as Record<string, string>,
    })
    return { pty, configDir }
  }

  /** Attaches CLI output and exit listeners, ignoring replaced CLI instances. */
  private attach(loginId: string, pty: IPty): void {
    pty.onData((data) => {
      if (this.logins.get(loginId)?.pty === pty) this.consume(loginId, data)
    })
    pty.onExit(({ exitCode }) => {
      const current = this.logins.get(loginId)
      if (!current || current.pty !== pty || current.closing || current.status.state === 'done') return
      this.exited(loginId, exitCode)
    })
  }

  /** CLI exited without finishing: setup-token stays alive after rejected codes, so an exit is the end. A token printed just before exiting still counts. */
  private exited(loginId: string, exitCode: number): void {
    const login = this.logins.get(loginId)
    if (!login) return
    if (login.status.kind === 'host') return this.hostExited(loginId, exitCode)
    if (this.adoptToken(loginId)) return
    if (login.status.errorCode) {
      detach(this.finish(loginId, login.status.errorCode, login.status.error), 'Claude login cleanup')
      return
    }
    detach(this.finish(loginId, 'cliExited', `exit ${exitCode}: ${diagnostic(login.output)}`), 'Claude login cleanup')
  }

  /** `auth login` ends either way: 0 once the sign-in is stored, 1 after a refused code, when a fresh CLI offers a new link (each code belongs to one link). */
  private hostExited(loginId: string, exitCode: number): void {
    const login = this.logins.get(loginId)
    if (!login) return
    const since = login.checking?.since ?? 0
    if (exitCode === 0) {
      detach(this.hostDone(loginId), 'Claude host sign-in completion')
      return
    }
    const refused = HOST_REFUSAL.exec(login.output.slice(since))?.[1]?.trim()
    if (login.checking && refused && login.restarts < HOST_RESTARTS) {
      clearTimeout(login.checking.timer)
      login.checking = null
      login.restarts += 1
      // `starting` with an error: `consume` turns it into `failed` with the new link.
      login.status = { ...login.status, state: 'starting', authUrl: null, errorCode: 'refused', error: refused }
      detach(this.restartHost(loginId), 'Claude host sign-in restart')
      return
    }
    detach(this.finish(
      loginId,
      refused ? 'refused' : 'cliExited',
      refused ?? `exit ${exitCode}: ${diagnostic(login.output.slice(since))}`,
    ), 'Claude login cleanup')
  }

  private async restartHost(loginId: string): Promise<void> {
    const login = this.logins.get(loginId)
    if (!login) return
    try {
      const { pty } = await this.spawnCli('host')
      if (login.closing) {
        pty.kill()
        return
      }
      login.pty = pty
      login.output = ''
      login.raw = ''
      this.attach(loginId, pty)
    } catch (err) {
      await this.finish(loginId, 'cliExited', err instanceof Error ? err.message : String(err))
    }
  }

  /** Listeners first (fresh host status, runners released) so a screen seeing `done` reads the new sign-in. */
  private async hostDone(loginId: string): Promise<void> {
    const login = this.logins.get(loginId)
    if (!login) return
    if (login.checking) {
      clearTimeout(login.checking.timer)
      login.checking = null
    }
    login.closing = true
    for (const listener of this.hostSignedIn) {
      try { await listener() } catch { /* the sign-in itself succeeded */ }
    }
    login.status = { ...login.status, state: 'done', errorCode: null, error: null }
    await this.finish(loginId, null)
  }

  async cancel(ownerId: string, loginId: string): Promise<boolean> {
    const login = this.logins.get(loginId)
    if (!login || login.ownerId !== ownerId) return false
    await this.finish(loginId, 'cancelled')
    this.logins.delete(loginId)
    return true
  }

  /** Closes remaining pending logins on shutdown; none survive. */
  async closeAll(): Promise<void> {
    for (const loginId of [...this.logins.keys()]) await this.finish(loginId, 'shutdown')
  }

  private consume(loginId: string, data: string): void {
    const login = this.logins.get(loginId)
    if (!login) return
    // Clean accumulated output rather than chunks: control sequences split across
    // chunks would otherwise leave fragments in parsed text.
    login.raw += data
    login.output = plain(login.raw)
    const url = authUrlFrom(login.raw)
    if (login.status.state === 'starting' && url) {
      // After restarts, screens retain failures including reasons and new URLs;
      // only submitting another code clears them.
      login.status = { ...login.status, state: login.status.errorCode ? 'failed' : 'waiting_code', authUrl: url }
    }
    if (login.checking) this.settle(loginId)
    // Also outside verification: a flow completed through the browser callback prints
    // its token without any pasted code.
    else this.adoptToken(loginId)
    // Also outside verification: reopened flows change URLs that screens must follow.
    if (url && url !== login.status.authUrl) login.status = { ...login.status, authUrl: url }
  }

  /** During code verification, printed tokens create accounts; rejections restore waiting. Parse only output since submission to avoid previous rejections. */
  private settle(loginId: string): void {
    const login = this.logins.get(loginId)
    if (!login?.checking) return
    if (this.adoptToken(loginId)) return
    const since = login.output.slice(login.checking.since)
    const refused = ERROR_PATTERN.exec(since)?.[1]?.replace(new RegExp(MARK, 'g'), '')
    // Codes from other pages silently reopen flows with new URLs (observed 2026-10-13
    // with codes from previous attempts). Explain and display the new URL:
    // users only need reopen it.
    const reopened = authUrlFrom(login.raw)
    const restarted = reopened !== null && flowOf(reopened) !== flowOf(login.status.authUrl)
    if (!refused && !restarted) return

    clearTimeout(login.checking.timer)
    login.checking = null
    if (restarted && !refused) {
      login.status = {
        ...login.status,
        state: 'failed',
        authUrl: reopened,
        errorCode: 'otherFlow',
        error: 'This code came from another authorization page: the CLI opened a new one. Reopen the link and paste the code it shows.',
      }
    } else {
      login.status = { ...login.status, state: 'failed', errorCode: 'refused', error: (refused ?? '').trim() || null }
    }
  }

  /** Creates the account once the CLI has printed its token, whichever way the flow completed. The whole output is searched: the URL and prompts never contain the token prefix. */
  private adoptToken(loginId: string): boolean {
    const login = this.logins.get(loginId)
    // The host CLI stores its own sign-in; nothing it prints is adopted.
    if (!login || login.status.state === 'done' || login.status.kind === 'host') return false
    const token = tokenFrom(login.output)
    if (!token || claudeSecretKind(token) !== 'oauth') return false
    if (login.checking) {
      clearTimeout(login.checking.timer)
      login.checking = null
    }
    // Labels may become occupied meanwhile; suffixes are better than lost tokens.
    const label = this.store.labelFree(login.ownerId, login.label) ? login.label : `${login.label} ${new Date().toLocaleDateString('fr-FR')}`
    const account = this.store.create(login.ownerId, label, token)
    login.status = { ...login.status, state: 'done', errorCode: null, error: null, account }
    detach(this.finish(loginId, null), 'Claude login cleanup')
    return true
  }

  /** `detail` is the CLI's words when there are some; an English sentence stands in otherwise. */
  private async finish(loginId: string, errorCode: ClaudeLoginErrorCode | null, detail: string | null = null): Promise<void> {
    const login = this.logins.get(loginId)
    if (!login) return
    login.closing = true
    clearTimeout(login.timer)
    if (login.checking) {
      clearTimeout(login.checking.timer)
      login.checking = null
    }
    if (errorCode !== null && login.status.state !== 'done') {
      login.status = { ...login.status, state: 'failed', errorCode, error: detail ?? FAILURES[errorCode] }
    }
    // Delete directories only once CLIs exit: they still write during shutdown,
    // and premature deletion recreated partial directories.
    const exited = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000)
      login.pty.onExit(() => {
        clearTimeout(timer)
        resolve()
      })
    })
    try {
      login.pty.kill()
    } catch {
      // Already dead, the desired outcome.
    }
    await exited
    if (login.configDir) await rm(login.configDir, { recursive: true, force: true })
    // Retain state long enough for screens to reread, then discard it.
    setTimeout(() => this.logins.delete(loginId), 5 * 60 * 1000).unref()
  }

  private until(loginId: string, done: (login: Login) => boolean, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const started = Date.now()
      const tick = () => {
        const login = this.logins.get(loginId)
        if (!login) return reject(new Error('Sign-in vanished.'))
        if (done(login)) return resolve()
        if (Date.now() - started > timeoutMs) return reject(new Error('Timed out.'))
        setTimeout(tick, 100)
      }
      tick()
    })
  }
}
