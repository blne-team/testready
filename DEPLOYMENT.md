# Deploy TestReady on Cloudflare

This guide sets up one TestReady environment, such as staging or production, from an empty Cloudflare account to a
working site with its first owner. Repeat it for each environment with separate resources. To deploy from the Cloudflare
dashboard instead of the Wrangler CLI, follow [Deploy from the dashboard](DEPLOYMENT-DASHBOARD.md).

TestReady runs as two Workers:

- **The site Worker** (public) serves the Vue app on your domain, limits sign-in attempts and agent OAuth requests, and
  forwards `/api/v1/*` and the agent OAuth discovery paths to the application Worker through a Service Binding.
- **The application Worker** (private, no public route) runs the API and the MCP server for agents. It holds the D1
  database, four private R2 buckets (lecture recordings, board and lecture slide images, material documents and practice question images), a KV namespace for agent
  OAuth, the rate limits, the AI settings and a daily cleanup job.

Learners and staff sign in through Cloudflare Access, which acts as the OIDC provider. Only people you admit in Access
can create an account.

## Before you start

You need:

- A Cloudflare account with Workers, D1, R2 and Zero Trust (Cloudflare Access) available.
- A domain whose DNS zone is on Cloudflare, for the site's custom domain, for example `learn.example.com`.
- Node.js 22.18 or later (or 24.12 or later), as `frontend/package.json` requires, and pnpm, on a machine that can reach the internet: the build downloads pinned OCR models.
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
| R2 bucket for lecture recordings | `testready-prod-lecture-recordings` |
| R2 bucket for board and lecture slide images | `testready-prod-board-media` |
| R2 bucket for material documents | `testready-prod-material-documents` |
| R2 bucket for practice question images | `testready-prod-question-media` |
| KV namespace for agent OAuth | `testready-prod-oauth` |

## 1. Create the database and storage

```sh
$WRANGLER d1 create testready-prod
$WRANGLER r2 bucket create testready-prod-lecture-recordings
$WRANGLER r2 bucket create testready-prod-board-media
$WRANGLER r2 bucket create testready-prod-material-documents
$WRANGLER r2 bucket create testready-prod-question-media
$WRANGLER kv namespace create testready-prod-oauth
```

`d1 create` prints the database ID and `kv namespace create` the namespace ID; keep both for step 3. The namespace holds
the OAuth clients, grants and tokens of agents people connect through the MCP server. Leave all four buckets private:
the application Worker checks access for every file it serves.

## 2. Create the sign-in application in Cloudflare Access

1. In the Cloudflare dashboard, open **Zero Trust → Access controls → Applications**, add an application and choose **SaaS**,
   then **OIDC**.
2. Set the redirect URL to your site address followed by `/api/v1/auth/callback`, for example
   `https://learn.example.com/api/v1/auth/callback`. It must match exactly.
3. Turn on **PKCE** (S256) and include the `openid` and `email` scopes. Staff find accounts by email.
4. Add an Access policy that admits the people who may use the site. Admitting someone lets them create a learner account
   with no protected permissions; staff grant access inside TestReady.
5. Save the application and copy its **Client ID**, **Client secret** and **Issuer**.

See [Cloudflare's guide to generic OIDC SaaS applications](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/).

## 3. Write the environment's Worker configuration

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
| `APP_ORIGIN` | The site address, such as `https://learn.example.com`, with no trailing slash. The API rejects requests for any other origin. |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID` | The issuer and client ID from step 2. |
| `database_name`, `database_id` | The D1 database from step 1. |
| `LECTURE_RECORDINGS`, `BOARD_MEDIA`, `MATERIAL_DOCUMENTS`, `QUESTION_MEDIA` `bucket_name` | The four R2 buckets from step 1. Keep them separate: the daily cleanup of each bucket removes what its own records no longer use. |
| `OAUTH_KV` `id` | The KV namespace from step 1. Agents connect at `<APP_ORIGIN>/api/v1/mcp`; the site forwards the OAuth discovery paths to the application Worker. |
| `namespace_id` of each rate limit | A number unique within your Cloudflare account. Give every environment its own numbers. |
| `AI_ALLOWED_ENDPOINTS`, `AI_CAPABILITIES` | Optional; see [Configure AI](#configure-ai). |

Keep `workers_dev = false`, `preview_urls = false` and the daily cron trigger. The cron runs the cleanup of expired
records and unused media.

In the **site** configuration (`site.prod.local.toml`), set:

| Setting | Value |
| --- | --- |
| `name` | The site Worker's name, such as `testready`. |
| `routes` | Uncomment it and set your hostname: `routes = [{ pattern = "learn.example.com", custom_domain = true }]`. |
| `service` under `[[services]]` | The application Worker's `name`. |
| `namespace_id` of `LOGIN_LIMIT` | A number unique within your account, different from the application's. The limit applies per address to sign-in starts, agent registration and agent token requests, each under its own key. |
| `run_worker_first` under `[assets]` | Keep it as in `workers/wrangler.toml`: the API and the two `/.well-known/oauth-*` discovery paths. Without the discovery paths, the asset router answers them with the app and agents cannot connect. |

## 4. Store the secrets

Secrets go to the application Worker. Wrangler asks for each value. If the Worker does not exist yet, Wrangler offers to
create it; accept.

```sh
# The Access application's client secret from step 2.
$WRANGLER secret put OIDC_CLIENT_SECRET --config "$TESTREADY_APP_CONFIG"
# A random 32-byte key that encrypts the AI provider keys staff save in TestReady.
openssl rand -base64 32 | $WRANGLER secret put AI_CONFIG_ENCRYPTION_KEY --config "$TESTREADY_APP_CONFIG"
```

Keep a secure copy of `AI_CONFIG_ENCRYPTION_KEY`. Restoring a database backup needs the key that was in use when the
backup was taken. Add the optional AI secrets described in [Configure AI](#configure-ai) now or later.

## 5. Initialize the database

Run this once, against the empty database. It creates the schema and nothing else:

```sh
$WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file workers/schema.sql
```

Do not run it again on a database that has data: the schema creates tables and fails if they exist. To change the schema
of a live environment, see [Update an existing environment](#update-an-existing-environment).

A new environment is an empty platform: it has no collections, study materials, practice sets, exams or learnings. Once
you are the owner (step 7), add content in the manager workspace: create a collection and choose its audience, import or
write its practice sets, add study materials, define exams, and author learnings from them; publish each part for learners
to see it. A connected agent can also read your collections and draft learnings over MCP (see
[Connect an agent](README.md#connect-an-agent)); a person reviews and publishes its drafts.

## 6. Deploy

```sh
bash scripts/deploy-cf.sh "$TESTREADY_APP_CONFIG" "$TESTREADY_SITE_CONFIG"
```

The script deploys nothing unless these release checks pass:

1. the shared contract tests,
2. the Worker type check and the Worker/D1 integration tests,
3. the frontend design-system guard and unused-code check,
4. the OCR model download (checksum-verified) and the type-checked frontend build.

It then deploys the application Worker, then the site Worker. The first deploy also creates the custom domain and its
certificate, which can take a few minutes to become active.

## 7. Make yourself the owner

A new account starts as a learner. The first owner is set directly in D1 by a trusted operator.

1. Make sure Access admits you, open the site and sign in.
2. While signed in, open `https://learn.example.com/api/v1/auth/session` and copy `account.id`.
3. Check that the account belongs to the identity you expect:

   ```sh
   $WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --command \
     "SELECT u.id, u.email, i.issuer, i.subject FROM users u JOIN auth_identities i ON i.user_id = u.id WHERE u.id = '<account-id>'"
   ```

4. Make it the owner. The role is read on every request, so the open session has it at once; advancing
   `access_revision` makes any access change an editor had open for the account stale:

   ```sh
   $WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --command \
     "UPDATE users SET role = 'owner', access_revision = access_revision + 1 WHERE id = '<account-id>'"
   ```

5. Reload the site. The session now reports the `owner` role, and **Manage** opens the manager workspace.

Record who made the change, the account ID and when, in your restricted deployment log.

## 8. Check the deployment

- Signing in and out works, and the site's address bar never shows `workers.dev`.
- `https://learn.example.com/api/v1/health` returns `{"ok":true}`.
- The application Worker has no public URL: in the dashboard its **Domains & Routes** list is empty.
- As the owner, open **Site → Languages** and choose the offered languages and the content language.
- Add test content: a collection with a practice set and a study material, and a learning with one lecture that has a
  deck and a checkpoint; publish them. Invite a test learner through Access and grant them Practice and Learning. On a
  phone and a desktop browser, study the deck, take the checkpoint and open its Mistake board.
- If you configured AI, save a model profile under **AI → Models** and ask the tutor a question.
- Copy the MCP address from **Settings → Connected agents**, connect an agent to it, and check that it appears there and
  that **Disconnect** removes it.

Before opening the site to learners, work through the
[release checks](SAAS_DESIGN.md#implementation-sequence-and-release-gates).

## Configure AI

AI features stay off until the deployment allows provider endpoints and staff save a model profile. The deployment
decides which endpoints and media capabilities exist; staff choose models and keys inside TestReady (see
[Configure hosted AI](README.md#configure-hosted-ai)).

### Provider endpoints

Set `AI_ALLOWED_ENDPOINTS` in the application configuration to a comma-separated list of exact HTTPS base URLs:

```toml
AI_ALLOWED_ENDPOINTS = "https://api.openai.com/v1,https://api.anthropic.com"
```

Leave it unset to disable external providers. `*` lets staff enter any public HTTPS base URL, such as
`https://integrate.api.nvidia.com/v1`. Prefer exact URLs in production: with `*`, anyone who can edit AI provider
settings (`ai.config.write`) can send learner prompts, uploaded study text and tutor context to a host of their choice.
Endpoints must use HTTPS with a DNS hostname; IP addresses, ports, query strings and embedded credentials are rejected,
and provider redirects are not followed. Keep the `LEARNING_AI_LIMIT` and `SEARCH_LIMIT` rate limits.

Staff normally enter provider keys in **AI → Models**, where they are encrypted with `AI_CONFIG_ENCRYPTION_KEY`. To keep a
key on the server instead, store it in the optional `AI_PROVIDER_KEYS` secret, which maps exact base URLs to named keys:

```sh
echo '{"https://api.openai.com/v1":{"Primary":"<secret>"}}' | $WRANGLER secret put AI_PROVIDER_KEYS --config "$TESTREADY_APP_CONFIG"
```

### Speech, transcription and images

Each optional media capability is an entry in `AI_CAPABILITIES` with a provider, a model and `apiKeySecret`, the name of
the secret that holds its key. Speech and transcription support `fish-audio`, `openai` and `google`. Image generation
uses `pi-image` with the gateway's HTTPS `baseURL`. Omit a capability to leave it off.

```toml
AI_CAPABILITIES = '''{
  "speech": { "provider": "fish-audio", "model": "s2.1-pro", "apiKeySecret": "FISH_API_KEY" },
  "transcription": { "provider": "fish-audio", "model": "transcribe-2-pro", "apiKeySecret": "FISH_API_KEY" }
}'''
```

```sh
$WRANGLER secret put FISH_API_KEY --config "$TESTREADY_APP_CONFIG"
```

Learners also need the **Listen to tutor replies read aloud** (`speech.use`) or **Let the tutor create images**
(`images.generate`) grant. Images the tutor makes on a learning board are stored in the `BOARD_MEDIA` bucket.

The speech provider also voices lecture narration. Publishing a lecture synthesizes each beat its deck does not yet have
a clip for, once, and stores the clips in `LECTURE_RECORDINGS`; every learner who can read the lecture plays them. A clip
is named by the provider, model, voice, content language and text, so changing the voice or content language means
lectures play without audio until they are published (or prepared) again.

### Rotate the encryption key

Put a new value with the same command as in step 4. Keys saved under the old value can no longer be decrypted: the
Worker logs `Stored AI credential could not be decrypted`, and AI features that use them report that an API key is
required. Open each saved profile in **AI → Models** and choose **Rotate stored API key** to enter its key again. Rotate
during a quiet period, and keep the old value only as long as you may restore a backup taken before the rotation.

## Update an existing environment

To ship a new version, pull it, install the dependencies and run the deploy script again (step 6).

TestReady has no migration runner: `workers/schema.sql` describes a new database. When a release changes the schema,
apply the new tables, columns and indexes to the live database before deploying it. Compare `workers/schema.sql` with
the previous release, write the additions to a file and run it with
`$WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file <file>`. Try it on staging first.

## Roll back

`$WRANGLER rollback --config "$TESTREADY_APP_CONFIG"` returns the application Worker to its previous version; do the
same with the site configuration if the frontend changed. Rolling back code does not undo database changes. To restore
data, use D1 Time Travel (`$WRANGLER d1 time-travel restore`) and follow the recovery steps in
[SAAS_DESIGN.md](SAAS_DESIGN.md): revoke restored sessions and reapply account deletions made after the restore point
before reopening the site. A restore also needs the `AI_CONFIG_ENCRYPTION_KEY` that was in use at that time.

## Hand over or recover the owner

1. Admit the new owner in Cloudflare Access and have them sign in.
2. Verify their account and make them the owner as in step 7. Have them confirm they can open the manager workspace.
3. Retire the old owner only after that. If they are leaving the site, remove them from the Access policy. In D1, set
   their role to `learner`, clear their staff grants, revoke their sessions and, if they are leaving, suspend the
   account. Apply these changes together:

   ```sh
   $WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --command \
     "UPDATE users SET role = 'learner', access_revision = access_revision + 1, disabled_at = <unix-ms-or-NULL> WHERE id = '<old-owner-id>'; \
      DELETE FROM management_grants WHERE user_id = '<old-owner-id>'; \
      DELETE FROM collection_management_grants WHERE user_id = '<old-owner-id>'; DELETE FROM sessions WHERE user_id = '<old-owner-id>'"
   ```

4. Record the handover in the deployment log and confirm the new owner still has management access.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Every API call returns `404 not_found` | `APP_ORIGIN` does not match the address in the browser, including `https://` and any `www`. |
| Saving anything returns `403 invalid_origin` | The request came from another origin, such as a `workers.dev` address. Use the custom domain. |
| Sign-in returns to an Access error | The Access redirect URL is not exactly `<APP_ORIGIN>/api/v1/auth/callback`, PKCE is off, or the person is not admitted by the Access policy. |
| Sign-in fails with a server error | `OIDC_ISSUER`, `OIDC_CLIENT_ID` or the `OIDC_CLIENT_SECRET` secret is wrong. |
| The tutor reports AI as unavailable | No endpoint is allowed, no model profile is saved as the site default or assigned to the learner's group, or `AI_CONFIG_ENCRYPTION_KEY` changed. |
| Every API request, or every AI request, fails with `500 internal_error` | An AI deployment variable is invalid. The Worker log's `TestReady request failed` entry names it and where it is wrong, never its value: `AI_CAPABILITIES` (fails every request), `AI_PROVIDER_KEYS`, `AI_ALLOWED_ENDPOINTS` or `AI_CONFIG_ENCRYPTION_KEY`. Correct it in the application configuration and deploy again, or put the secret again. |
| Lecture recordings, material documents, board or question images, or AI requests fail with `500 internal_error` | A required binding (`LECTURE_RECORDINGS`, `MATERIAL_DOCUMENTS`, `BOARD_MEDIA`, `QUESTION_MEDIA` or `LEARNING_AI_LIMIT`) is missing from the application configuration; copy them from `workers/wrangler.app.example.toml`. |
| An agent cannot find the authorization server, or `/.well-known/oauth-*` returns the app's page | The site configuration's `run_worker_first` lacks the discovery paths; copy it from `workers/wrangler.toml`. |
| The deploy script stops before deploying | A release check failed; its output names the failing test or type error. |
