import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DEFAULT_BOARD_LINK_SETTINGS, type AgentKind, type ProjectDto } from '@sillage/protocol'
import './helpers/storage'
import { installLayout, installTab } from './helpers/tab'

// `lib/agents` reaches modules that listen to the tab as they load.
installTab()
installLayout()
// Components import their stylesheets, which Vite bundles and Node cannot load: they become empty modules.
registerHooks({
  load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)),
})
const { PhoneMaintenance } = await import('../src/components/board/BoardLinkDialog')
const { MaintenancePane } = await import('../src/components/board/BoardLinkWindow')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { translate } = await import('../src/lib/i18n')

/** The phone's form and the computer's: the same settings, drawn twice. */
const FORMS = { phone: PhoneMaintenance, computer: MaintenancePane }

function render(form: (typeof FORMS)[keyof typeof FORMS], sessionAgent: AgentKind): string {
  const settings = { ...DEFAULT_BOARD_LINK_SETTINGS, repo: 'owner/name', sessionAgent }
  const project = { id: 'project', defaultConfig: {} } as ProjectDto
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(TooltipProvider, null, createElement(form, { settings, set: () => {}, project, readOnly: false }))))
}

const sessionSettings = translate('board.github.session.more')

test('the maintenance sessions of a board offer the settings of their CLI', () => {
  for (const [name, form] of Object.entries(FORMS)) assert.ok(render(form, 'claude').includes(sessionSettings), name)
})

test('a board whose agent this build does not know names it and keeps the rest of the form', () => {
  for (const [name, form] of Object.entries(FORMS)) {
    const html = render(form, 'acp-goose' as AgentKind)
    // Radix writes the chosen text once mounted; the mark beside it carries the same name.
    assert.ok(html.includes('<span aria-label="acp-goose"'), name)
    assert.ok(html.includes(translate('board.github.workspace')), name)
    assert.ok(!html.includes(sessionSettings), name)
  }
})
