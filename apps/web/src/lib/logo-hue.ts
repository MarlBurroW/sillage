import { useQuery } from '@tanstack/react-query'

/** The colour a logo carries, as OKLCH hue in degrees and chroma (capped at the accent's). */
export interface LogoHue {
  hue: number
  chroma: number
}

const linear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)

/** sRGB bytes to OKLCH lightness, chroma and hue (degrees). */
function oklch(red: number, green: number, blue: number): [number, number, number] {
  const r = linear(red / 255)
  const g = linear(green / 255)
  const b = linear(blue / 255)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [lightness, Math.hypot(a, bb), ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360]
}

/**
 * The hue that dominates a logo, from RGBA pixels. Greys, near black and near white carry no hue
 * and are skipped; each other opaque pixel votes for its 10° bin with its chroma, bins count half
 * of their neighbours, and the winning bin's pixels give a circular mean. An average of every
 * pixel would turn a multicoloured logo grey. Under 4 % of coloured opaque pixels, the logo has no
 * hue and callers keep the theme's.
 */
export function dominantHue(rgba: ArrayLike<number>): LogoHue | null {
  const bins = new Float64Array(36)
  const samples: [number, number][] = []
  let opaque = 0
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue
    opaque += 1
    const [lightness, chroma, hue] = oklch(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)
    if (chroma < 0.04 || lightness < 0.15 || lightness > 0.98) continue
    samples.push([chroma, hue])
    bins[Math.floor(hue / 10) % 36]! += chroma
  }
  if (opaque === 0 || samples.length / opaque < 0.04) return null
  let best = 0
  let bestScore = -1
  for (let i = 0; i < 36; i++) {
    const score = bins[(i + 35) % 36]! * 0.5 + bins[i]! + bins[(i + 1) % 36]! * 0.5
    if (score > bestScore) { bestScore = score; best = i }
  }
  const centre = best * 10 + 5
  let x = 0
  let y = 0
  let weightedChroma = 0
  let weight = 0
  for (const [chroma, hue] of samples) {
    if (Math.abs(((hue - centre + 540) % 360) - 180) > 25) continue
    x += Math.cos((hue * Math.PI) / 180) * chroma
    y += Math.sin((hue * Math.PI) / 180) * chroma
    weightedChroma += chroma * chroma
    weight += chroma
  }
  return {
    hue: Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360),
    // The accent's own chroma at most: a pale logo gives a quieter colour, never a louder one.
    chroma: Math.round(Math.min(weightedChroma / weight, 0.17) * 1000) / 1000,
  }
}

/** Reads an image at 48 px; a logo that cannot be read (decoding, tainted canvas) has no hue. */
async function readLogoHue(url: string): Promise<LogoHue | null> {
  const image = new Image()
  image.src = url
  await image.decode()
  const size = 48
  const width = image.naturalWidth || size
  const height = image.naturalHeight || size
  const scale = Math.min(size / width, size / height)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(image, (size - width * scale) / 2, (size - height * scale) / 2, width * scale, height * scale)
  return dominantHue(context.getImageData(0, 0, size, size).data)
}

/**
 * Hue of a project's logo, or null without a logo, without colour, or until it is read. Image
 * URLs carry their version, so a result holds for the page's life and a new logo is a new query.
 */
export function useLogoHue(url: string | undefined): LogoHue | null {
  const { data } = useQuery({
    queryKey: ['logo-hue', url],
    queryFn: () => readLogoHue(url!).catch(() => null),
    enabled: Boolean(url),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  })
  return data ?? null
}
