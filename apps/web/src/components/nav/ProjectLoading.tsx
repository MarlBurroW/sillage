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
    <ColumnHead lead={<Skeleton className="size-[22px]" />} title={<Skeleton className="h-4 w-28" />} />
    {/* The view bar's shape, so nothing moves when the project arrives. */}
    <LoadingStatus label={t('project.loading')} className="px-[10px] pb-[10px]">
      <div className="grid grid-cols-4 gap-0.5">{[1, 2, 3, 4].map((cell) => <Skeleton key={cell} className="h-[34px]" />)}</div>
    </LoadingStatus>
    <ColumnHeading label={t('shell.project.sessions')} />
    <SessionListLoading />
  </>
}
