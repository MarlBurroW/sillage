import { createPreference } from '../preference'
import { browserListens } from './browser-ear'

/**
 * Who writes down what is dictated on this device: the instance's provider, or the browser itself.
 * It stays on the device, since another one may have a browser that cannot.
 */
const choice = createPreference<'instance' | 'browser'>({
  key: 'sillage.dictation',
  values: ['instance', 'browser'],
  fallback: 'instance',
})

/** Who receives the sound when this browser listens; null when it cannot. */
export const dictationBrowser: string | null = browserListens() ? maker(navigator.userAgent) : null

function maker(agent: string): string {
  if (/iPhone|iPad|iPod/.test(agent)) return 'Apple'
  if (/Edg/.test(agent)) return 'Microsoft'
  return /Chrome/.test(agent) ? 'Google' : 'Apple'
}

export const browserDictates = (): boolean => dictationBrowser !== null && choice.current() === 'browser'
export const useBrowserDictates = (): boolean => choice.use() === 'browser' && dictationBrowser !== null
export const chooseBrowserDictation = (on: boolean): void => choice.apply(on ? 'browser' : 'instance')
