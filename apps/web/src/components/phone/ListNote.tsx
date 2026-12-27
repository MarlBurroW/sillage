/** What a list has to say of itself, on a quiet line where its rows end: nothing answers the filter, some rows are left out. */
export function ListNote({ children }: { children: string }) {
  return <p role="status" className="type-14 px-4 py-6 text-center text-ink-faint">{children}</p>
}
