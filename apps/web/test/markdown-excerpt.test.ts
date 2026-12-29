import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markdownExcerpt } from '../src/lib/markdown-excerpt'

const say = (markdown: string, max = 200) => markdownExcerpt(markdown, max)

test('a card says its words, never its marks', () => {
  assert.equal(say('Au premier lancement, `city` vaut `undefined`.\n\n- [x] reproduire\n- [ ] corriger\n- [ ] tester'), 'Au premier lancement, city vaut undefined. reproduire, corriger, tester')
  assert.equal(say('## Objectif\nRetrouver **vite** les _bonnes_ informations.\n\n1. Ouvrir\n2) Lire.'), 'Objectif. Retrouver vite les bonnes informations. Ouvrir, Lire.')
  assert.equal(say('> Voir [la doc](https://exemple.fr/a_b) et ![capture](x.png), carte card:12'), 'Voir la doc et capture, carte #12')
})

test('what looks like a mark and is not one stays', () => {
  assert.equal(say('snake_case_name, 2 * 3 * 4, `a_b * c`, Array<string>, a | b'), 'snake_case_name, 2 * 3 * 4, a_b * c, Array<string>, a b')
  assert.equal(say('```ts\nconst list = [1, 2]\n```'), 'const list = [1, 2]')
  assert.equal(say('-5 degrés, - puis rien'), '-5 degrés, - puis rien')
})

test('tables, rules and hidden comments leave their words alone', () => {
  assert.equal(say('| Ville | Vent |\n|---|---:|\n| Brest | 40 |'), 'Ville Vent Brest 40')
  assert.equal(say('<!-- à remplir -->\nAvant\n\n---\n\n<details><summary>Suite</summary>'), 'Avant Suite')
  assert.equal(say(' \n\n'), '')
})

test('it is cut to what the line holds, whatever comes after', () => {
  assert.equal(say('un deux trois quatre', 8), 'un deux…')
  assert.ok(say('- mot\n'.repeat(5000), 120).length <= 121)
})
