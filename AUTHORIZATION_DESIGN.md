# Hosted authorization design

Authorization design for TestReady's hosted Cloudflare application. It covers the Worker API, D1 data, and staff workspace.

## Decisions

- **One site.** Groups determine learner access and the scope of delegated staff work. They can overlap, and a collection can be assigned to several groups. Tenant isolation requires a separate product and storage decision.
- **One authority.** The private Worker resolves a verified, active session to an internal account. D1 is authoritative for role, grants, membership, ownership, audience, and publication state. Cloudflare Access controls admission to sign-in. The browser receives capabilities for display and must present its session on every protected request.
- **Three account roles.** Learners receive learning access. Managers can receive additional staff assignments. Owners administer access and site content. Personal practice remains account-private, including for owners acting as staff.
- **Typed rules for TestReady's workflows.** Define named operations and scoped repository queries in the Worker. Use the existing session, grant, and audience mechanisms. A policy language or separate authorization service would add another integration while leaving D1 row filtering and transactions to the application. Revisit that choice if several services need the same policy or the product needs independently authored policies.

Hosted routes declare an operation. Repositories use that operation's access rules to filter protected reads and condition writes against current D1 state. [Route authorization](workers/src/platform/authorization.ts) · [Operation rules](workers/src/platform/policy.ts) · [Database access predicates](workers/src/platform/access-sql.ts)

The [TestReady glossary](GLOSSARY.md) defines the terms used for learner access, content, and staff assignments.

## Access model

| Relationship | Applies to | What it grants |
| --- | --- | --- |
| Active session | An internal account | Self-service access and eligibility for protected operations. |
| Learning permission | A user or learner group | An operation such as opening practice, submitting answers, searching, generating, or requesting explanations. Effective access is the union of direct and group grants. New accounts and groups start with no protected learning grants. |
| Collection audience | A published collection | Access to released content for any signed-in account or for members of at least one assigned group, subject to the requested learning operation. |
| Staff assignment | A manager at site scope, in a named group, or for a collection | A staff workflow. Named assignments apply to the selected group or collection. Learner group membership confers no staff authority. |
| Ownership | A practice attempt and its answers | Access to the account's own records, subject to the distinction between personal data and restricted question content below. |

Store direct learning grants, group learning settings, memberships, and staff grants independently. Search results and hosted practice reads require their own permissions. The generation permission also drives page visibility. Direct grants are additive and owner-managed. A new account starts with self-service access to its account and records.

Use staff presets as the normal assignment workflow. Applying a preset adds its grants to the draft for that account and scope. Review the draft and save the desired grant set as one update. Individual grants support narrower assignments. The grant rows remain the runtime source of truth.

| Preset | Scope | Access it grants |
| --- | --- | --- |
| Account support | Site | Account identity and status, learner suspension and reactivation, and learner session revocation. |
| Group enrollment | Named group | Group metadata and roster, exact lookup of an existing learner for enrollment, and adding or removing learners in that group. |
| Content editor | Site or collection | Read collections, drafts, and their answer keys. Edit collections and drafts. Creating a collection requires the site-wide assignment. |
| Content publisher | Site or collection | Read the content it can publish, publish releases, and publish or archive collections. Audience edits require a separate assignment. |
| Audience manager | Site or collection | Edit collection audiences. Requires content write access and visibility of every group in both the current and requested audiences. |
| Audit reader | Site | Read site-wide staff change history. Treat this as a sensitive assignment because events reveal identities and group relationships. |
| AI configuration editor | Site | Read and edit the shared provider and model, run a connection test, and replace the stored credential. Assign both `ai.config.read` and `ai.config.write`. |
| Draft tutor preview | Site or collection | Run the tutor on a draft guide with a test question. Requires content read and edit authority in the same scope. |

Existing independent reads for account assignments, group metadata, rosters, and group learning policies remain distinct where their fields differ. Match the group action and required metadata read in the same assignment scope. Delegated account support and enrollment target learners only. Group enrollment can confer or remove access to learning features and restricted collections. Assign it only to staff trusted to make that decision for the group. Keep role changes, staff assignments, direct learning grants, and group learning policy changes owner-only. Manager demotion removes staff assignments in the same transaction. Protect owner accounts from normal staff management. Provision and recover an owner through a controlled deployment procedure tied to a verified identity. Verify that a replacement owner can sign in before retiring the last active owner, and record the change in the deployment audit record.

### Manual AI access

1. Admit the learner in Cloudflare Access and have them sign in once. The OIDC callback creates the TestReady account. [Identity repository](workers/src/platform/identity.ts)
2. As the site owner, grant `generate.run` for generation. The tutor grants are `search.explain`, `practice.explain`, `learning.explain`, and `personal.explain`. Each requires access to its respective surface. Use group policy for a cohort and direct grants for individual exceptions. Source audiences and personal ownership still apply.
3. To withdraw an AI operation, remove the direct grant and any group access that still confers that operation. Check the account's effective access after the change.

Short-answer grading follows the existing practice permissions and collection audience. The per-account AI burst limit applies to grading, generation, and tutor calls. Group profile assignments select the provider used by these operations. The Worker uses the matching assignment with the lowest priority number, or the site default if no group has an assignment. [AI access checks](workers/src/ai/access.ts) · [Profile selection](workers/src/ai/settings.ts)

## Learning and Practice access

| Workflow | Required access |
| --- | --- |
| Guided Learning | `learning.view`, the published collection audience, and a published path to the space or lesson. Learners can save their own progress and work on the lesson canvas. References also require the source collection's audience and the current published revision. |
| Personal Learning | `personal.use` and ownership apply to private spaces, canvases, and uploads. Linking or using a guided topic also requires `learning.view` and the topic and source audiences. |
| Practice | `practice.view` covers catalog discovery and eligible owned reviews. Add `practice.submit` to start and complete attempts. Short-answer submissions use the assigned grader with these Practice grants alone. Sets that require grading are labeled before the learner starts. |
| Tutors | Use `learning.explain` with `learning.view`, `personal.explain` with `personal.use`, `practice.explain` with `practice.view`, and `search.explain` with `search.view`. Practice tutoring requires a submitted answer in the learner's own attempt. |
| Account-owned exports | An active account can export its own Practice submissions and outcomes and its original Learning notes, goals, uploaded text and progress. Learning export is available in Settings after feature or audience loss. |

The Personal Learning tutor starts with private uploads deselected. The request sends the question, goal, selected sources and canvas items, and eligible conversation context to the assigned provider. Citations preserve the originating tutor scope and exact source revision. Reopening a Practice citation checks attempt ownership, the submitted answer, and the current question or bank source links. [Tutor source rules](workers/src/tutor/materials.ts)

Learning sessions filter out replies whose dependencies are unavailable. Saving a tutor note or applying a drawing creates a separate item with its source dependencies. Applying a suggested change records a version displayed over the original item. The original reappears if the saved output is removed or loses source access. Later tutor turns inherit the dependencies of selected tutor items. Learning export contains learner-authored records. [Saved tutor output](workers/src/learning/canvas-tutor.ts) · [Learning export](workers/src/learning/export.ts)

### Staff management

- **Assign learner access through groups.** The group editor offers starting grants for guided Learning, Personal Learning, Practice review and Practice submission. The account editor shows direct grants, visible group sources, and feature prerequisites. Use the collection selector to check audience eligibility and publication. Membership and collection audiences are independent. A learner can receive the two Practice grants from different groups and satisfy an audience through a third.
- **Assign content roles at the smallest usable scope.** Use the account's collection assignments when staff handle different exams. Content read, edit, publish, audience changes and guide preview act within that collection unless the manager has the corresponding site-wide grant. A group enrollment assignment confers no authority over content. A scoped publisher can see the audience fields they are permitted to read. A source picker shows published material from collections the caller can read.
- **Keep learner work private.** Learners own Practice Tutor conversations. Opening history or sharing a report requires the same live ownership, grants, and source access as continuing the conversation. The site owner can review a Practice Tutor exchange and its trace after the learner explicitly shares it. Review rechecks the availability of the learner's collection and recorded sources. Each detailed report read creates an owner-only audit entry. Ordinary staff roles confer no access to another learner's attempts, canvases, uploads or conversations. Staff audit history also records grant, membership, audience, publication and AI profile changes. Collection changes record added and removed group IDs. Group management shows when enrollment can change a learner's AI provider.

### Acceptance scenarios

Exercise an invited account with no grants, a guided learner with no tutor, a personal-only learner, a Practice reviewer, and a Practice submitter without tutoring. Check overlapping memberships, removal of a direct grant when a group grant survives, profile priority, and a collection-scoped publisher opening a different exam. Verify source withdrawal across citations, transcript replay and canvas reads, and verify owner export after feature loss. Run these checks on staging with the target Access policy, D1 database and provider configuration.

### Account lifecycle

Cloudflare Access admits the learner to sign-in. TestReady creates and identifies the account by OIDC issuer and subject. Email helps staff find accounts. Use the TestReady account ID to distinguish accounts with the same email.

Suspension blocks current and future TestReady sessions while retaining practice data and grants. Reactivation restores eligibility for a new session. Revoking sessions signs the account out of TestReady while it remains eligible to sign back in. Offboarding requires suspension in TestReady and removal from the Cloudflare Access policy.

Delegated enrollment uses exact account lookup for a group the manager can administer. Filter by live permission, target role, and active status before resolving the match. Two eligible matches require an account ID. Roster access independently controls who can list members.

Only a D1 deployment operator can bootstrap or replace an owner. Verify the OIDC identity in the target environment and follow the recovery procedure before retiring an owner. [Deployment and owner recovery](README.md#provision-or-recover-a-site-owner)

## Rules by API surface

Paths are relative to `/api/v1` except for site assets. Operations sharing a route have separate rules where dispatch depends on the request body.

| Surface | Required authority and returned data |
| --- | --- |
| Public site, sample, and `GET /health` | Explicitly public. Keep protected content out of the asset bundle. |
| `/auth/start`, `/auth/callback`, `/auth/session`, `/auth/logout` | Session entry points. Start checks request origin. Callback validates the one-use sign-in challenge. Session status returns only the caller's account and capabilities or an anonymous result, plus public site settings (the offered interface languages). Logout revokes only the presented session and clears its cookie. |
| `GET /learning` | A live session and either Learning surface grant. Each part of the response is filtered by its own access rules. |
| `GET /learning/spaces/:id`, `GET /learning/lessons/:id`, `PUT /learning/lessons/:id/progress` | Require `learning.view`, the published collection audience and a published path from the root to the space. References also require the source audience. Progress writes require the current lesson revision and are private to the signed-in account. |
| `GET /learning/lessons/:id/canvas`, `PUT /learning/lessons/:id/canvas` | Require current read access to the lesson. Canvas items and saved space notes belong to the signed-in learner. An expected revision guards edits. |
| `GET /learning/lessons/:id/media/:media` | Requires current read access and a matching published lesson revision and recording ID. Each range read goes through the same check before streaming bytes from private R2. |
| `/learning/spaces/:id/sessions`, `/learning/personal/spaces/:id/sessions` | Require session ownership and current access to the parent space. Creating a session or appending a turn also requires `learning.explain` or `personal.explain` for that space. The Worker uses the assigned profile and resolves only authorized sources, published lesson context, and explicitly selected canvas items. Opening a transcript redacts replies whose evidence or teaching revisions are unavailable. Those replies also stay out of subsequent prompts. |
| `/learning/personal/spaces/*`, `/learning/personal/canvases/*` | Require `personal.use`, a live session, and ownership of the personal space. Canvas and source writes authorize the account in D1. Linked topics and practice sets also require their published path and collection audience. Reading a private source or citation checks space ownership. |
| `POST /learning/lessons/:id/transcribe`, `POST /learning/personal/canvases/:id/transcribe` | Require the respective tutor grant and current lesson access or canvas ownership. The Worker rechecks access after transcription. The request is a bounded recording and produces editable text without creating a tutor turn. |
| `GET /learning/export` | A live account can export its own notes, uploads, session titles, goals, questions and progress without a feature grant. The page identifies the account and omits tutor output and curated content. |
| `PUT`, `PATCH`, or `DELETE` on a canvas tutor-output route | Saving requires the tutor grant, an owned readable canvas, current source dependencies and that canvas revision. Editing a saved item requires base canvas access, current source dependencies and that canvas revision. Removing a saved item requires base canvas access and the canvas revision. |
| `GET /catalog/sets`, `GET /tools/search` | Require practice read or search access, respectively, plus the published, unarchived collection audience. Search uses a learner-safe projection for every caller. |
| `PUT /practice/attempts/:id` | Start requires practice read and write access and a published, unarchived release in the current audience. An existing attempt ID is scoped to its owner. |
| `GET /practice/attempts/:id` | Resume or review requires ownership, practice read access, and the current collection audience. An archived collection remains available for pinned attempts while access remains. Return the current question in progress or the submitted questions for a completed attempt. Include feedback and the grading key only after the learner submits that question. |
| `PATCH /practice/attempts/:id` | Submit, move, or finish requires ownership, practice read and write access, collection access, and a valid attempt transition. Recheck access at commit. Short-answer grading keeps the key inside the grading path before submission. |
| `POST /practice/attempts/:id/explain` | Requires `practice.view`, `practice.explain`, attempt ownership, current collection access, and a submitted answer to that question. Recheck access and question data before returning the explanation. |
| `GET /practice/attempts`, `GET /practice/export` | An active account can retrieve its own attempt summaries, outcomes, and submitted answers after losing practice access or leaving an audience. Use pinned release metadata. Exports contain pinned release metadata, the learner’s submissions, and correctness outcomes. Question bodies, keys, analyses, and AI-generated feedback stay in authorized practice and review. Each page identifies the verified account so the browser can stop if it changes mid-export. |
| `/tools/generate`, `/tools/explain` | Generation requires its feature permission. Explanation requires search and explanation permissions and the learner-safe search projection. AI quotas apply independently. |
| `GET /tools/materials/:id/:revision/:position` | Requires current access through the originating tutor, the exact passage revision, and its collection audience. An absent or inaccessible passage returns 404. |
| `GET /manager/ai`, `PUT /manager/ai`, `POST /manager/ai/models`, `POST /manager/ai/test` | Reading profiles requires `ai.config.read`. Saving profiles, choosing the site default, listing models, and testing a connection also require `ai.config.write`. Saving verifies a synthetic completion, checks the revision, authorizes the live session in the write, and records the change in the audit. The API returns credential metadata. |
| `PUT /manager/ai/credentials/:credentialId` | Stored key rotation requires `ai.config.read` and `ai.config.write`. Verify the replacement with a synthetic completion using each linked profile. Keep the credential ID and update its encrypted value and audit record in the same revision-guarded write. |
| `PUT /manager/ai/groups/:groupId` | Viewing a group assignment requires `ai.config.read` and `groups.read` for the group. Assigning or clearing a profile also requires `ai.config.write` and `groups.write` for the group. The write rechecks the live session and revision and records the change in the audit. |
| `/manager/workspace` | Return sections, objects, and fields visible to the current staff member. A collection summary with hidden audience groups can withhold the entire group ID list. Represent withheld fields separately from empty authorized results. |
| `/manager/accounts` and account actions | Directory access exposes identity and status. Require separate reads for assignments and site-wide memberships. Check target and action for suspension or session revocation. Role and permission changes are owner-only. |
| `/manager/groups/*` | Require the matching site-wide or named-group assignment for metadata, roster, rename, and enrollment. Group creation requires site-wide authority. Group learning policy writes and staff delegation are owner-only. Exact account lookup is limited to authorized enrollment. |
| `PUT /manager/accounts/:id/collection-delegations/:collectionId` | Owner-only. Replaces the manager’s grants for a single collection and advances the account access revision. |
| `/manager/collections/*`, `/manager/resources/*` | Staff content access covers management records and any answer keys those operations expose. Draft creation checks the parent collection. Changing audience and publishing are distinct operations. Publishing a release under a live collection distributes it to the existing audience. |
| `GET /manager/collections/:id/materials`, `/manager/materials/*` | Staff reads and edits use the existing content grants. Publishing or withdrawing requires content publish. Link a material to published bank identities to make it eligible for Practice retrieval. Links leave the source collection's audience in force. |
| `/manager/collections/:id/learning*`, `/manager/learning-spaces/*`, `/manager/lessons/*`, `/manager/collections/:id/tutor-guide*` | Use content read, edit and publish at the collection or site scope. Draft guide preview uses a dedicated staff grant with content read and edit prerequisites. Linked materials keep their own collection audience. |
| `PUT /manager/lessons/:id/media`, `GET /manager/lessons/:id/media/:media` | Upload requires scoped content editing and the expected draft revision. Playback through the manager route requires scoped content reading and the asset currently attached to that draft. Upload or removal in a draft takes effect for learners on publication. |
| `GET`, `PUT /manager/data/retention` | Owner-only. Retention is site data policy: it sets how long tutor run records and saved conversations are kept. Writes check the revision and live owner session and record an audit entry in the same batch. |
| `GET`, `PUT /manager/site/languages` | Owner-only. The offered interface languages are site presentation policy. Writes validate the locales against the supported catalogue, keep the fallback locale enabled, check the revision and live owner session, and record an audit entry in the same batch. Every visitor reads the result through `/auth/session`. |
| `GET /manager/data/tutor-reports`, `GET /manager/data/tutor-reports/:id` | Owner-only. Lists and opens Practice Tutor exchanges that learners explicitly shared; each detailed read creates an owner-only audit entry. |
| `PUT /account/preferences` | The signed-in account's own preferences, such as saving AI conversations. Turning saving off deletes that account's saved conversation content in the same batch. |
| `GET /manager/audit` | Dedicated site-wide audit access or owner. Record actor, operation, target, and minimal change data. Exclude tokens, prompts, and answers. |

## Enforcement in the Worker

1. **Declare each route's operation.** Each hosted method and route declares public, session-only, or a named operation. Deny by default and reject unclassified routes or actions. Use a typed route registration helper or equivalent CI check for coverage. Authenticate once at the request boundary. Resolve the resource from validated input and trusted records. Keep endpoint handlers focused on validation, dispatch, and response mapping.
2. **Give each rule one owner.** Keep session predicates with identity and the grant vocabulary with authorization. Put reusable collection-audience and staff-scope predicates at the data boundary. Reuse the same predicate for single-resource reads and lists, with lifecycle conditions explicitly named for discovery and pinned attempts. Filter before pagination, search ranking, aggregation, or export. Select the fields authorized for the operation. Vue consumes capability flags derived from the contract and has no authority to grant access.
3. **Authorize against current state.** Use D1 primary reads for protected state. Evaluate mutable row and field scope in the query that selects sensitive data. Ordinary reads use that query's snapshot. At a sensitive write, include the live session, active actor, permission, target and scope, and relevant revision in the SQL predicate. Role changes, direct grant changes, and scoped delegations share an account access revision. A grant replacement authorizes and advances its revision once. The grants and audit entry depend on that update and commit in the same batch. A stale edit leaves grants and audit history untouched. [D1 batch transactions](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
4. **Handle delayed results.** Authorize protected input before sending it to an external model. Recheck the session, operation, and access to the protected inputs before releasing the recorded result: a streamed tutor reply shows text as it is generated, but its citations, saved turn and final `reply` event come only after the recheck. Practice writes also recheck at commit. If access changed during inference, withhold the final result and skip persistence. Revocation cannot retract input already sent to a provider or text already delivered to a client.
5. **Use consistent denial responses.** Return `401` when a session is missing, expired, or revoked and `403` for a denied operation. Return the same `404` for absent and inaccessible private objects when revealing existence would disclose protected data. Return conflicts only after authorization, and keep private responses out of caches. If a required policy read fails, return a service error and withhold private data. [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)

## Release checks

1. Initialize an empty environment from the current schema and seed. [D1 schema](workers/schema.sql) · [Catalog seed generator](workers/scripts/catalog-sql.mjs)
2. Keep representative allow and deny cases for hosted operations in the Worker/D1 suite. Cover account and group isolation, field projections, history after access loss, audit visibility, revocation during AI work and writes, stale revisions, and atomic audit behavior. [Worker/D1 tests](workers/tests)
3. In staging, use real Cloudflare Access, D1, and public-to-private Worker routing. Verify that an invited learner creates one account and starts without protected grants, while an uninvited identity cannot sign in. Grant and revoke AI access through a direct assignment and a group. Check that existing sessions see revocation on the next protected request. Suspend an account signed in to two browsers and verify that both sessions fail and reactivation requires a fresh session. Verify that an account switch clears private browser state.
4. Rehearse owner handover and offboarding in staging. Confirm who can read each audit record, how long those records are retained, and how the team handles a verified deletion and database restore before opening production enrollment.
