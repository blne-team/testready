import { lookTools } from './look'
import { manageTools } from './manage'
import { prepareTools } from './prepare'
import type { AgentTool } from './tool'

/**
 * What an agent can do in an organization, for the `person` themself (the assistant) or for an agent they connect: the
 * same tools for both, each for most one API request, so the access rule decides every use. What has no tool stays with
 * people whatever roles an agent holds: deleting a member, secrets and sign-in, and answering questions
 * (design/platform/agents.md).
 */
export const tools = (person: boolean): AgentTool[] => [...lookTools(person), ...prepareTools, ...manageTools]
