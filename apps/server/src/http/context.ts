import type { ApiTokenRow, UserRow } from '@sillage/db'
import type { LifecycleRegistry } from '../lifecycle/registry.js'
import type { RemoteAccessService } from '../remote-access/service.js'

// Routes still import it from here; services import `../context.js` directly.
export type { AppContext } from '../context.js'

declare module 'fastify' {
  interface FastifyInstance {
    /** Desktop remote access through Tailscale Serve; null on the server profile. */
    remoteAccess: RemoteAccessService | null
    /** What only the HTTP application uses, the server last: started after the daemon's services, stopped after them (`buildApp`). */
    lifecycle: LifecycleRegistry
  }
  interface FastifyRequest {
    /** Set by the authentication hook; absent on public routes. */
    user?: UserRow
    /**
     * API token presented as Bearer by machine callers. `user` then holds its
     * owner: tokens borrow identities rather than create them.
     */
    apiToken?: ApiTokenRow
    /**
     * Tailnet login Tailscale Serve vouched for, set by the desktop guard. Absent means a
     * local request; the authentication hook opens a session for it when cookies carry none.
     */
    tailnetLogin?: string
  }
}
