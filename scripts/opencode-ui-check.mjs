import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright'

// Check the thread renders what the opencode adapter journals: tools under journal
// names, subagent, permission, question. Mocked API, no real conversation.
const web = fileURLToPath(new URL('../apps/web/', import.meta.url))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = `http://127.0.0.1:${port}`
const vite = spawn(process.execPath, [web + 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: web, stdio: 'pipe',
})
let diagnostics = ''
vite.stderr.on('data', (chunk) => { diagnostics += chunk.toString() })
vite.stdout.resume()
let browser
try {
  let ready = false
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(origin).then((response) => response.ok).catch(() => false)) { ready = true; break }
    await setTimeout(100)
  }
  assert.ok(ready, diagnostics || 'Vite failed to start')
  // Full Chromium is covered by the server's AppArmor profile.
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const phone = viewport.width < 500
    const page = await browser.newPage({ viewport, locale: 'fr-FR' })
    const errors = []
    const submissions = []
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
    await page.route('**/api/**', async (route) => {
      submissions.push(route.request().postDataJSON())
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
    })
    await page.route('**/__opencode_check', (route) => route.fulfill({ contentType: 'text/html', body: '<html lang="fr"><body><main id="check" style="max-width:720px;margin:24px auto;padding:16px"></main></body></html>' }))
    await page.goto(`${origin}/__opencode_check`)
    await page.evaluate(async () => {
      const refresh = (await import('/@react-refresh')).default
      refresh.injectIntoGlobalHook(window)
      window.$RefreshReg$ = () => {}
      window.$RefreshSig$ = () => (type) => type
      window.__vite_plugin_react_preamble_installed__ = true
      localStorage.setItem('sillage.locale', 'fr')
      await import('/src/styles/index.css')
      const React = (await import('/node_modules/.vite/deps/react.js')).default
      const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default
      // Tool cards read output through React Query. The provider must come from the same
      // module as components, served by Vite at a versioned URL: read it from a module importing it.
      const source = await (await fetch('/src/lib/tool-output.ts')).text()
      const queryModule = /from "([^"]*react-query[^"]*)"/.exec(source)[1]
      const { QueryClient, QueryClientProvider } = await import(queryModule)
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const routerSource = await (await fetch('/src/routes/SettingsPage.tsx')).text()
      const { MemoryRouter } = await import(routerSource.match(/from ["']([^"']*react-router-dom[^"']+)["']/)[1])
      const { ChatThread } = await import('/src/components/chat/ChatThread.tsx')
      // Bubbles have tooltips (copy button): the app wraps them in this provider at the
      // root (main.tsx), so the harness must do the same.
      const { TooltipProvider } = await import('/src/components/ui/Tooltip.tsx')
      const { TurnActivity } = await import('/src/components/chat/TurnActivity.tsx')
      const { applyEvent, emptyChatState } = await import('/src/lib/chat-fold.ts')
      const { buildSubAgents } = await import('/src/lib/subagents.ts')
      const { buildRows } = await import('/src/lib/tool-rows.ts')
      const root = createRoot(document.getElementById('check'))
      let state = emptyChatState()
      window.apiAgent = () => buildSubAgents(state.items, state.tasks).find((agent) => agent.id === 'api')
      let seq = 0
      window.appendEvent = (event) => {
        state = applyEvent(state, ++seq, Date.now(), event)
        root.render(React.createElement(QueryClientProvider, { client: queryClient },
          React.createElement(MemoryRouter, null, React.createElement(TooltipProvider, null,
            React.createElement(ChatThread, { rows: buildRows(state.items, null, state.turnRunning), conversationId: 'fixture', canDecide: true }),
            state.turnRunning ? React.createElement(TurnActivity, { label: 'Travail en cours' }) : null,
          )),
        ))
      }
      // Events as emitted by `apps/server/src/agents/opencode/`.
      window.appendEvent({ type: 'turn.started' })
      window.appendEvent({ type: 'tool.started', toolCallId: 'read', name: 'Read', input: { file_path: 'src/note.txt' }, parentToolCallId: null })
      window.appendEvent({ type: 'tool.completed', toolCallId: 'read', output: '<content>\n1: hello\n</content>', isError: false, durationMs: 4 })
      window.appendEvent({ type: 'tool.started', toolCallId: 'bash', name: 'Bash', input: {}, parentToolCallId: null })
      window.appendEvent({ type: 'tool.input_updated', toolCallId: 'bash', input: { command: 'echo sortie-en-flux' } })
      window.appendEvent({ type: 'tool.output_delta', toolCallId: 'bash', chunk: 'sortie-en-flux\n' })
      window.appendEvent({ type: 'tool.completed', toolCallId: 'bash', output: 'sortie-en-flux\n', isError: false, durationMs: 12 })
      window.appendEvent({ type: 'tool.started', toolCallId: 'task', name: 'Agent', input: { description: 'Explorer le dossier', prompt: 'Liste les fichiers', subagent_type: 'explore' }, parentToolCallId: null })
      window.appendEvent({ type: 'tool.started', toolCallId: 'inner', name: 'Glob', input: { pattern: '**/*.txt' }, parentToolCallId: 'task' })
      window.appendEvent({ type: 'tool.completed', toolCallId: 'inner', output: 'src/note.txt', isError: false, durationMs: 2 })
      window.appendEvent({ type: 'tool.completed', toolCallId: 'task', output: 'Un fichier trouvé.', isError: false, durationMs: 40 })
      window.appendEvent({ type: 'tool.started', toolCallId: 'edit', name: 'Edit', input: { file_path: 'src/note.txt', old_string: 'hello', new_string: 'hello world' }, parentToolCallId: null })
      window.appendEvent({ type: 'permission.requested', requestId: 'permission', toolName: 'Edit', input: { file_path: 'src/note.txt', diff: '@@ -1 +1 @@\n-hello\n+hello world' },
        title: null, description: null, displayName: null, suggestions: [
          { id: 'allow-once', label: 'Autoriser', scope: 'once', behavior: 'allow' },
          { id: 'allow-session', label: 'Autoriser pour la session', scope: 'session', behavior: 'allow' },
          { id: 'deny', label: 'Refuser', scope: 'once', behavior: 'deny' },
        ] })
      window.appendEvent({ type: 'question.requested', requestId: 'question', blocking: true, questions: [
        { id: '0', header: 'Casse', question: 'Majuscules ou minuscules ?', multiSelect: false, secret: false, allowOther: true,
          options: [{ label: 'Majuscules', description: 'NOTE.TXT', preview: null }, { label: 'Minuscules', description: 'note.txt', preview: null }] },
      ] })
    })
    await page.getByText('src/note.txt', { exact: false }).first().waitFor()
    await page.getByText('Explorer le dossier', { exact: false }).first().waitFor()
    // Completed calls stay visible while the tool sequence is active.
    assert.equal(await page.locator('[data-folded="true"]').count(), 0)
    await page.getByText('echo sortie-en-flux', { exact: false }).first().waitFor()
    // A row under the step on a phone, a key at the end of its line on a larger screen.
    await page.getByRole('button', { name: 'Voir le fil du sous-agent', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'le fil ne déborde pas')

    // Permission: send the decision with the selected scope, then close the card.
    // A phone asks the question itself.
    await page.getByText(phone ? 'Faire cette modification ?' : 'Edit demande une autorisation', { exact: true }).waitFor()
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/permissions/permission')),
      page.getByRole('button', { name: 'Autoriser pour la session', exact: true }).click(),
    ])
    assert.deepEqual(submissions.at(-1), { decision: 'allowed', scope: 'session' })
    await page.evaluate(() => {
      window.appendEvent({ type: 'permission.resolved', requestId: 'permission', decision: 'allowed', scope: 'session', decidedBy: 'test' })
      window.appendEvent({ type: 'tool.completed', toolCallId: 'edit', output: 'Edit applied successfully.', isError: false, durationMs: 3 })
      window.appendEvent({ type: 'file.edited', toolCallId: 'edit', path: 'src/note.txt', action: 'modified' })
    })
    await page.getByText('Autorisé', { exact: true }).waitFor()

    // Question: opencode expects answers in order, keyed by index.
    await page.getByText('Majuscules ou minuscules ?', { exact: true }).waitFor()
    await page.locator('.sg-request :is([data-choice], [aria-pressed])', { hasText: 'Majuscules' }).click()
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/questions/question')),
      page.getByRole('button', { name: 'Envoyer', exact: true }).click(),
    ])
    assert.deepEqual(submissions.at(-1), { status: 'answered', answers: { '0': ['Majuscules'] } })
    await page.evaluate(() => {
      window.appendEvent({ type: 'question.resolved', requestId: 'question', status: 'answered', answers: { '0': ['Majuscules'] }, decidedBy: 'test' })
      window.appendEvent({ type: 'tool.started', toolCallId: 'api', name: 'Agent', input: { description: 'Relire la note' }, parentToolCallId: null })
      window.appendEvent({ type: 'task.started', taskId: 'api', kind: 'local_agent', toolCallId: 'api', description: 'Relire la note', workflowName: null })
      window.appendEvent({ type: 'tool.completed', toolCallId: 'api', output: '', isError: false, durationMs: 0 })
      window.appendEvent({ type: 'background.updated', tasks: [{ id: 'api', kind: 'local_agent', description: 'Relire la note' }] })
      window.appendEvent({ type: 'message.completed', messageId: 'final', role: 'assistant', blocks: [{ type: 'text', text: 'NOTE.TXT' }], parentToolCallId: null })
      window.appendEvent({ type: 'turn.completed', stopReason: 'completed', costUsd: 0, inputTokens: 10, outputTokens: 2 })
    })
    await page.getByText('NOTE.TXT', { exact: true }).last().waitFor()
    assert.equal(await page.getByText('Travail en cours', { exact: true }).count(), 0)
    assert.equal(await page.evaluate(() => window.apiAgent().detached), true)
    await page.evaluate(() => {
      window.appendEvent({ type: 'message.completed', messageId: 'nested', role: 'assistant', blocks: [{ type: 'text', text: 'Contenu secondaire' }], parentToolCallId: 'api' })
      window.appendEvent({ type: 'task.completed', taskId: 'api', status: 'failed', summary: 'Relecture impossible', durationMs: 80, ambient: false })
      window.appendEvent({ type: 'background.updated', tasks: [] })
    })
    await page.getByRole('button', { name: /Relire la note/ }).last().click()
    await page.getByText('Relecture impossible', { exact: false }).first().waitFor()
    assert.equal(await page.getByText('Contenu secondaire', { exact: true }).count(), 0)
    assert.equal(await page.evaluate(() => window.apiAgent().status), 'failed')
    await page.evaluate(() => {
      const pixel = { type: 'image', mimeType: 'image/png', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' }
      window.appendEvent({ type: 'message.completed', messageId: 'image-render', role: 'assistant', parentToolCallId: null, blocks: [pixel, pixel] })
    })
    const renders = page.locator('img[src^="data:image/png;base64,"]')
    await renders.nth(1).waitFor()
    assert.deepEqual(await renders.evaluateAll(async images => Promise.all(images.map(async image => {
      await image.decode()
      return image.naturalWidth
    }))), [1, 1])
    assert.deepEqual(errors, [])
    console.log(`OK : outils opencode, sous-agent, permission, question et images (${viewport.width}px).`)
    await page.close()
  }
} finally {
  await browser?.close()
  vite.kill('SIGTERM')
  if (vite.exitCode === null) await once(vite, 'exit')
}
