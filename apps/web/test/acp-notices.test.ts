import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACP_MCP_NOTICE, ACP_OPTION_NOTICE, ACP_SESSION_NOTICE, ACP_TOOLS_NOTICE, type AcpNoticeDetails } from '@sillage/protocol'
import { noticeText, type NoticeItem } from '../src/lib/chat-fold'

const notice = <Code extends keyof AcpNoticeDetails>(code: Code, details: AcpNoticeDetails[Code]): NoticeItem =>
  ({ kind: 'notice', id: code, ts: 0, code, text: 'server text', level: 'warning', details }) as NoticeItem

test('the notices of an added agent follow the interface language and name the agent', () => {
  const kept = { agent: 'Goose', requested: 'Approve', kept: 'Auto' }
  assert.equal(noticeText(notice(ACP_OPTION_NOTICE, { ...kept, reason: null })), 'Goose kept Auto; it did not switch to Approve')
  assert.equal(noticeText(notice(ACP_OPTION_NOTICE, { ...kept, reason: 'mode locked' })), 'Goose kept Auto; it did not switch to Approve: mode locked')
  assert.equal(noticeText(notice(ACP_MCP_NOTICE, { agent: 'Goose', servers: ['context7', 'figma'] })),
    'Goose did not accept these MCP servers, left out of this session: context7, figma')
  assert.equal(noticeText(notice(ACP_TOOLS_NOTICE, { agent: 'Goose' })), 'Goose did not start Sillage’s tools: it cannot use them here')
  assert.equal(noticeText(notice(ACP_SESSION_NOTICE, { agent: 'Goose', formerSessionId: 'ses-1' })),
    'Goose could not reopen its session: the conversation goes on in a new one, from a copy of its messages')
  // Without its details the server's own sentence stays.
  assert.equal(noticeText({ ...notice(ACP_TOOLS_NOTICE, { agent: 'Goose' }), details: undefined }), 'server text')
})
