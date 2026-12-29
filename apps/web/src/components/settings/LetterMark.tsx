import { ProjectMark } from '../ProjectMark'

/** A quiet hue of its own for each text, always the same one. */
function hueOf(text: string): number {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)!) % 360
  return hash
}

/** What has no picture of its own, a feed or a provider: its first letter on a tile, as a project without an image. `seed` keeps the colour when the name changes. */
export function LetterMark({ name, seed = name }: { name: string; seed?: string }) {
  return <ProjectMark size={20} project={{ name: [...name.trim()][0] ?? '', image: null, color: `oklch(0.7 0.13 ${hueOf(seed)})` }} />
}
