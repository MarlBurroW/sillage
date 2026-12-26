import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DEFAULT_BOARD_LINK_SETTINGS, type AgentKind, type ProjectDto } from '@sillage/protocol'
import './helpers/storage'

// `lib/agents` reaches modules that listen on `window` when loaded (unsaved editor documents).
Object.assign(globalThis, { window: globalThis, addEventListener: () => {}, removeEventListener: () => {} })
// Components import their stylesheets, which Vite bundles and Node cannot load: they become empty modules.
registerHooks({
  load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)),
})
const { MaintenanceSettings } = await import('../src/components/board/BoardLinkDialog')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { translate } = await import('../src/lib/i18n')

function render(sessionAgent: AgentKind): string {
  const settings = { ...DEFAULT_BOARD_LINK_SETTINGS, repo: 'owner/name', sessionAgent }
  const project = { id: 'project', defaultConfig: {} } as ProjectDto
  const form = createElement(MaintenanceSettings, { settings, set: () => {}, project, readOnly: false })
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(TooltipProvider, null, form)))
}

const sessionSettings = translate('board.github.session.more')

test('the maintenance sessions of a board offer the settings of their CLI', () => {
  assert.ok(render('claude').includes(sessionSettings))
})

test('a board whose agent this build does not know names it and keeps the rest of the form', () => {
  const html = render('acp-goose' as AgentKind)
  // Radix writes the chosen text once mounted; the mark beside it carries the same name.
  assert.ok(html.includes('<span aria-label="acp-goose"'))
  assert.ok(html.includes(translate('board.github.workspace')))
  assert.ok(!html.includes(sessionSettings))
})
