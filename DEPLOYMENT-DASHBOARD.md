# Deploy TestReady from the Cloudflare dashboard

This guide sets up one TestReady environment with the Cloudflare dashboard and your Git host's website, without running
Wrangler on your own machine. It produces the same deployment as the [command-line guide](DEPLOYMENT.md): a public site
Worker with the Vue app, a private application Worker joined to it by a Service Binding, one D1 database, four private R2
buckets, a KV namespace for agent OAuth, the rate limits, the daily cleanup, Cloudflare Access as the sign-in provider
and your custom domain. Repeat it for each environment (staging, production) with separate resources and names.

## How the dashboard deployment works

Cloudflare's [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) connects a Worker to a GitHub or
GitLab repository. On every push to the production branch it installs the dependencies, runs your build command, then
runs your deploy command, which is `wrangler deploy` with a configuration file from the repository. That file, not the
dashboard, defines each Worker's bindings, variables, rate limits, cron trigger, static assets and logging; Cloudflare
recommends treating it as the
[source of truth](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth), and a deploy
replaces variables, routes and cron triggers changed in the dashboard.

So you do these parts in the dashboard: create the database, buckets and namespace; create the Access application;
initialize the database; connect both Workers to the repository; store the secrets; add the custom domain. You write two
small configuration files in your copy of the repository, using your Git host's web editor. Some settings exist only in
that file:

| Setting | Why it goes in the configuration file |
| --- | --- |
| Rate limits (`LOGIN_LIMIT`, `ATTEMPT_START_LIMIT`, `SEARCH_LIMIT`, `LEARNING_AI_LIMIT`) | Rate limiting bindings are [configured only in the Wrangler configuration](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) and are not shown in the dashboard. |
| Static assets and `run_worker_first` | [Static assets](https://developers.cloudflare.com/workers/static-assets/) are uploaded by `wrangler deploy` from the `[assets]` section. |
| D1, R2, KV and Service bindings, `nodejs_compat`, the cron trigger, logs, `workers_dev = false`, `preview_urls = false` | Each deploy applies them from the file. Adding them in the dashboard instead would be replaced or drift from the repository. |
| Plain variables (`APP_ORIGIN`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `AI_ALLOWED_ENDPOINTS`, `AI_CAPABILITIES`) | A deploy [overrides variables changed in the dashboard](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth). |

Secrets are the exception: you store them in the dashboard, and deploys keep them.

## Before you start

You need:

- A Cloudflare account with Workers, D1, R2 and Zero Trust (Cloudflare Access) available. R2 needs a subscription: open
  **Storage & databases > R2 > Overview** and complete the checkout ([R2 get started](https://developers.cloudflare.com/r2/get-started/)).
- A domain whose DNS zone is on Cloudflare, for the site's custom domain, for example `learn.example.com`.
- A GitHub or GitLab account with your own copy of this repository. On GitHub, **fork** it: you can later bring in new
  releases with **Sync fork**. The configuration files you add hold identifiers and addresses, not secrets (Cloudflare
  describes [KV namespace IDs](https://developers.cloudflare.com/kv/concepts/kv-namespaces/) as public and bound to your
  account). If you prefer not to publish them, use a private repository instead.

Nothing runs on your machine. Cloudflare's build environment provides Node.js 24, which meets `frontend/package.json`,
and downloads the pinned OCR models during the build.

The steps use the example names from [DEPLOYMENT.md](DEPLOYMENT.md#before-you-start). Choose your own and use them
consistently.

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
| Application configuration file | `workers/app.prod.toml` |
| Site configuration file | `workers/site.prod.toml` |

Do not name the configuration files `*.local.toml`: the repository ignores that pattern, which is meant for the
command-line guide's local files.

## 1. Create the database and storage

1. **D1.** Open the **D1 SQL database** page, create a database named `testready-prod` and leave the location hint at its
   default. Copy the database ID (a UUID) from the database's page.
   [D1 get started](https://developers.cloudflare.com/d1/get-started/)
2. **R2.** On **Storage & databases > R2 > Overview**, create the four buckets from the table. Leave them private: do not
   turn on public access or a public development URL. The application Worker checks access for every file it serves.
   [Create R2 buckets](https://developers.cloudflare.com/r2/buckets/create-buckets/)
3. **KV.** Open the **Workers KV** page, select **Create instance**, name it `testready-prod-oauth` and select
   **Create**. Copy its ID from the namespace list. The namespace holds the OAuth clients, grants and tokens of agents
   people connect through the MCP server. [KV get started](https://developers.cloudflare.com/kv/get-started/)

**Confirm:** the D1 page lists `testready-prod`, R2 lists four buckets with public access off, and Workers KV lists
`testready-prod-oauth`. You have the database ID and the namespace ID.

## 2. Create the sign-in application in Cloudflare Access

1. Go to **Zero Trust > Access controls > Applications**, select **Create new application**, then **SaaS application**.
   Enter a name such as `TestReady` in **Application**, select **OIDC**, then **Add application**.
2. Under **Redirect URLs**, enter your site address followed by `/api/v1/auth/callback`, for example
   `https://learn.example.com/api/v1/auth/callback`. It must match exactly.
3. Under **Scopes**, keep `openid` and `email`. Staff find accounts by email.
4. Enable Proof Key for Code Exchange (**PKCE**).
5. Under **Access policies**, add an Allow policy that admits the people who may use the site. Admitting someone lets
   them create a learner account with no protected permissions; staff grant access inside TestReady.
6. Select **Create**, then copy the **Client ID**, **Client secret** and **Issuer**.

**Confirm:** the application is listed under Applications, and you have the three values. The Issuer has the form
`https://<team-name>.cloudflareaccess.com/cdn-cgi/access/sso/oidc/<client-id>`.
[Generic OIDC SaaS application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/)

## 3. Write the environment's Worker configuration

In your copy of the repository on GitHub or GitLab, create two files in the `workers` folder with the web editor (on
GitHub: **Add file > Create new file**) and commit them to your production branch, normally `main`.

**`workers/app.prod.toml`**: paste the contents of `workers/wrangler.app.example.toml`, then set:

| Setting | Value |
| --- | --- |
| `name` | `testready-app`. It must equal the application Worker's name in step 5. |
| `APP_ORIGIN` | The site address, such as `https://learn.example.com`, with no trailing slash. The API rejects requests for any other origin. |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID` | The Issuer and Client ID from step 2. |
| `database_name`, `database_id` | `testready-prod` and its ID from step 1. |
| `bucket_name` of `LECTURE_RECORDINGS`, `BOARD_MEDIA`, `MATERIAL_DOCUMENTS`, `QUESTION_MEDIA` | The matching bucket from step 1. Keep them separate: the daily cleanup of each bucket removes what its own records no longer use. |
| `id` of `OAUTH_KV` | The namespace ID from step 1. |
| `namespace_id` of each `[[ratelimits]]` | A number unique within your Cloudflare account, as a string such as `"2002"`. Give every environment its own numbers. |
| `AI_CAPABILITIES` | Optional, and commented out in the example. To offer speech and transcription with Fish Audio, uncomment it and store the `FISH_API_KEY` secret in step 6. |
| `AI_ALLOWED_ENDPOINTS` | Optional; see [Configure AI](#configure-ai). |

Keep `compatibility_flags = ["nodejs_compat"]`, `workers_dev = false`, `preview_urls = false`, the `[triggers]` cron (it
runs the daily cleanup of expired records and unused media) and `[observability.logs]`.

**`workers/site.prod.toml`**: paste the contents of `workers/wrangler.toml`, then set:

| Setting | Value |
| --- | --- |
| `name` | `testready`. It must equal the site Worker's name in step 7. |
| `routes` | Leave it commented out. You add the custom domain in the dashboard in step 7, and a deploy leaves dashboard domains alone only when the file has no `routes`. |
| `service` under `[[services]]` | `testready-app`, the application Worker's name. |
| `namespace_id` of `LOGIN_LIMIT` | A number unique within your account, different from the application's. It limits sign-in starts, agent registration and agent token requests per address, each under its own key. |
| `run_worker_first` under `[assets]` | Keep it exactly as in `workers/wrangler.toml`: the API and the two `/.well-known/oauth-*` discovery paths. Without the discovery paths, agents cannot connect. |

**Confirm:** both files are on your production branch and contain no `<…>` placeholders.

## 4. Initialize the database

This creates the schema and nothing else. Do it once, on the empty database.

1. Open `workers/schema.sql` in your repository and copy its whole contents (the raw view makes this easy).
2. On the **D1 SQL database** page, open `testready-prod`, select **Console**, paste the SQL and select **Execute**.

Cloudflare documents pasting SQL into the Console, and its example runs several statements at once; it does not
document uploading a `.sql` file. The file is well within D1's
[100 KB statement limit](https://developers.cloudflare.com/d1/platform/limits/).

**Confirm:** the Console reports no error. Then run `SELECT type, name FROM sqlite_master ORDER BY type, name` and check
two things: every name that follows `CREATE TRIGGER` in `schema.sql` is listed (trigger bodies contain semicolons of
their own, so they are the statements most sensitive to how SQL is split), and so is the name created by the file's
last statement, which shows the whole file ran.

If the Console reports an error, the database may be half created, and running the file again fails because the tables
exist. Delete the database, create a new empty one, put its new ID in `workers/app.prod.toml`, and initialize it with
the single command in [DEPLOYMENT.md step 5](DEPLOYMENT.md#5-initialize-the-database), run once from any machine with
Wrangler.

A new environment is an empty platform: it has no collections, study materials, practice sets, exams or learnings. Once
you are the owner (step 8), add content in the manager workspace: create a collection and choose its audience, import or
write its practice sets, add study materials, define exams, and author learnings from them; publish each part for
learners to see it. A connected agent can also read your collections and draft learnings over MCP (see
[Connect an agent](README.md#connect-an-agent)); a person reviews and publishes its drafts.

## 5. Deploy the application Worker

The command-line script deploys nothing unless the release checks pass. Here the build command runs the same checks, in
the same order as `scripts/deploy-cf.sh`, so a failing check stops the build before the deploy command runs:

1. the shared contract tests,
2. the Worker type check and the Worker/D1 integration tests,
3. the frontend design-system guard and unused-code check,
4. the OCR model download (checksum-verified) and the type-checked frontend build.

Create the Worker from the repository: in **Workers & Pages**, select **Create application**, choose **GitHub** or
**GitLab**, authorize Cloudflare's access to your copy of the repository if asked, select it and enter these settings
before **Save and Deploy**:

| Setting | Value |
| --- | --- |
| Worker name | `testready-app` |
| Production branch | `main` (or the branch that holds your configuration files) |
| Root directory | The repository root (`/`), where `pnpm-lock.yaml` and `pnpm-workspace.yaml` are |
| Build command | `node --test packages/shared/tests/*.test.ts && pnpm --dir workers typecheck && pnpm --dir workers test && pnpm --dir frontend run lint && pnpm --dir frontend run check:unused && pnpm --dir frontend run prebuild && pnpm --dir frontend run build` |
| Deploy command | `workers/node_modules/.bin/wrangler deploy --config workers/app.prod.toml` |
| Build variable `PNPM_VERSION` | `12.18.0`, the version the root `package.json` pins in `packageManager`. The build image defaults to an older pnpm that cannot read this workspace's settings. |

Then, in the Worker's **Settings > Build**:

- Under **Branch control**, clear **Enable Preview Builds**. Other branches then build nothing; production deploys come
  only from the production branch.
- Leave **Build watch paths** at the default (everything), so every release runs the checks.

Cloudflare's references: [build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/),
[build image](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/),
[branch control](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/),
[several Workers from one repository](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/).

**Confirm:** the Worker's **Deployments** tab, under **View build history**, shows a successful build. **Settings >
Bindings** lists `DB`, `OAUTH_KV` and the four R2 buckets, and **Settings > Triggers > Cron Triggers** shows
`15 4 * * *`. The rate limits do not appear in the dashboard. **Domains & Routes** is empty: the application Worker has
no public URL. Until step 6, its requests fail without the secrets; nothing public reaches it yet.

## 6. Store the secrets

Secrets go to the application Worker. Open `testready-app`, then **Settings > Variables and Secrets**, select **Add**,
choose the **Secret** type, enter each name and value, and select **Deploy**.
[Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

| Secret | Value |
| --- | --- |
| `OIDC_CLIENT_SECRET` | The Access application's Client secret from step 2. |
| `AI_CONFIG_ENCRYPTION_KEY` | A random 32-byte key in base64 (44 characters ending in `=`). It encrypts the AI provider keys staff save in TestReady. Generate it with `openssl rand -base64 32`, or in your browser's developer console with `btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))`. |
| `FISH_API_KEY` | Only if you enabled `AI_CAPABILITIES` with Fish Audio: the Fish Audio API key. |

Keep a secure copy of `AI_CONFIG_ENCRYPTION_KEY`. Restoring a database backup needs the key that was in use when the
backup was taken. Add the optional AI secrets in [Configure AI](#configure-ai) now or later.

Add only secrets here, not plain-text variables: the next build replaces dashboard variables with the configuration
file's `[vars]`. Secrets stay until you delete them.

**Confirm:** the three (or two) names appear under **Variables and Secrets** with their values hidden.

## 7. Deploy the site Worker

The site Worker's Service Binding needs the application Worker to exist, so do this after step 5.

1. In **Workers & Pages**, select **Create application** again, choose the same repository and enter the same settings
   as in step 5, except:

   | Setting | Value |
   | --- | --- |
   | Worker name | `testready` |
   | Deploy command | `workers/node_modules/.bin/wrangler deploy --config workers/site.prod.toml` |

   The build command is the same: the site serves the frontend this build produces, and running every check in both
   builds keeps either Worker from deploying when a check fails.
2. In its **Settings > Build**, clear **Enable Preview Builds** as for the application Worker.
3. Add the domain: open **Settings > Domains & Routes**, select **Add**, then **Custom Domain**, and enter your hostname,
   such as `learn.example.com`. Cloudflare creates the DNS record and a certificate. The hostname must not already have
   a CNAME record. [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

**Confirm:** the build succeeded, **Settings > Bindings** lists the `APP` service binding to `testready-app`,
**Domains & Routes** lists only your hostname, and `https://learn.example.com` loads the app once the
certificate is active, which can take a few minutes.

## 8. Make yourself the owner

A new account starts as a learner. The first owner is set directly in D1 by a trusted operator.

1. Make sure Access admits you, open the site and sign in.
2. While signed in, open `https://learn.example.com/api/v1/auth/session` and copy `account.id`.
3. In the D1 **Console** of `testready-prod`, check that the account belongs to the identity you expect:

   ```sql
   SELECT u.id, u.email, i.issuer, i.subject FROM users u JOIN auth_identities i ON i.user_id = u.id WHERE u.id = '<account-id>'
   ```

4. Make it the owner. The role is read on every request, so the open session has it at once; advancing
   `access_revision` makes any access change an editor had open for the account stale:

   ```sql
   UPDATE users SET role = 'owner', access_revision = access_revision + 1 WHERE id = '<account-id>'
   ```

5. Reload the site. The session now reports the `owner` role, and **Manage** opens the manager workspace.

Record who made the change, the account ID and when, in your restricted deployment log.

## 9. Check the deployment

- Signing in and out works, and the site's address bar never shows `workers.dev`.
- `https://learn.example.com/api/v1/health` returns `{"ok":true}`.
- The application Worker has no public URL: its **Domains & Routes** list is empty.
- Both Workers' logs are under **Observability** on each Worker's page
  ([Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)).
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

AI features stay off until the deployment allows provider endpoints and staff save a model profile. What each setting
means is in [DEPLOYMENT.md → Configure AI](DEPLOYMENT.md#configure-ai); here is where each one goes.

| Setting | Where |
| --- | --- |
| `AI_ALLOWED_ENDPOINTS` | `[vars]` in `workers/app.prod.toml`: a comma-separated list of exact HTTPS base URLs, such as `"https://api.openai.com/v1,https://api.anthropic.com"`. Leave it unset to disable external providers. Prefer exact URLs to `*` in production. |
| `AI_CAPABILITIES` | `[vars]` in `workers/app.prod.toml`, in the JSON form the example shows. Omit a capability to leave it off. |
| `AI_PROVIDER_KEYS` (optional) | A dashboard secret on the application Worker, for example `{"https://api.openai.com/v1":{"Primary":"<secret>"}}`. Staff normally enter provider keys in **AI → Models** instead. |
| Each capability's `apiKeySecret`, such as `FISH_API_KEY` | A dashboard secret on the application Worker with that name. |

Change a `[vars]` setting by editing the file in your repository and committing it; the push rebuilds and redeploys the
application Worker. Add secrets as in step 6; a secret takes effect when you select **Deploy**. Learners also need the
**Listen to tutor replies read aloud** (`speech.use`) or **Let the tutor create images** (`images.generate`) grant.

### Rotate the encryption key

Replace the `AI_CONFIG_ENCRYPTION_KEY` secret's value under **Variables and Secrets** and select **Deploy**. Then follow
[DEPLOYMENT.md → Rotate the encryption key](DEPLOYMENT.md#rotate-the-encryption-key): open each saved profile in
**AI → Models** and choose **Rotate stored API key**.

## Update an existing environment

A push to the production branch builds and deploys both Workers. Before you bring in a release:

1. Compare the release with the one you run (on GitHub, the fork's compare view). If `workers/schema.sql` changed, write
   the new tables, columns and indexes as SQL and run them in the D1 **Console**, on staging first. TestReady has no
   migration runner, and the schema must be in place before the code that uses it.
2. If `workers/wrangler.app.example.toml` or `workers/wrangler.toml` changed, make the same changes in your
   `app.prod.toml` and `site.prod.toml`, such as a new binding or compatibility date.
3. Bring in the release (on GitHub, **Sync fork**). Both builds run the release checks and deploy.

**Confirm:** both Workers show a successful build under **Deployments > View build history**. If a build fails, its log
names the failing check; nothing was deployed for that Worker. After fixing the cause, use **Retry build** on the build's
page.

The two builds run independently, so unlike `scripts/deploy-cf.sh` they do not guarantee that the application Worker
deploys before the site. If a release changes both and the site build finished first, retry the site's build after the
application build succeeds.

## Roll back

Open the Worker, then **Deployments**, open the menu next to the version to return to and select **Rollback**. Roll back
the application Worker, and the site Worker too if the frontend changed. You can return to any of the 100 most recent
versions. The next push deploys again, so pause pushes to the production branch until the fix is ready.
[Rollbacks](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)

Rolling back code does not undo database changes. Restoring data uses D1 Time Travel, which Cloudflare documents only
through Wrangler: follow [DEPLOYMENT.md → Roll back](DEPLOYMENT.md#roll-back) and the recovery steps in
[SAAS_DESIGN.md](SAAS_DESIGN.md) (revoke restored sessions and reapply account deletions made after the restore point
before reopening the site). A restore also needs the `AI_CONFIG_ENCRYPTION_KEY` that was in use at that time.
[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## Hand over or recover the owner

Follow [DEPLOYMENT.md → Hand over or recover the owner](DEPLOYMENT.md#hand-over-or-recover-the-owner), running its SQL
(the part in quotes after `--command`) in the D1 **Console** instead of with Wrangler.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Every API call returns `404 not_found` | `APP_ORIGIN` does not match the address in the browser, including `https://` and any `www`. |
| Saving anything returns `403 invalid_origin` | The request came from another origin, such as a `workers.dev` address. Use the custom domain. |
| Sign-in returns to an Access error | The Access redirect URL is not exactly `<APP_ORIGIN>/api/v1/auth/callback`, PKCE is off, or the person is not admitted by the Access policy. |
| Sign-in fails with a server error | `OIDC_ISSUER`, `OIDC_CLIENT_ID` or the `OIDC_CLIENT_SECRET` secret is wrong. |
| The tutor reports AI as unavailable | No endpoint is allowed, no model profile is saved as the site default or assigned to the learner's group, or `AI_CONFIG_ENCRYPTION_KEY` changed. |
| Every API request, or every AI request, fails with `500 internal_error` | An AI setting is invalid. The application Worker's **Observability** log entry `TestReady request failed` names it and where it is wrong, never its value: `AI_CAPABILITIES` (including a capability whose `apiKeySecret` is not stored; fails every request), `AI_PROVIDER_KEYS`, `AI_ALLOWED_ENDPOINTS` or `AI_CONFIG_ENCRYPTION_KEY`. Correct the file and commit, or replace the secret. |
| Lecture recordings, material documents, board or question images, or AI requests fail with `500 internal_error` | A required binding (`LECTURE_RECORDINGS`, `MATERIAL_DOCUMENTS`, `BOARD_MEDIA`, `QUESTION_MEDIA` or `LEARNING_AI_LIMIT`) is missing from `workers/app.prod.toml`; copy them from `workers/wrangler.app.example.toml`. |
| An agent cannot find the authorization server, or `/.well-known/oauth-*` returns the app's page | `run_worker_first` in `workers/site.prod.toml` lacks the discovery paths; copy it from `workers/wrangler.toml`. |
| A build stops before deploying | A release check failed; the build log names the failing test or type error. |
| The build fails while installing dependencies | `PNPM_VERSION` is not set on that Worker's build. |
| The build log says the name in the Wrangler configuration must match the Worker's name | The `name` in the configuration file differs from the dashboard Worker's name. [Troubleshooting builds](https://developers.cloudflare.com/workers/ci-cd/builds/troubleshoot/) |
| The site Worker's deploy fails on its service binding | The application Worker does not exist yet, or `service` in `workers/site.prod.toml` is not its name. |
| The build is stopped as timed out | Workers Builds allows [20 minutes per build](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/); retry, and if it recurs, run the checks once with [DEPLOYMENT.md](DEPLOYMENT.md#6-deploy) to see which is slow. |
| The custom domain disappears after a build | `workers/site.prod.toml` has a `routes` entry; remove it, or manage the domain only there. |
