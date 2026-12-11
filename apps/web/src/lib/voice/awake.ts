/** Keeps the screen on until the function it returns is called: a phone that locks itself closes the microphone. */
export function keepAwake(): () => void {
  let lock: WakeLockSentinel | null = null
  let over = false
  const ask = async () => {
    if (document.visibilityState !== 'visible') return
    const granted = await navigator.wakeLock?.request('screen').catch(() => null)
    if (!granted) return
    if (over) void granted.release().catch(() => {})
    else lock = granted
  }
  // Browsers drop it whenever the page is hidden.
  document.addEventListener('visibilitychange', ask)
  void ask()
  return () => {
    over = true
    document.removeEventListener('visibilitychange', ask)
    void lock?.release().catch(() => {})
  }
}
