import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SPOKEN_LANGUAGES, type PermissionOption } from '@sillage/protocol'
import type { PermissionItem } from '../src/lib/chat-fold.js'
import { isPhantom, plain, spokenConsent, spokenOption, voiceCommand } from '../src/lib/voice/answers.js'
import { PHRASES } from '../src/lib/voice/phrases.js'
import { needsScreen, spokenPermission, spokenQuestion } from '../src/lib/voice/requests.js'

test('a command counts only when it is all that was said', () => {
  assert.equal(voiceCommand('Stop.', 'fr'), 'stop')
  assert.equal(voiceCommand('Arrête, arrête !', 'fr'), 'stop')
  assert.equal(voiceCommand('Tais-toi', 'fr'), 'quiet')
  assert.equal(voiceCommand("Chut, s'il te plaît.", 'fr'), 'quiet')
  assert.equal(voiceCommand('Quitte le mode vocal', 'fr'), 'close')
  assert.equal(voiceCommand('Exit voice mode', 'fr'), 'close')
  assert.equal(voiceCommand('Arrête de lancer les tests à chaque fois', 'fr'), null)
  assert.equal(voiceCommand('Stop the dev server', 'en'), null)
})

test('each language has its own commands, on top of English', () => {
  const said = {
    de: { stop: 'Hör auf!', quiet: 'Ruhe bitte', close: 'Sprachmodus beenden' },
    es: { stop: 'Para, para', quiet: 'Cállate', close: 'Cierra el modo de voz' },
    it: { stop: 'Basta', quiet: 'Silenzio, per favore', close: 'Chiudi la modalità vocale' },
    nl: { stop: 'Hou op', quiet: 'Stil', close: 'Sluit de spraakmodus' },
    pt: { stop: 'Para tudo', quiet: 'Silêncio', close: 'Fecha o modo de voz' },
  } as const
  for (const [language, commands] of Object.entries(said)) {
    for (const [command, words] of Object.entries(commands)) {
      assert.equal(voiceCommand(words, language as keyof typeof said), command, words)
      assert.equal(voiceCommand('Stop', language as keyof typeof said), 'stop')
    }
  }
  // What one says in French is not an order in English.
  assert.equal(voiceCommand('Arrête', 'en'), null)
})

test('consent is never guessed', () => {
  for (const yes of ['Oui.', 'Ouais vas-y', "D'accord", 'Yes, go ahead', 'Autorise']) assert.equal(spokenConsent(yes, 'fr'), true, yes)
  for (const no of ['Non', 'Non surtout pas', 'Nope', "Don't", 'Refuse']) assert.equal(spokenConsent(no, 'fr'), false, no)
  for (const unsure of ['Oui mais pas sur main', 'Attends', 'Yes but only once', 'Pourquoi tu demandes ça ?', 'Oui alors en fait je me demandais si on ne pourrait pas plutôt faire autrement', '']) {
    assert.equal(spokenConsent(unsure, 'fr'), null, unsure)
  }
})

test('consent in the other languages', () => {
  const said = {
    de: { yes: ['Ja', 'Ja, mach das', 'In Ordnung.'], no: ['Nein', 'Auf keinen Fall'], unsure: ['Ja, aber nur einmal', 'Vielleicht'] },
    es: { yes: ['Sí.', 'Sí, adelante', 'Claro', 'Vale'], no: ['No', 'No, cancela'], unsure: ['Si es necesario', 'Sí, pero solo una vez'] },
    it: { yes: ['Sì', 'Sì, vai', 'Va bene'], no: ['No', 'Annulla'], unsure: ['Se serve', 'Sì, ma solo una volta'] },
    nl: { yes: ['Ja', 'Ja, doe maar', 'Prima'], no: ['Nee', 'Nooit'], unsure: ['Ja, maar niet op main', 'Misschien'] },
    pt: { yes: ['Sim', 'Pode ser', 'Claro'], no: ['Não', 'Nunca'], unsure: ['Sim, mas só uma vez', 'Talvez'] },
  } as const
  for (const [language, { yes, no, unsure }] of Object.entries(said)) {
    const consent = (text: string) => spokenConsent(text, language as keyof typeof said)
    for (const text of yes) assert.equal(consent(text), true, text)
    for (const text of no) assert.equal(consent(text), false, text)
    for (const text of unsure) assert.equal(consent(text), null, text)
  }
})

test('an option is picked by name or number, anything else is an answer of its own', () => {
  const labels = ['Fusionner maintenant', 'Attendre la relecture', 'Abandonner']
  const pick = (text: string) => spokenOption(text, labels, 'fr')
  assert.equal(pick('Attendre la relecture.'), labels[1])
  assert.equal(pick('Plutôt abandonner'), labels[2])
  assert.equal(pick('La deuxième'), labels[1])
  assert.equal(pick('Option 3'), labels[2])
  assert.equal(pick('Une des deux'), null)
  assert.equal(pick('Fusionne mais seulement après avoir relancé les tests sur la branche'), null)
  assert.equal(pick('La quatrième'), null)
  assert.equal(spokenOption('Die zweite', labels, 'de'), labels[1])
  assert.equal(spokenOption('El tercero', labels, 'es'), labels[2])
})

test('Sillage has its sentences in every language it can be spoken to', () => {
  for (const language of SPOKEN_LANGUAGES) {
    const { permission, yesNo, unclear, ...rest } = PHRASES[language]
    assert.ok(permission('Bash').includes('Bash'), language)
    for (const text of [...Object.values(rest), yesNo, unclear]) assert.ok(String(text).length > 2, language)
    // Its own question, heard back through a loudspeaker, must not answer itself.
    assert.equal(spokenConsent(yesNo, language), null, `${language}: ${plain(yesNo)}`)
  }
})

test('a permission of a built-in CLI is read by the line it wrote, else by its call', () => {
  const read = (input: unknown, description: string | null = null, title: string | null = null) => spokenPermission({ toolName: 'Bash', title, input, description }, PHRASES.en)
  assert.deepEqual(read({ command: 'rm a' }, 'Deletes a'), ['The agent wants to use Bash.', 'Deletes a', '', PHRASES.en.yesNo])
  assert.deepEqual(read({ command: 'rm a' }), ['The agent wants to use Bash.', 'rm a', '', PHRASES.en.yesNo])
  assert.deepEqual(read({ command: 'rm a' }, null, 'Run rm a?'), ['Run rm a?', '', '', PHRASES.en.yesNo])
  assert.deepEqual(read({ command: 'x'.repeat(161) }).slice(1), ['x'.repeat(160), PHRASES.en.cut, PHRASES.en.yesNo])
  assert.deepEqual(read({}).slice(1), ['', '', PHRASES.en.yesNo])
})

test('a permission of an added agent is read by its call first, and says when there is nothing to read', () => {
  const read = (input: unknown, description: string | null = null, title: string | null = null) => spokenPermission({ toolName: 'Bash', title, input, description, exact: true }, PHRASES.en).slice(1, -1)
  // As kimi asks: its sentence is cut at 50 characters, the command is not.
  const command = "node -e \"import('./add.mjs').then(m => console.log(m.add(2, 3)))\" && rm -rf drafts"
  const line = `Working directory\n/work · Requesting approval to Running: ${command.slice(0, 50)}…`
  const [told, cut] = read({ command }, line)
  assert.ok(told!.startsWith(command), told)
  assert.equal(cut, PHRASES.en.cut)
  assert.deepEqual(read('{\n  "title": "Fix add"\n}', 'Requesting approval'), ['{\n  "title": "Fix add"\n}\nRequesting approval', ''])
  assert.deepEqual(read('Requesting approval to delete a'), ['Requesting approval to delete a', ''])
  assert.deepEqual(read(null, null, 'Delete everything'), [PHRASES.en.unsaid, ''])
  assert.deepEqual(read({ command: 'ls' }, '/work', 'Run command: ls'), ['/work', ''], 'the title said it')
  assert.deepEqual(read('diff --git a/add.mjs b/add.mjs\n-a\n+b', 'add.mjs'), ['add.mjs', PHRASES.en.cut])
})

test('a yes only stands for allowing once, and any other choice needs the screen', () => {
  const choice = (id: string, scope: PermissionOption['scope'], behavior: PermissionOption['behavior'] = 'allow'): PermissionOption => ({ id, label: id, scope, behavior })
  const always = choice('allow_always', 'always'), once = choice('allow_once', 'once'), no = choice('reject_once', 'once', 'deny')
  const asked = (request: Partial<PermissionItem>) =>
    needsScreen([{ kind: 'permission', id: 'p', toolName: 'Bash', input: {}, suggestions: [], status: 'pending', title: null, description: null, reason: null, ...request }])
  assert.equal(asked({ exact: true, suggestions: [always, once, no] }), null)
  assert.equal(asked({ exact: true, suggestions: [always, no] }), 'p', 'only for good')
  assert.equal(asked({ exact: true, suggestions: [always, no], status: 'allowed' }), null, 'answered')
  assert.equal(asked({ exact: true, suggestions: [once, choice('patch', 'once'), no] }), 'p', 'two approaches of a plan')
  assert.equal(asked({ exact: true, suggestions: [choice('Allow every command from now on', 'once'), no] }), 'p', 'more than a yes')
  // The six keep the answers they had, whatever they listed.
  for (const suggestions of [[], [always, no], [once, no]]) assert.equal(asked({ suggestions }), null)
})

test('a question is read with its choices', () => {
  const options = [{ label: 'Rewrite', description: '', preview: null }, { label: 'Small fix', description: '', preview: null }]
  assert.deepEqual(spokenQuestion({ question: 'Which plan?', options }), ['Which plan?', '1: Rewrite.', '2: Small fix.'])
})

test('subtitle credits heard in noise are dropped', () => {
  assert.ok(isPhantom("Sous-titres réalisés par la communauté d'Amara.org"))
  assert.ok(isPhantom("Merci d'avoir regardé cette vidéo !"))
  assert.ok(isPhantom('Untertitel im Auftrag des ZDF'))
  assert.ok(isPhantom(' ... '))
  assert.ok(!isPhantom('Merci, regarde les tests'))
})
