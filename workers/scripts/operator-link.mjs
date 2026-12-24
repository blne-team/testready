// Prints the SQL that gives the platform an operator, who creates its organizations, for a D1 operator to run:
//
//   node workers/scripts/operator-link.mjs --origin https://learn.example.com --name "Ada Lovelace"
//     creates an operator's account and a link for them to create its passkey;
//   node workers/scripts/operator-link.mjs --origin https://learn.example.com --account <operator-account-id>
//     issues an existing operator a new link, to recover their account.
//
// The SQL goes to standard output and the link to standard error, so `> operator.sql` keeps the link on screen. Run the
// SQL with `wrangler d1 execute <database> --remote --file operator.sql`, then open the link to create the passkey.
import { parseArgs } from 'node:util'
import { invitedAccountFields, newId, uuidPattern } from '@testready/shared'
import { accountLink, sqlLiteral } from './account-link.mjs'

const usage = 'usage: operator-link.mjs --origin <site address> (--name <name> | --account <operator account id>)'
const { values } = parseArgs({ options: { origin: { type: 'string' }, name: { type: 'string' }, account: { type: 'string' } } })
const fail = message => {
  console.error(`${message}\n${usage}`)
  process.exit(2)
}

const origin = values.origin && new URL(values.origin).origin
if (!origin || origin !== values.origin.replace(/\/$/, '')) fail('Give the site address, such as https://learn.example.com.')
if (!values.account === !values.name) fail('Give either a new operator’s name or an existing operator’s account id.')
if (values.account && !uuidPattern.test(values.account)) fail('The account id is not a TestReady id.')
// The same rule as the name of a person staff invite.
const name = values.name === undefined ? null : invitedAccountFields.name.safeParse(values.name)
if (name && !name.success) fail('Give a name as an invitation takes it.')

const account = values.account ?? newId()
const link = await accountLink(account, origin, 'account.operator = 1')
const created = name ? [`INSERT INTO accounts (id, name, operator, created_at) VALUES (${sqlLiteral(account)}, ${sqlLiteral(name.data)}, 1, ${Date.now()});`] : []
console.log([...created, link.sql].join('\n'))
console.error(`Operator account ${account}. After running the SQL, open this link once to create its passkey:\n${link.url}`)
