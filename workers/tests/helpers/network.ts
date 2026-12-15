import { setupNetwork } from '@msw/cloudflare'

/**
 * The network double outbound requests from the Workers under test reach. Every test file starts with the doubles every
 * file uses (`setup.ts`); a file that needs another adds it with `network.use` for each test.
 */
export const network = setupNetwork()
