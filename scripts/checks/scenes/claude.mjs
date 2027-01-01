#!/usr/bin/env node
/**
 * A Claude CLI that plays scenes: it streams a scripted reply, calls no model and runs no command, so
 * that a check or a person can live through a whole turn for free (scenes/index.mjs).
 *
 * The first paragraph of the message picks the scene: « question », « permission », « plan », « court »;
 * a message starting with « attends » leaves a command running until it is stopped, « fond » ends its
 * turn with a command still running behind it, « boucle » with a loop armed. Anything else is a long
 * reply with tools.
 *
 * Its accounts are told by their token: one ending in `nearly-empty` is at the end of its limits, one
 * ending in `unread` answers without saying what is left.
 */
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.358 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'alex@example.com', subscriptionType: 'max' })); process.exit(0) }
const account = /(nearly-empty|unread)$/.exec(process.env.CLAUDE_CODE_OAUTH_TOKEN ?? '')?.[1] ?? 'host'
const hours = (count) => Date.now() + count * 3_600_000
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null }
const session = flag('--resume') ?? flag('--session-id') ?? randomUUID()
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')
const usage = { input_tokens: 1200, output_tokens: 400, cache_creation_input_tokens: 0, cache_read_input_tokens: 24000 }
const efforts = { supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] }
const models = [
  { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)', description: 'Opus 5.6 · Most capable for everyday work', ...efforts },
  { value: 'claude-fable-5-1', resolvedModel: 'claude-fable-5-1', displayName: 'Fable', description: 'Fable 5.1 · For the longest, hardest work', ...efforts },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5', displayName: 'Sonnet', description: 'Sonnet 5 · Best for everyday tasks', ...efforts },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku', description: 'Haiku 5.5 · Fastest for quick answers' },
]
const commands = [
  { name: 'review', description: 'Relit les changements de la branche', argumentHint: '[branche]' },
  { name: 'release-notes', description: 'Écrit les notes de version depuis le dernier tag', argumentHint: '' },
  { name: 'accessibility-pass', description: 'Vérifie contrastes, focus et lecteur d’écran d’une page', argumentHint: '<page>' },
]
const mcpServers = [
  { name: 'sillage', status: 'connected', scope: 'dynamic', tools: [{ name: 'list_cards', description: 'Cards of the project' }, { name: 'update_card', description: 'Changes a card' }] },
  { name: 'playwright', status: 'connected', scope: 'dynamic', tools: [{ name: 'browser_navigate', description: 'Opens a page' }] },
  { name: 'github', status: 'failed', scope: 'dynamic', error: 'spawn npx ENOENT' },
  { name: 'linear', status: 'needs-auth', scope: 'dynamic' },
]
const pending = new Map()
let stopHooks = []
let stop = null
const uid = () => randomUUID()
const base = () => ({ parent_tool_use_id: null, session_id: session, uuid: uid() })

const PARTS = [
  'Je regarde comment la page des prévisions se comporte sans réseau avant de toucher au code.\n\nLe point de départ est `src/lib/forecast.ts` : chaque ouverture de la page relance une requête, et l’écran reste vide tant qu’elle n’a pas répondu.',
  '## Ce que j’ai trouvé\n\n1. **Aucun cache** : une prévision déjà reçue est perdue dès qu’on quitte la page.\n2. **Une erreur muette** : quand le réseau tombe, l’écran affiche une carte vide.\n3. **Une date trompeuse** : l’heure affichée est celle du téléphone, pas celle de la prévision.\n\n```ts\nexport async function forecast(city: string) {\n  const response = await fetch(`/api/forecast?city=${encodeURIComponent(city)}`)\n  if (!response.ok) throw new Error(`Forecast failed with status ${response.status}`)\n  return response.json()\n}\n```\n\nLe plus simple est de garder la dernière réponse par ville, avec son heure, et de la montrer en attendant la suivante.',
  'Le cache est en place. Voici ce qui change pour la personne qui ouvre la page :\n\n| Situation | Avant | Maintenant |\n|---|---|---|\n| Réseau lent | écran vide | dernière prévision, puis la nouvelle |\n| Hors ligne | carte vide | dernière prévision et son âge |\n| Première visite | écran vide | squelette de chargement |\n\n> L’âge de la prévision s’affiche seulement quand elle a plus de dix minutes : en dessous, l’information n’aide personne.',
  'Les tests passent. J’ai vérifié trois cas : une réponse normale, une coupure pendant la requête et une ville jamais consultée.\n\nIl reste un choix à faire. Garder une seule prévision par ville suffit pour l’usage actuel ; garder les trois dernières permettrait de montrer une tendance, mais demande un écran de plus.\n\nEn résumé, la page s’ouvre tout de suite, reste utile sans réseau et dit clairement de quand date ce qu’elle montre. Fais défiler vers le haut pendant que j’écris : le texte ne doit pas bouger sous ton doigt.',
]
const TOOLS = [
  { name: 'Read', input: { file_path: 'src/lib/forecast.ts' }, result: '1\texport async function forecast(city: string) {\n2\t  const response = await fetch(`/api/forecast?city=${city}`)\n3\t  return response.json()\n4\t}' },
  { name: 'Edit', input: { file_path: 'src/lib/forecast.ts', old_string: '  return response.json()', new_string: '  const body = await response.json()\n  remember(city, body)\n  return body' }, result: 'The file src/lib/forecast.ts has been updated.' },
  { name: 'Bash', input: { command: 'pnpm test', description: 'Lance les tests' }, result: ' ✓ src/lib/forecast-cache.test.ts (3 tests) 6ms\n ✓ src/lib/forecast.test.ts (7 tests) 9ms\n\n Test Files  2 passed (2)\n      Tests  10 passed (10)' },
]

async function write(text, signal) {
  const id = 'msg_' + uid()
  const event = (value) => send({ type: 'stream_event', event: value, ...base() })
  event({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, usage } })
  event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  let written = ''
  for (const piece of text.match(/\s*\S+/g) ?? []) {
    if (signal.aborted) break
    written += piece
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } })
    await delay(45)
  }
  event({ type: 'content_block_stop', index: 0 })
  event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage })
  event({ type: 'message_stop' })
  send({ type: 'assistant', ...base(), message: { id, model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text: written }], usage } })
  return written
}
async function ask(tool, input) {
  const request_id = uid(), id = 'toolu_' + uid()
  send({ type: 'assistant', ...base(), message: { id: 'msg_' + uid(), model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'tool_use', id, name: tool, input }], usage } })
  const answer = new Promise((resolve) => pending.set(request_id, resolve))
  send({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name: tool, tool_use_id: id, input } })
  const response = await answer
  const allowed = response?.behavior === 'allow'
  send({ type: 'user', ...base(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: !allowed, content: allowed ? 'ok' : (response?.message ?? 'refused') }] } })
  return allowed
}
async function run(tool) {
  const id = 'toolu_' + uid()
  send({ type: 'assistant', ...base(), message: { id: 'msg_' + uid(), model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'tool_use', id, name: tool.name, input: tool.input }], usage } })
  await delay(900)
  send({ type: 'user', ...base(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: tool.result, is_error: false }] } })
}
async function play(message) {
  // Sillage appends its own context after a blank line: only the person's first paragraph picks the scene.
  const text = message.trim().split(/\n\s*\n/)[0]
  const controller = new AbortController()
  stop = () => { controller.abort(); for (const [, done] of pending) done(null); pending.clear() }
  const { signal } = controller
  const started = Date.now()
  send({ type: 'system', subtype: 'init', uuid: uid(), session_id: session, permissionMode: flag('--permission-mode') ?? 'default', cwd: process.cwd(), tools: ['Bash', 'Read', 'Edit', 'AskUserQuestion', 'ExitPlanMode'], model: 'claude-opus-5-6', mcp_servers: mcpServers.map(({ name, status }) => ({ name, status })), slash_commands: commands.map(({ name }) => name) })
  // The probe of an account added with a token: one short answer, whose headers carry its limits.
  if (/^Reply with OK\./.test(text)) {
    if (account !== 'unread') send({ type: 'rate_limit_event', uuid: uid(), session_id: session, rate_limit_info: { status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.96, resetsAt: Math.round(hours(0.6) / 1000), unifiedWindows: { five_hour: { utilization: 0.96, resetsAt: Math.round(hours(0.6) / 1000) }, seven_day: { utilization: 0.71, resetsAt: Math.round(hours(30) / 1000) } } } })
    return send({ type: 'result', subtype: 'success', is_error: false, result: 'OK', session_id: session, uuid: uid(), total_cost_usd: 0, num_turns: 1, duration_ms: 5, usage })
  }
  let last = ''
  const say = async (value) => { if (!signal.aborted) last = await write(value, signal) }
  await delay(600)
  if (/^attends/i.test(text)) {
    await say('Je lance la suite de bout en bout. Elle prend du temps, je te dis dès qu’elle a fini.')
    // Stop can arrive while the introductory text is still streaming.
    if (!signal.aborted) {
      const id = 'toolu_' + uid()
      send({ type: 'assistant', ...base(), message: { id: 'msg_' + uid(), model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'pnpm test:e2e --project=chromium', description: 'Lance les tests de bout en bout' } }], usage } })
      // The process still answers while it waits, as a CLI does under a long command.
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      send({ type: 'user', ...base(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Interrupted', is_error: true }] } })
    }
  } else if (/^fond/i.test(text)) {
    const id = 'toolu_' + uid(), task_id = 'bash_' + uid().slice(0, 8), description = 'Serveur de développement de Nimbus'
    await say('Je garde le serveur de développement ouvert pendant que tu relis.')
    send({ type: 'assistant', ...base(), message: { id: 'msg_' + uid(), model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'pnpm dev --port 5173', description, run_in_background: true } }], usage } })
    send({ type: 'system', subtype: 'task_started', uuid: uid(), session_id: session, task_id, tool_use_id: id, task_type: 'local_bash', is_backgrounded: true, description })
    send({ type: 'user', ...base(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `Command running in background with ID: ${task_id}`, is_error: false }] } })
    send({ type: 'system', subtype: 'background_tasks_changed', uuid: uid(), session_id: session, tasks: [{ task_id, task_type: 'local_bash', description }] })
    await say('Le serveur tourne sur le port 5173. Je t’écoute.')
  } else if (/^boucle/i.test(text)) {
    await say('Je regarde la file de publication toutes les dix minutes et je te préviens si elle bloque.')
    for (const callback_id of stopHooks) {
      send({ type: 'control_request', request_id: uid(), request: { subtype: 'hook_callback', callback_id, input: { hook_event_name: 'Stop', session_id: session, transcript_path: '', cwd: process.cwd(), stop_hook_active: false, session_crons: [{ id: 'cron_1', schedule: '*/10 * * * *', recurring: true, prompt: 'Regarde la file de publication' }] } } })
    }
  } else if (/question/i.test(text)) {
    await say('Un choix dépend de toi avant que je continue.')
    if (!signal.aborted) await ask('AskUserQuestion', { questions: [
      { header: 'Cache', question: 'Combien de prévisions garder par ville ?', multiSelect: false, options: [
        { label: 'La dernière seulement', description: 'Suffit pour ouvrir la page tout de suite.' },
        { label: 'Les trois dernières', description: 'Permet de montrer une tendance, avec un écran de plus.' }] },
      { header: 'Durée', question: 'Quand afficher l’âge de la prévision ?', multiSelect: false, options: [
        { label: 'Après dix minutes', description: 'En dessous, l’information n’aide personne.' },
        { label: 'Toujours', description: 'Plus honnête, un peu plus chargé.' }] }] })
    await say('Merci, je continue avec ce choix.')
  } else if (/permission/i.test(text)) {
    await say('J’ai besoin de ton accord pour lancer cette commande.')
    const allowed = !signal.aborted && await ask('Bash', { command: 'pnpm install workbox-window && pnpm build --mode production', description: 'Installe la bibliothèque et construit la page' })
    await say(allowed ? 'C’est fait : la page est construite.' : 'D’accord, je n’y touche pas.')
  } else if (/plan/i.test(text)) {
    await say('Voici le plan avant de commencer.')
    const allowed = !signal.aborted && await ask('ExitPlanMode', { plan: '# Garder les prévisions hors ligne\n\n## Objectif\n\nLa page s’ouvre tout de suite, même sans réseau, et dit de quand date ce qu’elle montre.\n\n## Étapes\n\n' + ['Écrire `forecast-cache.ts`, une prévision par ville', 'Brancher `forecast.ts` sur le cache', 'Montrer l’âge après dix minutes', 'Remplacer l’écran vide par un squelette', 'Tester la coupure pendant la requête', 'Tester une ville jamais consultée'].map((step, i) => `${i + 1}. **${step}**\n\n   Une modification courte, relue avec ses tests avant de passer à la suite.`).join('\n') + '\n\n## Risques\n\n- Une prévision trop ancienne peut tromper : son âge reste visible.\n- Le stockage du navigateur peut être plein : la page continue alors sans cache.\n' })
    await say(allowed ? 'Plan validé, je commence par le cache.' : 'Je reprends le plan avec tes remarques.')
  } else if (/court/i.test(text)) {
    await say('Bien reçu. Réponse courte, comme demandé.')
  } else {
    for (let i = 0; i < PARTS.length && !signal.aborted; i++) {
      await say(PARTS[i])
      if (TOOLS[i] && !signal.aborted) await run(TOOLS[i])
    }
  }
  const interrupted = signal.aborted
  stop = null
  send({ type: 'result', subtype: interrupted ? 'error_during_execution' : 'success', is_error: interrupted, ...(interrupted ? { errors: [] } : { result: last }), session_id: session, uuid: uid(), total_cost_usd: 0, num_turns: 1, duration_ms: Date.now() - started, usage })
}
const queue = []
let busy = false
async function next() {
  if (busy) return
  busy = true
  while (queue.length) await play(queue.shift())
  busy = false
}
for await (const line of createInterface({ input: process.stdin })) {
  let message
  try { message = JSON.parse(line) } catch { continue }
  if (message.type === 'control_response') {
    const { request_id, response } = message.response ?? {}
    pending.get(request_id)?.(response); pending.delete(request_id)
  } else if (message.type === 'control_request') {
    const { subtype } = message.request
    if (subtype === 'interrupt') stop?.()
    if (subtype === 'initialize') stopHooks = (message.request.hooks?.Stop ?? []).flatMap((entry) => entry.hookCallbackIds ?? [])
    // Like 2.1.327+: what initialize carries is confirmed, or the SDK ends the session.
    const extra = subtype === 'initialize' ? { settings_applied: true, mcp_servers_applied: true, models }
      : subtype === 'get_context_usage' ? { totalTokens: 38400, maxTokens: 200000, percentage: 19 }
      // A plan with some of it used, so that the screens which show what is left have something to show.
      : subtype === 'get_usage' ? { subscription_type: 'max', rate_limits_available: true, rate_limits: {
        five_hour: { utilization: 62, resets_at: new Date(hours(2.2)).toISOString() },
        seven_day: { utilization: 34, resets_at: new Date(hours(71)).toISOString() },
        model_scoped: [{ display_name: 'Fable', utilization: 48, resets_at: new Date(hours(71)).toISOString() }],
        extra_usage: { is_enabled: true, used_credits: 1250, monthly_limit: 5000, utilization: 25, decimal_places: 2, currency: 'EUR' } } }
      : subtype === 'mcp_status' ? { mcpServers }
      : subtype === 'side_question' ? { response: 'Oui : le cache garde la dernière prévision par ville, et son heure avec elle.', synthetic: false }
      : subtype === 'get_task_output' ? { output: 'vite v6.3.5 dev server running\n  Local: http://localhost:5173/\n12:04:18 hmr update /src/App.tsx\n', total_bytes: 96, truncated: false } : {}
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { commands, models, agents: [{ name: 'Explore', description: 'Lit le projet sans rien changer' }], mcpServers, added: [], removed: [], errors: {}, ...extra } } })
  } else if (message.type === 'user') {
    const content = message.message?.content
    queue.push(typeof content === 'string' ? content : (content ?? []).map((block) => block.text ?? '').join('\n'))
    void next()
  }
}
