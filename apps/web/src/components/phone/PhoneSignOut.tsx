import { useTranslate } from '../../lib/i18n'
import { useCapability } from '../../lib/instance'
import { useLogout } from '../../lib/session'
import { usePhoneLayout } from '../../lib/viewport'
import { ListGroup, ListRow } from '../ui'

/** At the foot of one's account: a computer has it in the menu of the rail. */
export function PhoneSignOut() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  // Without a password, signing out would leave an unusable login page.
  const passwordAuth = useCapability('passwordAuth')
  const logout = useLogout()
  if (!phone || !passwordAuth) return null
  return <ListGroup><ListRow critical title={t('shell.logout')} disabled={logout.isPending} onClick={() => logout.mutate()} data-sign-out="" /></ListGroup>
}
