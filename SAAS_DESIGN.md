# TestReady SaaS architecture on Cloudflare

Design draft · December 2, 2026

TestReady will run as a browser-only SaaS on Cloudflare Workers and D1. Build the backend as a **modular monolith** in the existing TypeScript workspace. Use **Cloudflare Access as the OpenID Connect provider for the invited learner rollout**, with TestReady responsible for account permissions, sessions, and practice data. The first release proves the architecture by letting a learner save an electrician practice attempt and resume it in another browser.

The existing four-question Red Seal Construction Electrician set is the first hosted catalog release. The public catalog contains exam descriptions. Signed-in learners with practice access use the same server-backed flow for the sample and other sets, including history and missed-question review. The first release uses the same security, persistence, and deployment boundaries intended for production. [Initial electrician questions](workers/scripts/catalog/construction-electrician.ts)

## Runtime and trust boundaries

```mermaid
flowchart LR
    Browser -->|HTTPS on TestReady origin| Edge[Public Worker and Vue assets]
    Browser <-->|OIDC redirects| Access[Cloudflare Access]
    Edge -->|Service binding| API[Private Hono application Worker]
    API -->|Code exchange and signing keys| Access
    API --> DB[(TestReady D1)]
```

The public Worker serves the Vue build, applies edge controls, and forwards the explicit `/api/v1/*` surface to the application Worker through a Service Binding. The application Worker has the D1 binding and OIDC client secret. Deploy it without public routes, `workers.dev`, or preview URLs. The public Worker has no database binding. The private Worker still authenticates each private request and authorizes the operation. A Service Binding limits network reachability. Account isolation is enforced inside the application. [Worker service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) · [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

Serve the site and API on the same origin. Keep hash routes and use Worker-first routing for `/api/*` so the identity callback and unknown API routes never fall through to the SPA. The hosted route registry covers health, authentication, catalog, practice, learning tools, and management. Each route declares its access requirement. Initialize an empty D1 database from the checked-in schema and seed. [Vue Router](frontend/src/router/index.ts) · [Application Worker](workers/src/saas/app.ts) · [Deployment script](scripts/deploy-cf.sh) · [Worker-first routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/#run-worker-first-for-selective-paths)

## Application modules and design patterns

Hono handlers parse inputs, resolve the session, dispatch named operations, and translate results into HTTP. Application modules authorize those operations and coordinate persistence. Repositories enforce row and field scope and condition protected writes on live authorization. Domain code owns rules such as whether an attempt can advance or finish. It takes plain values independently of Hono, D1, Cloudflare Access, and Vue.

| Module | Responsibilities |
| --- | --- |
| **Identity** | OIDC sign-in, external-to-internal identity mapping, account status, and session issuance and revocation. It produces a verified request actor for the other modules. |
| **Authorization** | Named operation rules, staff and learning grants, and capability projections. Repositories reuse the relevant policy predicates for protected reads and writes. |
| **Catalog** | Immutable published releases, language selection, and separate learner question and staff or grading projections. |
| **Practice** | Start, resume, submit answer, move, finish, and review. A practice attempt is the consistency boundary for these operations. Its state transitions, grading, and concurrency rules live together. |
| **Management** | Staff actions for learner groups, account status, collection audiences, draft publication, and the audit history. |
| **Learning tools** | Audience-filtered search, AI explanation, and generation with per-account limits and checks before protected results leave the Worker. |
| **Delivery** | Public Worker, Hono routes, versioned request and response contracts, and the Vue account and practice integration. It uses the existing question components and catalog localization. |

Use a repository per persisted module boundary. The practice repository accepts the verified learner scope and implements named operations such as `loadOwnedAttempt` and `commitAttemptCommand`. Keep raw D1 bindings inside the persistence adapters. Each method accepts explicit arguments and has defined transaction behavior. Avoid a generic CRUD layer and per-module deployment. Share only the serializable API contracts with Vue. [Catalog localization](frontend/src/config/catalog.ts) · [Practice view](frontend/src/views/HostedPracticeView.vue) · [Existing Worker grading rules](workers/src/relay.ts)

Personal practice is account-owned. A learner's personal history stays private when they join a group. Access policies govern admission to sign-in. TestReady uses its own roles and memberships for authorization. D1 uses SQLite, so the database enforces relationships and uniqueness while the application enforces row visibility. Database-enforced row isolation, if required for a future customer, would require a different storage model. [D1 database model](https://developers.cloudflare.com/d1/)

### Proposed source organization

Organize the hosted code by workflow, with layers inside each workflow. Practice, guided Learning, Personal Learning, Catalog and Search, and Management already have different rules and lifecycles. Put each route, its application operations, and its persistence code close enough to follow one workflow from the screen to storage. Start with a Practice slice and introduce directories as their files move. The target paths below describe ownership.

| Layer | Proposed home and responsibilities |
| --- | --- |
| **Vue route and application shell** | Keep `router/` and `components/layout/` responsible for navigation, account state, and page layout. Route metadata should identify the required capability and shell variant. Use named routes as the source of navigation targets and active state. |
| **Vue feature** | Put each view, its feature-specific composable, and its HTTP calls in `frontend/src/features/<feature>/`. For example, Practice owns the attempt controller, the catalog picker and the records view. The controller owns retry commands, the confirmed attempt and access changes. The view owns composition and focus. |
| **Shared presentation** | Keep reusable interaction and rendering in existing shared components. `QuestionCard` and `MarkdownText` serve multiple features. Tutor panel, composer and reply rendering can live together under `components/tutor/`. The panel owns docking, modality, focus and transcript scroll. Each feature supplies its context and decides when to load, send or save a turn. |
| **Worker delivery** | Keep `workers/src/saas/site.ts` as the public entry point and `app.ts` as the application composition root. Mount feature route modules such as `practice/routes.ts`. A route declares its operation, parses external input into a typed command, calls the application operation and maps the outcome to HTTP. |
| **Worker application and domain** | Put named use cases beside their rules in `workers/src/saas/<feature>/`. Practice owns `applyCommand` and attempt transitions. Learning owns lesson revision and progress rules. A tutor operation resolves scoped evidence, requests inference and records the result. Keep domain functions on plain data so the same rules serve requests and tests. |
| **Worker persistence and external adapters** | A feature's repository owns SQL, projections, and write conditions. Keep the actual provider seams around OIDC, inference, and lesson media. Pass the dependencies those operations need. Use the existing Workers AI and OpenAI-compatible adapters and the local D1 integration harness. A repository can use D1 directly. |
| **Shared contracts** | Keep browser-visible requests, responses, intentionally shared limits, and capability predicates in `packages/shared/src/`. Use explicit response types for each disclosure level. Worker policy and repository predicates enforce access. Vue uses capability projections to show the appropriate controls. |

The first slice would group the existing code along these paths.

```text
frontend/src/features/practice/
  PracticeView.vue              Route composition and question layout
  PracticeRecordsView.vue       History pagination and export
  usePracticeAttempt.ts         Start, resume, submit, review and retry state
  api.ts                        Hosted practice calls through hostedRequest
workers/src/saas/practice/
  routes.ts                     Route policies, input decoding and HTTP results
  attempts.ts                   Named commands, transitions and grading coordination
  repository.ts                 Owned reads, revision checks and atomic writes
packages/shared/src/
  practice.ts                   Attempt commands, learner projections and limits
```

For submitting an answer, the Practice composable creates one mutation ID and presents the last confirmed state while the request is in flight. The route decodes the command. The practice operation loads the owned attempt, applies the transition, and calls the short-answer grader when the question calls for it. The repository atomically commits the revision, answer and receipt. The response includes the current authorized projection. Today the route also constructs the grader, and the Vue view owns attempt commands, sign-in continuation, review and export. Moving those responsibilities makes those two entry points smaller while keeping existing recovery behavior. [Practice view](frontend/src/views/HostedPracticeView.vue) · [Worker routes](workers/src/saas/app.ts) · [Practice operations](workers/src/saas/practice.ts) · [Practice repository](workers/src/saas/practice-repository.ts)

#### Validation, recovery, and configuration

- **Validate where the information first becomes trustworthy.** The browser gives immediate input feedback. The Worker decodes the submitted payload once. Domain logic checks whether the operation is valid for the current state. D1 constraints and live write predicates protect ownership, revisions and concurrency. Long-running inference checks eligible evidence before sending it to a provider and checks current access before releasing or recording a result.
- **Use one owner for each recovery.** Translate unexpected Worker failures at the HTTP entry point. Catch an error near the operation only when it can recover there, such as reloading a conflicting conversation or retrying the same attempt mutation after a lost response. Replace the growing error-code chain in `useManagerTask` with a common task lifecycle and small feature-specific message maps. Tutor retry state should retain the submitted text and attachment until the learner can retry or edit them. [Current task composable](frontend/src/composables/useManagerTask.ts) · [Hosted tutor orchestration](workers/src/saas/hosted-tutor.ts)
- **Give configuration a single authority.** Deployment settings own origins, bindings, provider endpoint approvals, and secrets. D1 owns published content, audiences, grants and AI profile assignments. Group assignment priority determines the selected profile, then the configured site default applies when there is no assignment. A selected but unavailable provider returns an availability error. Shared contracts own safety and payload limits. Vue owns responsive layout and visual tokens. Move provider-format negotiation into the provider adapter when its accepted modes can be verified through profile configuration. [AI routing](workers/src/saas/ai-access.ts) · [Provider adapters](workers/src/saas/ai-provider.ts)
- **Retire shims using reachability and data evidence.** The hosted router still accepts `/manager?section=ai`, and app startup runs the old sample-storage cleanup on every load. Check shipped links and upgrade exposure before removing either path. Keep inherited Exameow entry points outside the hosted refactor until their remaining consumers are accounted for. [Hosted router](frontend/src/router/index.ts) · [Sample-storage cleanup](frontend/src/utils/clearLegacySampleCache.ts)

#### Tutor and layout responsibilities

Practice starts from an answered question and restores its saved history. Search starts from a query and uses short-lived continuity. Guided and Personal Learning share saved Learning sessions and can link a session to a lesson or personal canvas. All workflows share the tutor panel, composer, exchange rendering, and a controller for drafts, attachments, pending replies, retries, and access loss. Each workflow supplies its command and decides how to recover from a history conflict. The Worker uses one tutor pipeline for provider selection, inference, evidence checks, and citations. Each workflow supplies its authorized context and records the result using its own history rules. [Tutor controller](frontend/src/composables/useTutorConversation.ts) · [Hosted tutor](workers/src/saas/hosted-tutor.ts)

Desktop Practice and Search expand to two columns when the tutor opens. Lesson and personal canvases use a dock. Narrow screens use native modal focus with a scrollable transcript and a reachable composer. One panel state determines modality and the surrounding layout. Use brief motion to acknowledge open and close actions while keeping reading position and keyboard focus stable. Honor reduced motion with immediate state changes. Use the shared type, spacing and color tokens, and give transcript and composer regions explicit scroll ownership. [Tutor layout](frontend/src/components/workspace/TutorPanel.vue) · [Application shell](frontend/src/components/layout/AppShell.vue)

#### Refactor sequence

1. **Practice.** Move request handling out of `app.ts` into the mounted Practice routes. Keep `applyCommand` as the use-case entry point. Split the Vue attempt controller and records view around their existing lifecycle. Run the hosted tests for lost responses, concurrent submissions, permission revocation and pinned releases.
2. **Tutor and Learning.** Use the common tutor pipeline and conversation controller from Practice, Search, Guided Learning and Personal Learning. Each entry point supplies its history and source rules. Verify published lesson revisions, selected private sources, and interrupted conversations.
3. **Management and navigation.** Organize collections, accounts and groups, and AI by their jobs. Keep the existing distinction between AI profiles and group assignments. Drive links and page access from the same route and capability definitions. Verify a delegated manager, a restricted learner and a learner with overlapping group assignments. Check desktop, phone, localization and reduced motion through the hosted preview.

## Hosted access and content lifecycle

Learner groups are reusable across collections, like Moodle cohorts. A collection assembles versioned practice sets and owns its audience, like a Canvas module with targeted access. Publishing a set creates an immutable release. Publishing the collection makes its released sets discoverable to its audience. These are independent actions so a manager can review content and assignments before learners see it. [Moodle cohorts](https://docs.moodle.org/503/en/Groups_and_cohorts) · [Canvas modules](https://developerdocs.instructure.com/services/canvas/resources/modules)

The application resolves role, staff scope, learning grants, collection audience, and resource ownership from TestReady data. Groups can grant learning operations and determine audiences. Delegated staff assignments control management actions. An email from Access is useful for account search. Identity continues to use the issuer and subject. [Hosted authorization rules and staff workflows](AUTHORIZATION_DESIGN.md)

Catalog, search, explanation, and practice use the collection audience policy with lifecycle rules for discovery and pinned attempts. Archiving stops new starts. Removing access stops future retrieval of protected questions and answer keys. Account-owned history and submitted answers remain available through the self-service projection in the authorization design.

Catalog search runs without inference. Learner search and its AI context use the same learner-safe projection. Staff review of answer keys takes place through management. Generation extracts document text in the browser and accepts per-type counts. The Worker grades objective practice answers locally and uses the configured model for short answers. The AI paths apply per-account limits and check access to protected inputs before returning or persisting results.

Guided and Personal Learning save account-owned sessions in D1. A space can contain multiple sessions, each with a title, goal, study activity, paginated transcript, and source selection from its latest saved turn. Sessions survive sign-out and remain until deleted. A session can use a lesson or personal canvas as its context. Deleting a session removes its transcript and unsaved tutor proposals. Material already saved to a canvas follows the canvas access and evidence rules. The Worker checks current grants, source and teaching revisions, the expected last turn, and the submission ID before appending. Retrying a committed submission returns its saved turn. Only a bounded set of recent eligible exchanges enters the model prompt.

Search keeps a 30-minute context tied to the current sign-in. Practice Tutor saves an account-owned conversation per answered question and reply locale. It reopens the latest eligible conversation for up to 30 days from its start. The prompt uses the initial explanation and two recent exchanges. Learners can start another conversation after 50 replies. Follow-ups recheck source and guide versions and serialize appends to the same parent turn. Saved replies retain text and external image links. Generated inline images are available in the immediate response.

The private Worker records each Practice Tutor run that reaches retrieval and inference. A run records model settings, prompt and tool versions, retrieval references, provider attempts, measured usage when available, tool outcomes and final status. A successful trace and its learner turn commit in one D1 batch. Individual runs expire 30 days after they start. Learners can explicitly share a turn with the site owner. The owner can inspect and download that report and its trace. To prepare an evaluation case, remove identifying content and write success criteria against a licensed or synthetic source before adding it to an evaluation corpus. [Practice Tutor history and reports](workers/src/saas/practice-tutor-history.ts)

The tutor offers a calculator, read-only search of published practice questions with search permission, and `search_materials` when accessible study materials are available. Each turn starts by retrieving relevant passages so configured text-only providers can also use them. A tool-capable model can refine the lookup during its batch of up to three tool calls. Catalog search uses the learner-safe projection. The Worker checks the retrieved questions and source versions before returning the answer. It resolves citation numbers to authorized passage URLs, and opening a URL checks the session and collection access again.

Staff save extracted text in a study material draft, optionally attach an original HTTPS URL, and link the material to published bank identities. Publication updates the readable snapshot and D1 full-text passages in a single revision-guarded write. Search considers materials in all published collections the learner can access. Practice uses sources linked to the attempt's bank and checks the source collection's audience. Material withdrawals and collection archives remove passages from retrieval. Practice releases continue to pin question versions independently.

Tutor replies render Markdown, fenced code, equations, and Mermaid diagrams through the shared renderer. The tutor also displays supported raster images returned as inline data and presents remote HTTPS images as links. Follow-up context carries reply text and image descriptions.

### Hosted AI rollout

TestReady stores named model profiles for Workers AI and approved OpenAI-compatible endpoints. Each profile selects a model, request settings, and (for external providers) an endpoint credential. Multiple profiles can share an endpoint. Saving verifies a synthetic completion with the same request builder as learner tools, then stores the profile, any new credential, the optional default change, and the audit entry in one revision-guarded write. The private Worker's `AI_MODEL` and `AI` binding provide the default connection until a manager selects a saved profile as the site default.

A learner group can select one profile with a unique priority. At the start of each inference request, the private Worker reads the caller's current memberships and chooses the matching assignment with the lowest priority number. Without a matching assignment it uses the site default. A selected profile with a missing credential or unavailable provider returns an AI availability error. The route applies to generation, search and practice explanations, and short-answer grading. Learners still need the appropriate tool and collection permissions.

The owner manually invites learners through the configured Cloudflare Access policy. TestReady creates each learner account at first sign-in. The owner then grants AI features through the existing account permissions or group policies. To withdraw an operation, remove every grant that confers it. Collection audiences and the per-account AI burst limit continue to apply. [Manual AI access and permissions](AUTHORIZATION_DESIGN.md#manual-ai-access)

Checkout, subscription state, payment events, and paid usage accounting are deferred. Short-answer grading remains part of an authorized practice attempt. Before opening AI access to invited learners, test the configured model through generation, explanation, and short-answer submission in staging.

The deployment operator approves exact HTTPS provider base URLs. Credentials are stored per endpoint and profiles retain their selected credential IDs. The private Worker rejects redirects and encrypts manager-entered keys with AES-GCM before storing them in D1. The encryption key lives in a Worker secret. The deployment can supply additional named keys for each endpoint in the private `AI_PROVIDER_KEYS` secret. Models, connection tests, and learner requests resolve the selected ID within the approved endpoint. Management responses disclose key names and sources. Profile edits and group assignments are audited. Configure only providers approved to handle learner data. An NVIDIA trial credential is for internal evaluation. Learner-facing use requires provider access that permits production. [NVIDIA hosted endpoint](https://docs.nvidia.com/nim-operator/latest/guardrail.html) · [NVIDIA API Trial Terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf#page=1)

## Identity and application security

Configure a **Generic OIDC SaaS application** in Cloudflare Access, with a separate client and callback per environment. Start with an invite policy. Access authenticates learners through its configured identity provider. Use the standard authorization code flow with S256 PKCE through a maintained OIDC library. The public catalog remains reachable. Use a separate hostname-based Access application for staging or future operator tooling, with its own policies. [Access for OIDC SaaS applications](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/) · [Worker hostname protection](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

1. `POST /api/v1/auth/start` verifies the request origin and starts a short-lived login challenge with a browser-bound cookie, one-use state, nonce, and PKCE verifier. The browser navigates to the configured Access authorization endpoint.
2. `GET /api/v1/auth/callback` verifies and atomically consumes the challenge, exchanges the code, and validates the ID token against the configured issuer and client. Require a valid signature, expected audience, valid lifetime and nonce, and a nonempty subject. Use configured redirect destinations. The callback redirects to the application without putting tokens in a URL or browser storage.
3. Resolve `(issuer, subject)` to a TestReady-generated account ID. Create the account and identity link atomically on first sign-in. Never match identities by email. Adding another provider, replacing the Access client, or changing issuer requires an authenticated linking or controlled recovery process so returning learners keep their accounts.
4. Issue a new opaque `__Host-testready_session` cookie with `Secure`, `HttpOnly`, `SameSite=Lax`, and `Path=/`. Store only a token digest, expiry, and account ID in D1. Enforce a fixed maximum lifetime, initially eight hours, and check account status on each authenticated request. Keep provider credentials in the private Worker and discard provider tokens after validation.
5. Logout revokes the current TestReady session and clears the cookie. Disabling an account revokes all its sessions and blocks new ones. When offboarding an invited learner, remove Access admission as well. Access and TestReady have separate sessions, so Access policy changes alone do not immediately revoke existing application sessions. [Access OIDC token lifetime](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/#access-token-lifetime)

Access is the first identity adapter. Its seat model and admission policies should be evaluated against expected public signup volume and cost before self-serve registration. A later OIDC provider uses the same TestReady account and session contracts. Account linking must be in place before moving existing users. [Cloudflare One seat management](https://developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/)

### Request and data controls

- Deny private access by default. Derive identity from the resolved session and scope every private read and write to it, including histories and retries. Use the same `404` for missing and cross-account attempt IDs. Check account status server-side and fail closed on session-store errors.
- Check the configured `Origin` for writes, require JSON where a body is expected, and omit cross-origin access for private APIs. The OIDC callback is a top-level redirect protected by challenge and token validation. Bound request bodies, page size, and identifier length. Bind SQL parameters.
- Use `Cache-Control: no-store` for session, callback, and private API responses. Hosted browser requests bypass the HTTP cache. Vue keeps private state in memory and clears it on logout, account change, or session expiry. Language and display preferences can use local storage. Keep question content and grading keys out of client assets and release feedback only after submission. Set security headers on app responses, including a Content Security Policy tested with the existing practice renderer.
- Rate-limit login starts and new attempts, using the edge for abuse bursts and the verified actor for account limits. Cloudflare's Worker rate limit is approximate and local to each location. Log operational outcomes and request IDs without collecting raw credentials, callback query strings, or answers. [Worker rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Data model and write guarantees

| Records | Invariants enforced with D1 keys and constraints |
| --- | --- |
| `users`, `auth_identities`, `sessions`, `login_challenges` | Unique `(issuer, subject)`, unique session and challenge digests, and user foreign keys. Index expiry for cleanup. Keep challenge records only until used or expired. |
| `catalog_releases`, `catalog_questions`, `catalog_answer_keys` | Unique `(slug, version, locale)` release identity, stable question IDs within a release, unique positions, and a separate grading projection. Seed from a reviewable source, publish atomically, and create a new release for corrections. |
| `practice_attempts`, `practice_answers` | Attempts use `(user_id, attempt_id)` and pin a release. Store status, position, revision, and the last execution's write token on the attempt. Use composite foreign keys to bind each answer to both the attempt and a question from the pinned release. Enforce one submitted answer per question and keep the server's grading result. Index history by owner and last update. |
| `attempt_mutations` | Unique `(user_id, attempt_id, mutation_id)`. Record a hash of the validated action and the applied revision. Retain receipts for a defined retry window, initially seven days. |

An attempt is `in_progress` or `completed`. The Worker validates the submitted question and option, grades using the pinned key, and records the result. Feedback is returned for that question after submission. Finish requires all questions to have been answered. The finalized attempt is read-only and its score is derived from its recorded answers. Publication of a new catalog release cannot change existing attempts. Practice returns only the current question. Completed review loads the submitted questions in one authorized request and keeps them in the open view’s memory, so moving between questions needs no API request. Initial sample questions and worked explanations are seeded on the server. [Foreign keys in D1](https://developers.cloudflare.com/d1/sql-api/foreign-keys/)

Each mutation includes `expectedRevision` and a client-generated `mutationId`. Load and authorize the record, validate the domain transition, then commit the revision advance and its dependent writes in one D1 `batch()`. The update checks the live session, current practice and collection access, owner, attempt, expected revision, active attempt status, and an unused mutation ID. It increments the revision and stamps a fresh execution token. The answer and receipt inserts select only the row matching that owner, new revision, and execution token. Thus a losing or replayed update cannot write dependent records. After rechecking access, a valid replay returns the applied revision and current state, and a stale revision returns `409` with current state. Read attempt and session state from the D1 primary. [D1 batch transactions](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) · [Retrying D1 writes](https://developers.cloudflare.com/d1/best-practices/retry-queries/)

## API and learner workflow

| Endpoint under `/api/v1` | Contract |
| --- | --- |
| `GET /auth/session`, `POST /auth/logout` | Return minimal account state or revoke the current session. An unavailable session store returns a retryable service error. |
| `GET /catalog/sets` | List currently offered sets with release metadata. |
| `GET /practice/attempts` | List the current learner's recent attempts with bounded cursor pagination. |
| `GET /practice/export` | Export the signed-in account’s attempt metadata, submitted answers, and outcomes in bounded pages. |
| `PUT /practice/attempts/:id` | Start against a published catalog release. Retry using the same client-generated UUID. Within the account, replaying the same start returns the existing attempt. Reusing the identifier for a different release returns a conflict. |
| `GET /practice/attempts/:id` | Return the attempt summary and the current question during practice. For completed attempts, include the submitted questions and feedback for review. |
| `PATCH /practice/attempts/:id` | Submit an answer, move back or advance one position after submitting, or finish. Return the updated state and current question in the same response. |

Learners open **My practice** to sign in, start a hosted attempt, or resume at the saved position. An upgrade removes previously stored sample banks and sessions from the browser. Write only for deliberate actions. Keep one mutation in flight per attempt in each browser. On a connection failure, show the last confirmed state and let the learner retry the same action with the same mutation ID. On a conflict, load the returned state and let the learner review the action before retrying. API errors use stable codes and the UI localizes their presentation.

## Deployment and recovery

- **Environment separation.** Use distinct staging and production Worker deployments, Access clients, secrets, and D1 databases. Staging uses synthetic learner data. Restrict production deployment and D1 administration to scoped credentials. Test that alternate and preview hostnames cannot reach the private service.
- **Deploy and roll back.** Initialize and seed an empty database for the new environment. Deploy the private Worker, then the public Worker and assets. Keep the prior environment available until the new environment passes its staging checks. [Worker versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/) · [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)
- **Recovery and deletion.** Provide an authenticated data export and a verified account-deletion process for the hosted release. Keep a restricted deletion record outside the practice database's restore scope for the restore window. Before reopening a restored database, invalidate restored sessions and reapply deletions made after the restore point. Rehearse recovery in staging and record elapsed recovery time and data loss before setting service commitments.
- **Operational signals.** Track login success and failures, save errors, stale revisions, API latency, and D1 errors by environment and release. Alert on sustained login or save failures. Use a synthetic account in staging to verify the sign-in, save, and resume path after releases. Assign an on-call contact and document how to pause writes, revoke sessions, and recover data.

## Implementation sequence and release gates

1. **Infrastructure and identity.** Validate Cloudflare Access end to end in staging, including provider claims, expired or replayed challenges, wrong issuer or audience, invalid nonce, logout, and concurrent first sign-in. Verify the private Worker and inherited routes are unreachable from public URLs.
2. **Authorization, catalog, and persistence.** Verify route policies, scoped repositories, and attempt transitions. Run D1 integration tests for composite foreign keys, a lost response followed by retry, two writes at the same revision, and rollback of all dependent changes after a write fails. [Authorization release checks](AUTHORIZATION_DESIGN.md#release-checks)
3. **Learner experience.** Exercise the sample and restricted sets through the hosted practice flow. On narrow phone and desktop browsers, check navigation, answer submission, feedback, and review. Verify saved position, answers, and feedback from a second browser. Check lost connections, session expiry, account switching, locale changes, and continued access to an older published question set.
4. **Production readiness.** Run type checks, staging integration and browser tests, a delete-and-restore drill, and a rollback with the previous application version. Verify alerts, invite controls, and the published data-use notice. Open enrollment beyond the invited rollout once the authentication and data-lifecycle requirements are met for that audience.
