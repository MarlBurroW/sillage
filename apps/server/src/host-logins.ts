import type { DeviceLoginStatusDto, HostLoginAgent, HostLoginDto } from '@sillage/protocol'

/**
 * Key under which a login service tracks the host sign-in next to its accounts. Account ids are
 * UUIDs, so it never names one.
 */
export const HOST_LOGIN_KEY = ':host'

/** What each device-code login service offers for its CLI's own home. */
export interface HostLoginProvider {
  /** Reads the home without a network call: what is stored, not whether upstream still takes it. */
  hostState(): Promise<Pick<HostLoginDto, 'state' | 'identity'>>
  startHostLogin(): Promise<DeviceLoginStatusDto>
  status(key: string): DeviceLoginStatusDto
  cancel(key: string): Promise<void>
}

/** Listeners told when a host sign-in completed, so idle runners restart on it. */
export class HostSignInListeners {
  private readonly listeners: (() => void | Promise<void>)[] = []

  add(listener: () => void | Promise<void>): void {
    this.listeners.push(listener)
  }

  async fire(): Promise<void> {
    for (const listener of this.listeners) await Promise.resolve(listener()).catch(() => {})
  }
}

/** Host sign-in of every CLI that has one, for the routes. */
export class HostLogins {
  constructor(private readonly providers: Record<HostLoginAgent, HostLoginProvider>) {}

  async read(agent: HostLoginAgent): Promise<HostLoginDto> {
    const provider = this.providers[agent]
    const stored = await provider.hostState().catch(() => ({ state: 'unavailable' as const, identity: null }))
    return { agent, ...stored, login: provider.status(HOST_LOGIN_KEY) }
  }

  async start(agent: HostLoginAgent): Promise<HostLoginDto> {
    await this.providers[agent].startHostLogin()
    return this.read(agent)
  }

  async cancel(agent: HostLoginAgent): Promise<void> {
    await this.providers[agent].cancel(HOST_LOGIN_KEY)
  }
}
