import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

/**
 * Chromium for checks that start the browser themselves to load the extension (Linux, under Xvfb).
 * Sillage's own engine when this machine has one, the build its browser MCP drives, else the
 * repo's Playwright build. Never a pinned revision: both move with Playwright updates, and a
 * folder that went away failed every user-browser check with ENOENT. SILLAGE_CHECK_CHROME wins.
 */
export function checkChrome() {
  if (process.env.SILLAGE_CHECK_CHROME) return process.env.SILLAGE_CHECK_CHROME
  const engines = join(homedir(), '.local/share/sillage/browser/engines')
  const revisions = existsSync(engines)
    ? readdirSync(engines)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.slice('chromium-'.length)) - Number(a.slice('chromium-'.length)))
    : []
  for (const revision of revisions) {
    const binary = join(engines, revision, 'chrome-linux64/chrome')
    if (existsSync(binary)) return binary
  }
  return chromium.executablePath()
}
