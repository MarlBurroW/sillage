import type { ProjectDto } from '@sillage/protocol'
import { Check, Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import type { RailProjects } from '../../lib/rail-projects'
import { usePhoneLayout } from '../../lib/viewport'
import { TooltipButton } from '../ui/Tooltip'
import { cx } from '../ui'

/**
 * Adds a project to the rail or takes it off, in words: wherever projects are listed, this is the
 * one control for it, so nobody has to guess which gesture fills the rail.
 */
export function RailToggle({ project, rail }: { project: ProjectDto; rail: RailProjects }) {
  const kept = rail.isKept(project.id)
  return <RailToggleButton id={project.id} name={project.name} kept={kept} locked={kept && !rail.canRemove} toggle={() => rail.setKept(project, !kept)} />
}

export function RailToggleButton({ id, name, kept, locked = false, toggle }: {
  id: string; name: string; kept: boolean; locked?: boolean; toggle: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  // A click that adds must be answered by "in the rail", not by the offer to undo it under the
  // same pointer: the swap waits until the pointer has left once.
  const [settled, setSettled] = useState(true)
  const swaps = kept && !locked && settled
  const label = t(kept ? phone ? 'phoneNav.projects.kept' : 'shell.rail.toggle.kept' : 'shell.rail.toggle.add')
  const action = t(kept ? (phone ? 'phoneNav.projects.removeNamed' : 'shell.rail.toggle.removeNamed') : phone ? 'phoneNav.projects.addNamed' : 'shell.rail.toggle.addNamed', { name })
  return (
    <TooltipButton
      type="button"
      data-rail-toggle={id}
      aria-pressed={kept}
      aria-disabled={locked || undefined}
      aria-label={action.startsWith(label) ? action : label + ' · ' + action}
      title={locked ? t(phone ? 'phoneNav.projects.last' : 'shell.rail.toggle.last') : undefined}
      // The visible words already say it: a tooltip would repeat the button.
      tooltipDisabled={locked ? undefined : true}
      onClick={() => { if (!locked) { setSettled(false); toggle() } }}
      onPointerLeave={() => setSettled(true)}
      className={cx(
        'group/toggle inline-grid h-7 shrink-0 items-center rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors pointer-coarse:h-9',
        // One width for the three words: nothing in the line moves as they follow one another.
        !phone && 'min-w-24 justify-center px-1!',
        'outline-none focus-visible:ring-2 focus-visible:ring-accent',
        kept ? 'text-ink-faint' : phone ? 'bg-accent-wash text-ink hover:bg-accent hover:text-accent-ink' : 'surface border border-line text-ink hover:border-line-strong',
        swaps && 'hover:bg-critical/12 hover:text-critical',
        locked && 'cursor-default',
      )}
    >
      {kept ? (
        // Both labels share one cell, so the button keeps its width when hover swaps them.
        <>
          <span className={cx('col-start-1 row-start-1 inline-flex items-center justify-center gap-1', swaps && 'group-hover/toggle:invisible')}><Check size={13} className={phone ? 'text-accent' : 'roomy:size-3.5'} />{label}</span>
          <span aria-hidden className={cx('invisible col-start-1 row-start-1 inline-flex items-center justify-center gap-1', swaps && 'group-hover/toggle:visible')}><Minus size={13} className="roomy:size-3.5" />{t('shell.rail.toggle.remove')}</span>
        </>
      ) : (
        <span className="inline-flex items-center justify-center gap-1">{phone ? <Plus size={13} /> : null}{label}</span>
      )}
    </TooltipButton>
  )
}
