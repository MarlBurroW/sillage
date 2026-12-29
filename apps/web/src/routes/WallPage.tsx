import { ActivityScreen } from '../components/phone/ActivityScreen'
import { DeskWall } from '../components/wall/DeskWall'
import { PhoneWall } from '../components/wall/PhoneWall'
import { activityForm } from '../lib/activity-form'
import { usePhoneLayout } from '../lib/viewport'
import '../styles/wall.css'

/** Activity's page: the wall of cards, or on a phone the list it stands behind. */
export function WallPage() {
  const phone = usePhoneLayout()
  const form = activityForm.use()
  if (!phone) return <DeskWall />
  return form === 'list' ? <ActivityScreen /> : <PhoneWall />
}
