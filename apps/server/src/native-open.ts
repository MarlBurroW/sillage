import { execFile, spawn } from 'node:child_process'
import type { IncomingHttpHeaders } from 'node:http'
import { isNativeOpenHost, type NativeAppDto } from '@sillage/protocol'
import { resolveBinary } from './agents/cli-binary.js'

/**
 * Opening workspace files in the desktop applications of the machine running Sillage.
 *
 * Only meaningful when the browser sits on that same machine: on a server reached from elsewhere
 * the application would open on a screen nobody looks at, and any account could launch programs
 * on the host. `isLocalRequest` is therefore checked on every call rather than read from the
 * instance profile, since a development checkout (profile `server`) is often used locally too.
 */

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false
  const plain = address.startsWith('::ffff:') ? address.slice(7) : address
  return plain === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(plain)
}

/**
 * True when the request comes from a browser on this machine. Reads the socket address rather
 * than `request.ip`: with `trustProxy`, the latter comes from `X-Forwarded-For`, which any client
 * sets. A loopback socket is not enough either, since Tailscale Serve and reverse proxies connect
 * from loopback on behalf of remote browsers: they forward headers or a public `Host`, both refused.
 */
export function isLocalRequest(remoteAddress: string | undefined, headers: IncomingHttpHeaders): boolean {
  if (!isLoopbackAddress(remoteAddress) || !isNativeOpenHost(headers.host ?? '')) return false
  return !Object.keys(headers).some((key) =>
    key === 'forwarded' || key.startsWith('x-forwarded-') || key === 'x-real-ip' || key === 'tailscale-user-login')
}

/** A local connection to a headless Linux server still has no desktop to open a document on. */
export function canOpenNative(): boolean {
  if (process.platform === 'darwin' || process.platform === 'win32') return true
  return Boolean((process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && resolveBinary('xdg-open'))
}

/** Whether the platform's file manager can select a file. */
export function canReveal(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'darwin' || platform === 'win32'
}

/**
 * Launch Services query through JavaScript for Automation: macOS has no command listing the
 * applications for a file, and NSWorkspace gives the same list as Finder's "Open With".
 */
const LIST_APPS_SCRIPT = `
ObjC.import('AppKit')
function run(argv) {
  const workspace = $.NSWorkspace.sharedWorkspace
  const files = $.NSFileManager.defaultManager
  const url = $.NSURL.fileURLWithPath(argv[0])
  const fallback = workspace.URLForApplicationToOpenURL(url)
  const list = workspace.URLsForApplicationsToOpenURL(url)
  const apps = []
  for (let i = 0; i < list.count; i++) {
    const path = list.objectAtIndex(i).path.js
    apps.push({ path, name: files.displayNameAtPath(path).js })
  }
  return JSON.stringify({ fallback: fallback.isNil() ? null : fallback.path.js, apps })
}
`

const LIST_TIMEOUT_MS = 5000

/** Parses the script's output; separate so tests need no macOS. */
export function parseAppList(output: string): NativeAppDto[] {
  const parsed = JSON.parse(output) as { fallback: string | null; apps: { path: string; name: string }[] }
  const seen = new Set<string>()
  const apps: NativeAppDto[] = []
  for (const app of parsed.apps) {
    if (seen.has(app.path)) continue
    seen.add(app.path)
    apps.push({ path: app.path, name: app.name.replace(/\.app$/, ''), isDefault: app.path === parsed.fallback })
  }
  // Default first: it is the one most often wanted, as in Finder.
  return apps.sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
}

/** Applications able to open `absolute`. Empty where the platform offers no list. */
export function listApps(absolute: string, platform: NodeJS.Platform = process.platform): Promise<NativeAppDto[]> {
  if (platform !== 'darwin') return Promise.resolve([])
  return new Promise((resolve) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', LIST_APPS_SCRIPT, absolute], { timeout: LIST_TIMEOUT_MS }, (err, stdout) => {
      if (err) return resolve([])
      try {
        resolve(parseAppList(stdout.trim()))
      } catch {
        resolve([])
      }
    })
  })
}

export interface OpenCommand {
  command: string
  args: string[]
}

/**
 * Command opening a file, in a chosen application or the default one, or showing it in the file
 * manager. Null when the platform cannot do what is asked. Arguments go through `spawn` without a
 * shell: a file name cannot inject anything.
 */
export function openCommand(absolute: string, options: { app?: string; reveal?: boolean }, platform: NodeJS.Platform = process.platform): OpenCommand | null {
  if (platform === 'darwin') {
    if (options.reveal) return { command: 'open', args: ['-R', absolute] }
    return { command: 'open', args: options.app ? ['-a', options.app, absolute] : [absolute] }
  }
  if (platform === 'win32') {
    if (options.reveal) return { command: 'explorer.exe', args: [`/select,${absolute}`] }
    if (options.app) return null
    return { command: 'explorer.exe', args: [absolute] }
  }
  if (options.reveal || options.app) return null
  return { command: 'xdg-open', args: [absolute] }
}

/** Catch immediate launcher errors without waiting for a viewer that stays open under xdg-open. */
export function launch({ command, args }: OpenCommand): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      // Explorer can report a non-zero status even after handing the file to the shell.
      if (command === 'explorer.exe') return resolve()
      const timer = setTimeout(resolve, 1000)
      child.once('exit', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new Error('The system could not open the file.'))
      })
    })
  })
}
