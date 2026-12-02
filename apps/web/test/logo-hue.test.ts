import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dominantHue } from '../src/lib/logo-hue'

/** RGBA pixels: `count` copies of each colour, in order. */
const pixels = (...runs: [number, [number, number, number, number]][]) =>
  Uint8ClampedArray.from(runs.flatMap(([count, rgba]) => Array.from({ length: count }, () => rgba).flat()))

test('a single colour gives its hue, chroma capped at the accent', () => {
  const red = dominantHue(pixels([100, [220, 40, 40, 255]]))
  assert.ok(red && red.hue >= 20 && red.hue <= 32, JSON.stringify(red))
  assert.equal(red.chroma, 0.17)
  const blue = dominantHue(pixels([100, [40, 90, 230, 255]]))
  assert.ok(blue && blue.hue >= 255 && blue.hue <= 270, JSON.stringify(blue))
})

test('the dominant colour wins over a smaller one, instead of a grey average', () => {
  const logo = dominantHue(pixels([70, [40, 170, 90, 255]], [30, [210, 50, 180, 255]]))
  assert.ok(logo && logo.hue >= 140 && logo.hue <= 160, JSON.stringify(logo))
})

test('greys, black, white and transparency carry no hue', () => {
  assert.equal(dominantHue(pixels([50, [0, 0, 0, 255]], [50, [255, 255, 255, 255]], [50, [128, 128, 128, 255]])), null)
  assert.equal(dominantHue(pixels([100, [220, 40, 40, 0]])), null)
  assert.equal(dominantHue(new Uint8ClampedArray()), null)
})

test('a black logo with a speck of colour keeps the theme, a clear accent counts', () => {
  assert.equal(dominantHue(pixels([98, [10, 10, 10, 255]], [2, [230, 60, 40, 255]])), null)
  const accent = dominantHue(pixels([90, [10, 10, 10, 255]], [10, [230, 60, 40, 255]]))
  assert.ok(accent && accent.hue >= 25 && accent.hue <= 40, JSON.stringify(accent))
})

test('a pale logo gives a quieter chroma', () => {
  const pale = dominantHue(pixels([100, [170, 195, 240, 255]]))
  assert.ok(pale && pale.chroma < 0.08, JSON.stringify(pale))
})
