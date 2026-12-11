// Prints the SQL that gives a site its owner, for a D1 operator to run (owners are never created or recovered by staff):
//
//   node workers/scripts/owner-link.mjs --origin https://learn.example.com --name "Ada Lovelace" [--email ada@example.com]
//     creates an invited owner and an invitation link for them;
//   node workers/scripts/owner-link.mjs --origin https://learn.example.com --account <owner-account-id>
//     issues an existing owner a new link: an invitation while they are invited, a recovery link once they are active.
//
// The SQL goes to standard output and the link to standard error, so `> owner.sql` keeps the link on screen. Run the SQL
// with `wrangler d1 execute <database> --remote --file owner.sql`, then open the link to create the owner's passkey.
import { parseArgs } from 'node:util'
import { newId, peopleLimits, uuidPattern } from '@testready/shared'
import { z } from 'zod'
import { accountLink, sqlLiteral } from './account-link.mjs'

const usage = 'usage: owner-link.mjs --origin <site address> (--name <name> [--email <email>] | --account <owner account id>)'
const { values } = parseArgs({ options: { origin: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, account: { type: 'string' } } })
const fail = message => {
  console.error(`${message}\n${usage}`)
  process.exit(2)
}

const origin = values.origin && new URL(values.origin).origin
if (!origin || origin !== values.origin.replace(/\/$/, '')) fail('Give the site address, such as https://learn.example.com.')
if (!values.account === !values.name) fail('Give either a new owner’s name or an existing owner’s account id.')
if (values.account && values.email) fail('An existing owner keeps their email.')
if (values.account && !uuidPattern.test(values.account)) fail('The account id is not a TestReady id.')
// The same rules as an invitation in the manager workspace.
const name = values.name?.trim()
if (values.name !== undefined && !z.string().min(1).max(peopleLimits.accountName).safeParse(name).success) fail(`The name must have 1 to ${peopleLimits.accountName} characters.`)
const email = values.email?.trim() || null
if (email !== null && !z.email().max(peopleLimits.email).safeParse(email).success) fail('The email is not an email address.')

const account = values.account ?? newId()
const link = accountLink(account, origin, "role = 'owner'")
const created = values.account ? [] : [`INSERT INTO users (id, name, email, role) VALUES (${[account, name, email].map(sqlLiteral).join(', ')}, 'owner');`]
console.log([...created, link.sql].join('\n'))
console.error(`Owner account ${account}. After running the SQL, open this link once to create the owner's passkey:\n${link.url}`)
