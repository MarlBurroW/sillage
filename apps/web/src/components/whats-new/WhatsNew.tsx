import { Suspense, useEffect, useRef } from 'react'
import { compareVersions } from '@sillage/protocol'
import { lazyWithReload } from '../../lib/lazy-reload'
import { queryKeys } from '../../lib/query-keys'
import { useVersionInfo } from '../../lib/system'
import { pushToast } from '../../lib/toasts'
import { useAnswered } from '../../lib/use-answered'
import { useUpdateWhatsNew, useUserSettings } from '../../lib/user-settings'
import { closeWhatsNew, openWhatsNew, planWhatsNew, useWhatsNewRequest } from '../../lib/whats-new'

const WhatsNewDialog = lazyWithReload(() => import('./WhatsNewDialog').then((module) => ({ default: module.WhatsNewDialog })))

/**
 * Mounted with the shell. Once the account and the installed version are known, decides once per
 * page what this update shows (see `planWhatsNew`); nothing is loaded until the window opens.
 */
export function WhatsNew() {
  const { data: settings } = useUserSettings()
  // Not from what the last visit left on the device (lib/local-store.ts): it may predate the very
  // closing of this window, which would open again.
  const answered = useAnswered(queryKeys.userSettings.root())
  const { data: info } = useVersionInfo()
  const update = useUpdateWhatsNew()
  const request = useWhatsNewRequest()
  const planned = useRef(false)

  useEffect(() => {
    if (planned.current || !answered || !settings || !info) return
    const { whatsNew } = settings
    const plan = planWhatsNew({ installed: info.version, state: whatsNew })
    planned.current = true
    if (plan.kind === 'record') update.mutate({ ...whatsNew, lastSeenVersion: plan.version })
    else if (plan.kind === 'toast') {
      // A toast is seen once shown: nothing in it is lost, the notes stay in settings.
      pushToast({ kind: 'appUpdated', range: plan.range })
      update.mutate({ ...whatsNew, lastSeenVersion: plan.range.to })
    } else if (plan.kind === 'window') openWhatsNew(plan.range)
  }, [answered, settings, info, update])

  if (!request) return null
  const close = () => {
    closeWhatsNew()
    const state = settings?.whatsNew
    // Closing in any way counts as seen; a window reopened from settings never moves the mark back.
    if (state && (state.lastSeenVersion === null || compareVersions(request.to, state.lastSeenVersion) > 0)) {
      update.mutate({ ...state, lastSeenVersion: request.to })
    }
  }
  return (
    <Suspense fallback={null}>
      <WhatsNewDialog range={request} onClose={close} />
    </Suspense>
  )
}
