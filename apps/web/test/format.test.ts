import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatAgo, formatBytes, formatClock, formatCompactCount, formatContextWindow, formatCount, formatDuration, formatMinutes, formatTokens, formatUsd } from '../src/lib/format'

/**
 * French separates with no-break spaces, narrow or not depending on the ICU version and the unit:
 * compare them as plain spaces, the digits and separators are what these tests are about.
 */
const plain = (text: string) => text.replace(/[  ]/g, ' ')

test('counts are grouped the language’s way', () => {
  const values = [0, 999, 1000, 1500, 1e6, -1500, NaN]
  assert.deepEqual(values.map((value) => formatCount(value, 'en')), ['0', '999', '1,000', '1,500', '1,000,000', '-1,500', 'NaN'])
  assert.deepEqual(values.map((value) => plain(formatCount(value, 'fr'))), ['0', '999', '1 000', '1 500', '1 000 000', '-1 500', 'NaN'])
})

test('compact counts name billions in each language', () => {
  const values = [0, 999, 1000, 1500, 1e6, 1.2e9]
  assert.deepEqual(values.map((value) => formatCompactCount(value, 'en')), ['0', '999', '1K', '1.5K', '1M', '1.2B'])
  assert.deepEqual(values.map((value) => plain(formatCompactCount(value, 'fr'))), ['0', '999', '1 k', '1,5 k', '1 M', '1,2 Md'])
})

test('token counts keep one decimal and a French comma', () => {
  const values = [0, 999, 1000, 1500, 999_949, 999_950, 1e6, 1_234_567]
  assert.deepEqual(values.map((value) => formatTokens(value, 'en')), ['0', '999', '1.0 k', '1.5 k', '999.9 k', '1.0 M', '1.0 M', '1.2 M'])
  assert.deepEqual(values.map((value) => plain(formatTokens(value, 'fr'))), ['0', '999', '1,0 k', '1,5 k', '999,9 k', '1,0 M', '1,0 M', '1,2 M'])
  assert.equal(formatTokens(NaN, 'en'), 'NaN')
})

test('whole token counts round the thousands and still promote to millions', () => {
  const whole = (value: number, lang: string) => plain(formatTokens(value, lang, { whole: true }))
  assert.deepEqual([999, 1000, 1500, 999_499, 999_500, 1_500_000].map((value) => whole(value, 'en')), ['999', '1 k', '2 k', '999 k', '1.0 M', '1.5 M'])
  assert.equal(whole(1_500_000, 'fr'), '1,5 M')
})

test('context windows read as model lists write them', () => {
  assert.deepEqual([200_000, 1_000_000, 1_050_000].map(formatContextWindow), ['200k', '1M', '1.05M'])
})

test('sizes use the language’s units and decimal separator', () => {
  const values = [0, 1, 999, 1024, 1536, 1_048_000, 1_048_100, 1.5 * 1024 ** 2, 3 * 1024 ** 3]
  assert.deepEqual(values.map((value) => formatBytes(value, 'en')), ['0 bytes', '1 byte', '999 bytes', '1 kB', '2 kB', '1,023 kB', '1.0 MB', '1.5 MB', '3.0 GB'])
  assert.deepEqual(values.map((value) => plain(formatBytes(value, 'fr'))), ['0 octet', '1 octet', '999 octets', '1 ko', '2 ko', '1 023 ko', '1,0 Mo', '1,5 Mo', '3,0 Go'])
})

test('durations name minutes and write seconds the language’s way', () => {
  const values = [0, 999, 1000, 1500, 59_949, 59_950, 119_600, 1e6]
  assert.deepEqual(values.map((value) => formatDuration(value, 'en')), ['0 ms', '999 ms', '1 s', '1.5 s', '59.9 s', '1 min 00 s', '2 min 00 s', '16 min 40 s'])
  assert.deepEqual(values.map((value) => formatDuration(value, 'fr')), ['0 ms', '999 ms', '1 s', '1,5 s', '59,9 s', '1 min 00 s', '2 min 00 s', '16 min 40 s'])
})

test('a duration that rounds to a whole second reads in seconds', () => {
  // Medians of two runs end in .5: neither unit shows a value that is already the next one.
  assert.deepEqual([999.4, 999.5, 59_949.5].map((value) => formatDuration(value, 'en')), ['999 ms', '1 s', '59.9 s'])
  assert.equal(formatDuration(999.5, 'fr'), '1 s')
})

test('the turn clock reads like a clock, without decimals that flicker each second', () => {
  assert.equal(formatClock(0), '0:00')
  assert.equal(formatClock(134_900), '2:14')
  assert.equal(formatClock(3_734_000), '1:02:14')
  assert.equal(formatClock(-5), '0:00')
})

test('minute limits name hours once they reach one', () => {
  assert.deepEqual([1, 20, 59, 60, 90, 120, 240].map(formatMinutes), ['1 min', '20 min', '59 min', '1 h', '1 h 30 min', '2 h', '4 h'])
})

test('ages round down to the useful unit', () => {
  assert.equal(formatAgo(59_999), '< 1 min')
  assert.equal(formatAgo(60_000), '1 min')
  assert.equal(formatAgo(59 * 60_000 + 59_999), '59 min')
  assert.equal(formatAgo(125 * 60_000), '2 h')
})

test('dollar precision follows the amount', () => {
  assert.equal(formatUsd(0, 'en'), '$0.00')
  assert.equal(formatUsd(0.0042, 'en'), '$0.004')
  assert.equal(formatUsd(0.42, 'en'), '$0.420')
  assert.equal(formatUsd(12.345, 'en'), '$12.35')
  assert.equal(formatUsd(1234.5, 'en'), '$1,235')
  assert.equal(plain(formatUsd(0.42, 'fr')), '0,420 $US')
  assert.equal(plain(formatUsd(1234.5, 'fr')), '1 235 $US')
})

test('trimmed dollars drop the trailing zeros an axis does not need', () => {
  assert.deepEqual([0, 0.05, 0.42, 0.0042, 2.5].map((value) => formatUsd(value, 'en', { trim: true })), ['$0.00', '$0.05', '$0.42', '$0.004', '$2.50'])
})
