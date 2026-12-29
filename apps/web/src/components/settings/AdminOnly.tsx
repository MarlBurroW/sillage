import { Lock } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { ListBones, StateTile } from '../ui'
import { SettingsHeader } from './SettingsKit'

/**
 * What a member finds, on larger screens, at the address of a section the list does not show them:
 * under the section's own bar, and only once the account is known, or an administrator would read it
 * for a blink at each reload.
 */
export function AdminOnly({ page, text }: { page: string; text: string }) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  return (
    <>
      <SettingsHeader title={page} />
      {me ? <StateTile icon={<Lock size={22} />} title={t('cliUpdates.adminOnly.short')} text={text} /> : <ListBones />}
    </>
  )
}
