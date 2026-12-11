import assert from 'node:assert/strict'
import { test } from 'node:test'
import { speakable, spokenPassages } from '../src/lib/voice/spoken-text.js'

const words = { session: 'la session', card: 'la carte' }
const say = (line: string) => speakable(line, words)
const all = (markdown: string) => spokenPassages(markdown, true, words)

test('markup is dropped and the words kept', () => {
  assert.equal(say('## Ce qui **change**'), 'Ce qui change')
  assert.equal(say('- [x] Corrigé dans *la liste*'), 'Corrigé dans la liste')
  assert.equal(say('> Voir [la doc](https://example.com/a(b)c) maintenant').startsWith('Voir la doc'), true)
  assert.equal(say('Tout est prêt ✅ 🎉'), 'Tout est prêt')
  assert.equal(say('---'), '')
  assert.equal(say('![capture](</tmp/a b.png>)'), '')
})

test('paths, hashes and references are said like a person would', () => {
  assert.equal(say('Modifié dans `apps/web/src/Composer.tsx:42-60`.'), 'Modifié dans Composer.tsx.')
  assert.equal(say('Le fichier apps/server/src/main.ts démarre.'), 'Le fichier main.ts démarre.')
  assert.equal(say('Commité en 22d9757052, poussé.'), 'Commité en, poussé.')
  assert.equal(say('Disponible 24/7, avec et/ou sans clé'), 'Disponible 24/7, avec et/ou sans clé')
  assert.equal(say('Voir https://www.github.com/a/b?c=d pour la suite'), 'Voir github.com pour la suite')
  assert.equal(say('Suivi par card:12 et session:55aa9d99-1d8e-82b4-b1b1-22284b748fd2.'), 'Suivi par la carte 12 et la session.')
  assert.equal(say('Appelle `useDictation()` puis max_retry_count'), 'Appelle useDictation puis max retry count')
  // Years and plain numbers are not hashes.
  assert.equal(say('En 2026, 12345678 lignes'), 'En 2026, 12345678 lignes')
})

test('code blocks and tables are skipped', () => {
  assert.deepEqual(all('Voici le résultat final.\n\n```ts\nconst a = 1. Oui\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nC’est tout pour moi.'), ['Voici le résultat final.', 'C’est tout pour moi.'])
})

test('short sentences are grouped, the first one goes alone', () => {
  assert.deepEqual(
    all("C'est corrigé. Le bouton marche. Les tests passent. J'ai aussi remis la couleur d'origine sur la barre."),
    ["C'est corrigé.", "Le bouton marche. Les tests passent. J'ai aussi remis la couleur d'origine sur la barre."],
  )
})

test('abbreviations, decimals and versions do not end a sentence', () => {
  assert.deepEqual(all('La version 2.1.337 pèse 3.5 mégas, etc. et tout va bien avec M. Dupont.').length, 1)
})

test('a long sentence is cut at a pause', () => {
  const long = `${'Un morceau de phrase assez long, '.repeat(14)}fin.`
  const passages = all(long)
  assert.ok(passages.length > 1)
  assert.ok(passages.every((passage) => passage.length <= 280))
  assert.equal(passages.join(' '), long)
})

test('streaming only ever appends: what was read never changes', () => {
  const reply = [
    "J'ai trouvé. Le micro se coupait quand l'écran passait en veille, ce qui arrive après trente secondes !",
    '',
    '- **Cause** : le verrou `wakeLock` n\'était pas repris. Voir `apps/web/src/lib/voice/engine.ts:120`.',
    '- Corrigé, etc. et testé sur M. Téléphone.',
    '',
    '```ts',
    'const a = "Non. Pas lu."',
    '```',
    '| a | b |',
    'Tu veux que je pousse ? Dis oui ou non. [La doc. Ici](https://a.b/c.d) aide.',
  ].join('\n')
  const final = all(reply)
  let previous: string[] = []
  for (let length = 0; length <= reply.length; length++) {
    const now = spokenPassages(reply.slice(0, length), false, words)
    assert.deepEqual(now.slice(0, previous.length), previous, `changed at ${length}`)
    assert.deepEqual(final.slice(0, now.length), now, `differs from the final reading at ${length}`)
    previous = now
  }
  assert.ok(!final.join(' ').includes('Pas lu'))
  assert.ok(previous.length >= final.length - 1, 'most of it was read while streaming')
})
