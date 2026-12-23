/**
 * Ship the Visual C++ runtime DLLs our native modules need.
 *
 * argon2's prebuilt binary links VCRUNTIME140.dll, which a clean Windows does not have:
 * the server then fails to load before its first line. Most PCs got the DLL from another
 * program, and so did CI runners, which is why a launch there never showed it.
 *
 * Node loads a `.node` file with its own folder searched first, not node.exe's: a DLL only
 * counts when it sits beside the module that asks for it.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const RUNTIME_DLL = /\b(?:vcruntime|msvcp|concrt|vcomp)140[a-z0-9_]*\.dll/gi

/** Runtime DLL names a binary mentions, lower case. Import tables store them as plain ASCII. */
export function runtimeDllsOf(file) {
  const names = readFileSync(file).toString('latin1').match(RUNTIME_DLL) ?? []
  return [...new Set(names.map((name) => name.toLowerCase()))]
}

/** Copy the DLLs beside each module under `modules` needing them; returns the copied paths. */
export function shipRuntimeDlls(modules, redist) {
  const copied = []
  const queue = readdirSync(modules, { recursive: true })
    .filter((entry) => /\.(?:node|dll|exe)$/i.test(entry))
    .map((entry) => join(modules, entry))
  // Copied DLLs join the queue: msvcp140.dll itself needs vcruntime140.dll.
  for (const file of queue) {
    for (const name of runtimeDllsOf(file)) {
      const target = join(dirname(file), name)
      if (name === basename(file).toLowerCase() || existsSync(target)) continue
      const source = join(redist(), name)
      if (!existsSync(source)) throw new Error(`${name}, needed by ${file}, is missing from ${redist()}`)
      copyFileSync(source, target)
      copied.push(target)
      queue.push(target)
    }
  }
  return copied
}

/** Folder of the DLLs Microsoft lets applications redistribute, from the installed Visual Studio. */
export function visualStudioRedist(arch = process.arch) {
  const vswhere = join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio\\Installer\\vswhere.exe',
  )
  const found = execFileSync(
    vswhere,
    ['-latest', '-products', '*', '-find', `VC\\Redist\\MSVC\\**\\${arch}\\Microsoft.VC*.CRT\\vcruntime140.dll`],
    { encoding: 'utf8' },
  )
    .split(/\r?\n/)
    // `onecore` builds target other Windows editions.
    .filter((line) => line && !/\\onecore\\/i.test(line))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const latest = found.at(-1)
  if (!latest) throw new Error(`no Visual C++ redistributable for ${arch} in the installed Visual Studio`)
  return dirname(latest)
}
