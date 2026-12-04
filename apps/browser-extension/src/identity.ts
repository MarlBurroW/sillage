/** How this browser introduces itself to Sillage, from the worker and from the link page alike. */
export function browserIdentity(enabled: boolean): { enabled: boolean; userAgent: string; version: string; label: string } {
  return { enabled, userAgent: navigator.userAgent, version: chrome.runtime.getManifest().version, label: browserLabel() }
}

/** “Chrome · macOS”, shown in Sillage's list of linked browsers. */
function browserLabel(): string {
  const data = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[]; platform?: string } }).userAgentData
  const known = ['Microsoft Edge', 'Brave', 'Opera', 'Vivaldi', 'Google Chrome', 'Chromium']
  const brand = known.find((name) => data?.brands?.some((entry) => entry.brand === name)) ?? 'Chromium'
  const name = brand.replace(/^(Google|Microsoft) /, '')
  return data?.platform ? `${name} · ${data.platform}` : name
}
