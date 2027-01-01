import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import type { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import { Maximize2 } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import '@xterm/xterm/css/xterm.css'
import { prefillComposer, useComposerAvailable } from '../../lib/composer-ref'
import { SYSTEM_FONT, fonts, loadFont } from '../../lib/fonts'
import { translate, useTranslate } from '../../lib/i18n'
import { modPressed, zoomOf } from '../../lib/keys'
import { showPreview } from '../../lib/panel'
import { useOpenPreviewInTab, usePreviews } from '../../lib/previews'
import { shortcutKeys } from '../../lib/shortcuts'
import { TerminalConnection } from '../../lib/terminal-connection'
import { isWebLink, loopbackTarget } from '../../lib/terminal-links'
import { terminalFontSize, zoomTerminal } from '../../lib/terminal-prefs'
import { subscribeTerminalTheme, terminalColors, terminalFontFamily, terminalTheme } from '../../lib/terminal-theme'
import { usePhoneLayout } from '../../lib/viewport'
import { usePhonePanel } from '../phone/PanelPage'
import { Button, IconButton, PageNotice, TextArea, cx } from '../ui'
import { TerminalKeys, controlCode } from './terminal/TerminalKeys'
import { TerminalSearch } from './terminal/TerminalSearch'
import { BackToEnd, HeldSelection } from './terminal/TouchOverlay'
import { attachTerminalTouch, type TerminalTouch, type TouchOverlay } from './terminal/touch'

/**
 * Terminal connected to its PTY through a dedicated socket (`lib/terminal-connection.ts`), which
 * reconnects by itself; every connection starts from a snapshot of the server's own copy of the
 * screen. Copy/paste determines web-shell usability. Ctrl+C must retain SIGINT, the only way to
 * interrupt commands; replacing it with copy would break shells. Copy on selection like PuTTY,
 * with explicit Ctrl+Shift+C; paste using Ctrl+V or right-click. LAN HTTP access lacks
 * navigator.clipboard, so every gesture needs a path independent of it. Fingers have their own
 * layer (`terminal/touch.ts`).
 */

/** The server PTY follows view size, but not every pixel of a resize gesture. */
const RESIZE_DEBOUNCE_MS = 120

/**
 * Output written to xterm and not parsed yet. A browser that cannot keep up (a hidden tab, a slow
 * phone) stops writing past this mark, drops what follows and asks for a snapshot once caught up:
 * the screen skips ahead instead of memory growing.
 */
const CLIENT_LAG_BYTES = 4 * 1024 * 1024

/**
 * Write to clipboard even in insecure contexts. Fallback uses an offscreen textarea and
 * execCommand(copy), the only HTTP path, requiring a user gesture. It steals focus briefly, so
 * callers restore terminal focus.
 */
function copyText(text: string) {
  // The API can still refuse (no permission, page not focused): the fallback then has a go.
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).catch(() => copyWithSelection(text))
    return
  }
  copyWithSelection(text)
}

function copyWithSelection(text: string) {
  const scratch = document.createElement('textarea')
  scratch.value = text
  scratch.setAttribute('readonly', '')
  scratch.style.position = 'fixed'
  scratch.style.opacity = '0'
  document.body.append(scratch)
  scratch.select()
  document.execCommand('copy')
  scratch.remove()
}

/** A fenced block for the composer, longer than any backtick run inside so it cannot close early. */
function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}text\n${text.replace(/\s+$/, '')}\n${fence}`
}

type Status = 'connecting' | 'ready' | 'reconnecting' | 'exited' | 'closed'

/** For the bar of a phone and the strip of the panel, which hold what one does to the terminal shown. */
export interface TerminalViewHandle {
  /** Opens the search, or closes it when it is there already. */
  search: () => void
  focus: () => void
  sendSelection: () => void
}

/** What that strip draws of it. */
export interface TerminalViewState {
  searching: boolean
  selection: boolean
}

export function TerminalView({
  projectId,
  terminalId,
  machine,
  /** Changes when the tab becomes visible: hidden xterm cannot measure itself. */
  visible,
  /** Output arrived while this terminal was out of sight. */
  onActivity,
  /** The program rang the bell while this terminal was out of sight. */
  onBell,
  /** The user pressed Enter: the shell may have changed directory. */
  onSubmit,
  /** The process ended, or the snapshot says it had: the tab's state is stale. */
  onEnded,
  searchPlace = null,
  takesKeys = false,
  onKeysTaken,
  onState,
  ref,
}: {
  projectId: string
  terminalId: string
  machine?: { linkId: string; insert?: (text: string) => void; preview?: (port: number, path: string) => void }
  visible: boolean
  onActivity?: () => void
  onBell?: () => void
  onSubmit?: () => void
  onEnded?: () => void
  /** Where the search goes, in the strip above; over the terminal's corner without one. */
  searchPlace?: HTMLElement | null
  /** It was just opened, or chosen: what is typed next is for it. */
  takesKeys?: boolean
  onKeysTaken?: () => void
  onState?: (state: TerminalViewState) => void
  ref?: Ref<TerminalViewHandle>
}) {
  const t = useTranslate()
  const phone = usePhonePanel() !== null
  const host = useRef<HTMLDivElement>(null)
  const pageVisible = usePageVisible()
  /**
   * Current visibility in a ref rather than an effect closure. Initial mount precedes tab selection
   * and captures false; retaining it made resizing silently exit forever and froze initial width.
   */
  const shown = useRef(visible)
  shown.current = visible
  const callbacks = useRef({ onActivity, onBell, onSubmit, onEnded })
  callbacks.current = { onActivity, onBell, onSubmit, onEnded }

  const [status, setStatus] = useState<Status>('connecting')
  const [message, setMessage] = useState<string | null>(null)
  const [hasSelection, setHasSelection] = useState(false)
  const [searching, setSearching] = useState(false)
  const insert = machine ? machine.insert : prefillComposer
  const sendSelection = () => {
    const selection = api.current?.terminal.getSelection()
    if (selection?.trim()) insert?.(fenced(selection))
  }
  useImperativeHandle(ref, () => ({
    search: () => setSearching((open) => phone || !open),
    focus: () => api.current?.terminal.focus(),
    sendSelection,
  }))
  const report = useRef(onState)
  report.current = onState
  useEffect(() => { if (visible) report.current?.({ searching, selection: hasSelection }) }, [visible, searching, hasSelection])
  const [mismatch, setMismatch] = useState(false)
  const [ctrl, setCtrl] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [linkHint, setLinkHint] = useState<{ x: number; y: number; text: string } | null>(null)
  const [overlay, setOverlay] = useState<TouchOverlay>({ held: null, away: false })
  const ctrlArmed = useRef(false)
  ctrlArmed.current = ctrl

  const composerAvailable = useComposerAvailable()
  const composer = machine ? !!machine.insert : composerAvailable
  const { data: previews } = usePreviews(!machine)
  const previewTab = useOpenPreviewInTab()
  const linkId = machine?.linkId
  const previewsUsable = machine ? !!machine.preview : previews !== undefined && previews.mode !== 'unconfigured'
  const links = useRef({ previewsUsable, openTab: previewTab.open, machine })
  links.current = { previewsUsable, openTab: previewTab.open, machine }

  /** What the React tree needs from the imperative terminal, set once it exists. */
  const api = useRef<{
    terminal: Terminal
    connection: TerminalConnection
    search: SearchAddon
    touch: TerminalTouch
    claim: () => void
    loadRenderer: () => void
    dropRenderer: () => void
  } | null>(null)

  useEffect(() => {
    const parent = host.current
    if (!parent) return

    const theme = terminalTheme()
    const terminal = new Terminal({
      fontFamily: terminalFontFamily(),
      fontSize: terminalFontSize.current(),
      // Blinking cursors continuously redraw canvas even when the panel is open but unused.
      cursorBlink: false,
      convertEol: false,
      scrollback: 5000,
      theme,
      // The unicode version and the search decorations are proposed APIs.
      allowProposedApi: true,
      // OSC 8 hyperlinks (`ls --hyperlink`, compilers): same routing as printed addresses.
      linkHandler: {
        activate: (event, uri) => openLink(event, uri),
        hover: (event, uri) => hint(event, uri),
        leave: () => setLinkHint(null),
      },
    })
    const fitAddon = new FitAddon()
    const search = new SearchAddon()
    terminal.loadAddon(fitAddon)
    terminal.loadAddon(search)
    // Same widths as the server's emulator (`screen.ts`) for emoji and CJK.
    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    terminal.loadAddon(
      new WebLinksAddon((event, uri) => openLink(event, uri), {
        hover: (event, uri) => hint(event, uri),
        leave: () => setLinkHint(null),
      }),
    )
    terminal.open(parent)

    /**
     * Queries a program sends (device attributes, cursor position, mode state, colours) are answered
     * once, by the server, which sees each exactly once whatever the number of viewers, even with
     * none, and with the pty's true size. Every viewer answering as well gave programs two or three
     * answers, the extras reaching the shell as typed text (`^[[?1;2c`). This view stays quiet when
     * the server says it answers; an older server leaves the answers to it, as before. Colour sets
     * (OSC 10 with a colour, not `?`) still apply here.
     */
    let serverAnswers = false
    const quiet = () => serverAnswers
    const queryHandlers = [
      terminal.parser.registerCsiHandler({ final: 'c' }, quiet), // DA1
      terminal.parser.registerCsiHandler({ prefix: '>', final: 'c' }, quiet), // DA2
      terminal.parser.registerCsiHandler({ final: 'n' }, quiet), // DSR, cursor position
      terminal.parser.registerCsiHandler({ prefix: '?', final: 'n' }, quiet), // DEC DSR
      terminal.parser.registerCsiHandler({ intermediates: '$', final: 'p' }, quiet), // DECRQM
      terminal.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, quiet), // DECRQM, DEC modes
      terminal.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, quiet), // DECRQSS
      ...[4, 10, 11, 12].map((code) => terminal.parser.registerOscHandler(code, (data) => serverAnswers && data.includes('?'))),
    ]

    /** Loopback addresses open in the Preview tab (they name the server's machine); Ctrl or Cmd opens a browser tab instead. */
    function openLink(event: MouseEvent, uri: string) {
      if (!isWebLink(uri)) return
      setLinkHint(null)
      const target = loopbackTarget(uri)
      // A server printed by a distant shell can never name this computer's loopback.
      if (target && links.current.machine) {
        links.current.machine.preview?.(target.port, target.path)
        return
      }
      const elsewhere = event.ctrlKey || event.metaKey
      if (target && links.current.previewsUsable) {
        if (elsewhere) links.current.openTab(target.port, target.path)
        else showPreview(target.port, target.path)
        return
      }
      window.open(uri, '_blank', 'noopener,noreferrer')
    }

    function hint(event: MouseEvent, uri: string) {
      if (!isWebLink(uri)) return
      const box = parent!.getBoundingClientRect()
      const target = loopbackTarget(uri)
      if (target && links.current.machine && !links.current.machine.preview) return
      const text = target && links.current.previewsUsable
        ? translate('terminal.link.preview', { port: target.port })
        : translate('terminal.link.open')
      setLinkHint({ x: event.clientX - box.left, y: event.clientY - box.top, text })
    }

    // Size: a pty has one size for every viewer. The one a person uses claims it (on attach,
    // focus, typing, becoming visible); the others show the same grid until they claim it back.
    // The server echoes every resize to every viewer: a claim that lost a race learns it there.
    let owner = false
    let claimed: { cols: number; rows: number } | null = null
    const proposed = () => {
      const dims = fitAddon.proposeDimensions()
      return dims && dims.cols > 0 && dims.rows > 0 && Number.isFinite(dims.cols) ? dims : null
    }
    const updateMismatch = () => {
      const dims = proposed()
      setMismatch(!owner && dims !== null && (dims.cols !== terminal.cols || dims.rows !== terminal.rows))
    }
    const claim = () => {
      if (!shown.current) return
      const dims = proposed()
      if (!dims) return
      owner = true
      claimed = { cols: dims.cols, rows: dims.rows }
      setMismatch(false)
      if (dims.cols !== terminal.cols || dims.rows !== terminal.rows) terminal.resize(dims.cols, dims.rows)
      connection.resize(dims.cols, dims.rows)
    }

    /** The replay holds the queries of programs that ran before (Claude Code asks for the background colour and the device attributes). xterm answers them again while parsing it, and those answers would reach the shell as typed text: `^[]11;rgb:…^[[?1;2c` at the prompt. Snapshots carry no queries; screens saved by earlier versions still do, so answers stay dropped while a snapshot is parsed. */
    let replaying = false
    let pending = 0
    let dropping = false
    /** Bumped by each snapshot: callbacks of writes queued before it no longer count. */
    let generation = 0
    let attached = false
    let resyncTimer: number | null = null

    const connection = new TerminalConnection(projectId, terminalId, {
      onSnapshot: (replay, cols, rows, exited, answers) => {
        serverAnswers = answers
        dropping = false
        pending = 0
        replaying = true
        if (resyncTimer !== null) window.clearTimeout(resyncTimer)
        resyncTimer = null
        const current = ++generation
        // The first snapshot of this view is an attach: a visible view takes the size. Later
        // ones (a resync, a relaunch) keep whoever had it, or a passive viewer would take the
        // size from the person typing elsewhere.
        const first = !attached
        attached = true
        // xterm parses writes later, in order: a reset or a resize applied now would come before
        // output still queued, which would then be drawn over the snapshot. Everything goes
        // through the queue.
        terminal.write('', () => {
          if (current !== generation) return
          terminal.reset()
          terminal.resize(cols, rows)
        })
        terminal.write(replay, () => {
          if (current !== generation) return
          replaying = false
          if (owner || (first && shown.current)) claim()
          else updateMismatch()
        })
        setStatus(exited ? 'exited' : 'ready')
        setMessage(null)
        if (exited) callbacks.current.onEnded?.()
      },
      onOutput: (data) => {
        if (dropping) return
        if (pending > CLIENT_LAG_BYTES) {
          // Behind: stop here, let xterm finish, then redraw from a snapshot.
          dropping = true
          const current = generation
          terminal.write('', () => {
            if (current !== generation) return
            connection.resync()
            // A server older than this page ignores the request: reconnecting brings a snapshot too.
            resyncTimer = window.setTimeout(() => connection.reconnect(), 5000)
          })
          return
        }
        const current = generation
        pending += data.length
        terminal.write(data, () => {
          if (current === generation) pending -= data.length
        })
        if (!shown.current) callbacks.current.onActivity?.()
      },
      onExit: (code) => {
        setStatus('exited')
        setMessage(translate('terminal.shell.exited', { code }))
        callbacks.current.onEnded?.()
      },
      onSize: (cols, rows) => {
        // The echo of this view's own claim changes nothing.
        if (owner && claimed?.cols === cols && claimed.rows === rows) return
        owner = false
        // In order with the output around it, like a snapshot.
        const current = generation
        terminal.write('', () => {
          if (current !== generation) return
          terminal.resize(cols, rows)
          updateMismatch()
        })
      },
      onState: (state, reason) => {
        if (state === 'reconnecting') {
          setStatus('reconnecting')
          setMessage(translate('terminal.view.reconnecting'))
        } else if (state === 'closed') {
          setStatus('closed')
          setMessage(
            reason === 'unauthorized'
              ? translate('terminal.view.sessionExpired')
              : reason === 'terminal_not_found'
                ? translate('terminal.view.gone')
                : translate('terminal.view.connectionFailed'),
          )
        }
      },
    }, terminalColors(theme), linkId)

    const typed = terminal.onData((data) => {
      if (replaying) return
      let input = data
      // Ctrl from the touch key bar applies to the next typed character.
      if (ctrlArmed.current) {
        input = controlCode(data) ?? data
        setCtrl(false)
      }
      if (!owner) claim()
      connection.input(input)
      if (input.includes('\r')) callbacks.current.onSubmit?.()
    })
    const selected = terminal.onSelectionChange(() => setHasSelection(terminal.hasSelection()))
    const rang = terminal.onBell(() => {
      if (!shown.current) callbacks.current.onBell?.()
    })
    const focused = () => {
      if (!owner) claim()
    }
    terminal.textarea?.addEventListener('focus', focused)

    /** Return false to prevent xterm sending the key to the PTY. */
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true
      const key = event.key.toLowerCase()
      const mod = modPressed(event)

      // Search: Ctrl+Shift+F, or Cmd+F on macOS where it does not reach the shell anyway.
      if ((mod && event.shiftKey && key === 'f') || (event.metaKey && !event.shiftKey && key === 'f')) {
        event.preventDefault()
        setSearching(true)
        return false
      }
      // Text size, instead of zooming the whole page.
      const zoom = mod && !event.altKey ? zoomOf(event) : null
      if (zoom !== null) {
        event.preventDefault()
        zoomTerminal(zoom)
        return false
      }
      if (!event.ctrlKey) return true
      if (event.shiftKey && key === 'c') {
        const selection = terminal.getSelection()
        if (selection) {
          copyText(selection)
          terminal.focus()
        }
        return false
      }
      /**
       * Ctrl+V and Ctrl+Shift+V return control to the browser without preventDefault. Native paste
       * reaches xterm's textarea and PTY, working over HTTP without readText. Deliberately
       * sacrifice literal shell Ctrl+V (0x16) for universal paste behavior.
       */
      if (key === 'v') return false
      return true
    })

    /** Copy automatically on selection like PuTTY. */
    const onMouseUp = () => {
      const selection = terminal.getSelection()
      if (selection) {
        copyText(selection)
        terminal.focus()
      }
    }
    parent.addEventListener('mouseup', onMouseUp)

    /**
     * Right-click pastes like Windows terminals or PuTTY. Without navigator.clipboard, retain the
     * browser menu instead of swallowing clicks without action. Android sends the same event for a
     * held finger, which must never type the clipboard into a shell: it selects (`touch.ts`).
     */
    let pointer = 'mouse'
    const onPointerDown = (event: PointerEvent) => { pointer = event.pointerType }
    const onContextMenu = (event: MouseEvent) => {
      if (pointer === 'touch') {
        event.preventDefault()
        return
      }
      if (!navigator.clipboard) return
      event.preventDefault()
      void navigator.clipboard.readText().then((text) => terminal.paste(text))
    }
    parent.addEventListener('pointerdown', onPointerDown, true)
    parent.addEventListener('contextmenu', onContextMenu)

    const touch = attachTerminalTouch(terminal, parent, setOverlay)

    const refit = () => {
      if (owner) claim()
      else updateMismatch()
    }

    /*
     * xterm measures its cell once per family name: re-apply the name after the chosen files are
     * usable, or cells keep the fallback's width. The same name would be ignored, hence the
     * detour through `monospace`. The new cell size changes cols/rows, so the PTY hears it too.
     */
    let disposed = false
    const refreshFont = () => {
      if (fonts.mono.current() === SYSTEM_FONT) return
      void loadFont('mono', fonts.mono.current()).then(() => {
        if (disposed) return
        terminal.options.fontFamily = 'monospace'
        terminal.options.fontFamily = terminalFontFamily()
        refit()
      })
    }
    const unsubscribeFonts = fonts.mono.subscribe(() => {
      // Back to the system font: nothing to wait for.
      if (fonts.mono.current() === SYSTEM_FONT) {
        terminal.options.fontFamily = terminalFontFamily()
        refit()
      } else refreshFont()
    })
    // The cached font may still be loading when the panel opens (the first-render wait is capped).
    refreshFont()
    const unsubscribeSize = terminalFontSize.subscribe(() => {
      terminal.options.fontSize = terminalFontSize.current()
      refit()
    })
    const unsubscribeTheme = subscribeTerminalTheme(() => {
      const next = terminalTheme()
      terminal.options.theme = next
      connection.setColors(terminalColors(next))
    })

    let timer: number | null = null
    const observer = new ResizeObserver(() => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(refit, RESIZE_DEBOUNCE_MS)
    })
    observer.observe(parent)

    /**
     * WebGL renders large output far faster than the DOM, but browsers cap live GL contexts: only
     * the visible terminal holds one. Loaded on demand (its own chunk), dropped on context loss,
     * when the DOM renderer takes over again.
     */
    let webgl: WebglAddon | null = null
    let webglFailed = false
    let webglLoading = false
    const loadRenderer = () => {
      if (webgl || webglFailed || webglLoading) return
      webglLoading = true
      void import('@xterm/addon-webgl')
        .then(({ WebglAddon }) => {
          webglLoading = false
          if (disposed || !shown.current || webgl) return
          try {
            const addon = new WebglAddon()
            addon.onContextLoss(() => {
              addon.dispose()
              if (webgl === addon) webgl = null
            })
            terminal.loadAddon(addon)
            webgl = addon
          } catch {
            webglFailed = true
          }
        })
        .catch(() => {
          webglLoading = false
          webglFailed = true
        })
    }
    const dropRenderer = () => {
      webgl?.dispose()
      webgl = null
    }

    api.current = { terminal, connection, search, touch, claim, loadRenderer, dropRenderer }

    return () => {
      disposed = true
      api.current = null
      unsubscribeFonts()
      unsubscribeSize()
      unsubscribeTheme()
      if (timer !== null) window.clearTimeout(timer)
      observer.disconnect()
      parent.removeEventListener('mouseup', onMouseUp)
      parent.removeEventListener('pointerdown', onPointerDown, true)
      parent.removeEventListener('contextmenu', onContextMenu)
      touch.dispose()
      terminal.textarea?.removeEventListener('focus', focused)
      for (const handler of queryHandlers) handler.dispose()
      typed.dispose()
      selected.dispose()
      rang.dispose()
      if (resyncTimer !== null) window.clearTimeout(resyncTimer)
      connection.dispose()
      dropRenderer()
      terminal.dispose()
    }
    // Deliberately exclude visible from dependencies: otherwise tab switches rebuild terminals and
    // clear shell screens. shown holds current visibility.
  }, [projectId, terminalId, linkId])

  /**
   * Becoming visible finally permits size measurement: hidden containers have zero width and
   * FitAddon returns no dimensions. The visible terminal also takes the size and the GL renderer.
   */
  useEffect(() => {
    const current = api.current
    if (!current) return
    if (visible) {
      current.claim()
      current.loadRenderer()
    } else {
      current.dropRenderer()
      setSearching(false)
    }
  }, [visible])

  // xterm names its field in English. A shell keeps Tab: the name says how the keyboard leaves it.
  useEffect(() => {
    api.current?.terminal.textarea?.setAttribute('aria-label', phone ? t('shortcuts.place.terminal') : t('terminal.view.field', { keys: shortcutKeys('terminalLeave') }))
  }, [t, phone, projectId, terminalId])

  // After the effect above: hidden, or without its size yet, it could not take the focus.
  useEffect(() => {
    if (!visible || !takesKeys) return
    api.current?.terminal.focus()
    onKeysTaken?.()
  }, [visible, takesKeys, onKeysTaken])

  // Whether a person sees this terminal: a bell rung meanwhile becomes a notification only if not.
  useEffect(() => {
    api.current?.connection.setWatching(visible && pageVisible)
  }, [visible, pageVisible])

  const sendKey = (sequence: string) => api.current?.connection.input(sequence)
  const sendArrow = (direction: 'A' | 'B' | 'C' | 'D') => {
    const terminal = api.current?.terminal
    if (!terminal) return
    // Full-screen programs ask for application cursor keys (`ESC O A`), shells for normal ones.
    sendKey(terminal.modes.applicationCursorKeysMode ? `\x1bO${direction}` : `\x1b[${direction}`)
  }
  const copyScreen = () => {
    const terminal = api.current?.terminal
    if (!terminal) return
    if (terminal.hasSelection()) copyText(terminal.getSelection())
    else {
      terminal.selectAll()
      copyText(terminal.getSelection())
      terminal.clearSelection()
    }
  }
  /** Asked for by its button. The browser may refuse to read the clipboard: a field then takes the paste. */
  const pasteClipboard = () => {
    const current = api.current
    current?.touch.dismiss()
    if (!navigator.clipboard?.readText) return setPasting(true)
    navigator.clipboard.readText().then((text) => current?.terminal.paste(text), () => setPasting(true))
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {message && !phone ? <PageNotice tone={status === 'closed' ? 'critical' : 'info'}>{message}</PageNotice> : message ? (
        <p
          className={cx(
            'shrink-0 px-2.5 py-1.5 text-[0.6875rem]',
            status === 'closed'
              ? 'sg-notice sg-notice-critical'
              : 'border-b border-line bg-surface-high text-ink-faint',
          )}
        >
          {message}
        </p>
      ) : null}

      <div className="relative min-h-0 min-w-0 flex-1">
        <div ref={host} className="sg-terminal absolute inset-0 overflow-hidden bg-sunken p-1.5" />
        {searching && api.current && (phone || searchPlace) ? inPlace(phone ? null : searchPlace,
          <TerminalSearch
            search={api.current.search}
            strip={!phone}
            onClose={() => {
              setSearching(false)
              api.current?.terminal.focus()
            }}
          />) : null}
        {linkHint ? (
          <span
            className="pointer-events-none absolute z-10 rounded border border-line bg-surface px-1.5 py-0.5 text-11 text-ink shadow-float"
            style={{ left: linkHint.x + 12, top: linkHint.y + 14 }}
          >
            {linkHint.text}
          </span>
        ) : null}
        {overlay.held && api.current ? (
          <HeldSelection held={overlay.held} touch={api.current.touch} onCopy={copyScreen} onPaste={pasteClipboard}
            onSend={composer ? () => { sendSelection(); api.current?.touch.dismiss() } : undefined} />
        ) : null}
        <div className="pointer-events-none absolute right-3 bottom-2 z-10 flex flex-col items-end gap-2 *:pointer-events-auto">
          {overlay.away && !overlay.held ? <BackToEnd onClick={() => api.current?.touch.toEnd()} /> : null}
          {mismatch && status !== 'closed' ? (
            <IconButton
              label={t('terminal.fit')}
              size="sm"
              className="border border-line bg-surface shadow-sm"
              onClick={() => api.current?.claim()}
            >
              <Maximize2 size={13} />
            </IconButton>
          ) : null}
        </div>
      </div>

      {pasting ? (
        <PastePanel
          onCancel={() => setPasting(false)}
          onPaste={(text) => {
            api.current?.terminal.paste(text)
            setPasting(false)
          }}
        />
      ) : null}

      <TerminalKeys
        ctrl={ctrl}
        onToggleCtrl={() => setCtrl((value) => !value)}
        onKey={sendKey}
        onArrow={sendArrow}
        onPaste={() => setPasting(true)}
        onCopy={copyScreen}
      />

    </div>
  )
}

const inPlace = (place: HTMLElement | null, node: ReactNode) => (place ? createPortal(node, place) : node)

/**
 * Touch paste: a real text field, where the system's own paste gesture works on any device and
 * over plain HTTP, then sent as a paste (bracketed when the program asked for it).
 */
function PastePanel({ onPaste, onCancel }: { onPaste: (text: string) => void; onCancel: () => void }) {
  const t = useTranslate()
  const [text, setText] = useState('')
  if (!usePhoneLayout()) {
    return (
      <form className="terms-paste" onSubmit={(event) => { event.preventDefault(); if (text) onPaste(text) }}>
        <TextArea autoFocus code rows={3} value={text} aria-label={t('terminal.view.paste.action')} placeholder={t('terminal.view.paste.hint')}
          onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel() } }} />
        <div className="flex justify-end gap-2">
          <Button type="button" size="low" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
          <Button type="submit" size="low" variant="secondary" disabled={!text}>{t('terminal.view.paste.send')}</Button>
        </div>
      </form>
    )
  }
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-line bg-surface-high p-2">
      <p className="text-xs text-ink-faint">{t('terminal.view.paste.hint')}</p>
      <textarea
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
        }}
        rows={3}
        className="w-full resize-none rounded-md border border-line bg-surface p-2 font-mono text-xs text-ink outline-none focus:border-accent"
      />
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onCancel} className="rounded-md px-2.5 py-1 text-xs text-ink-faint hover:text-ink">
          {t('common.cancel')}
        </button>
        <button
          type="button"
          disabled={!text}
          onClick={() => onPaste(text)}
          className="rounded-md bg-accent px-2.5 py-1 text-xs text-accent-ink disabled:opacity-45"
        >
          {t('terminal.view.paste.send')}
        </button>
      </div>
    </div>
  )
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}
