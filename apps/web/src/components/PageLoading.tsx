import { SearchX } from 'lucide-react'
import { useContext, type ComponentPropsWithRef } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { usePhoneBack } from '../lib/phone-nav'
import { usePhoneLayout } from '../lib/viewport'
import { NavColumnUnfoldButton } from './NavColumnUnfoldButton'
import { SettingsBarContext, SettingsHeader } from './settings/SettingsKit'
import { Button } from './ui/Button'
import { EmptyState } from './ui/feedback'
import { LoadError, LoadingStatus, Skeleton } from './ui/Loading'
import { Screen, ScreenHeader } from './ui/ScreenHeader'

/**
 * On a phone, the bar of a page that has no more to say than this: its chevron is where the page's
 * own will be, and works at once; at a root, the place of its large title.
 */
export function PhoneFrame({ children, ...props }: ComponentPropsWithRef<'div'>) {
  const back = usePhoneBack()
  return <Screen {...props}>
    <ScreenHeader back={back} large={back === null}
      title={'data-page-loading' in props ? <Skeleton className={back ? 'h-4 w-32' : 'h-7 w-44'} /> : null} />
    <div className="min-h-0 flex-1 overflow-clip pt-(--screen-top)">{children}</div>
  </Screen>
}

/** Rows to come, at the measure of `list-line`. */
export function LinesLoading({ label, className }: { label: string; className?: string }) {
  return <LoadingStatus label={label} className={className}>
    <div className="pt-3">
      {['w-3/5', 'w-2/5', 'w-1/2', 'w-3/5', 'w-1/3'].map((width, row) => <div key={row} className="list-line">
        <Skeleton className="size-6 rounded-full" />
        <span className="list-line-text space-y-2"><Skeleton className={`h-4 ${width}`} /><Skeleton className="h-3 w-3/4" /></span>
      </div>)}
    </div>
  </LoadingStatus>
}

function PhoneLoading({ label, late = false }: { label?: string; late?: boolean }) {
  const t = useTranslate()
  return <PhoneFrame data-page-loading=""><LinesLoading label={label ?? t('project.loading')} className={late ? 'sg-late' : undefined} /></PhoneFrame>
}

/** The bar of a page still to come. */
function LoadingBar() {
  return <header className="page-bar border-b border-line">
    <NavColumnUnfoldButton />
    <Skeleton className="h-4 w-40" />
  </header>
}

/** A page whose code is on its way: its bar at once, and more only if it takes time. */
export function PageFrame() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  if (phone) return <PhoneLoading late />
  return <div className="flex h-full min-h-0 flex-col" data-page-loading>
    <LoadingBar />
    <LoadingStatus label={t('project.loading')} className="sg-late mx-auto w-full max-w-4xl p-4 md:p-6">
      <div className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-4/5" />
      </div>
    </LoadingStatus>
  </div>
}

/** Keep navigation usable while the page's first response is outstanding. */
export function PageLoading({ label }: { label?: string }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  if (phone) return <PhoneLoading label={label} />
  return <div className="flex h-full min-h-0 flex-col" data-page-loading>
    <LoadingBar />
    <LoadingStatus label={label ?? t('project.loading')} className="mx-auto w-full max-w-4xl space-y-6 p-6">
      <div className="space-y-3">
        <Skeleton className="h-6 w-2/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <div className="mt-8 space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-4/5" />
      </div>
    </LoadingStatus>
  </div>
}

/**
 * A conversation not listed yet, as from a link on a new device: its own frame, header, actions and
 * field where they are about to be, so that nothing moves when it arrives.
 */
export function ConversationLoading() {
  const t = useTranslate()
  if (usePhoneLayout()) return <PhoneConversationLoading />
  return <div className="@container/thread flex h-full min-h-0 flex-col pb-safe" data-page-loading>
    <header data-window-top className="surface flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-2 py-1 @min-[44rem]/thread:gap-3 @min-[44rem]/thread:px-4">
      <NavColumnUnfoldButton />
      <span className="flex size-8 shrink-0 items-center justify-center"><Skeleton className="size-5 rounded-full" /></span>
      <div className="min-h-9 min-w-0 flex-1 space-y-2 py-1">
        <Skeleton className="h-2.5 w-24" />
        <Skeleton className="h-3.5 w-3/5 max-w-72" />
      </div>
      <span className="h-11 w-full @min-[44rem]/thread:w-0" />
    </header>
    <LoadingStatus label={t('conversation.loading')} className="flex min-h-0 flex-1 items-center justify-center">{null}</LoadingStatus>
    <div aria-hidden="true" className="shrink-0 px-3 pb-14 @min-[44rem]/thread:pb-18">
      <div className="mx-auto h-37 w-full sg-conversation-width rounded-2xl border border-line bg-surface @min-[44rem]/thread:h-26" />
    </div>
  </div>
}

function PhoneConversationLoading() {
  const t = useTranslate()
  return <Screen data-page-loading="">
    <ScreenHeader lined back={usePhoneBack()} mark={<Skeleton className="size-6 rounded-full" />} title={<Skeleton className="h-4 w-48" />} detail={<Skeleton className="mt-1 h-2.5 w-24" />} />
    <LoadingStatus label={t('conversation.loading')} className="min-h-0 flex-1">{null}</LoadingStatus>
    <div aria-hidden="true" className="thread-dock"><div className="composer-phone" data-form="pill" /></div>
  </Screen>
}

export function PageLoadError({ retry }: { retry: () => unknown }) {
  const phone = usePhoneLayout()
  if (phone) return <PhoneFrame><LoadError retry={retry} layout="page" /></PhoneFrame>
  return <div className="flex h-full flex-col">
    <div className="page-bar border-b border-line"><NavColumnUnfoldButton /></div>
    <LoadError retry={retry} layout="page" />
  </div>
}

/** A 404 is an answer, not a failure: retrying cannot bring back what was deleted or moved. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

/**
 * What a dead link (an old notification, a shared address, a deleted session) lands on:
 * the navigation stays usable and one button leads somewhere that exists. `menu` is off for an
 * address of no space, which has no column to bring back.
 */
export function PageNotFound({ title, back, menu = true }: { title: string; back?: { to: string; label: string }; menu?: boolean }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const section = useContext(SettingsBarContext)
  const resumed = (useLocation().state as { resumed?: boolean } | null)?.resumed
  const target = back ?? { to: '/', label: t('notFound.home') }
  // Nobody asked for this page: the app reopened where it was left, before the lists could tell
  // that the place is gone.
  if (resumed) return <Navigate to="/" replace />
  const said = <EmptyState alone icon={<SearchX size={22} />} title={title}
    action={<Button variant="secondary" onClick={() => navigate(target.to, { replace: true })}>{target.label}</Button>} />
  // An address taken for a section of the settings, whose screen stands around it already.
  if (section) return <div data-page-not-found=""><SettingsHeader title={t('settings.title')} />{said}</div>
  if (phone) return <PhoneFrame data-page-not-found="">{said}</PhoneFrame>
  return <div className="flex h-full flex-col" data-page-not-found>
    {menu && <div className="page-bar border-b border-line"><NavColumnUnfoldButton /></div>}
    {said}
  </div>
}
