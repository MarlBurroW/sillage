import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const SERVER_PORT = process.env.SILLAGE_PORT ?? '7317'

// Same resolution as apps/server/tsup.config.ts: release CI tag, git describe for local builds,
// `dev` outside a repository.
function resolveVersion(): string {
  if (process.env.SILLAGE_VERSION) return process.env.SILLAGE_VERSION.replace(/^v/, '')
  try {
    return execSync('git describe --tags --always --dirty', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return 'dev'
  }
}

const APP_VERSION = resolveVersion()
const BUILD_TIME = new Date().toISOString()

/**
 * Fingerprint of everything that decides the shape of what `lib/local-store.ts` keeps on a device:
 * the protocol, which types every answer and holds the thread's fold, and the store itself. A build
 * that changes none of it still opens on what the previous one kept, so an update does not cost a
 * launch from nothing.
 */
function localShape(): string {
  const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))
  const protocol = at('../../packages/protocol/src/')
  const hash = createHash('sha256')
  for (const name of readdirSync(protocol, { recursive: true, encoding: 'utf8' }).filter((entry) => entry.endsWith('.ts')).sort()) {
    hash.update(name).update(readFileSync(join(protocol, name)))
  }
  for (const path of ['./src/lib/local-store.ts', './src/lib/cache-budget.ts']) hash.update(readFileSync(at(path)))
  return hash.digest('hex').slice(0, 16)
}

const RELEASE_NOTES_MODULE = 'virtual:sillage-release-notes'
/** Covers an account that skipped several releases; older notes stay in Settings › Release notes. */
const BUNDLED_RELEASES = 12

/**
 * The release notes written in the repository (`scripts/site-changelog/<lang>/v<X.Y.Z>.md`, the
 * site's changelog sources), for the window shown after an update: bundled rather than fetched,
 * so it works offline and in French. Only the lazy window imports the module.
 */
function releaseNotes(): Plugin {
  const root = fileURLToPath(new URL('../../scripts/site-changelog/', import.meta.url))
  const resolved = `\0${RELEASE_NOTES_MODULE}`
  const folders = (['en', 'fr'] as const).map((language) => ({ language, folder: join(root, language) }))
  return {
    name: 'sillage-release-notes',
    resolveId: (id) => (id === RELEASE_NOTES_MODULE ? resolved : undefined),
    configureServer(server) {
      // Edits to an existing note reach the module through addWatchFile below; a note added or
      // removed while Vite runs changes the file list, which only the folder watch sees.
      server.watcher.add(folders.map(({ folder }) => folder))
      const onListChange = (file: string) => {
        if (!folders.some(({ folder }) => file.startsWith(folder + sep))) return
        const module = server.moduleGraph.getModuleById(resolved)
        if (module) void server.reloadModule(module)
      }
      server.watcher.on('add', onListChange)
      server.watcher.on('unlink', onListChange)
    },
    load(id) {
      if (id !== resolved) return undefined
      const notes = new Map<string, { version: string; en?: string; fr?: string }>()
      for (const { language, folder } of folders) {
        if (!existsSync(folder)) continue
        for (const file of readdirSync(folder)) {
          const version = /^v(\d+\.\d+\.\d+)\.md$/.exec(file)?.[1]
          if (!version) continue
          const path = join(folder, file)
          // Files, never the folder: in dev Vite records watch files as the module's imports and
          // resolves each one, and a directory does not resolve (import-analysis error overlay).
          this.addWatchFile(path)
          const entry = notes.get(version) ?? { version }
          entry[language] = readFileSync(path, 'utf8').trim()
          notes.set(version, entry)
        }
      }
      // Numeric order, newest first; the config cannot import @sillage/protocol's comparison.
      const key = (version: string) => version.split('.').reduce((total, part) => total * 10_000 + Number(part), 0)
      const newest = [...notes.values()]
        .sort((a, b) => key(b.version) - key(a.version))
        .slice(0, BUNDLED_RELEASES)
      return `export default ${JSON.stringify(newest)}`
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    releaseNotes(),
    {
      /*
       * Lets a page still running the previous build name the version it is about to load: the
       * update prompt reads it once a new service worker is waiting. Left out of the precache
       * (json is not in `globPatterns`) and served `no-cache`, so it always reflects the deployed
       * build.
       */
      name: 'sillage-version-file',
      apply: 'build',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ version: APP_VERSION, builtAt: BUILD_TIME }),
        })
      },
    },
    VitePWA({
      /*
       * Use `prompt` rather than `autoUpdate`. Automatic updates give the new service worker
       * control but leave loaded pages running old code without notice or reload. Installed PWAs
       * resuming from memory could remain outdated indefinitely. Prompt mode notifies the app and
       * offers reload; forced reload would lose a message being composed.
       */
      registerType: 'prompt',
      // Register from the app, which needs `useRegisterSW` feedback to display the prompt.
      injectRegister: null,
      // Copy `push-sw.js` unchanged: the generated bundle does not import it; the service worker
      // loads it at runtime.
      includeAssets: ['apple-touch-icon.png', 'favicon.svg', 'push-sw.js'],
      manifest: {
        name: 'Sillage',
        short_name: 'Sillage',
        description: 'Plateforme de développement agentique self-hosted et multi-CLI',
        lang: 'fr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // The dark theme's canvas (tokens.css), which the launch picture then gives way to.
        background_color: '#120d13',
        theme_color: '#120d13',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          // `maskable` reserves Android's cropped region: otherwise circular icon cropping hides the symbol.
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Load push listeners into the generated service worker instead of writing it entirely by
        // hand, preserving Workbox precache management.
        importScripts: ['/push-sw.js'],
        // Precache the app shell, never API responses, which would make the thread inconsistent
        // with the log (invariant I2).
        globPatterns: ['**/*.{js,css,html,woff2}'],
        // Optional Fontsource families (lib/fonts.ts): precaching every script of every family would
        // push megabytes to each client for fonts most never pick. They are cached once used instead.
        globIgnores: ['**/*-wght-normal-*.woff2'],
        // The main bundle still exceeds the default 2 MiB limit (2.14 MB on October 17, 2026), even
        // after lazy-loading the French catalog, which accounted for under 190 KB of 2.33 MB. It is
        // downloaded at startup anyway; excluding it only breaks offline use. Returning to the
        // default limit requires further bundle reduction.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/oauth\//, /^\/\.well-known\//, /^\/api\//, /^\/s\//],
        runtimeCaching: [
          { urlPattern: /^\/api\//, handler: 'NetworkOnly' },
          // Hashed file names: a cached copy is never stale, and the chosen font keeps working offline.
          { urlPattern: /\/assets\/.*-wght-normal-.*\.woff2$/, handler: 'CacheFirst', options: { cacheName: 'sillage-fonts' } },
        ],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5317,
    proxy: {
      '/s/': {
        target: `http://127.0.0.1:${SERVER_PORT}`,
        changeOrigin: false,
      },
      '^/(oauth/|\\.well-known/)': { target: `http://127.0.0.1:${SERVER_PORT}`, changeOrigin: false },
      '/api': {
        target: `http://127.0.0.1:${SERVER_PORT}`,
        // The server compares browser Origin with Host, including Vite's port.
        changeOrigin: false,
        ws: true,
      },
    },
  },
  /**
   * Build identifier displayed in settings. Without it, reports of missing fixes cannot be resolved
   * because the screen gives no evidence of the running version.
   */
  define: {
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __LOCAL_SHAPE__: JSON.stringify(localShape()),
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
