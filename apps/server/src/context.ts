import type { Db } from '@sillage/db'
import type { Config } from './config.js'

/**
 * What every service is built from: the database and the instance's configuration. Services take
 * it from here rather than from `http/`, which only passes it on to its routes.
 */
export interface AppContext {
  db: Db
  config: Config
}
