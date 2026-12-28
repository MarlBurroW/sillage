/**
 * How much larger than usual the reader asked for text, in the browser or the system: 1 for a root of
 * 16 px. What is drawn in rem grows with it; what is compared to those drawings in pixels goes through here.
 */
export function rootScale(): number {
  return (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16
}
