import tseslint from 'typescript-eslint'

/**
 * Typed rules the compiler does not enforce. A rejected promise nobody awaits or catches used to
 * reach `unhandledRejection` and stop the daemon that hosts every session (see `detach`):
 * fire-and-forget work goes through `detach(promise, label)` or ends in its own `.catch`, and a
 * bare `void promise` no longer passes.
 */
export default [
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false, attributes: false } }],
      // `() => void promise` escapes no-floating-promises: the `void` is the arrow's value, not a statement.
      'no-restricted-syntax': ['error', {
        selector: "ArrowFunctionExpression > UnaryExpression.body[operator='void']",
        message: 'Use detach(promise, label), or a block body ending the promise in .catch.',
      }, {
        // A cast skips the schema's defaults: a setting added after the row was stored reads as
        // `undefined`, and the v1 token checks let a Claude config older than `maxBudgetUsd` past
        // the token's budget cap. Any `.config` inside the call counts, so `row?.config ?? '{}'` or
        // `row.config as string` cannot slip past; `ctx.config.dataDir` (the app's settings) does not.
        selector: "CallExpression[callee.object.name='JSON'][callee.property.name='parse'] :matches(MemberExpression[property.name='config'], MemberExpression[property.value='config']):not(MemberExpression > MemberExpression.object)",
        message: 'Read stored agent configurations with parseAgentConfig(), whose defaults cover rows saved before a setting existed.',
      }],
    },
  },
  {
    // Route files are the HTTP edge. Services used to import the card operations, worktree creation
    // and the project read rule from them, which tied those to HTTP and made import cycles that held
    // only because the imports were read at call time.
    files: ['src/**/*.ts'],
    ignores: ['src/http/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '(^|/)http/routes/',
          message: 'Nothing outside src/http imports a route file: move what you need into a module of its own (board/, projects/, conversations/…).',
        }],
      }],
    },
  },
]
