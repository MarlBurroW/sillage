import mdns from 'multicast-dns'
import { hostname } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { LAN_PORT, localAddresses, privateAddress } from './addresses.js'

const TYPE = '_sillage._tcp.local'
function network(address: string) {
  const socket = mdns({ interface: address, bind: '0.0.0.0', ttl: 1 })
  socket.on('error', () => { /* The entered address still works without multicast. */ })
  return socket
}

export function machineName() {
  return hostname().split('.')[0]!.replace(/[^a-z0-9-]/gi, '-').slice(0, 60) || 'Sillage'
}

// Publish only the selected address, never other interfaces, users, project names or credentials.
export function advertise(address: string) {
  const socket = network(address)
  const name = machineName()
  const instance = name + '.' + TYPE
  const target = name + '.local'
  socket.on('query', (packet, remote) => {
    if (!privateAddress(remote.address) || !packet.questions?.some(q => q.type === 'PTR' && q.name === TYPE)) return
    socket.respond({
      answers: [{ name: TYPE, type: 'PTR', data: instance, ttl: 30 }],
      additionals: [
        { name: instance, type: 'SRV', data: { port: LAN_PORT, target, weight: 0, priority: 0 }, ttl: 30 },
        { name: target, type: 'A', data: address, ttl: 30 },
      ],
    })
  })
  return () => socket.destroy()
}

// Discovery is a hint, never a trust decision. The invitation supplies the TLS identity.
export async function discover() {
  const own = localAddresses()
  const found = new Map<string, string>()
  const sockets: mdns.MulticastDNS[] = []
  try {
    for (const address of own) {
      const socket = network(address)
      sockets.push(socket)
      socket.on('response', (packet, remote) => {
        if (!privateAddress(remote.address) || own.includes(remote.address) || found.size >= 32) return
        const record = packet.answers?.find(a => a.type === 'PTR' && a.name === TYPE)
        if (record?.type !== 'PTR' || !record.data.endsWith('.' + TYPE)) return
        const name = record.data.split('.')[0]!
        if (/^[a-z0-9-]{1,60}$/i.test(name)) found.set(remote.address, name)
      })
      socket.query(TYPE, 'PTR')
    }
    if (sockets.length) await delay(1800)
    return Array.from(found, ([address, name]) => ({ address, name }))
  } finally { for (const socket of sockets) socket.destroy() }
}
