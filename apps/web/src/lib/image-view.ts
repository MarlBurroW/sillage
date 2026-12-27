import { rubberBand, type PanPoint } from './momentum-pan'

/**
 * Where a picture is on its stage: how far its middle is from the stage's, and how much larger it is
 * than when it fits. The arithmetic of the image viewer, apart from the fingers (image-stage.ts).
 */
export interface View extends PanPoint { zoom: number }
export interface Size { width: number; height: number }

export const AT_REST: View = { x: 0, y: 0, zoom: 1 }
/** Past this a picture is only blocks of colour. */
export const MAX_ZOOM = 16
export const MIN_ZOOM = 0.1

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

/** How far the picture may go from the middle, each way, before one of its edges comes in. */
function reach(zoom: number, picture: Size, stage: Size): PanPoint {
  return { x: Math.max(0, (picture.width * zoom - stage.width) / 2), y: Math.max(0, (picture.height * zoom - stage.height) / 2) }
}

/** The nearest view that leaves no gap a larger picture could fill. */
export function within(view: View, picture: Size, stage: Size): View {
  const far = reach(view.zoom, picture, stage)
  const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value)) || 0
  return { zoom: view.zoom, x: clamp(view.x, far.x), y: clamp(view.y, far.y) }
}

/** The same under a finger: the picture still follows past its edge, less and less. */
export function stretched(view: View, picture: Size, stage: Size): View {
  const far = reach(view.zoom, picture, stage)
  const soften = (value: number, limit: number, size: number) => {
    const over = Math.abs(value) - limit
    return over <= 0 ? value : Math.sign(value) * (limit + rubberBand(over, size))
  }
  return { zoom: view.zoom, x: soften(view.x, far.x, stage.width), y: soften(view.y, far.y, stage.height) }
}

/** Another zoom, with what is under `at` (from the middle of the stage) staying under it. */
export function zoomAround(view: View, zoom: number, at: PanPoint): View {
  const ratio = zoom / view.zoom
  return { zoom, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio }
}

/** Zoom of a pinch that goes past the ends: it still answers, and comes back once let go of. */
export function pinchedZoom(zoom: number): number {
  if (zoom < 1) return 1 - rubberBand(1 - zoom, 0.7)
  return zoom > MAX_ZOOM ? MAX_ZOOM + rubberBand(zoom - MAX_ZOOM, 4) : zoom
}
