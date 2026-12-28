import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute } from 'node:path'
import { desktopFileAction, type DesktopFileRequest } from '@sillage/protocol/desktop-files'
import { FILE_CHANNELS } from './ipc'
import { text } from './texts'

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 32768 && !value.includes('\0')
}

/** Resolve through the signed-in window's workspace, including attached folders and outputs.
 * The renderer cannot substitute a URL or supply an unchecked file for shell.openPath. */
async function target(win: BrowserWindow, request: DesktopFileRequest): Promise<string> {
  if (!validPath(request.path)) throw new Error('invalid path')
  if (request.action === 'folder') {
    if (!isAbsolute(request.path)) throw new Error('invalid directory')
    return realpath(request.path)
  }
  if (typeof request.base !== 'string' || !/^\/api\/(conversations|projects|personal-workspaces|project-folders|explorer-folders)\/[\w-]+$/.test(request.base)) throw new Error('invalid scope')
  const url = new URL(request.base + '/files/native-target', win.webContents.getURL())
  url.searchParams.set('path', request.path)
  const response = await win.webContents.session.fetch(url.href, { credentials: 'include', redirect: 'error' })
  if (!response.ok) throw new Error('missing target')
  const { path } = await response.json() as { path: unknown }
  if (!validPath(path) || !isAbsolute(path)) throw new Error('invalid target')
  return realpath(path)
}

async function perform(win: BrowserWindow, request: DesktopFileRequest): Promise<boolean> {
  const path = await target(win, request)
  const info = await stat(path)
  if (request.action === 'open') {
    if (!info.isFile() || desktopFileAction(request.path) !== 'open' || desktopFileAction(path) !== 'open') return false
    // A symlink called archive.zip must not silently open an installer under a different association.
    if (extname(path).toLowerCase() !== extname(request.path).toLowerCase()) return false
    if (process.platform !== 'win32' && (info.mode & 0o111)) return false
    return !(await shell.openPath(path))
  }
  if (request.action !== 'folder' && request.action !== 'reveal') return false
  if (info.isDirectory()) {
    // Finder treats application bundles as programs even though stat sees a directory.
    if (process.platform === 'darwin' && /\.(app|workflow|bundle|plugin|prefpane|action|scptd)$/i.test(path)) {
      shell.showItemInFolder(path)
      return true
    }
    return !(await shell.openPath(path))
  }
  if (request.action !== 'reveal' || !info.isFile()) return false
  if (process.platform === 'linux') return !(await shell.openPath(dirname(path)))
  shell.showItemInFolder(path)
  return true
}

export function setupNativeFiles(isAppUrl: (url: string) => boolean): void {
  function windowFor(event: IpcMainInvokeEvent) {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || event.senderFrame !== event.sender.mainFrame || !isAppUrl(event.senderFrame.url)) throw new Error('refused')
    return win
  }
  ipcMain.handle(FILE_CHANNELS.choose, async (event, initial: unknown) => {
    const win = windowFor(event)
    const defaultPath = validPath(initial) && isAbsolute(initial) ? initial : undefined
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
      ...(defaultPath ? { defaultPath } : {}),
    })
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  ipcMain.handle(FILE_CHANNELS.perform, async (event, request: DesktopFileRequest) => {
    const win = windowFor(event)
    const ok = await perform(win, request).catch(() => false)
    if (!ok && request?.action !== 'open' && !win.isDestroyed()) {
      await dialog.showMessageBox(win, { type: 'error', message: text('fileUnavailable') })
    }
    return ok
  })
}
