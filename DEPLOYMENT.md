# Deploy TestReady on Cloudflare

This guide sets up one TestReady environment, such as staging or production, from an empty Cloudflare account to a
working site with its first owner. Repeat it for each environment with separate resources. To deploy from the Cloudflare
dashboard instead of the Wrangler CLI, follow [Deploy from the dashboard](DEPLOYMENT-DASHBOARD.md).

TestReady runs as two Workers:

- **The site Worker** (public) serves the Vue app on your domain, limits sign-in attempts and agent OAuth requests, and
  forwards `/api/v1/*` and the agent OAuth discovery paths to the application Worker through a Service Binding.
- **The application Worker** (private, no public route) runs the API and the MCP server for agents. It holds the D1
  database, one private R2 bucket for every stored file (lecture narration clips, board and lesson images, materials' original files and practice question images), a KV namespace for agent
  OAuth, the rate limits, the AI settings and a daily cleanup job.

People sign in with passkeys, and TestReady admits them itself: staff invite each person in the manager workspace and
hand them a one-time link, which they open to create their passkey. No email service is involved. Optionally, the site
also offers sign-in with Google or Microsoft for people whose computer cannot keep a passkey
([Sign-in with Google or Microsoft](#sign-in-with-google-or-microsoft)).

## Before you start

You need:

- A Cloudflare account with Workers, D1 and R2 available. The Workers Free plan is enough: TestReady keeps each request
  within its limits, such as 50 subrequests (`workerLimits` in `packages/shared/src/limits.ts`). On that plan a D1
  database holds 500 MB; the stored-text quotas under **Site → Limits** bound how much of it learners fill.
- A domain whose DNS zone is on Cloudflare, for the site's custom domain, for example `learn.example.com`.
- Node.js 24.12 or later, as the root `package.json` requires, and pnpm.
- A clone of this repository.

From the repository root, install the dependencies and sign Wrangler in to your account:

```sh
pnpm install --frozen-lockfile
export WRANGLER=workers/node_modules/.bin/wrangler
$WRANGLER login
```

On a CI runner, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` instead of running `login`.

The commands below use these example names. Choose your own and use them consistently.

| Item | Example |
| --- | --- |
| Site address (`APP_ORIGIN`) | `https://learn.example.com` |
| Site Worker | `testready` |
| Application Worker | `testready-app` |
| D1 database | `testready-prod` |
| R2 bucket for stored files | `testready-prod-files` |
| KV namespace for agent OAuth | `testready-prod-oauth` |

## 1. Create the database and storage

```sh
$WRANGLER d1 create testready-prod
$WRANGLER r2 bucket create testready-prod-files
$WRANGLER kv namespace create testready-prod-oauth
```

`d1 create` prints the database ID and `kv namespace create` the namespace ID; keep both for step 2. The namespace holds
the OAuth clients, grants and tokens of agents people connect through the MCP server. Leave the bucket private:
the application Worker checks access for every file it serves.

## 2. Write the environment's Worker configuration

Copy the two example configurations. Files named `workers/*.local.toml` are ignored by git, so environment details stay
out of the repository.

```sh
cp workers/wrangler.app.example.toml workers/app.prod.local.toml
cp workers/wrangler.toml workers/site.prod.local.toml
export TESTREADY_APP_CONFIG=workers/app.prod.local.toml
export TESTREADY_SITE_CONFIG=workers/site.prod.local.toml
```

In the **application** configuration (`app.prod.local.toml`), set:

| Setting | Value |
| --- | --- |
| `name` | The application Worker's name, such as `testready-app`. |
| `APP_ORIGIN` | The site address, such as `https://learn.example.com`, with no trailing slash. The API rejects requests for any other origin, and passkeys belong to its host: moving the site to another host invalidates every passkey, and each person then needs a recovery link. |
| `database_name`, `database_id` | The D1 database from step 1. |
| `FILES` `bucket_name` | The R2 bucket from step 1, for every stored file. Give it to this application alone: the daily cleanup removes the objects in it that the database does not claim, a bounded part of the bucket each day. |
| `OAUTH_KV` `id` | The KV namespace from step 1. Agents connect at `<APP_ORIGIN>/api/v1/mcp`; the site forwards the OAuth discovery paths to the application Worker. |
| `CONVERSATION_RUNS` and `[[migrations]]` | Keep them as they are. They give each conversation with the assistant a Durable Object, in which its answers go on when the page is closed. The first deployment with them creates the class. |
| `[browser]` | Optional. Cloudflare's Browser Run takes the pictures in which a connected agent sees the lesson it is writing. The Workers Free plan allows 10 minutes of browser time a day and a picture every 10 seconds. Remove the section to do without. |
| `namespace_id` of each rate limit | A number unique within your Cloudflare account. Give every environment its own numbers. |
| `AI_ALLOWED_ENDPOINTS` | Optional; see [Configure AI](#configure-ai). |

Keep `workers_dev = false`, `preview_urls = false` and the daily cron trigger. The cron runs the cleanup of expired
records and unused stored files.

In the **site** configuration (`site.prod.local.toml`), set:

| Setting | Value |
| --- | --- |
| `name` | The site Worker's name, such as `testready`. |
| `routes` | Uncomment it and set your hostname: `routes = [{ pattern = "learn.example.com", custom_domain = true }]`. |
| `service` under `[[services]]` | The application Worker's `name`. |
| `namespace_id` of `LOGIN_LIMIT` | A number unique within your account, different from the application's. The limit applies per address to passkey challenges and sign-ins, one-time link reads and claims, provider sign-in starts, agent registration and agent token requests, each under its own key. |
| `run_worker_first` under `[assets]` | Keep it as in `workers/wrangler.toml`: the API and the two `/.well-known/oauth-*` discovery paths. Without the discovery paths, the asset router answers them with the app and agents cannot connect. |

## 3. Store the secrets

Secrets go to the application Worker. Wrangler asks for each value. If the Worker does not exist yet, Wrangler offers to
create it; accept.

```sh
# A random 32-byte key that encrypts the secrets staff save in TestReady: AI provider keys and sign-in providers' client secrets.
openssl rand -base64 32 | $WRANGLER secret put CONFIG_ENCRYPTION_KEY --config "$TESTREADY_APP_CONFIG"
```

Keep a secure copy of `CONFIG_ENCRYPTION_KEY`. Restoring a database backup needs the key that was in use when the
backup was taken. AI needs no other secret: each organization's staff enter provider keys in **Manage → AI**, which stores them in D1 sealed with
this key; the deployment only approves endpoints with `AI_ALLOWED_ENDPOINTS` ([Configure AI](#configure-ai)).

## 4. Initialize the database

Run this once, against the empty database. It creates the schema and nothing else:

```sh
$WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file workers/schema.sql
```

Do not run it again on a database that has data: the schema creates tables and fails if they exist. To change the schema
of a live environment, see [Update an existing environment](#update-an-existing-environment).

A new environment is an empty platform: it has no collections, study materials, practice sets, exams, learnings or tutor
skills (the repository's `tutor-skills/` folder holds examples, which an admin imports under **Manage → AI → Tutor skills**
with **Import SKILL.md**). Once
you are the owner (step 6), add content in the manager workspace: create a collection and choose its audience, import or
write its practice sets, add study materials, define exams, and author learnings from them; publish each part for learners
to see it. A connected agent can also read your collections and draft learnings over MCP (see
[Connect an agent](GUIDE.md#connect-an-agent)); a person reviews and publishes its drafts.

## 5. Deploy

```sh
bash scripts/deploy-cf.sh "$TESTREADY_APP_CONFIG" "$TESTREADY_SITE_CONFIG"
```

The script deploys nothing unless these release checks pass (`pnpm check`, the same checks GitHub Actions runs):

1. the shared contract tests and their type check,
2. the Worker type check (source and tests),
3. the module boundary check,
4. the frontend design-system guard and the frontend tests,
5. the unused-code check (in every package, and in production code alone),
6. the third-party licence check (the list matches the dependencies, and every licence is on the allowlist: permissive
   licences and MPL-2.0, never GPL, AGPL, LGPL or other strong copyleft),
7. the type-checked frontend build,
8. the Worker tests: unit tests in Node, then the Worker/D1 integration tests.

It then deploys the application Worker, then the site Worker. The first deploy also creates the custom domain and its
certificate, which can take a few minutes to become active.

## 6. Create the owner

The first owner is created directly in D1 by a trusted operator; staff can never create or recover an owner.
`owner-link.mjs` prints the SQL for an invited owner and, on standard error, the one-time link that activates the account:

```sh
node workers/scripts/owner-link.mjs --origin https://learn.example.com --name "Your Name" --email you@example.com > owner.sql
$WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file owner.sql
```

Open the link in your browser and select **Create passkey**: your device or password manager stores the passkey, and you
are signed in as the owner. The link works once and expires after 14 days. Treat it like a password until you use it.

Record who created the owner, the account ID the script printed and when, in your restricted deployment log.

## 7. Check the deployment

- Signing in with your passkey and signing out work, and the site's address bar never shows `workers.dev`.
- `https://learn.example.com/api/v1/health` returns `{"ok":true}`.
- The application Worker has no public URL: in the dashboard its **Domains & Routes** list is empty.
- As the owner, open **Site → Languages** and choose the offered languages and the content language, then **Site →
  Limits** to check the largest upload, how much of a board the tutor reads and the default quotas of every account.
- Add test content: a collection with a practice set and a study material, and a learning with one lecture that has a
  lesson and a checkpoint; publish them. For the lesson, import a lesson file: any lecture editor's **Download lesson
  file** gives one, such as a sample lecture's in the local preview (`pnpm preview:local`). Invite a
  test learner under **People → Users**, open their link in another browser profile to create their passkey, and grant
  them Practice and Learning. On a phone and a desktop browser, study the lesson, take the checkpoint and open its
  Mistake board.
- If you configured AI, save a model profile under **AI → Models** and ask the tutor a question.
- Copy the MCP address from **Settings → Connected agents**, connect an agent to it, and check that it appears there and
  that **Disconnect** removes it.

Before opening the site to learners, work through the
[release checks](design/saas.md#implementation-sequence-and-release-gates).

## Configure AI

AI features stay off until the deployment allows provider endpoints and staff save a model profile. The deployment
decides which endpoints may be used; staff enter keys and choose models and media capabilities inside TestReady (see
[AI settings](GUIDE.md#ai-settings)), and `CONFIG_ENCRYPTION_KEY` seals the keys they save.

### Provider endpoints

Set `AI_ALLOWED_ENDPOINTS` in the application configuration to a comma-separated list of exact HTTPS base URLs:

```toml
AI_ALLOWED_ENDPOINTS = "https://api.openai.com/v1,https://api.anthropic.com"
```

Leave it unset to disable external providers. NVIDIA's is `https://integrate.api.nvidia.com/v1`. `*` lets staff enter any
public HTTPS base URL. Prefer exact URLs in production: with `*`, anyone who can edit AI provider
settings (`ai.config.write`) can send learner prompts, uploaded study text and tutor context to a host of their choice.
Endpoints must use HTTPS with a DNS hostname; IP addresses, ports, query strings and embedded credentials are rejected,
and provider redirects are not followed. Keep the `LEARNING_AI_LIMIT` rate limit.

Staff enter provider keys in **AI → Models**, each for one endpoint, where they are sealed with `CONFIG_ENCRYPTION_KEY`
and never shown again. A key whose endpoint the deployment no longer approves stays unused.

### Speech, transcription and images

Staff turn each media capability on in **AI → Models** with a provider, one of the stored keys and a model: speech and
transcription use Fish Audio, OpenAI or Google, and image generation a `pi-image` gateway. Their endpoints follow the same
`AI_ALLOWED_ENDPOINTS` policy as text models, so approve them too, for example `https://api.fish.audio/v1`.

Learners also need the **Listen to tutor replies read aloud** (`speech.use`) or **Let the tutor create images**
(`images.generate`) grant. Images the tutor makes on a learning board, and those an author generates for a lesson, are stored in the `FILES` bucket.

The speech provider also voices lecture narration, which is prepared before a lecture is published: the lecture
editor's **Prepare narration** (which **Publish** runs first for an author who may prepare it) or an agent's
`prepare_narration` synthesizes the clips the lesson lacks in rounds, at most `narrationLimits.clipsPerRequest` clips a
request, and stores them in `FILES`. A step's narration is said in as many clips as its length needs, split between sentences. Publishing synthesizes nothing:
it is refused (`narration_incomplete`, with the clips that remain) until every clip is prepared, and a site without a
speech provider publishes without narration. Every learner who can read the lecture plays the clips. A clip is named by
the provider, model, voice, the lesson's language, its text and the voice's pace when it is not the voice's own, so after
a change of speech provider, model, voice or pace, published lectures play without audio, with captions only, and each lecture's narration must be prepared again before
its next publish.

### Rotate the encryption key

Put a new value with the same command as in step 3. Keys saved under the old value no longer open: AI requests that use
them fail, and the Worker log names each key by its id. In **AI → Models**, choose **Replace key** on each API key to
enter it again, and save each sign-in provider's client secret again under **Site → Sign-in**. Rotate
during a quiet period, and keep the old value only as long as you may restore a backup taken before the rotation.

## Sign-in with Google or Microsoft

Passkeys work on most computers: Windows Hello, a Mac's Touch ID, a password manager, or a phone scanning the QR code the
browser shows. For people on shared or locked-down computers, the site can also offer sign-in with an OpenID Connect
provider. A person links their Google or Microsoft account to their TestReady account when they open their invitation
link, or later under **Settings → Sign-in methods**, and can then sign in with it on any computer. TestReady never
matches accounts by email, and sends none.

The site owner sets them up under **Manage → Site → Sign-in**, without redeploying. For each provider, register a web
client with the redirect URI that page shows, such as `https://learn.example.com/api/v1/auth/provider/callback`, then add
the provider there with its client ID and secret. TestReady checks the provider's OpenID Connect metadata when it is
saved and keeps the secret encrypted with `CONFIG_ENCRYPTION_KEY`; nobody can read it back.

- **Google:** in the Google Cloud console, under **APIs & Services**, configure the OAuth consent screen (scopes `openid`,
  `email` and `profile`), then **Credentials → Create credentials → OAuth client ID**, type **Web application**, with the
  redirect URI. On the Sign-in page choose **Google**.
  [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
- **Microsoft (personal accounts):** in the Microsoft Entra admin center, **App registrations → New registration**, with
  supported account types **Personal Microsoft accounts only** and platform **Web** with the redirect URI, then add a
  client secret under **Certificates & secrets**. On the Sign-in page choose **Microsoft**.
  [Microsoft identity platform and OpenID Connect](https://learn.microsoft.com/entra/identity-platform/v2-protocols-oidc)
- **Another OpenID Connect provider**, such as one organization's Microsoft tenant
  (`https://login.microsoftonline.com/<tenant-id>/v2.0`): choose **Other OpenID Connect provider** and give its issuer. Tick *This provider
  verifies every email it reports* only when that is true. The multi-tenant Microsoft `common` and `organizations`
  endpoints have no single issuer and are not supported.

Removing a provider stops its sign-ins; the accounts linked to it keep their links, and adding the same provider back
restores them. By default a provider sign-in only reaches accounts people linked. To let new people join this way, the
owner opens registration on the same page, optionally limited to email domains such as `example.edu`: a sign-in with a verified
email in an allowed domain then creates an account with no permissions of its own. Name a **group for new accounts** there
to give every registered account that group's permissions, collections and previews at once; otherwise staff add new
accounts to groups by hand.

## Update an existing environment

Pull the new version and install the dependencies. Before running the deploy script (step 5), compare the deployed
schema with `workers/schema.sql`. That file initializes an empty database. TestReady has no migration runner.

For additive changes, test the additions on staging first, then apply the reviewed SQL file with
`$WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file <file>`.

If the deployed schema still separates `study_materials` and `learner_materials` or records practice in
`practice_attempts`, creating the new tables alone would leave existing data behind. This release includes no
conversion for those layouts. Before upgrading, rehearse the data conversion and rollback on a staging copy.
Verify that learners can still open their private materials, original files and attempt history, and that
published collections still reach only their assigned audiences.

For [board conversations](design/board-conversation.md), check `PRAGMA table_info(tutor_proposals)` before updating
an existing database. If the table exists without `kept_at`, apply `ALTER TABLE tutor_proposals ADD COLUMN kept_at INTEGER`
before deploying the application Worker. Existing proposals remain pending. Drawings that earlier releases removed
on Keep cannot be recovered from those turns. Verify that keeping a new drawing leaves it playable on reopening and
that a second Keep is refused. Once a drawing has been kept, any rollback must preserve the check for `kept_at IS NULL`
on pending proposals.

For a collection's paid notice, check `PRAGMA table_info(collections)`. If it has no `paid_note`, apply
`ALTER TABLE collections ADD COLUMN paid_note TEXT NOT NULL DEFAULT ''` before deploying the application Worker; every
collection then has an empty note, which its staff write in the collection's **Free preview** tab.

For practice sets kept for exams only, check `PRAGMA table_info(practice_set_drafts)` and
`PRAGMA table_info(catalog_releases)`. To each table that has no `exam_only`, apply
`ALTER TABLE <table> ADD COLUMN exam_only INTEGER NOT NULL DEFAULT 0 CHECK (exam_only IN (0, 1))` before deploying the
application Worker; every existing set stays open to practice.

For voices by language, check that `ai_speech_voices` exists. If it does not, apply its `CREATE TABLE` from
`workers/schema.sql` before deploying the application Worker; it starts empty, so speech keeps the default voice.

For lessons timed to their narration, check that `narration_times` exists. If it does not, apply its `CREATE TABLE` from
`workers/schema.sql` before deploying the application Worker, which writes it as it prepares narration. Clips prepared
before then have no word times, so phrases in them are estimated.

If the database has `lecture_images` instead of `lecture_media`, lesson files moved to a new table. This release includes
no conversion for existing rows: rehearse it on a staging copy, as above.

For lecture feedback, check that `lecture_feedback` exists. If it does not, apply its `CREATE TABLE` and its three
`CREATE INDEX` statements from `workers/schema.sql` before deploying the application Worker: the account export reads it,
so without it **Download my data** fails as well as the feedback routes. Nothing else changes; the table starts empty.

For the daily sweep to look only at lectures that changed, check that `rewritten_lectures` exists. If it does not, apply its
`CREATE TABLE` and the two triggers after it, `lecture_pages_rewritten` and `lecture_pages_removed`, from
`workers/schema.sql` before deploying the application Worker, then
`INSERT INTO rewritten_lectures SELECT organization_id, id FROM learning_lectures`, so that the first sweep looks at every
lecture once. Without the table no unused file is removed.

## Roll back

`$WRANGLER rollback --config "$TESTREADY_APP_CONFIG"` returns the application Worker to its previous version; do the
same with the site configuration if the frontend changed. Rolling back code does not undo database changes. To restore
data, use D1 Time Travel (`$WRANGLER d1 time-travel restore`) and follow the recovery steps in
[design/saas.md](design/saas.md): revoke restored sessions and reapply account deletions made after the restore point
before reopening the site. A restore also needs the `CONFIG_ENCRYPTION_KEY` that was in use at that time.

## Admit and remove people

- **Admit someone:** under **People → Users**, select **Invite person**, enter their name, an optional email and their
  groups, and copy the link TestReady shows once. Send it to them yourself, by any channel; they open it and create a
  passkey. A link expires after 14 days; **New invitation link** replaces it. Grants and groups can be set before they join.
- **Someone lost their passkeys:** staff with account recovery select **Recovery link** on the account, optionally removing
  its current passkeys and linked accounts, and send the link. It works once and expires after a day.
- **Remove someone:** suspend the account under **People → Users** (**Suspend account**), which ends its sessions and blocks
  sign-in at once, or have an owner delete it. Revoke an unused invitation with **Revoke invitation**.

## Hand over or recover the owner

1. Create the new owner as in [step 6](#6-create-the-owner) and have them open their link and create a passkey. Have them
   confirm they can open the manager workspace.
2. Retire the old owner only after that. In D1, set their role to `learner`, clear their staff grants, revoke their
   sessions and, if they are leaving, suspend the account (`'active'` keeps it as a learner). Apply these changes together:

   ```sh
   $WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --command \
     "UPDATE users SET role = 'learner', access_revision = access_revision + 1, status = 'suspended' WHERE id = '<old-owner-id>'; \
      DELETE FROM management_grants WHERE user_id = '<old-owner-id>'; \
      DELETE FROM collection_management_grants WHERE user_id = '<old-owner-id>'; DELETE FROM sessions WHERE user_id = '<old-owner-id>'"
   ```

3. Record the handover in the deployment log and confirm the new owner still has management access.

To recover an owner who lost every passkey, issue them a new link with
`node workers/scripts/owner-link.mjs --origin <APP_ORIGIN> --account <owner-account-id> > owner.sql`, run the SQL as in
step 6 and send them the link; it works once and expires after a day.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Every API call returns `404 not_found` | `APP_ORIGIN` does not match the address in the browser, including `https://` and any `www`. |
| Saving anything returns `403 invalid_origin` | The request came from another origin, such as a `workers.dev` address. Use the custom domain. |
| The browser offers no passkey, or creating one fails | `APP_ORIGIN`'s host differs from the address in the browser (passkeys belong to that host), or the person's passkey was made for another environment. Issue a recovery link. |
| **Continue with …** ends with "Sign-in didn't complete" | The provider's redirect URI is not exactly `<APP_ORIGIN>/api/v1/auth/provider/callback`, the client secret is wrong, or the issuer is not the provider's exact issuer. The Worker log's `TestReady provider sign-in failed` entry names the error. Correct the client secret by editing the provider on **Site → Sign-in**. |
| A link says it expired or was already used | Links work once and expire. Issue a new invitation or recovery link; for an owner, run `owner-link.mjs` again. |
| The tutor reports AI as unavailable | No endpoint is allowed, the organization has no model for everyone or for the learner's group, `CONFIG_ENCRYPTION_KEY` is not set, or the learner's daily AI allowance is 0. |
| Every AI request fails with `500 internal_error` | An AI deployment setting is invalid, or a stored key no longer opens. The Worker log's `TestReady request failed` entry names `AI_ALLOWED_ENDPOINTS` or `CONFIG_ENCRYPTION_KEY`, never a value; a key that does not open (because `CONFIG_ENCRYPTION_KEY` changed) is named by its id: enter it again in **AI → Models**. |
| Lecture narration, materials' original files, board, lesson or question images, the assistant or other AI requests fail with `500 internal_error` | A required binding (`FILES`, `LEARNING_AI_LIMIT` or, for the assistant, `CONVERSATION_RUNS`) is missing from the application configuration; copy them from `workers/wrangler.app.example.toml`. |
| An agent cannot find the authorization server, or `/.well-known/oauth-*` returns the app's page | The site configuration's `run_worker_first` lacks the discovery paths; copy it from `workers/wrangler.toml`. |
| The deploy script stops before deploying | A release check failed; its output names the failing test or type error. |
