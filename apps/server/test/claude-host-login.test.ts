import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { ClaudeLoginStatusDto } from '@sillage/protocol'
import { ClaudeLoginService } from '../src/claude-accounts/login.js'
import type { ClaudeAccountStore } from '../src/claude-accounts/store.js'
import { authFailureCode } from '../src/agents/claude/stream-translate.js'

const fakeCli = fileURLToPath(new URL('./fixtures/claude-auth-login.mjs', import.meta.url))

async function until(read: () => ClaudeLoginStatusDto | undefined, done: (status: ClaudeLoginStatusDto) => boolean) {
  const started = Date.now()
  for (;;) {
    const status = read()
    if (status && done(status)) return status
    if (Date.now() - started > 10_000) throw new Error(`stuck at ${JSON.stringify(status)}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

test('the host sign-in runs auth login on the real configuration, restarts after a refused code and ends without an account', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-host-login-'))
  const log = join(dir, 'runs.jsonl')
  process.env.FAKE_CLAUDE_LOG = log
  t.after(() => { delete process.env.FAKE_CLAUDE_LOG; rmSync(dir, { recursive: true, force: true }) })
  // The host login never creates an account: any call to the store is a bug.
  const service = new ClaudeLoginService({} as ClaudeAccountStore, async () => fakeCli)
  t.after(() => service.closeAll())
  let signedIn = 0
  service.onHostSignedIn(async () => { signedIn += 1 })

  const started = await service.startHost('admin')
  assert.equal(started.kind, 'host')
  assert.equal(started.state, 'waiting_code')
  const firstUrl = started.authUrl
  assert.match(firstUrl ?? '', /^https:\/\/claude\.ai\/oauth\/authorize\?flow\d+$/)
  const status = () => service.status('admin', started.loginId)
  assert.equal(service.status('member', started.loginId), undefined)

  // `auth login` exits on a wrong code: a new CLI brings a new link.
  service.submitCode('admin', started.loginId, 'bad-code')
  const refused = await until(status, (s) => s.state === 'failed' && s.authUrl !== null)
  assert.equal(refused.errorCode, 'refused')
  assert.match(refused.error ?? '', /wasn't accepted/)
  assert.notEqual(refused.authUrl, firstUrl)

  service.submitCode('admin', started.loginId, 'good-code\n')
  const done = await until(status, (s) => s.state === 'done')
  assert.equal(done.account, null)
  assert.equal(done.errorCode, null)
  assert.equal(signedIn, 1)

  const runs = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { argv: string[]; configDir: string | null; browser: string | null })
  assert.equal(runs.length, 2)
  for (const run of runs) {
    assert.deepEqual(run.argv, ['auth', 'login', '--claudeai'])
    // The point is to replace the machine's own sign-in: no disposable directory.
    assert.equal(run.configDir, null)
    assert.equal(run.browser, 'true')
  }
})

test('a new host sign-in replaces a pending one', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-host-login-'))
  process.env.FAKE_CLAUDE_LOG = join(dir, 'runs.jsonl')
  t.after(() => { delete process.env.FAKE_CLAUDE_LOG; rmSync(dir, { recursive: true, force: true }) })
  const service = new ClaudeLoginService({} as ClaudeAccountStore, async () => fakeCli)
  t.after(() => service.closeAll())
  const first = await service.startHost('admin')
  const second = await service.startHost('other-admin')
  assert.equal(service.status('admin', first.loginId)?.errorCode, 'cancelled')
  assert.equal(service.status('other-admin', second.loginId)?.state, 'waiting_code')
})

test('a refused sign-in gets its own code, host or account', () => {
  assert.equal(authFailureCode('authentication_failed', '', true), 'claude_host_auth_failed')
  assert.equal(authFailureCode(null, 'Failed to authenticate: OAuth session expired and could not be refreshed', true), 'claude_host_auth_failed')
  assert.equal(authFailureCode(null, 'Not logged in · Please run /login', true), 'claude_host_auth_failed')
  assert.equal(authFailureCode(null, 'Failed to authenticate. API Error: 401', false), 'claude_account_auth_failed')
  assert.equal(authFailureCode('rate_limit', 'You have hit your limit', true), undefined)
  assert.equal(authFailureCode(null, 'The turn stopped: error_max_turns.', true), undefined)
  // 2.1.336: an ended organization sign-in is a start-up refusal whose fix is a new sign-in.
  assert.equal(authFailureCode(null, 'Your organization sign-in has ended.', true, 'org_signin_ended'), 'claude_host_auth_failed')
  assert.equal(authFailureCode(null, 'Your organization sign-in has ended.', false, 'org_signin_ended'), 'claude_account_auth_failed')
})
