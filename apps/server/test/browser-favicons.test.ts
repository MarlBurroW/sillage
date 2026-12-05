import assert from 'node:assert/strict'
import { test } from 'node:test'
import { declaredIcons, imageType, isPublicAddress, validFaviconHost } from '../src/browser/favicons.js'

test('icons are fetched from public addresses only', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.10', '169.254.169.254', '100.127.109.72', '0.0.0.0', '::1', '::', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::a00:1']) {
    assert.equal(isPublicAddress(address), false, address)
  }
  for (const address of ['140.82.112.3', '8.8.8.8', '2606:4700::6810:84e5']) assert.equal(isPublicAddress(address), true, address)
  assert.equal(isPublicAddress('github.com'), false, 'a name is resolved first')
})

test('an icon is recognised by its bytes, whatever the server says', () => {
  assert.equal(imageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])), 'image/png')
  assert.equal(imageType(Buffer.from([0, 0, 1, 0, 1, 0, 16, 16])), 'image/x-icon')
  assert.equal(imageType(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')), 'image/svg+xml')
  assert.equal(imageType(Buffer.from('<!DOCTYPE html><html><body>Not found</body></html>')), null)
  assert.equal(imageType(Buffer.from('GIF89a......')), 'image/gif')
})

test('a page\'s declared icons, best first for a small display', () => {
  const html = `<head>
    <link rel="apple-touch-icon" href="/apple.png" sizes="180x180">
    <link rel="mask-icon" href="/mask.svg">
    <link rel="icon" type="image/png" sizes="16x16" href="/16.png">
    <link rel='icon' sizes='32x32' href='https://cdn.example.com/32.png'>
    <link href="/vector.svg" rel="icon" type="image/svg+xml">
  </head>`
  assert.deepEqual(declaredIcons(html, 'https://www.example.com/home'), [
    'https://cdn.example.com/32.png',
    'https://www.example.com/vector.svg',
    'https://www.example.com/16.png',
    'https://www.example.com/apple.png',
  ])
})

test('icon hosts are names or addresses, with an optional port', () => {
  for (const host of ['github.com', 'www.linkedin.com', 'example.com:8443', '140.82.112.3']) assert.equal(validFaviconHost(host), true, host)
  for (const host of ['localhost', 'not a host', '../etc/passwd', 'a/b.com', '']) assert.equal(validFaviconHost(host), false, host)
})
