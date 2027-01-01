// Leave headroom under the LAN socket's 8 s deadline. The CLI can finish filling its cache
// for the next read while the user continues editing.
export async function probe<T>(request: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([request, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 5000)
      timer.unref()
    })])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
