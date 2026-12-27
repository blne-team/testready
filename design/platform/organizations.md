# Organizations

**Status: being built in phase 1.** Accounts, memberships, signing in, joining, registering, recovery, creating an organization, its members, groups, roles, AI and settings are built, with their pages, on a branch. The platform's pages, suspending and closing are not. Part of the [platform redesign](../platform-redesign.md).

An organization is a tenant: a school, a training company or a team. It has its own members, groups, content, AI setup, settings and audit history. Nothing crosses from one organization to another except the person who belongs to both.

## Concepts

```mermaid
erDiagram
  ACCOUNT ||--o{ PASSKEY : "signs in with"
  ACCOUNT |o--o{ MEMBERSHIP : "belongs through"
  ORGANIZATION ||--o{ MEMBERSHIP : has
  ORGANIZATION ||--o{ GROUP : has
  MEMBERSHIP }o--o{ GROUP : "is in"
  ORGANIZATION ||--o{ COLLECTION : owns
  ORGANIZATION ||--|| SETTINGS : has
  MEMBERSHIP ||--o{ LEARNER_RECORD : "keeps privately"
```

| Term | Meaning |
| --- | --- |
| **Platform** | One deployment of TestReady |
| **Operator** | An account that creates organizations and sets their limits. The status gives no access to an organization's content or learner records |
| **Account** | One person's sign-in: passkeys, linked identities and sessions |
| **Membership** | A person's place in one organization. It holds their name there, status, roles, groups, preferences and learning records |
| **Group** | Members who receive the same roles. Groups can overlap |

**Records belong to the membership, not the account.** A person in two organizations has two separate sets of attempts, boards and conversations. An invited membership has no account yet, so staff can prepare its groups and roles before the person arrives.

| Membership status | Meaning |
| --- | --- |
| `invited` | Prepared by staff. No account is attached |
| `active` | The person can use the organization |
| `suspended` | No access to the organization, except to download their own records. Records are kept |

Deleting a membership deletes its records. Only an Owner of the organization can do it, except that staff who invite people can withdraw an invitation nobody has used. The account itself remains.

**Deleting an account** is for its holder or an operator. It deletes every membership and its records, in every organization. It is refused while the account is the last Owner of an organization, until someone else is made Owner.

## Addresses

| Part | Address |
| --- | --- |
| App | `/#/o/:slug/…`, such as `/#/o/acme/learning` |
| API for an organization | `/api/v1/orgs/:organizationId/…` |
| API for the account | `/api/v1/account/…` and `/api/v1/auth/…` |
| API for operators | `/api/v1/platform/…` |

Everything stays on the one existing host. One host means one session cookie, one set of security headers and one address for agents, and a passkey works in every organization. Subdomains would need a sign-in on each, because the session cookie is bound to its host. A custom domain per organization would also need its own passkeys. Neither is included.

A signed-out visitor to an organization's address sees its name, its languages and, if registration is open, how to join. Nothing else is public.

The organization always comes from the address, never from a stored "current organization". Two tabs can therefore show two organizations. Switching clears the previous organization's private data from memory, as signing out does today.

## Creating an organization

The [deployment procedure](data-model.md#starting-fresh) makes the first operator. Operators create organizations:

```mermaid
sequenceDiagram
  actor Op as Operator
  participant T as TestReady
  actor Ow as First owner
  Op->>T: Create "Acme" with limits
  T->>T: Organization, default settings,<br/>invited membership with the Owner role,<br/>everyone as Preview visitor
  T-->>Op: One-time link
  Op->>Ow: Sends the link
  Ow->>T: Opens it and signs in or creates a passkey
  T->>T: Attach the account, activate the membership
  Ow->>T: Adds AI keys, collections, groups and people
```

TestReady still sends no email. Staff and operators copy links and send them themselves.

## Joining

```mermaid
flowchart TD
  L[Person opens a one-time link] --> S{Signed in?}
  S -->|No, has an account| I[Signs in] --> C
  S -->|No, is new| N[Creates a passkey or<br/>uses a sign-in provider] --> C
  S -->|Yes| C{Already a member<br/>of this organization?}
  C -->|No| J[Account attached<br/>membership active]
  C -->|Yes| X[Told they already belong.<br/>The link stays unused]
```

- The link names the organization and the invited membership. It never says whether an email address already has an account.
- Attaching the account and using up the link happen in one D1 batch.
- **Registration** without an invitation stays available through sign-in providers. Each organization decides whether it is open, for which email domains and into which group. It starts closed. A list of domains admits only an email the provider verified. Without a list anyone may join, with or without an email.

## Recovering an account

Today, staff with the recovery permission can issue a link that adds a passkey to a learner's account. That gives full control of it. If the account also belonged to another organization, the link would open that one too.

| Situation | Who can issue a recovery link |
| --- | --- |
| The account's only membership is in this organization | Staff with `members.recover`, for people whose roles they may manage, suspended ones too |
| The account has a membership in any other organization | An operator |
| The account has no membership left | An operator |
| The account belongs to an operator, whatever its memberships | Another operator, or the deployment's owner-link procedure |

The rule is checked when the link is issued. Joining another organization ends an open recovery link, so staff of one cannot open an account that has since come to belong to two. When it refuses, staff are told only that an operator must do this. The same rule covers ending someone's sessions and removing their sign-in methods. An organization that only needs to stop someone suspends the membership, which takes effect at their next request.

## Settings

| Setting | Platform | Organization |
| --- | --- | --- |
| Sign-in providers and their secrets | ✓ | |
| Approved AI endpoints, encryption key | ✓ (deployment configuration) | |
| Interface languages | Those the product supports | Those it offers, and its default |
| Content language | | ✓ |
| Open registration, domains, group for new members | | ✓ |
| AI keys, model profiles, media, voices, system prompt, skills | An optional default profile | ✓ |
| Upload size, tutor's board budget, learner quotas | An upper bound | ✓ within the bound |
| Trace retention | An upper bound | ✓ within the bound |
| Shared boards | | ✓ off at first |
| Whether members may connect agents, and the most of staff's work one may do | | ✓ on at first, without a limit ([agents](access.md#agents)) |
| Total files, stored text, members, tokens on the platform's key | ✓ per organization | Sees its use |

### Which model and allowance a learner gets

```mermaid
flowchart LR
  Q[Tutor question] --> P{Group assignment?}
  P -->|Lowest priority wins| GP[Its model and allowance]
  P -->|None| D{Organization default?}
  D -->|Yes| OD[Organization's model]
  D -->|No| PD{Platform default offered?}
  PD -->|Yes| PP[Platform's model,<br/>within the organization's cap]
  PD -->|No| N[No tutor]
```

The platform's default model is not built: without a group's or the organization's, there is none. A member's own allowance still comes before the group's and the organization's. An allowance of 0 still means no tutor. Usage is counted per member and day. Use of the platform's key is also counted for the whole organization (`platform_ai_usage`).

## Isolation

**One D1 database holds every organization.** Every tenant table has `organization_id`, and its keys start with it.

| Option | For | Against |
| --- | --- | --- |
| **Shared database** (chosen) | One schema and one deployment. People can belong to several organizations | Isolation depends on every query, so it needs strong checks |
| A database per organization | Stronger isolation, separate limits | D1 Free allows [10 databases of 500 MB](https://developers.cloudflare.com/d1/platform/limits/). Schema changes and account pages span databases |

Move an organization to its own database if it needs its own data region, or if the shared one nears its size limit: 500 MB on the Free plan and 10 GB on Workers Paid.

Isolation does not rest on one check:

| Layer | Protection |
| --- | --- |
| Address | Every organization route names its organization. The access module requires an active membership there |
| Foreign keys | They include `organization_id`, so a row cannot point into another organization. A custom role is checked by a trigger, because built-in roles belong to no organization |
| Files | R2 keys start with the organization's id. A narration clip is still named by its content, but only within its organization |
| Search | The organization is a term in both full-text indexes, so a query reads only its own organization's matches |
| Boards | A room's name includes the organization and the board |
| Secrets | The organization is part of the context a sealed key is bound to |
| Agents | A connection belongs to one organization, chosen when the person allows it. Its session is marked as an agent's and ends with it |
| Tests | Every route is called by a member of another organization and must refuse |

**Noisy neighbours.** Rate limits count per organization as well as per member. The daily plan limits of Cloudflare's Free plan are shared by all organizations, including [100,000 D1 rows written](https://developers.cloudflare.com/d1/platform/pricing/). When they run out, everyone waits until midnight UTC. Move to Workers Paid before a second real organization joins.

## Closing an organization

```mermaid
stateDiagram-v2
  [*] --> Active : created by an operator
  Active --> Suspended : operator pauses it
  Suspended --> Active
  Active --> Closing : Owner or operator closes it
  Suspended --> Closing
  Closing --> Active : reopened within 30 days
  Closing --> [*] : rows, files and board rooms deleted
```

A closing organization refuses all use except downloading one's own records. After 30 days the daily job deletes it in bounded steps: its rows in [a fixed order](../models/README.md#deleting), then its files and board rooms, which the deleted rows leave listed. Accounts are not deleted.
