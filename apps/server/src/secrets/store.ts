import { eq } from 'drizzle-orm'
import { secrets, type Db } from '@sillage/db'
import { decryptValue, encryptValue } from './cipher.js'

/** Instance secret store encrypted at rest by `cipher.ts`, which documents protection boundaries. */
export class SecretStore {
  private readonly listeners: ((name: string) => void)[] = []

  constructor(
    private readonly db: Db,
    private readonly key: Buffer,
  ) {}

  /** Told the name of each secret written or deleted, for what was started with its former value. */
  onChange(listener: (name: string) => void): void {
    this.listeners.push(listener)
  }

  private changed(name: string): void {
    for (const listener of this.listeners) listener(name)
  }

  /** Names and dates only: values leave here solely through resolve. */
  list(): { name: string; createdAt: number; updatedAt: number }[] {
    return this.db
      .select({
        name: secrets.name,
        createdAt: secrets.createdAt,
        updatedAt: secrets.updatedAt,
      })
      .from(secrets)
      .orderBy(secrets.name)
      .all()
  }

  /** Existence without decryption, for forms that must know whether a value is still needed. */
  has(name: string): boolean {
    return this.db.select({ name: secrets.name }).from(secrets).where(eq(secrets.name, name)).get() !== undefined
  }

  /** Writes or replaces secrets in full; partial edits are unsupported. */
  put(name: string, value: string): void {
    const encrypted = encryptValue(this.key, value)
    const now = Date.now()

    this.db
      .insert(secrets)
      .values({ name, ...encrypted, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: secrets.name,
        set: { ...encrypted, updatedAt: now },
      })
      .run()
    this.changed(name)
  }

  delete(name: string): boolean {
    const existing = this.db.select().from(secrets).where(eq(secrets.name, name)).get()
    if (!existing) return false
    this.db.delete(secrets).where(eq(secrets.name, name)).run()
    this.changed(name)
    return true
  }

  /** `undefined` for nonexistent secrets; throws for existing undecryptable rows. */
  resolve(name: string): string | undefined {
    const row = this.db.select().from(secrets).where(eq(secrets.name, name)).get()
    if (!row) return undefined

    try {
      return decryptValue(this.key, row)
    } catch (err) {
      throw new Error(
        `Le secret « ${name} » n'a pas pu être déchiffré : ${err instanceof Error ? err.message : String(err)}. ` +
          'La clé de chiffrement ne correspond pas à la base, ou la ligne a été modifiée.',
      )
    }
  }
}
