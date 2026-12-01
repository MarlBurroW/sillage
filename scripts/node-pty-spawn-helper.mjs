// node-pty publishes the spawn-helper of its macOS prebuilds without the execute bit:
// in development every terminal (and `claude setup-token`) would fail with
// "posix_spawnp failed". Releases fix it in .github/actions/runtime-archive;
// this postinstall does the same after every `pnpm install`.
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

if (process.platform === 'darwin') {
  let root
  try {
    root = dirname(createRequire(join(process.cwd(), 'apps/server/package.json')).resolve('node-pty/package.json'))
  } catch {
    process.exit(0)
  }
  const prebuilds = join(root, 'prebuilds')
  if (existsSync(prebuilds)) {
    for (const target of readdirSync(prebuilds)) {
      const helper = join(prebuilds, target, 'spawn-helper')
      if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o111)
    }
  }
}
