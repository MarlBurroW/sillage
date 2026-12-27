/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** Injected at build time by `define` to identify the actually running version. */
declare const __BUILD_TIME__: string
/** Release version (Git tag), `dev` outside release builds. */
declare const __APP_VERSION__: string
/** Changes with the shape of the data kept on the device: see `localShape` in vite.config.ts. */
declare const __LOCAL_SHAPE__: string

/** Release notes written in the repository, newest first: see the `releaseNotes` plugin. */
declare module 'virtual:sillage-release-notes' {
  const notes: { version: string; en?: string; fr?: string }[]
  export default notes
}
