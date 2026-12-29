import { useState } from 'react'
import type { ScheduledTaskDto } from '@sillage/protocol'
import { lastActualRun, runUnderWay, useRunSchedule, useUpdateSchedule } from '../../lib/schedules'

/** What the lines of a list, their menus and an automation's page do with a task, and what comes of it. */
export interface TaskActs {
  /** Asked for, or already going: nothing more to start. */
  running: (task: ScheduledTaskDto) => boolean
  /** On or off, as it was just asked: the switch does not wait for the server. */
  on: (task: ScheduledTaskDto) => boolean
  /** What was refused last, until something else is asked of that task. */
  refused: (task: ScheduledTaskDto) => string | null
  run: (task: ScheduledTaskDto, options?: { skipCheck?: boolean }) => void
  toggle: (task: ScheduledTaskDto) => void
}

/**
 * One for a whole list: a key, a switch and a menu of the same line then agree on what is under way.
 * Kept by task, as several can be asked something at once.
 */
export function useTaskActs(): TaskActs {
  const start = useRunSchedule()
  const update = useUpdateSchedule()
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set())
  const [asked, setAsked] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map())
  const tell = (id: string, error: unknown) => setErrors((now) => {
    const next = new Map(now)
    if (error) next.set(id, error instanceof Error ? error.message : String(error))
    else next.delete(id)
    return next
  })

  return {
    running: (task) => starting.has(task.id) || runUnderWay(lastActualRun(task)),
    on: (task) => asked.get(task.id) ?? task.enabled,
    refused: (task) => errors.get(task.id) ?? null,
    run: ({ id }, { skipCheck = false } = {}) => {
      tell(id, null)
      setStarting((now) => new Set(now).add(id))
      start.mutateAsync({ id, skipCheck }).catch((error: unknown) => tell(id, error)).finally(() => setStarting((now) => {
        const next = new Set(now)
        next.delete(id)
        return next
      }))
    },
    toggle: (task) => {
      const { id } = task
      const enabled = !(asked.get(id) ?? task.enabled)
      tell(id, null)
      setAsked((now) => new Map(now).set(id, enabled))
      update.mutateAsync({ id, enabled }).catch((error: unknown) => tell(id, error)).finally(() => setAsked((now) => {
        const next = new Map(now)
        // Pressed again meanwhile: the last wish stands until its own answer.
        if (next.get(id) === enabled) next.delete(id)
        return next
      }))
    },
  }
}
