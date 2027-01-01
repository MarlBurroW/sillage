import { Maximize2, X } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { PageKey } from '../ui'

export function WallKeys({ path, close }: { path: string; close: () => void }) {
  const t = useTranslate()
  return <>
    <PageKey icon={<Maximize2 size={18} />} label={t('wall.session.page')} to={path} />
    <PageKey icon={<X size={18} />} label={t('common.close')} onClick={close} />
  </>
}
