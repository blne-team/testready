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

People sign in with passkeys, and TestReady admits them itself: staff invite each person in the manager workspace and
hand them a one-time link, which they open to create their passkey. No email service is involved. Optionally, the site
also offers sign-in with Google or Microsoft for people whose computer cannot keep a passkey
([Sign-in with Google or Microsoft](#sign-in-with-google-or-microsoft)).

## Before you start

You need:

- A Cloudflare account with Workers, D1 and R2 available.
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

`d1 create` prints the database ID and `kv namespace create` the namespace ID; keep both for step 2. The namespace holds
the OAuth clients, grants and tokens of agents people connect through the MCP server. Leave all four buckets private:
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
backup was taken. Add the optional AI secrets described in [Configure AI](#configure-ai) now or later.

## 4. Initialize the database

Run this once, against the empty database. It creates the schema and nothing else:

```sh
$WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file workers/schema.sql
```

Do not run it again on a database that has data: the schema creates tables and fails if they exist. To change the schema
of a live environment, see [Update an existing environment](#update-an-existing-environment).

A new environment is an empty platform: it has no collections, study materials, practice sets, exams or learnings. Once
you are the owner (step 6), add content in the manager workspace: create a collection and choose its audience, import or
write its practice sets, add study materials, define exams, and author learnings from them; publish each part for learners
to see it. A connected agent can also read your collections and draft learnings over MCP (see
[Connect an agent](GUIDE.md#connect-an-agent)); a person reviews and publishes its drafts.

## 5. Deploy

```sh
bash scripts/deploy-cf.sh "$TESTREADY_APP_CONFIG" "$TESTREADY_SITE_CONFIG"
```

The script deploys nothing unless these release checks pass (`pnpm check`, the same checks GitHub Actions runs):

1. the shared contract tests,
2. the Worker type check,
3. the frontend design-system guard and unused-code check,
4. the OCR model download (checksum-verified) and the type-checked frontend build,
5. the Worker/D1 integration tests.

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
- As the owner, open **Site → Languages** and choose the offered languages and the content language.
- Add test content: a collection with a practice set and a study material, and a learning with one lecture that has a
  deck and a checkpoint; publish them. Invite a test learner under **People → Users**, open their link in another browser
  profile to create their passkey, and grant them Practice and Learning. On a
  phone and a desktop browser, study the deck, take the checkpoint and open its Mistake board.
- If you configured AI, save a model profile under **AI → Models** and ask the tutor a question.
- Copy the MCP address from **Settings → Connected agents**, connect an agent to it, and check that it appears there and
  that **Disconnect** removes it.

Before opening the site to learners, work through the
[release checks](SAAS_DESIGN.md#implementation-sequence-and-release-gates).

## Configure AI

AI features stay off until the deployment allows provider endpoints and staff save a model profile. The deployment
decides which endpoints and media capabilities exist; staff choose models and keys inside TestReady (see
[AI settings](GUIDE.md#ai-settings)).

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

Staff normally enter provider keys in **AI → Models**, where they are encrypted with `CONFIG_ENCRYPTION_KEY`. To keep a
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

Put a new value with the same command as in step 3. Keys saved under the old value can no longer be decrypted: the
Worker logs `Stored AI credential could not be decrypted`, and AI features that use them report that an API key is
required. Open each saved profile in **AI → Models** and choose **Rotate stored API key** to enter its key again. Rotate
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
  (`https://login.microsoftonline.com/<tenant-id>/v2.0`): choose **Other** and give its issuer. Tick *This provider
  verifies every email it reports* only when that is true. The multi-tenant Microsoft `common` and `organizations`
  endpoints have no single issuer and are not supported.

Removing a provider stops its sign-ins; the accounts linked to it keep their links, and adding the same provider back
restores them. By default a provider sign-in only reaches accounts people linked. To let new people join this way, the
owner opens registration on the same page, optionally limited to email domains such as `example.edu`: a sign-in with a verified
email in an allowed domain then creates an account with no permissions of its own. Name a **group for new accounts** there
to give every registered account that group's permissions, collections and previews at once; otherwise staff add new
accounts to groups by hand.

## Update an existing environment

To ship a new version, pull it, install the dependencies and run the deploy script again (step 5).

TestReady has no migration runner: `workers/schema.sql` describes a new database. When a release changes the schema,
apply the new tables, columns and indexes to the live database before deploying it. Compare `workers/schema.sql` with
the previous release, write the additions to a file and run it with
`$WRANGLER d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file <file>`. Try it on staging first.

## Roll back

`$WRANGLER rollback --config "$TESTREADY_APP_CONFIG"` returns the application Worker to its previous version; do the
same with the site configuration if the frontend changed. Rolling back code does not undo database changes. To restore
data, use D1 Time Travel (`$WRANGLER d1 time-travel restore`) and follow the recovery steps in
[SAAS_DESIGN.md](SAAS_DESIGN.md): revoke restored sessions and reapply account deletions made after the restore point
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
| The tutor reports AI as unavailable | No endpoint is allowed, no model profile is saved as the site default or assigned to the learner's group, or `CONFIG_ENCRYPTION_KEY` changed. |
| Every API request, or every AI request, fails with `500 internal_error` | An AI deployment variable is invalid. The Worker log's `TestReady request failed` entry names it and where it is wrong, never its value: `AI_CAPABILITIES` (fails every request), `AI_PROVIDER_KEYS`, `AI_ALLOWED_ENDPOINTS` or `CONFIG_ENCRYPTION_KEY`. Correct it in the application configuration and deploy again, or put the secret again. |
| Lecture recordings, material documents, board or question images, or AI requests fail with `500 internal_error` | A required binding (`LECTURE_RECORDINGS`, `MATERIAL_DOCUMENTS`, `BOARD_MEDIA`, `QUESTION_MEDIA` or `LEARNING_AI_LIMIT`) is missing from the application configuration; copy them from `workers/wrangler.app.example.toml`. |
| An agent cannot find the authorization server, or `/.well-known/oauth-*` returns the app's page | The site configuration's `run_worker_first` lacks the discovery paths; copy it from `workers/wrangler.toml`. |
| The deploy script stops before deploying | A release check failed; its output names the failing test or type error. |
