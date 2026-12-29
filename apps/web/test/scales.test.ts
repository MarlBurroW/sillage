import { Linter } from 'eslint'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { explain, guardedFiles, increases, lower, readBaseline, readFiles, readSource, type Hit } from '../scales/count.js'
import { KEPT, REASONS } from '../scales/kept.js'
import { guardedBy } from '../scales/plugin.js'

/** The kinds found in a source, in order; the file only says which rules read it. */
const kinds = (source: string, file = 'routes/SamplePage.tsx') => {
  const hits = readSource(file, source)
  assert.ok(hits, 'the sample parses')
  return hits.map((hit) => hit.kind)
}
const inCss = (source: string) => kinds(source, 'styles/sample.css')
const hit = (kind: string): Hit => ({ kind, line: 1, column: 1, message: '' })

describe('what is off the scales', () => {
  test('a value written by hand, whatever stands before it', () => {
    assert.deepEqual(kinds(`<p className="text-[0.6875rem] hover:rounded-[14px] leading-relaxed tracking-wide font-bold" />`), ['size', 'radius', 'leading', 'tracking', 'weight'])
    assert.deepEqual(kinds('<p className={cx(`shadow-md duration-300`, open && "disabled:opacity-60")} />'), ['shadow', 'time', 'strength'])
    assert.deepEqual(kinds(`const LOOK = 'text-lg ease-in-out text-red-500'`), ['size', 'curve', 'ink'])
    assert.deepEqual(kinds('<Plus size={15} />'), ['icon'])
  })
  test('nothing on them', () => {
    assert.deepEqual(kinds(`<p className="text-11 text-13 text-sm rounded-lg shadow-card duration-move ease-move font-medium disabled:opacity-45 bg-accent-wash/55" />`), [])
    assert.deepEqual(kinds('<><Plus size={16} /><Logo size={22} /><Bot size={36} /></>'), [])
    assert.deepEqual(kinds(`<p className="text-[length:var(--sg-read)] leading-(--sg-read-leading) shadow-[inset_0_-1px_0_var(--color-line)] rounded-[inherit]" />`), [])
  })
  test('it says what to write instead', () => {
    const said = readSource('routes/SamplePage.tsx', `<p className="text-[0.8125rem] rounded-[0.875rem]" />`)?.map((one) => one.message)
    assert.deepEqual(said, ['text-[0.8125rem]: text-13 (13/20).', 'rounded-[0.875rem]: rounded-lg (12, a card) or rounded-xl (16, a window or the composer).'])
  })
  test('controls have two heights; a line, a tile and what is small on purpose have their own', () => {
    assert.deepEqual(kinds('<button className="h-8" />'), ['height'])
    assert.deepEqual(kinds('<input className="w-full min-h-10" />'), ['height'])
    assert.deepEqual(kinds('<><button className="h-7" /><button className="size-(--sg-control)" /><button className="w-full min-h-11" /><button className="h-5" /><div className="h-8" /></>'), [])
  })
  test('the other ways of writing the same value', () => {
    assert.deepEqual(kinds('<p className="text-[15px]/6 text-sm/6 text-sm/(--sg-read-leading) text-[calc(0.9rem+1px)]" />'), ['size', 'leading', 'size'])
    assert.deepEqual(kinds('<p className="[font-size:15px] [border-radius:14px] [font-size:var(--sg-read)] rounded-t-[14px]" />'), ['size', 'radius', 'radius'])
    assert.deepEqual(kinds(`<p style={{ fontSize: 15, borderRadius: open ? 14 : 12, fontWeight: 700, lineHeight: 1.6, transition: 'opacity 300ms' }} />`), ['size', 'radius', 'weight', 'leading', 'time'])
    assert.deepEqual(kinds(`<p style={{ width: 15, fontSize: 13, color: tint, boxShadow: '0 0 0 1px #0008' }} />`), [])
    assert.deepEqual(kinds('const SIDE = 15\nconst a = <><Plus size="15" /><Plus width={15} height={15} /><Plus size={SIDE} /></>'), ['icon', 'icon', 'icon'])
  })
  test('words are not a class list', () => {
    assert.deepEqual(kinds(`const kind = 'shadow'; if (look === 'rounded-2xl') go('leading-edge', 'a text-lg b')`), [])
    assert.deepEqual(kinds(`const a = <p data-look="rounded-2xl" />; const b = document.querySelector('.text-lg')\ntype Look = 'text-lg'`), [])
    assert.deepEqual(kinds(`const LOOKS = { low: 'text-lg', high: 'flex rounded shadow' }; const a = <p className="shadow" />`), ['size', 'shadow', 'shadow'])
  })
  test('a comment that turns the lint off does not hide it', () => {
    assert.deepEqual(kinds(`// eslint-disable-next-line\nconst LOOK = 'text-lg'`), ['size'])
  })
  test('stylesheets', () => {
    assert.deepEqual(inCss('.a { font-size: 0.65625rem; border-radius: 5px; color: var(--sg-accent); font-weight: 650 }'), ['size', 'radius', 'ink', 'weight'])
    assert.deepEqual(inCss('.a { transition: translate 280ms cubic-bezier(0.2, 1, 0.3, 1), opacity 160ms; box-shadow: 0 1px 3px #0003 }'), ['time', 'curve', 'shadow'])
    assert.deepEqual(inCss('.a { font-size: 0.8125rem; border-radius: 0 0 11px 11px; color: var(--sg-accent-text); transition: opacity var(--sg-t-in) ease-out; animation: turn 0.8s linear infinite }'), [])
    assert.deepEqual(inCss('.a { font: 700 13px/1.1 var(--font-sans); box-shadow: 0 0 0 200vmax rgb(0 0 0 / 0.5) } .b { font: 600 13px/1.1 var(--font-sans); font-weight: bold }'), ['weight', 'weight'])
    assert.deepEqual(readSource('styles/a.css', '/* 9px */\n.a {\n  font-size: 9px;\n}')?.map(({ line, column }) => [line, column]), [[3, 3]])
  })
})

describe('the phone keeps its own', () => {
  test('in the values only it takes', () => {
    assert.deepEqual(kinds('<p className="text-sm phone:text-lg max-md:rounded-2xl pointer-coarse:tracking-wide" />'), [])
    assert.deepEqual(kinds('<p className="hidden size-[15px] text-lg pointer-coarse:flex" />'), [])
    assert.deepEqual(inCss('@media (max-width: 47.99rem) { .a { font-size: 17px } } .a { @variant phone { border-radius: 14px } }'), [])
    assert.deepEqual(inCss('@media (min-width: 48rem) and (not (pointer: coarse)) { .a { font-size: 17px } }'), ['size'])
  })
  test('in a value shared with it, once a larger screen has its own beside', () => {
    assert.deepEqual(kinds('<><p className="text-lg md:text-sm" /><p className={cx("text-lg", wide && "roomy:text-sm")} /><Plus size={15} className="roomy:size-4" /></>'), [])
    assert.deepEqual(kinds('<p className="text-lg roomy:text-2xl" />'), ['size'])
    assert.deepEqual(kinds('<><p className="disabled:opacity-60 roomy:disabled:opacity-45" /><p className="text-lg roomy:hover:text-sm" /></>'), ['size'])
  })
  test('in the branches only it runs', () => {
    const inside = (body: string) => kinds(`function Sample() { const phone = usePhoneLayout(); const wide = !phone; ${body} }`)
    assert.deepEqual(inside(`return <p className={phone ? 'text-lg' : 'rounded-2xl'} />`), ['radius'])
    assert.deepEqual(inside(`return wide || <p className="text-lg" />`), [])
    assert.deepEqual(inside(`if (phone && open) return <p className="text-lg" />; return <p className="rounded-2xl" />`), ['radius'])
    assert.deepEqual(inside(`if (!phone) return <p className="text-lg" />; return <p className="rounded-2xl" />`), ['size'])
    assert.deepEqual(inside(`return <Plus size={phone ? 17 : 16} />`), [])
    assert.deepEqual(inside(`const size = phone ? 17 : 16; return <Plus size={size} />`), [])
    assert.deepEqual(inside(`const size = phone ? 17 : 15; return <Plus size={size} />`), ['icon'])
  })
  test('in the parts and the components only it draws', () => {
    assert.deepEqual(kinds(`import { BarSearch } from '../components/phone/BarSearch'\nconst a = <BarSearch icon={<Search size={15} />} />`), [])
    assert.deepEqual(kinds(`const page = () => (usePhoneLayout() ? <Held /> : <Beside />)\nconst Held = () => <p className="text-lg" />\nconst Beside = () => <p className="rounded-2xl" />`), ['radius'])
    assert.deepEqual(kinds('<p className="text-lg" />', 'components/phone/Sample.tsx'), [])
    assert.deepEqual(kinds(`const HELD = 'text-lg'\nconst BESIDE = 'rounded-2xl'\nconst Row = () => <p className={usePhoneLayout() ? HELD : BESIDE} />`), ['radius'])
    assert.deepEqual(kinds(`const PhoneRow = () => <p className="text-lg" />\nconst DeskRow = () => <p className="rounded-2xl" />`, 'components/ui/ListRow.tsx'), ['radius'])
  })
})

describe('what a page draws by hand', () => {
  test('a header, tabs, an empty state, a window, a foot and a width of page', () => {
    assert.deepEqual(kinds('<header className="border-b"><h1>{title}</h1></header>'), ['bar'])
    assert.deepEqual(kinds('<><h1>{title}</h1><div role="tablist" /><TabStrip label={label} /></>'), ['bar', 'tabs', 'tabs'])
    assert.deepEqual(kinds(`<><p className="text-ink-faint">{t('secrets.empty')}</p><EmptyState title={title} /></>`), ['state', 'state'])
    assert.deepEqual(kinds('<><div role="dialog" /><footer className="border-t" /><div className="mx-auto max-w-3xl" /></>'), ['window', 'foot', 'body'])
    assert.deepEqual(kinds(`<><div className="flex h-12 border-b border-line"><span><h2>{title}</h2></span></div><p className="text-ink-faint">{asked ? t('notes.none') : t('notes.empty')}</p></>`), ['bar', 'state'])
    assert.deepEqual(kinds(`import * as Dialog from '@radix-ui/react-dialog'\nconst veil = <div className="fixed inset-x-0 top-0 bottom-0" />`), ['window', 'window'])
  })
  test('nothing in the parts, nor on a phone, nor where no page is', () => {
    assert.deepEqual(kinds('<><PageBar title={title} /><TabStrip look="segments" label={label} /><header className="flex">{name}</header></>'), [])
    assert.deepEqual(kinds('<><div className="flex h-12 border-b">{name}</div><div className="border-b"><h3>{title}</h3></div></>'), [])
    assert.deepEqual(kinds('<TabStrip look={phone ? "chips" : "segments"} label={label} />'), [])
    assert.deepEqual(kinds('<header className="border-b" />', 'components/ui/Sample.tsx'), [])
    assert.deepEqual(kinds('const Sample = () => usePhoneLayout() && <EmptyState title={title} />'), [])
  })
})

describe('the figures of a file', () => {
  test('a file someone is typing in is left alone', () => {
    assert.equal(readSource('routes/SamplePage.tsx', '<p className="text-lg"'), null)
  })
  test('they rise for nobody, and a new file has none', () => {
    const found = new Map([['a.tsx', [hit('size'), hit('size')]], ['b.tsx', [hit('icon')]]])
    assert.deepEqual(increases(found, { 'a.tsx': { size: 2 }, 'b.tsx': { icon: 4 } }), [])
    assert.deepEqual(increases(found, { 'a.tsx': { size: 1, icon: 9 } }).map(({ file, kind, from, to }) => [file, kind, from, to]), [['a.tsx', 'size', 1, 2], ['b.tsx', 'icon', 0, 1]])
  })
  test('lowering touches the files it is given, one line each, and never raises', (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'scales-'))
    t.after(() => rmSync(folder, { recursive: true }))
    const path = join(folder, 'baseline.json')
    writeFileSync(path, JSON.stringify({ 'a.tsx': { size: 3, icon: 1 }, 'b.tsx': { icon: 4 }, 'c.tsx': { bar: 1 }, 'gone.tsx': { bar: 1 } }))
    lower(new Map([['a.tsx', [hit('size'), hit('icon'), hit('icon')]], ['c.tsx', []], ['new.tsx', [hit('size')]]]), ['gone.tsx'], path)
    assert.equal(readFileSync(path, 'utf8'), '{\n "a.tsx": {"size":1,"icon":1},\n "b.tsx": {"icon":4}\n}\n')
  })
})

/*
 * The ratchet. What is left from before the scales is written per file in `scales/baseline.json`; a
 * figure that rises means a size, a colour, a time or a frame of its own came back. The message says
 * where and what to use. `pnpm scales <your files>` lists what they still hold, `pnpm scales --lower
 * <your files>` keeps what was won.
 */
test('no file goes further off the scales and the frame', () => {
  const up = increases(readFiles(guardedFiles()), readBaseline())
  assert.equal(up.length, 0, `\n${explain(up)}\n`)
})

test('the lint says nothing of what is kept, and all of a kind that rose', () => {
  const linted = (figures: Record<string, Record<string, number>>) => new Linter({ cwd: join(import.meta.dirname, '..') })
    .verify(`const a = <><Plus size={15} /><p className="text-lg" /></>`, guardedBy(figures), { filename: join(import.meta.dirname, '..', 'src', 'routes', 'SamplePage.tsx') })
    .map(({ messageId, severity }) => [messageId, severity])
  assert.deepEqual(linted({ 'routes/SamplePage.tsx': { icon: 1, size: 1 } }), [])
  assert.deepEqual(linted({ 'routes/SamplePage.tsx': { icon: 1 } }), [['size', 2]])
  assert.deepEqual(linted({}), [['icon', 2], ['size', 2]])
})

test('what is kept has its reason, file by file', () => {
  const baseline = readBaseline()
  assert.deepEqual(Object.keys(baseline).filter((file) => !KEPT[file]), [], 'say why in scales/kept.js')
  assert.deepEqual(Object.keys(KEPT).filter((file) => !baseline[file]), [], 'nothing is left there: their lines go from scales/kept.js')
  for (const [file, counts] of Object.entries(baseline)) {
    const why = KEPT[file]!
    const words = typeof why === 'string' ? [why] : Object.values(why)
    if (typeof why !== 'string') assert.deepEqual(Object.keys(why).sort(), Object.keys(counts).sort(), file)
    for (const word of words.flatMap((one) => one.split(', '))) assert.ok(REASONS[word], `${file}: « ${word} » is no reason of scales/kept.js`)
  }
})
