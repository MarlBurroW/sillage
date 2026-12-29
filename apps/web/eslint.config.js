import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import { readBaseline } from './scales/count.js'
import { guardedBy } from './scales/plugin.js'

const ASK = 'Use ask() (src/lib/ask.ts) or ConfirmDialog, and say what disappears.'
const SHEET = 'Compose components/ui/Sheet: it carries the gesture, the keyboard, Back and the guard on typed text.'

/**
 * Lint deliberately covers only rules beyond typechecking. The compiler misses hooks called after
 * early returns: runtime failures otherwise appear only as minified React browser errors. The hook
 * rules turn them into build failures. The others keep every window on the app's own: the browser's
 * boxes and a bare Radix dialog look right on a computer and fail on a phone. `scales/` adds the
 * sizes, colours and times of the design, and the parts every page is made of. What a file keeps
 * beside them is counted in `scales/baseline.json`, with its reason in `scales/kept.js`: past that
 * figure it is an error, here as in `test/scales.test.ts`, which reads the stylesheets too.
 */
export default [
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-restricted-globals': ['error', ...['confirm', 'alert', 'prompt'].map((name) => ({ name, message: ASK }))],
      'no-restricted-properties': ['error', ...['confirm', 'alert', 'prompt'].map((property) => ({ object: 'window', property, message: ASK }))],
      'no-restricted-imports': ['error', { name: '@radix-ui/react-dialog', message: SHEET }],
    },
  },
  {
    // The kit itself, and the picture viewer, whose shape is its own.
    files: ['src/components/ui/Sheet.tsx', 'src/components/chat/ImageViewer.tsx'],
    rules: { 'no-restricted-imports': 'off' },
  },
  ...guardedBy(readBaseline()),
]
