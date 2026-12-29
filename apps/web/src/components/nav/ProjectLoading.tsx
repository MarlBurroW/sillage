import { useTranslate } from '../../lib/i18n'
import { LoadingStatus, Skeleton } from '../ui/Loading'
import { ColumnHeading, FoldKey } from './chrome'

export function SessionListLoading() {
  const t = useTranslate()
  return <LoadingStatus label={t('sessionRef.loading')} className="flex flex-col gap-0.5" >
    {[80, 65, 90, 55, 75].map((width) => <div key={width} className="flex h-11 items-center gap-2 px-[11px]">
      <Skeleton className="size-4 shrink-0" />
      <span className="flex-1" style={{ maxWidth: `${width}%` }}><Skeleton className="h-3 w-full" /></span>
    </div>)}
  </LoadingStatus>
}

export function ProjectColumnLoading() {
  const t = useTranslate()
  return <>
    {/* The banner's shape, halo included, so nothing moves when the project arrives. */}
    <div className="project-banner">
      <div className="nav-column-head">
        <Skeleton className="size-[34px]" />
        <h2><Skeleton className="h-4 w-28" /><Skeleton className="h-2.5 w-36" /></h2>
        <span className="nav-column-actions"><FoldKey /></span>
      </div>
      <LoadingStatus label={t('project.loading')} className="px-[10px] pb-[10px]">
        <div className="grid grid-cols-4 gap-0.5">{[1, 2, 3, 4].map((cell) => <Skeleton key={cell} className="h-[34px]" />)}</div>
      </LoadingStatus>
    </div>
    <ColumnHeading label={t('shell.project.sessions')} />
    <SessionListLoading />
  </>
}
