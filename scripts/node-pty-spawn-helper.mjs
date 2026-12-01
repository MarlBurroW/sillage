// node-pty publie le spawn-helper de ses prebuilds macOS sans bit d'exécution :
// en dev, chaque terminal (et `claude setup-token`) échouerait sur
// « posix_spawnp failed ». La release le corrige dans .github/actions/runtime-archive ;
// ce postinstall fait de même après chaque `pnpm install`.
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
