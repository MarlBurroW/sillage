import type { WhatsNewRange } from '../../lib/whats-new'
import { usePhoneLayout } from '../../lib/viewport'
import { DeskWhatsNew } from './DeskWhatsNew'
import { PhoneWhatsNew } from './PhoneWhatsNew'

/** The window shown after an update, and opened again from the release notes. */
export function WhatsNewDialog(props: { range: WhatsNewRange; onClose: () => void }) {
  return usePhoneLayout() ? <PhoneWhatsNew {...props} /> : <DeskWhatsNew {...props} />
}
