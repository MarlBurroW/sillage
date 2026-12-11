import { ApiRequestError } from '../api'

/** Waits between tries while the network is away: a tunnel, a lift. What was said is kept. */
const RETRY_MS = [600, 1_500, 3_000, 5_000, 8_000, 13_000, 20_000]

/**
 * Waits out a missing network; an answer, even a refusal, is final. Only for calls that may run
 * twice. `gone` tells that nobody wants the answer any more.
 */
export async function patiently<T>(call: () => Promise<T>, gone: () => boolean, onWait: (err: unknown) => void = () => {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call()
    } catch (err) {
      const transient = !(err instanceof ApiRequestError) || (err.status >= 500 && err.code !== 'stt_key_rejected')
      const wait = RETRY_MS[attempt]
      // A provider's own refusal gets one more chance; a silent network gets all of them.
      if (!transient || wait === undefined || (err instanceof ApiRequestError && attempt > 0) || gone()) throw err
      onWait(err)
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}
