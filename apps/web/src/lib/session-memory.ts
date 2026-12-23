import type { SessionMemoryReason } from '@sillage/protocol'
import { formatBytes } from './format'
import type { translate } from './i18n'

/** Why a session's process ended for memory, or may soon: the thread's notice and the notification say it alike. */
export function sessionMemoryText({ reason, limitMb }: { reason: SessionMemoryReason; limitMb: number | null }, t: typeof translate): string {
  return t(`sessionMemory.reason.${reason}`, { limit: limitMb === null ? '' : formatBytes(limitMb * 1024 ** 2) })
}
