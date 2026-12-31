import type { Theme } from './protocol.js'

export interface Link {
  instance: string
  deviceId: string
  /** Hex HMAC key shared with the daemon; it never travels after enrollment. */
  secret: string
}

export interface Profile {
  link: Link
  enabled: boolean
  label?: string
  theme?: Theme
}

export interface SavedProfiles extends Partial<Profile> {
  profiles?: Profile[]
}

/** One device per origin. An empty list also records that the last link was forgotten. */
export function profilesOf(saved: SavedProfiles): Profile[] {
  if (saved.profiles) return saved.profiles
  const { link, enabled = false, label, theme } = saved
  return link ? [{ link, enabled, label, theme }] : []
}

export function sameLink(a: Link, b: Link): boolean {
  return a.instance === b.instance && a.deviceId === b.deviceId && a.secret === b.secret
}

/** A fresh ticket may belong to a different account even at the same address. */
export function withLink(profiles: Profile[], link: Link): Profile[] {
  return [...profiles.filter((profile) => profile.link.instance !== link.instance), { link, enabled: false }]
}
