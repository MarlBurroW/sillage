import assert from 'node:assert/strict'
import { test } from 'node:test'
import { desktopFileAction } from '@sillage/protocol/desktop-files'

test('system opening requires a supported suffix on the final path component', () => {
  assert.equal(desktopFileAction('D:\\projets\\Luma.streamDeckPlugin'), 'open')
  assert.equal(desktopFileAction('/Users/alice/My Project/pack.ZIP'), 'open')
  for (const name of ['setup.exe', 'archive.zip.lnk', 'tool.desktop', 'installer.msi', 'run.appimage']) {
    assert.equal(desktopFileAction(name), 'reveal')
  }
  for (const name of ['unknown', '.zip', 'folder.zip/src', 'folder.zip\\index.ts', 'song.mp3', 'manual.pdf', 'a.sh', 'a.cmd', 'a.ps1']) {
    assert.equal(desktopFileAction(name), null)
  }
})
