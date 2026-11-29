import { useTranslate } from '../../lib/i18n'
import { LoadingStatus, Skeleton } from '../ui/Loading'
import { ColumnHead, ColumnHeading } from './chrome'

export function SessionListLoading() {
  const t = useTranslate()
  return <LoadingStatus label={t('sessionRef.loading')} className="px-3 py-2" >
    {[80, 65, 90, 55, 75].map((width) => <div key={width} className="flex h-10 items-center gap-2">
      <Skeleton className="size-4 shrink-0" />
      <span className="flex-1" style={{ maxWidth: `${width}%` }}><Skeleton className="h-3 w-full" /></span>
    </div>)}
  </LoadingStatus>
}

export function ProjectColumnLoading() {
  const t = useTranslate()
  return <>
    <ColumnHead lead={<Skeleton className="size-5" />} title={<Skeleton className="h-4 w-28" />} />
    <LoadingStatus label={t('project.loading')} className="space-y-3 px-3 py-4">
      {[1, 2, 3].map((row) => <Skeleton key={row} className="my-3 h-4 w-3/4" />)}
    </LoadingStatus>
    <ColumnHeading label={t('shell.project.sessions')} />
    <SessionListLoading />
  </>
}
