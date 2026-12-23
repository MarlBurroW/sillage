import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
// @ts-expect-error plain JavaScript build script
import { shipRuntimeDlls } from '../../../scripts/windows-runtime.mjs'

function tree() {
  const root = mkdtempSync(join(tmpdir(), 'sillage-windows-runtime-'))
  const redist = join(root, 'redist')
  const argon = join(root, 'node_modules/@node-rs/argon2-win32-x64-msvc')
  const pty = join(root, 'node_modules/node-pty')
  for (const dir of [redist, argon, pty]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(pty, 'pty.node'), 'MZ\0KERNEL32.dll\0')
  return { root, redist, argon, pty, modules: join(root, 'node_modules') }
}

test('a native module gets the Visual C++ DLLs it needs, and theirs, beside it', () => {
  const { root, redist, argon, pty, modules } = tree()
  try {
    writeFileSync(join(argon, 'argon2.node'), 'MZ\0KERNEL32.dll\0MSVCP140.dll\0')
    writeFileSync(join(redist, 'msvcp140.dll'), 'msvcp140.dll\0VCRUNTIME140.dll\0')
    writeFileSync(join(redist, 'vcruntime140.dll'), 'VCRUNTIME140.dll\0')
    const copied = shipRuntimeDlls(modules, () => redist)
    assert.deepEqual(copied, [join(argon, 'msvcp140.dll'), join(argon, 'vcruntime140.dll')])
    assert.equal(readFileSync(join(argon, 'vcruntime140.dll'), 'utf8'), 'VCRUNTIME140.dll\0')
    assert.equal(existsSync(join(pty, 'vcruntime140.dll')), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('packaging stops when a needed DLL cannot be shipped', () => {
  const { root, redist, argon, modules } = tree()
  try {
    writeFileSync(join(argon, 'argon2.node'), 'MZ\0VCRUNTIME140.dll\0')
    assert.throws(() => shipRuntimeDlls(modules, () => redist), /vcruntime140\.dll, needed by/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
