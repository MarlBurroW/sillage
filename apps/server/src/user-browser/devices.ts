import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, asc, eq, isNotNull } from 'drizzle-orm'
import { browserDevices, type Db } from '@sillage/db'
import { USER_BROWSER_LABEL_MAX } from '@sillage/protocol'

/**
 * A browser linked to an account. The secret is the HMAC key of the handshake: the daemon must
 * sign with it as well as verify, so it is kept usable rather than hashed, like webhook secrets.
 */
export interface BrowserDevice {
  id: string
  userId: string
  label: string
  secret: string
  createdAt: number
  lastSeenAt: number | null
}

export interface DeviceStore {
  get(id: string): BrowserDevice | null
  create(userId: string, label: string): BrowserDevice
  touch(id: string, at: number): void
  rename(id: string, label: string): void
  list(userId: string): BrowserDevice[]
  /** False when the device is not this account's. */
  remove(id: string, userId: string): boolean
}

/** For tests and the hub-level check; the daemon uses `DbDeviceStore`. */
export class MemoryDeviceStore implements DeviceStore {
  protected readonly devices = new Map<string, BrowserDevice>()

  get(id: string): BrowserDevice | null {
    return this.devices.get(id) ?? null
  }

  create(userId: string, label: string): BrowserDevice {
    const device: BrowserDevice = { id: randomUUID(), userId, label, secret: randomBytes(32).toString('hex'), createdAt: Date.now(), lastSeenAt: null }
    this.devices.set(device.id, device)
    return device
  }

  touch(id: string, at: number): void {
    const device = this.devices.get(id)
    if (device) device.lastSeenAt = at
  }

  rename(id: string, label: string): void {
    const device = this.devices.get(id)
    if (device) device.label = label
  }

  list(userId: string): BrowserDevice[] {
    return [...this.devices.values()].filter((device) => device.userId === userId)
  }

  remove(id: string, userId: string): boolean {
    const device = this.devices.get(id)
    if (!device || device.userId !== userId) return false
    return this.devices.delete(id)
  }
}

/** Last-seen dates move at most once a minute: a reconnecting browser must not mean a write each time. */
const TOUCH_THROTTLE_MS = 60_000

export class DbDeviceStore implements DeviceStore {
  private readonly touched = new Map<string, number>()

  constructor(private readonly db: Db) {}

  get(id: string): BrowserDevice | null {
    const row = this.db.select().from(browserDevices).where(and(eq(browserDevices.id, id), isNotNull(browserDevices.secret))).get()
    return row ? toDevice(row) : null
  }

  create(userId: string, label: string): BrowserDevice {
    const secret = randomBytes(32).toString('hex')
    const device: BrowserDevice = { id: randomUUID(), userId, label: label.slice(0, USER_BROWSER_LABEL_MAX), secret, createdAt: Date.now(), lastSeenAt: null }
    this.db.insert(browserDevices).values({ id: device.id, userId, name: device.label, tokenHash: hash(secret), secret, createdAt: device.createdAt, lastSeenAt: null }).run()
    return device
  }

  touch(id: string, at: number): void {
    if (at - (this.touched.get(id) ?? 0) < TOUCH_THROTTLE_MS) return
    this.touched.set(id, at)
    this.db.update(browserDevices).set({ lastSeenAt: at }).where(eq(browserDevices.id, id)).run()
  }

  rename(id: string, label: string): void {
    this.db.update(browserDevices).set({ name: label }).where(eq(browserDevices.id, id)).run()
  }

  list(userId: string): BrowserDevice[] {
    return this.db.select().from(browserDevices)
      .where(and(eq(browserDevices.userId, userId), isNotNull(browserDevices.secret)))
      .orderBy(asc(browserDevices.createdAt)).all().map(toDevice)
  }

  remove(id: string, userId: string): boolean {
    return this.db.delete(browserDevices).where(and(eq(browserDevices.id, id), eq(browserDevices.userId, userId))).run().changes > 0
  }
}

function toDevice(row: typeof browserDevices.$inferSelect): BrowserDevice {
  return { id: row.id, userId: row.userId, label: row.name, secret: row.secret ?? '', createdAt: row.createdAt, lastSeenAt: row.lastSeenAt }
}

/** How long a download can wait before being loaded: past this, linking takes one click instead. */
export const TICKET_TTL_MS = 30 * 60_000

/**
 * Single-use enrollment tickets, stamped into the extension the account downloads. Kept in memory:
 * they live minutes, and a restart only turns the zero-click link into the one-click fallback.
 */
export class EnrollmentTickets {
  private readonly tickets = new Map<string, { userId: string; expiresAt: number }>()

  issue(userId: string, now = Date.now()): string {
    this.sweep(now)
    const ticket = randomBytes(24).toString('base64url')
    this.tickets.set(hash(ticket), { userId, expiresAt: now + TICKET_TTL_MS })
    return ticket
  }

  /** The account the ticket was issued to, once; null when unknown, spent or expired. */
  consume(ticket: string, now = Date.now()): string | null {
    const key = hash(ticket)
    const entry = this.tickets.get(key)
    this.tickets.delete(key)
    return entry && entry.expiresAt > now ? entry.userId : null
  }

  private sweep(now: number): void {
    for (const [key, entry] of this.tickets) if (entry.expiresAt <= now) this.tickets.delete(key)
  }
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
