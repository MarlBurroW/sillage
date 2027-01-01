import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lanAddresses, localHost, preferredAddress } from '../src/machines/addresses.js'
import { acceptsAddress, machineOrigin } from '../src/machines/transport.js'

test('a private address follows one unambiguous DHCP renewal on the chosen adapter and subnet only', () => {
  const first = '192.168.201.1'
  const second = '192.168.201.3'
  const entry = (address: string, mac = '54:11:24:55:88:ff') => ({ address, internal: false, cidr: address + '/24', mac })
  const original = lanAddresses({ en0: [entry(first)] })[0]!
  assert.ok(original.binding)
  assert.ok(!JSON.stringify(original).includes(entry(first).mac))
  assert.equal(preferredAddress(original, lanAddresses({ en0: [entry(first), entry(second)] })), first)
  assert.equal(preferredAddress(original, lanAddresses({ en0: [entry(second)] })), second)
  for (const choices of [
    { en1: [entry(second)] }, { en0: [entry('192.168.202.1')] }, { en0: [entry(first, '54:11:24:77:88:ff')] },
    { en0: [entry(second), entry('192.168.201.4')] }, { en0: [entry('8.8.8.8')] }, { en0: [entry(second, '00:00:00:00:00:00')] },
    { en0: [entry(second)], en1: [entry(second)] }, { en0: [{ ...entry(second), internal: true }] },
  ]) assert.equal(preferredAddress(original, lanAddresses(choices)), undefined)
  assert.equal(preferredAddress({ address: first }, lanAddresses({ en0: [entry(second)] })), undefined)
  assert.equal(preferredAddress({ address: first }, lanAddresses({ en0: [entry(first)] })), first)
})

test('a local name and a manual IP both lead to a single private IPv4 address', async () => {
  const address = '192.168.201.1'
  assert.equal(await localHost(address, async () => { throw new Error('an IP needs no lookup') }), address)
  assert.equal(await localHost('Studio.local.', async (name, allowed, family) => {
    assert.equal(name, 'studio.local')
    assert.equal(family, 4)
    assert.ok(allowed(address))
    assert.ok(!allowed('127.0.0.1'))
    assert.ok(!allowed('1.1.1.1'))
    return { address, family: 4 }
  }), address)
  for (const host of ['1.1.1.1', '::1', 'studio:443', 'https://studio.local', 'host@studio', 'studio.local/path', '-studio']) {
    await assert.rejects(localHost(host, async () => ({ address, family: 4 })), { code: 'machine_host' })
  }
  await assert.rejects(localHost('other', async () => ({ address: '1.1.1.1', family: 4 })), { code: 'machine_host' })
  await assert.rejects(localHost('offline', async () => null), { code: 'machine_host' })
})

test('a machine has exactly one HTTPS origin without a path, credentials or port', () => {
  for (const host of ['https://mac.example.ts.net', 'https://code.example.org']) assert.equal(machineOrigin(host), host)
  for (const host of ['http://example.org', 'https://127.0.0.1', 'https://localhost', 'https://host@site.org',
    'https://site.org:1234', 'https://site.org/', 'https://site.org?q=a', 'https://site.org#token', 'https://site.org\\@other.org']) {
    assert.equal(machineOrigin(host), null, host)
  }
})

test('only Tailscale names may resolve into the tailnet, and only there', () => {
  for (const ip of ['100.64.0.1', '100.127.255.254', 'fd7a:115c:a1e0::1']) {
    assert.ok(acceptsAddress('mac.example.ts.net', ip))
    assert.ok(!acceptsAddress('mac.examplets.net', ip))
  }
  for (const ip of ['10.0.0.1', '192.168.0.1', '::1', '::ffff:127.0.0.1', '169.254.169.254']) {
    assert.ok(!acceptsAddress('pc.example.ts.net', ip))
    assert.ok(!acceptsAddress('example.org', ip))
  }
  assert.ok(acceptsAddress('example.org', '1.1.1.1'))
  assert.ok(!acceptsAddress('pc.example.ts.net', '1.1.1.1'))
})
