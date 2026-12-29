import { Ellipsis, Search, TextSearch, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import { setTreeDraft } from '../../lib/tree-view'
import { fieldAttributes } from '../../lib/field-kind'
import { cx } from '../ui'
import { HeldMenu } from '../ui/ContextMenu'
import { TooltipButton } from '../ui/Tooltip'
import { TreeBody, useFileTree } from './FileTree'
import { RootMenuItems } from './file-tree/menus'

/** The explorer of a phone: its search and its « ⋯ » over the tree. */
export function PhoneFileTree({ scope, onOpenFile }: { scope: string; onOpenFile: () => void }) {
  const t = useTranslate()
  const tree = useFileTree({ scope, onOpenFile })
  const { query, setQuery, inContent, setInContent, actions, refresh } = tree
  /** The same menu as the empty space, from a button: a full tree leaves a phone no empty space to hold. */
  const [rootMenu, setRootMenu] = useState<{ box: DOMRect; item: Element; open: boolean } | null>(null)
  return (
    <TreeBody tree={tree} head={(
      <div className="flex items-center py-1 pr-1 pl-3">
        <div className="relative min-w-0 flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint"
          />
          <input
            {...fieldAttributes('search')}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('')
              // Navigate down search results without returning to the mouse.
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                actions.rows()[0]?.focus()
              }
            }}
            placeholder={t(inContent ? 'filetree.content.placeholder' : 'filetree.search.placeholder')}
            aria-label={t(inContent ? 'filetree.content.placeholder' : 'filetree.search.label')}
            className={cx(
              'h-11 w-full rounded-xl border border-transparent bg-surface-high pr-10 pl-9 text-13',
              'text-ink placeholder:text-ink-faint outline-none focus:border-accent',
              // The field has its own clear button: the browser's would make two.
              '[&::-webkit-search-cancel-button]:hidden',
            )}
          />
          {query ? (
            <TooltipButton
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('filetree.search.clear')}
              className="absolute top-1/2 right-0 grid size-11 -translate-y-1/2 place-items-center rounded text-ink-faint hover:text-ink"
            >
              <X size={12} />
            </TooltipButton>
          ) : null}
        </div>
        <TooltipButton
          type="button"
          aria-label={t('filetree.content.toggle')}
          aria-pressed={inContent}
          onClick={() => setInContent(!inContent)}
          className={cx(
            'flex size-11 shrink-0 items-center justify-center rounded',
            inContent ? 'bg-accent-wash text-ink' : 'text-ink-faint hover:bg-surface-high hover:text-ink',
          )}
        >
          <TextSearch size={20} />
        </TooltipButton>
        <TooltipButton
          type="button"
          aria-label={t('filetree.header.more')}
          aria-haspopup="menu"
          onClick={(event) => setRootMenu({ box: event.currentTarget.getBoundingClientRect(), item: event.currentTarget, open: true })}
          className="flex size-11 shrink-0 items-center justify-center text-ink-faint"
        >
          <Ellipsis size={20} />
        </TooltipButton>
      </div>
    )}>
      {rootMenu ? <HeldMenu {...rootMenu} onOpenChange={(open) => setRootMenu({ ...rootMenu, open })}>
        <RootMenuItems actions={actions} onRefresh={refresh} onCreate={(kind) => { setQuery(''); setTreeDraft(scope, { mode: 'create', parent: '', kind }) }} />
      </HeldMenu> : null}
    </TreeBody>
  )
}
