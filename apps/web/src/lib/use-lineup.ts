import type { DragEndEvent, DndContextProps } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import { useMemo, useState } from 'react'
import { defaultConfigFor, type AgentAvailabilityListDto, type AgentConfig, type AgentKind, type BenchmarkRunDto, type ModelListPrice } from '@sillage/protocol'
import { availabilityOf } from './agents'
import { anyPriced, arrangeRows, newRowKey, rowTitle, rowsEffortsDiffer, useLineupFacts, type ArrangeKey, type LineupRow, type MeasuredRows } from './benchmark-lineup'
import { lowerFirst } from './format'
import { useTranslate, type MessageKey } from './i18n'
import { STOOD_DOWN } from '../components/ui/stand-down'

export const ARRANGE_LABELS: Record<ArrangeKey, MessageKey> = {
  priceAsc: 'benchmark.lineup.arrange.priceAsc',
  priceDesc: 'benchmark.lineup.arrange.priceDesc',
  effortAsc: 'benchmark.lineup.arrange.effortAsc',
  cli: 'benchmark.lineup.arrange.cli',
  name: 'benchmark.lineup.arrange.name',
  reverse: 'benchmark.lineup.arrange.reverse',
  durationAsc: 'benchmark.lineup.arrange.durationAsc',
  costAsc: 'benchmark.lineup.arrange.costAsc',
  ratingAsc: 'benchmark.lineup.arrange.ratingAsc',
}

/** What an existing variant of a benchmark brings to its row: it ran, so its settings are frozen. */
export interface LockedVariant {
  runs: BenchmarkRunDto[]
  cliVersion: string | null
  /** Exact model and effort, for the second line and the tooltip. */
  technicalLabel: string
  /** `running`: a run is under way, so the server refuses the removal. */
  removal: 'free' | 'confirm' | 'running'
}

/** An existing variant's row, with what its runs measured and announced. */
export interface LockedRow extends LockedVariant {
  /**
   * Automatic name the benchmark shows today, written by the server from the model that answered;
   * null when the variant carries a written name, whose automatic one only the server knows.
   */
  automaticTitle: string | null
  model: string | null
  listPrice: ModelListPrice | null
}

/** What a lineup is edited with, whoever draws it. */
export interface LineupSource {
  rows: LineupRow[]
  /** `undo` names the change so the caller can offer to undo it; plain edits pass nothing. */
  onRowsChange: (rows: LineupRow[], undo?: string) => void
  /** Whether another variant may be added. */
  canAdd: boolean
  /** Variants that can still be added at once. */
  remaining: number
  /** Account defaults per CLI. */
  defaults: (agent: AgentKind) => AgentConfig | undefined
  firstAgent: () => AgentKind
  availability: AgentAvailabilityListDto | undefined
  locked?: Map<string, LockedRow>
  removed?: Set<string>
  onRemoveLocked?: (key: string) => void
  onRestoreLocked?: (key: string) => void
  measured?: MeasuredRows
}

/**
 * A lineup being edited: what its rows are called, what is known of them, and every way to change
 * them. Order is meaning here (it is the order of the tables, the shared page and the slides, and the
 * order runs launch in), so it moves by handle, keyboard or one-shot sorts, each sort undoable.
 */
export function useLineup(source: LineupSource & {
  /** The settings of a row are wanted, or of none any more. */
  onOpen: (key: string | null) => void
}) {
  const { rows, onRowsChange, onOpen, canAdd, defaults, firstAgent, availability, locked, removed, onRemoveLocked, measured } = source
  const t = useTranslate()
  const [announcement, setAnnouncement] = useState('')
  const installed = (agent: AgentKind) => availabilityOf(availability?.agents, agent)?.installed === true
  const catalogFacts = useLineupFacts(rows, installed)
  // An existing variant is named after what its runs announced, not what its alias means today.
  const facts = useMemo(() => {
    if (!locked) return catalogFacts
    const merged = new Map(catalogFacts)
    for (const [key, info] of locked) {
      const current = merged.get(key)
      if (current) merged.set(key, { ...current, modelId: info.model ?? current.modelId, price: info.listPrice ?? current.price })
    }
    return merged
  }, [catalogFacts, locked])
  const effortsDiffer = rowsEffortsDiffer(rows, facts)
  const fallback = t('composer.select.default')
  const titles = useMemo(() => new Map(rows.map((row) => {
    const info = locked?.get(row.key)
    return [row.key, row.label ?? info?.automaticTitle ?? rowTitle(row, facts.get(row.key), effortsDiffer, fallback)]
  })), [rows, facts, effortsDiffer, locked, fallback])
  /** Position of an identical earlier row, 1-based. */
  const sameAs = useMemo(() => {
    const seen = new Map<string, number>()
    return new Map(rows.map((row, index) => {
      const signature = row.config ? JSON.stringify([row.config, row.label]) : null
      const first = signature === null ? undefined : seen.get(signature)
      if (signature !== null && first === undefined) seen.set(signature, index + 1)
      return [row.key, first ?? null]
    }))
  }, [rows])

  const nameOf = (key: unknown) => titles.get(String(key)) ?? String(key)
  const positionOf = (key: unknown) => rows.findIndex((row) => row.key === key) + 1

  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return
    // React moves the DOM node of a row going down, and a moved node loses focus: give it back to
    // the control that asked, so the keyboard way of reordering keeps going step after step.
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const key = rows[from]!.key
    const next = arrayMove(rows, from, to)
    onRowsChange(next)
    setAnnouncement(t('benchmark.lineup.drag.dropped', { name: nameOf(key), position: to + 1, count: rows.length }))
    requestAnimationFrame(() => {
      if (focused?.isConnected && !focused.matches(STOOD_DOWN)) {
        if (document.activeElement !== focused) focused.focus()
        return
      }
      // At an end of the list the control that moved the row has nothing left to do: the other
      // move control takes the focus, else the row's own button, never the page body.
      const row = document.querySelector(`[data-lineup-row="${CSS.escape(key)}"]`)
      ;(row?.querySelector<HTMLElement>(`[data-lineup-move]:not(${STOOD_DOWN})`) ?? row?.querySelector<HTMLElement>('button[aria-controls]'))?.focus()
    })
  }

  const insertAfter = (index: number, row: LineupRow) => {
    onRowsChange([...rows.slice(0, index + 1), row, ...rows.slice(index + 1)])
    onOpen(row.key)
  }
  const add = () => {
    // A benchmark usually varies one setting at a time: start from the last row.
    const last = [...rows].reverse().find((row) => row.config)
    const agent = last?.agent ?? firstAgent()
    const config = last?.config ?? defaults(agent) ?? defaultConfigFor(agent)
    // Same model as the row it copies: what was known about it still holds.
    insertAfter(rows.length - 1, { key: newRowKey(), agent: config.agent, config, label: null, known: last?.config === config ? last.known : undefined })
  }
  /** A first variant of another CLI, as a new conversation of it would start. */
  const addOf = (agent: AgentKind) => {
    const config = defaults(agent) ?? defaultConfigFor(agent)
    insertAfter(rows.length - 1, { key: newRowKey(), agent, config, label: null })
  }
  const duplicate = (index: number) => {
    const row = rows[index]!
    // A copy counts against the same limit as a new row.
    if (!row.config || !canAdd) return
    insertAfter(index, { key: newRowKey(), agent: row.agent, config: row.config, label: null, known: row.known })
  }
  const remove = (index: number) => {
    const row = rows[index]!
    if (locked?.has(row.key)) {
      onRemoveLocked?.(row.key)
      return
    }
    onRowsChange(rows.filter((entry) => entry.key !== row.key), t('benchmark.lineup.removedNamed', { name: titles.get(row.key) ?? '' }))
  }
  // What the copied benchmark knew describes its model: another model keeps only the catalog's word.
  const configure = (key: string, config: AgentConfig, label?: string | null) => onRowsChange(rows.map((row) => (row.key === key ? {
    ...row, agent: config.agent, config, label: label === undefined ? row.label : label,
    known: config.agent === row.agent && config.model === row.config?.model ? row.known : undefined,
  } : row)))
  const rename = (key: string, label: string | null) => onRowsChange(rows.map((row) => (row.key === key ? { ...row, label } : row)))
  const arrange = (key: ArrangeKey) => {
    onOpen(null)
    const how = t(ARRANGE_LABELS[key])
    // The menu item reads as a sentence start; inside "Order: …" it continues one.
    onRowsChange(arrangeRows(rows, facts, key, titles, measured), t('benchmark.lineup.arranged', { how: lowerFirst(how) }))
  }

  const onDragEnd = (event: DragEndEvent) => {
    if (!event.over || event.active.id === event.over.id) return
    move(positionOf(event.active.id) - 1, positionOf(event.over.id) - 1)
  }
  const accessibility: DndContextProps['accessibility'] = {
    screenReaderInstructions: { draggable: t('benchmark.lineup.drag.instructions') },
    announcements: {
      onDragStart: ({ active }) => t('benchmark.lineup.drag.picked', { name: nameOf(active.id) }),
      onDragOver: ({ active, over }) => (over ? t('benchmark.lineup.drag.moved', { name: nameOf(active.id), position: positionOf(over.id), count: rows.length }) : undefined),
      onDragEnd: ({ active, over }) => (over ? t('benchmark.lineup.drag.dropped', { name: nameOf(active.id), position: positionOf(over.id), count: rows.length }) : undefined),
      onDragCancel: ({ active }) => t('benchmark.lineup.drag.cancelled', { name: nameOf(active.id) }),
    },
  }

  return {
    facts, titles, sameAs, nameOf, positionOf, installed, announcement,
    open: onOpen, move, add, addOf, duplicate, remove, configure, rename, arrange, onDragEnd, accessibility,
    /** Whether a row has a public price: without one, sorting by price means nothing. */
    priced: anyPriced(rows, facts),
    /** Its name where its effort is written beside it. */
    shortOf: (row: LineupRow) => rowTitle(row, facts.get(row.key), false, fallback),
    measuredKey: (field: 'durationMs' | 'costUsd' | 'rating') => measured !== undefined && [...measured.values()].some((entry) => entry[field] !== null),
    /** Rows that will be there once saved. */
    live: rows.filter((row) => !removed?.has(row.key)).length,
  }
}

export type Lineup = ReturnType<typeof useLineup>
