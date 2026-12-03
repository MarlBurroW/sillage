/** Installed version. Release tsup builds replace `process.env.SILLAGE_VERSION` with git-tag literals, fixing values in bundles. Development tsx without bundling lacks the variable and falls back to `dev`. */
export const CURRENT_VERSION: string = process.env.SILLAGE_VERSION ?? 'dev'

// Shared with the web app, which compares versions for the post-update window.
export { compareVersions, parseVersion } from '@sillage/protocol'
