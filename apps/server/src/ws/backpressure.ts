/**
 * Bytes queued on a socket past which its reader is behind (a slow link, a phone in a pocket).
 * Both hubs then stop queuing what the reader can fetch again by itself rather than buffer without
 * end in the daemon's heap, and once the queue drains below the low mark they hand it a fresh
 * starting point: a terminal redraws from a snapshot, a conversation reloads over REST. A lagging
 * reader skips ahead instead of costing memory to everyone the daemon serves.
 */
export const LAG_HIGH_WATER = 2 * 1024 * 1024
export const LAG_LOW_WATER = 256 * 1024

/** Per subscription, before decoding missed entries. Leave room for live frames on the same socket. */
export const REPLAY_BYTES = 1024 * 1024

/** `ws` emits no `drain` on server sockets: a lagging socket's queue is polled at this pace. */
export const LAG_CHECK_MS = 200
