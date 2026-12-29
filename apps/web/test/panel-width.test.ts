import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { BESIDE_FROM, largeWidth, otherWidth, standardWidth, wantedFrom, widthBeside, widthOver } from '../src/lib/panel-width'

describe('width of the tool panel', () => {
  it('leaves the page the room it is meant to have at the usual windows', () => {
    // 1512 and 1366 wide, less the rail and the column.
    assert.equal(standardWidth(1195), 574)
    assert.equal(1195 - standardWidth(1195), 621)
    assert.equal(largeWidth(1195), 779)
    assert.equal(1195 - largeWidth(1195), 416)
    assert.equal(standardWidth(1049), 504)
    assert.equal(1049 - standardWidth(1049), 545)
    // On a very large screen the page keeps a whole column of text.
    assert.equal(1920 - largeWidth(1920), 720)
  })

  it('never lets the page under 416, nor the panel under 440', () => {
    for (const page of [BESIDE_FROM, 900, 1049, 1195, 1603, 2243]) {
      for (const wanted of [null, 'large', 10, 5000] as const) {
        const { width, min, max } = widthBeside(page, wanted)
        assert.ok(width >= 440 && page - width >= 416, `${page} ${wanted}: ${width}`)
        assert.ok(min <= width && width <= max)
      }
    }
  })

  it('keeps a choice made on a larger screen, only drawn narrower', () => {
    assert.equal(widthBeside(900, 700).width, 484)
    assert.equal(widthBeside(1603, 700).width, 700)
  })

  it('leaves a strip of the page in sight when it lies over it', () => {
    assert.equal(widthOver(1195, null).width, 560)
    assert.equal(widthOver(503, null).width, 479)
    assert.equal(widthOver(440, null).width, 416)
    assert.equal(widthOver(1195, 1040).width, 1040)
    assert.equal(widthOver(855, 1040).width, 831)
  })

  it('goes between the standard and the large width, which follow the window', () => {
    assert.equal(otherWidth(574, 1195), 779)
    assert.equal(otherWidth(779, 1195), 574)
    assert.equal(otherWidth(640, 1195), 574)
    assert.equal(wantedFrom(574, 1195), null)
    assert.equal(wantedFrom(779, 1195), 'large')
    assert.equal(wantedFrom(640, 1195), 640)
  })
})
