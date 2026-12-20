import { SearchX } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { ApiRequestError } from '../lib/api'
import { useTranslate } from '../lib/i18n'
import { MobileNavigationButton } from './MobileNavigation'
import { Button } from './ui/Button'
import { EmptyState } from './ui/feedback'
import { LoadError, LoadingStatus, Skeleton } from './ui/Loading'

/** Keep navigation usable while the page's first response is outstanding. */
export function PageLoading({ label }: { label?: string }) {
  const t = useTranslate()
  return <div className="flex h-full min-h-0 flex-col" data-page-loading>
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-4">
      <MobileNavigationButton />
      <Skeleton className="h-4 w-40" />
    </header>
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

export function PageLoadError({ retry }: { retry: () => unknown }) {
  return <div className="flex h-full flex-col">
    <div className="flex min-h-14 shrink-0 items-center border-b border-line px-4"><MobileNavigationButton /></div>
    <LoadError retry={retry} layout="page" />
  </div>
}

/** A 404 is an answer, not a failure: retrying cannot bring back what was deleted or moved. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404
}

/**
 * What a dead link (an old notification, a shared address, a deleted session) lands on:
 * the navigation stays usable and one button leads somewhere that exists. `menu` is off on
 * routes where the shell already draws its phone header, which would show a second menu button.
 */
export function PageNotFound({ title, back, menu = true }: { title: string; back?: { to: string; label: string }; menu?: boolean }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const target = back ?? { to: '/', label: t('notFound.home') }
  return <div className="flex h-full flex-col" data-page-not-found>
    {menu && <div className="flex min-h-14 shrink-0 items-center border-b border-line px-4"><MobileNavigationButton /></div>}
    <EmptyState icon={<SearchX size={22} />} title={title}
      action={<Button variant="secondary" onClick={() => navigate(target.to, { replace: true })}>{target.label}</Button>} />
  </div>
}
