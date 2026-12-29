import { useEffect } from 'react'
import type { AcpAgentDto } from '@sillage/protocol'
import { awaitsCheck, lastRefusal, useCheckAcpAgent, useUpdateAcpAgent } from '../../lib/acp-agents'
import { ApiRequestError } from '../../lib/api'

/** The check an agent's page makes by itself, what the last one found, and the switch that goes with it. */
export function useStateCheck(agent: AcpAgentDto) {
  const update = useUpdateAcpAgent(agent.key)
  const check = useCheckAcpAgent(agent.key)
  // The server checks an agent after each change. This joins that check, to show what it finds as
  // soon as it ends, and makes one when a restart of the server cut it.
  const { mutate } = check
  const due = awaitsCheck(agent)
  useEffect(() => { if (due) mutate() }, [due, mutate])
  // Turned off meanwhile, which is no failure and which the switch says.
  const stopped = check.error instanceof ApiRequestError && check.error.code === 'agent_disabled'
  return { update, check, refusal: lastRefusal(agent), checkError: stopped ? null : check.error }
}
