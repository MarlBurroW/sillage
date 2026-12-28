/** Types of count.js for the test: the guard itself is plain JavaScript, which ESLint loads as it is. */
export type Counts = Record<string, number>
export interface Hit { kind: string; line: number; column: number; message: string }
export interface Increase { file: string; kind: string; from: number; to: number; hits: Hit[] }

export const BASELINE: string
export function guardedFiles(): string[]
export function readSource(file: string, text: string): Hit[] | null
export function readFiles(files: string[]): Map<string, Hit[]>
export function tally(hits: Hit[]): Counts
export function readBaseline(path?: string): Record<string, Counts>
export function increases(found: Map<string, Hit[]>, baseline: Record<string, Counts>): Increase[]
export function explain(up: Increase[]): string
export function lower(found: Map<string, Hit[]>, gone?: string[], path?: string): { file: string; before: Counts; after: Counts }[]
export function restart(found: Map<string, Hit[]>, path?: string): void
