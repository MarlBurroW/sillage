import type { StatusBarItem } from '@sillage/protocol'
import { useLineSetting, type LineItem, type LineItemSpec } from './status-bar'

/**
 * The indicator band above the Activity wall: what it can show, the default band, and the
 * account's choice. Same stored form and rules as the composer's status line, own catalog: these
 * describe the account and the machine, not one session. Pieces live in `components/wall`.
 */

export const WALL_INDICATOR_KEYS = ['quota', 'today', 'memory', 'disk'] as const
export type WallIndicatorKey = (typeof WALL_INDICATOR_KEYS)[number]
export type WallIndicator = LineItem<WallIndicatorKey>

export const WALL_INDICATORS: LineItemSpec<WallIndicatorKey>[] = [
  { key: 'quota', formats: ['bar', 'ring', 'text'] },
  { key: 'today' },
  { key: 'memory', formats: ['ring', 'bar', 'text'] },
  { key: 'disk', formats: ['ring', 'bar', 'text'] },
]

/** What someone watching their subscriptions asks first; the machine is for whoever runs it. */
export const DEFAULT_WALL_INDICATORS: StatusBarItem[] = [
  { key: 'quota', on: true, format: 'bar', windows: 'busiest' },
  { key: 'today', on: true },
]

export function useWallIndicators() {
  return useLineSetting('wallIndicators', WALL_INDICATORS, DEFAULT_WALL_INDICATORS)
}
