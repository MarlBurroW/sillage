import { useTranslate } from '../../lib/i18n'
import { PullList } from '../pulls/PullList'
import { usePullSearch } from '../pulls/PullSearch'
import { ColumnHead, useColumnScroll } from './chrome'

/** Pull requests of every project, and of repositories Sillage has no project for. */
export function PullsColumn() {
  const t = useTranslate()
  const list = useColumnScroll('pulls')
  const search = usePullSearch()
  return <>
    <ColumnHead title={t('pulls.title')} actions={search.buttons} />
    {search.field}
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <PullList projectId={null} query={search.query} />
    </div>
  </>
}
