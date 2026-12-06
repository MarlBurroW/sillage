import assert from 'node:assert/strict'
import type { IncomingHttpHeaders } from 'node:http'
import { test } from 'node:test'
import { allowFramingBy, frameOpener } from '../src/previews/frame-policy.js'

const SILLAGE = 'https://sillage.example.test'

function framed(headers: IncomingHttpHeaders, openers = [SILLAGE]): IncomingHttpHeaders {
  const copy = { ...headers }
  allowFramingBy(copy, openers)
  return copy
}

test('preview frame policy: the opener joins the app’s frame-ancestors, other directives untouched', () => {
  const out = framed({ 'content-security-policy': "default-src 'self'; frame-ancestors 'self' https://a.test; img-src *" })
  assert.equal(out['content-security-policy'], `default-src 'self'; frame-ancestors 'self' https://a.test ${SILLAGE}; img-src *`)
})

test('preview frame policy: \'none\' gives way to the opener, an origin already listed is not repeated', () => {
  assert.equal(framed({ 'content-security-policy': "frame-ancestors 'none'" })['content-security-policy'], `frame-ancestors ${SILLAGE}`)
  assert.equal(framed({ 'content-security-policy': `frame-ancestors ${SILLAGE}` })['content-security-policy'], `frame-ancestors ${SILLAGE}`)
})

test('preview frame policy: X-Frame-Options becomes the matching frame-ancestors', () => {
  const same = framed({ 'x-frame-options': 'SAMEORIGIN' })
  assert.equal(same['x-frame-options'], undefined)
  assert.equal(same['content-security-policy'], `frame-ancestors 'self' ${SILLAGE}`)
  assert.equal(framed({ 'x-frame-options': 'DENY' })['content-security-policy'], `frame-ancestors ${SILLAGE}`)
  // Conflicting values deny; an unknown one never blocked anything, so nothing is added.
  assert.equal(framed({ 'x-frame-options': 'SAMEORIGIN, DENY' })['content-security-policy'], `frame-ancestors ${SILLAGE}`)
  assert.equal(framed({ 'x-frame-options': 'ALLOW-FROM https://x.test' })['content-security-policy'], undefined)
})

test('preview frame policy: a CSP without frame-ancestors gets one from X-Frame-Options, as a policy of its own', () => {
  const out = framed({ 'content-security-policy': "script-src 'self'", 'x-frame-options': 'SAMEORIGIN' })
  assert.equal(out['content-security-policy'], `script-src 'self', frame-ancestors 'self' ${SILLAGE}`)
  // With frame-ancestors present, browsers already ignored X-Frame-Options: it just goes.
  const both = framed({ 'content-security-policy': "frame-ancestors 'self'", 'x-frame-options': 'DENY' })
  assert.equal(both['content-security-policy'], `frame-ancestors 'self' ${SILLAGE}`)
  assert.equal(both['x-frame-options'], undefined)
})

test('preview frame policy: an app without a frame policy, or no opener, is left alone', () => {
  assert.deepEqual(framed({ 'content-type': 'text/html' }), { 'content-type': 'text/html' })
  const headers = { 'x-frame-options': 'DENY' }
  assert.deepEqual(framed(headers, []), headers)
})

test('preview frame policy: only an http(s) origin may become a frame source', () => {
  assert.equal(frameOpener(SILLAGE), SILLAGE)
  assert.equal(frameOpener('http://localhost:7317'), 'http://localhost:7317')
  assert.equal(frameOpener(undefined), null)
  assert.equal(frameOpener('null'), null)
  assert.equal(frameOpener('https://sillage.example.test/path'), null)
  assert.equal(frameOpener("https://a.test; script-src *"), null)
  assert.equal(frameOpener('chrome-extension://abc'), null)
})
