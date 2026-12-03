#!/usr/bin/env node
// `claude auth login --claudeai` as probed on 2.1.334: a link, a prompt, then
// `Login successful.` (exit 0) or `Couldn't log in: …` (exit 1). Records how it was launched.
import { appendFileSync } from 'node:fs'

appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({
  argv: process.argv.slice(2),
  configDir: process.env.CLAUDE_CONFIG_DIR ?? null,
  browser: process.env.BROWSER ?? null,
}) + '\n')
const url = `https://claude.ai/oauth/authorize?flow${process.pid}`
process.stdout.write(`Opening browser to sign in…\r\nIf the browser didn't open, visit:\r\n\x1b]8;;${url}\x07\x1b[94m${url}\x1b[39m\x1b]8;;\x07\r\nPaste code here if prompted > `)
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  input += chunk
  const line = /^([^\r\n]*)[\r\n]/.exec(input)
  if (!line) return
  process.stdout.write('\r\nSigning in…\r\n')
  if (line[1] === 'good-code') {
    process.stdout.write('Login successful.\r\n', () => process.exit(0))
  } else {
    process.stderr.write("Couldn't log in: That code wasn't accepted. Sign in again to get a new code.\r\n", () => process.exit(1))
  }
})
