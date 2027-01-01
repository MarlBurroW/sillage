import type { MachineActivity } from '@sillage/protocol'
import { Monitor } from 'lucide-react'
import { ProjectMark } from '../ProjectMark'
import { cx } from '../ui'

type Project = MachineActivity['projects'][number]

/** Leave the activity corner free: bottom right in the rail, top right on the phone. */
export function RemoteProjectMark({ project, size }: { project: Project; size?: number }) {
  const large = size && size >= 40
  return (
    <span aria-hidden className="relative inline-flex shrink-0" data-remote-mark="">
      <ProjectMark project={{ ...project, image: null }} size={size} />
      <span className={cx('absolute -right-1 grid place-items-center rounded bg-ink text-surface ring-[1.5px] ring-surface',
        large ? 'size-5 -bottom-0.5' : size ? 'size-3.5 -bottom-1' : 'size-4 -top-1')}>
        <Monitor size={large ? 14 : 12} strokeWidth={2.3} />
      </span>
    </span>
  )
}
