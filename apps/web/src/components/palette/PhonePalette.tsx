import { Loader, Search, X } from 'lucide-react'
import { SEARCH_MIN_QUERY } from '@sillage/protocol'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { PALETTE_FILES_MIN_QUERY, PALETTE_MODIFIER, PALETTE_SHORTCUT } from '../../lib/palette'
import { IconButton } from '../ui'
import { MachineSearch, MachineSearchStatus } from './MachineSearch'
import * as Sheet from '../ui/Sheet'
import {
  ActionRow,
  GroupHeader,
  Hint,
  HitRow,
  MoreRow,
  NoticeLine,
  ScopeOffer,
  ScopeToken,
  StepToken,
  WidenRow,
} from './rows'
import type { Palette } from './use-palette'

/** The search as a phone shows it: the whole screen, results grouped by project. */
export function PhonePalette({ open, onOpenChange, palette }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  palette: Palette
}) {
  const t = useTranslate()
  const {
    query, changeQuery, live, step, notice, placeholder, typed, pending,
    input, list, listId, blocks, rows, active, activeIndex, view,
    scopeProject, homeProject, scopeTarget, canOpenAside, projectsById, currentProjectId,
    setActiveKey, choose, enterScope, leaveScope, leaveStep,
    onKeyDown, onShortcut, onEscape, onCloseAutoFocus, filesFailed, inWindow,
  } = palette
  const scopeId = scopeProject?.id ?? null
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content
        aria-describedby={undefined}
        size="full"
        width="min(44rem, 94vw)"
        // Opened to type in, and closed without a question: a search is not worth one.
        initialFocus="field"
        dirty={false}
        onKeyDown={onShortcut}
        onEscapeKeyDown={onEscape}
        onCloseAutoFocus={onCloseAutoFocus}
        // The field stays where it is while the list under it grows and shrinks.
        className="mt-[12dvh] mb-auto max-h-[min(76dvh,calc(var(--sg-sheet-room)-12dvh))]"
      >
        <Sheet.Title className="sr-only">{t('search.title')}</Sheet.Title>

        <div data-sheet-handle className="flex shrink-0 items-center gap-2 border-b border-line px-3">
          <Search size={16} className="shrink-0 text-ink-faint" />
          {step ? (
            <StepToken title={step.title} onLeave={leaveStep} />
          ) : scopeProject ? (
            <ScopeToken project={scopeProject} onRemove={leaveScope} />
          ) : homeProject ? (
            <ScopeOffer project={homeProject} onAdd={() => enterScope(homeProject.id, false)} />
          ) : null}
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-label={step ? step.title : t('search.dialog.label')}
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={rows.length ? `${listId}-${activeIndex}` : undefined}
            value={query}
            maxLength={200}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={onKeyDown}
            {...fieldAttributes('search')}
            enterKeyHint="go"
            placeholder={placeholder}
            className="h-12 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
          />
          <MachineSearch palette={palette} />
          {pending && typed ? <Loader size={15} className="shrink-0 animate-spin text-ink-faint" /> : null}

          {/* Touch palettes fill the screen with no Escape or external backdrop; this button provides the exit. */}
          <IconButton label={t('search.close')} className="roomy:hidden" onClick={() => onOpenChange(false)}>
            <X size={18} />
          </IconButton>
        </div>

        <MachineSearchStatus machines={palette.machines} />
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={t('search.results')}
          data-lowers-keyboard
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-[max(0.375rem,var(--sg-safe-bottom))]"
        >
          {notice ? <NoticeLine text={notice.text} error={notice.error} /> : null}
          {view.fallback && scopeProject ? (
            <p role="status" className="px-2.5 pt-3 text-xs text-ink-faint">
              {t('search.fallback', { name: scopeProject.name })}
            </p>
          ) : null}
          {blocks.map((block, position) => {
            if (block.type === 'single') {
              const [row] = block.rows
              const index = rows.indexOf(row)
              const selected = row.key === active?.key
              if (row.type === 'widen') {
                return (
                  <WidenRow
                    key={block.key}
                    id={`${listId}-${index}`}
                    count={row.count}
                    // Alone, it is the answer to the query rather than an afterthought below results.
                    separated={position > 0}
                    selected={selected}
                    onHover={() => setActiveKey(row.key)}
                    onSelect={() => choose(row)}
                  />
                )
              }
              if (row.type === 'action') {
                return (
                  <ActionRow
                    key={block.key}
                    id={`${listId}-${index}`}
                    label={row.label}
                    disabled={row.disabled}
                    selected={selected}
                    onSelect={() => choose(row)}
                  />
                )
              }
              return row.type === 'hit' ? (
                <HitRow
                  key={block.key}
                  id={`${listId}-${index}`}
                  hit={row.hit}
                  selected={selected}
                  onHover={() => setActiveKey(row.key)}
                  onSelect={(aside) => choose(row, aside)}
                />
              ) : null
            }

            const { group } = block
            const project = group.projectId ? projectsById.get(group.projectId) : undefined
            // The token already names the scoped project or the step: a heading above its results
            // would repeat it. Below another group it stays, or these rows would read as part of
            // that group.
            const headless =
              position === 0 &&
              !view.fallback &&
              (step !== null || (project !== undefined && project.id === scopeId))
            return (
              <div
                key={block.key}
                role="group"
                {...(headless
                  ? { 'aria-label': step ? step.title : project?.name }
                  : { 'aria-labelledby': `${listId}-g-${group.key}` })}
                className={headless ? 'pt-1.5' : undefined}
              >
                {headless ? null : (
                  <GroupHeader
                    id={`${listId}-g-${group.key}`}
                    group={group.key}
                    project={project}
                    current={group.projectId !== null && group.projectId === currentProjectId}
                    onScope={project ? () => enterScope(project.id, false) : undefined}
                  />
                )}
                {block.rows.map((row) =>
                  row.type === 'hit' ? (
                    <HitRow
                      key={row.key}
                      // Use an index rather than a file key containing paths whose spaces are invalid in identifiers.
                      id={`${listId}-${rows.indexOf(row)}`}
                      hit={row.hit}
                      selected={row.key === active?.key}
                      onHover={() => setActiveKey(row.key)}
                      onSelect={(aside) => choose(row, aside)}
                    />
                  ) : row.type === 'more' ? (
                    <MoreRow
                      key={row.key}
                      id={`${listId}-${rows.indexOf(row)}`}
                      hidden={row.hidden}
                      selected={row.key === active?.key}
                      onHover={() => setActiveKey(row.key)}
                      onSelect={() => choose(row)}
                    />
                  ) : null,
                )}
              </div>
            )
          })}

          {rows.length === 0 && !pending ? (
            <p role="status" className="px-2.5 py-8 text-center text-sm text-ink-faint">
              {step
                ? t('search.empty.none')
                : !typed
                  ? t('search.empty.start')
                  : live.prefix === '/' && live.text.length < PALETTE_FILES_MIN_QUERY
                    ? t('search.empty.file')
                    : live.prefix === null && live.text.length < SEARCH_MIN_QUERY
                      ? t('search.empty.moreChars', { count: SEARCH_MIN_QUERY - live.text.length })
                      : t('search.empty.none')}
            </p>
          ) : null}
          {filesFailed ? (
            <p role="alert" className="px-2.5 py-2 text-xs sg-notice sg-notice-critical sg-notice-message">{t('search.files.error')}</p>
          ) : null}
          {/* The prefixes are invisible until taught; the quiet moment before typing is where to say them. */}
          {!typed && !step && rows.length > 0 ? (
            <p className="hidden px-2.5 pt-3 pb-1 text-[0.6875rem] text-ink-faint sm:block pointer-coarse:hidden">
              {t('search.prefixes')}
            </p>
          ) : null}
        </div>

        {/* Shortcuts matter only with keyboards; omit meaningless touch hints. */}
        <div className="hidden shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3 py-2 text-[0.6875rem] text-ink-faint sm:flex pointer-coarse:hidden">
          <Hint keys="↑ ↓" label={t('search.hint.navigate')} />
          <Hint
            keys="↵"
            label={
              step?.type === 'input'
                ? t('search.hint.confirm')
                : active?.type === 'hit' && active.hit.item.target.type === 'step'
                  ? t('search.hint.continue')
                  : t('search.hint.open')
            }
          />
          {canOpenAside ? (
            <Hint keys={`${PALETTE_MODIFIER} ↵`} label={t(inWindow ? 'search.hint.window' : 'search.hint.tab')} />
          ) : null}
          {scopeTarget ? (
            <Hint keys="⇥" label={t('search.hint.scope')} />
          ) : blocks.length > 1 ? (
            <Hint keys="⇥" label={t('search.hint.group')} />
          ) : null}
          {step ? (
            <Hint keys="esc" label={t('search.hint.back')} />
          ) : (
            <>
              {scopeProject ? (
                <Hint keys={PALETTE_SHORTCUT} label={t('search.hint.everywhere')} />
              ) : homeProject ? (
                <Hint keys={PALETTE_SHORTCUT} label={t('search.hint.inProject', { name: homeProject.name })} />
              ) : null}
              <Hint keys="esc" label={t('search.hint.close')} />
            </>
          )}
        </div>
      </Sheet.Content>
    </Sheet.Root>
  )
}
