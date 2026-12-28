import { SearchX } from 'lucide-react'
import { useContext, type ComponentPropsWithRef } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { usePhoneBack } from '../lib/phone-nav'
import { usePhoneLayout } from '../lib/viewport'
import { SettingsBarContext, SettingsHeader } from './settings/SettingsKit'
import { Button } from './ui/Button'
import { Page } from './ui/Page'
import { BarBones, PageBar } from './ui/PageBar'
import { PageBody } from './ui/PageBody'
import { ListBones } from './ui/PageState'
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

/**
 * A page whose code is on its way: its bar at once, and more only if it takes time. Where the page
 * then waits for its own data, it draws its real bar and leaves the rest to `PageState`.
 */
export function PageFrame() {
  const phone = usePhoneLayout()
  if (phone) return <PhoneLoading late />
  return <DeskLoading />
}

/** The same for a page that has a strip under its bar: what comes next is then at its height from the start. */
export function StripPageFrame() {
  return usePhoneLayout() ? <PhoneLoading late /> : <DeskLoading strip />
}

function DeskLoading({ label, strip = false }: { label?: string; strip?: boolean }) {
  return <Page data-page-loading="">
    <BarBones />
    {strip ? <div aria-hidden="true" className="desk-strip" /> : null}
    <PageBody><ListBones label={label} rows={3} tall /></PageBody>
  </Page>
}

/** Keep navigation usable while the page's first response is outstanding. */
export function PageLoading({ label }: { label?: string }) {
  const phone = usePhoneLayout()
  return phone ? <PhoneLoading label={label} /> : <DeskLoading label={label} />
}

/**
 * A conversation not listed yet, as from a link on a new device: its own frame, header, actions and
 * field where they are about to be, so that nothing moves when it arrives.
 */
export function ConversationLoading() {
  const t = useTranslate()
  if (usePhoneLayout()) return <PhoneConversationLoading />
  return <div className="@container/thread flex h-full min-h-0 flex-col pb-safe" data-page-loading>
    <BarBones />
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
  return <Page>
    <BarBones still />
    <PageBody><LoadError retry={retry} layout="page" /></PageBody>
  </Page>
}

/** A 404 is an answer, not a failure: retrying cannot bring back what was deleted or moved. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

/**
 * What a dead link (an old notification, a shared address, a deleted session) lands on:
 * the navigation stays usable and one button leads somewhere that exists.
 */
export function PageNotFound({ title, back }: { title: string; back?: { to: string; label: string } }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const section = useContext(SettingsBarContext)
  const resumed = (useLocation().state as { resumed?: boolean } | null)?.resumed
  const target = back ?? { to: '/', label: t('notFound.home') }
  // Nobody asked for this page: the app reopened where it was left, before the lists could tell
  // that the place is gone.
  if (resumed) return <Navigate to="/" replace />
  // The page's name is in its bar already.
  const page = t('notFound.page')
  const said = <EmptyState alone icon={<SearchX size={22} />} title={!phone && title === page ? t('notFound.nothing') : title}
    action={<Button variant="secondary" size={phone ? undefined : 'sm'} onClick={() => navigate(target.to, { replace: true })}>{target.label}</Button>} />
  // An address taken for a section of the settings, whose screen stands around it already.
  if (section) return <div data-page-not-found=""><SettingsHeader title={phone ? t('settings.title') : page} />{said}</div>
  if (phone) return <PhoneFrame data-page-not-found="">{said}</PhoneFrame>
  return <Page data-page-not-found="">
    <PageBar mark={<SearchX size={20} />} title={page} />
    <PageBody>{said}</PageBody>
  </Page>
}
