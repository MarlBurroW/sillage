import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sandboxSteps } from '../src/lib/sandbox-command'

const code = (...args: Parameters<typeof sandboxSteps>) => sandboxSteps(...args).map((step) => step.code).join('\n')

test('the AppArmor profile names this server\'s browser, and the ones that will replace it', () => {
  const profile = (engine: string) => /^profile sillage-chromium "(.+)" flags/m.exec(code('apparmor', engine))?.[1]
  assert.equal(profile('/home/a b/.local/share/sillage/browser/engines/chromium-1255/chrome-linux64/chrome'), '/home/a b/.local/share/sillage/browser/engines/chromium-*/chrome-linux*/chrome')
  assert.equal(profile('/home/ana/.cache/ms-playwright/chromium-1187/chrome-linux/chrome'), '/home/ana/.cache/ms-playwright/chromium-*/chrome-linux*/chrome')
  assert.equal(profile('/opt/thorium/thorium'), '/opt/thorium/thorium')
})

test('the profile Docker is given is the one this repository publishes', () => {
  const file = /\/main\/(deploy\/\S+\.json)$/m.exec(code('docker', ''))?.[1]
  assert.ok(file)
  const { syscalls, defaultAction } = JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'))
  assert.equal(defaultAction, 'SCMP_ACT_ERRNO')
  assert.ok(syscalls.some((rule: { names: string[]; comment?: string }) => rule.comment?.startsWith('Sillage') && rule.names.includes('clone')))
  // Under the name it is downloaded as.
  assert.ok(code('docker', '').includes(`seccomp=./${file.split('/').at(-1)}`))
})
