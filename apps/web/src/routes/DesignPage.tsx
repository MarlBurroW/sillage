import { DeskKit } from '../components/DeskKit'
import { PhoneKit } from '../components/PhoneKit'
import { usePhoneLayout } from '../lib/viewport'

/** The parts every page is made of, all on one address, each layout with its own. */
export function DesignPage() {
  return usePhoneLayout() ? <PhoneKit /> : <DeskKit />
}
