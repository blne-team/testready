# Deploy TestReady from the Cloudflare dashboard

This guide sets up one TestReady environment with the Cloudflare dashboard and your Git host's website, without running
Wrangler on your own machine. It produces the same deployment as the [command-line guide](DEPLOYMENT.md): a public site
Worker with the Vue app, a private application Worker joined to it by a Service Binding, one D1 database, one private R2
bucket, a KV namespace for agent OAuth, the rate limits, the daily cleanup, passkey sign-in
and your custom domain. Repeat it for each environment (staging, production) with separate resources and names.

## How the dashboard deployment works

Cloudflare's [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) connects a Worker to a GitHub or
GitLab repository. On every push to the production branch it installs the dependencies, runs your build command, then
runs your deploy command, which is `wrangler deploy` with a configuration file from the repository. That file, not the
dashboard, defines each Worker's bindings, variables, rate limits, cron trigger, static assets and logging; Cloudflare
recommends treating it as the
[source of truth](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth), and a deploy
replaces variables, routes and cron triggers changed in the dashboard.

So you do these parts in the dashboard: create the database, bucket and namespace;
initialize the database; connect both Workers to the repository; store the secrets; add the custom domain. You write two
small configuration files in your copy of the repository, using your Git host's web editor. Some settings exist only in
that file:

| Setting | Why it goes in the configuration file |
| --- | --- |
| Rate limits (`LOGIN_LIMIT`, `ATTEMPT_START_LIMIT`, `LEARNING_AI_LIMIT`) | Rate limiting bindings are [configured only in the Wrangler configuration](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) and are not shown in the dashboard. |
| Static assets and `run_worker_first` | [Static assets](https://developers.cloudflare.com/workers/static-assets/) are uploaded by `wrangler deploy` from the `[assets]` section. |
| D1, R2, KV, Durable Object and Service bindings, `nodejs_compat`, the cron trigger, logs, `workers_dev = false`, `preview_urls = false` | Each deploy applies them from the file. Adding them in the dashboard instead would be replaced or drift from the repository. |
| Plain variables (`APP_ORIGIN`, `AI_ALLOWED_ENDPOINTS`) | A deploy [overrides variables changed in the dashboard](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth). |

Secrets are the exception: you store them in the dashboard, and deploys keep them.

## Before you start

You need:

- A Cloudflare account with Workers, D1 and R2 available. R2 needs a subscription: open
  **Storage & databases > R2 > Overview** and complete the checkout ([R2 get started](https://developers.cloudflare.com/r2/get-started/)).
  The Workers Free plan is enough (see [DEPLOYMENT.md](DEPLOYMENT.md#before-you-start)).
- A domain whose DNS zone is on Cloudflare, for the site's custom domain, for example `learn.example.com`.
- A GitHub or GitLab account with your own copy of this repository. On GitHub, **fork** it: you can later bring in new
  releases with **Sync fork**. The configuration files you add hold identifiers and addresses, not secrets (Cloudflare
  describes [KV namespace IDs](https://developers.cloudflare.com/kv/concepts/kv-namespaces/) as public and bound to your
  account). If you prefer not to publish them, use a private repository instead.

Nothing runs on your machine. Cloudflare's build environment provides Node.js 24, which meets the root `package.json`.

The steps use the example names from [DEPLOYMENT.md](DEPLOYMENT.md#before-you-start). Choose your own and use them
consistently.

| Item | Example |
| --- | --- |
| Site address (`APP_ORIGIN`) | `https://learn.example.com` |
| Site Worker | `testready` |
| Application Worker | `testready-app` |
| D1 database | `testready-prod` |
| R2 bucket for stored files | `testready-prod-files` |
| KV namespace for agent OAuth | `testready-prod-oauth` |
| Application configuration file | `workers/app.prod.toml` |
| Site configuration file | `workers/site.prod.toml` |

Name them `*.prod.toml` as in the table; `*.local.toml` is the command-line guide's naming. `.gitignore` lists both
patterns, so neither lands in the upstream repository by accident.

## 1. Create the database and storage

1. **D1.** Open the **D1 SQL database** page, create a database named `testready-prod` and leave the location hint at its
   default. Copy the database ID (a UUID) from the database's page.
   [D1 get started](https://developers.cloudflare.com/d1/get-started/)
2. **R2.** On **Storage & databases > R2 > Overview**, create the bucket from the table. Leave it private: do not
   turn on public access or a public development URL. The application Worker checks access for every file it serves.
   [Create R2 buckets](https://developers.cloudflare.com/r2/buckets/create-buckets/)
3. **KV.** Open the **Workers KV** page, select **Create instance**, name it `testready-prod-oauth` and select
   **Create**. Copy its ID from the namespace list. The namespace holds the OAuth clients, grants and tokens of agents
   people connect through the MCP server. [KV get started](https://developers.cloudflare.com/kv/get-started/)

**Confirm:** the D1 page lists `testready-prod`, R2 lists the bucket with public access off, and Workers KV lists
`testready-prod-oauth`. You have the database ID and the namespace ID.

## 2. Write the environment's Worker configuration

In your copy of the repository on GitHub or GitLab, create two files in the `workers` folder with the web editor (on
GitHub: **Add file > Create new file**) and commit them to your production branch, normally `main`. `.gitignore` lists `workers/*.prod.toml` so they never reach the
upstream repository; the web editor commits them anyway, and a local clone needs `git add -f`.

**`workers/app.prod.toml`**: paste the contents of `workers/wrangler.app.example.toml`, then set:

| Setting | Value |
| --- | --- |
| `name` | `testready-app`. It must equal the application Worker's name in step 4. |
| `APP_ORIGIN` | The site address, such as `https://learn.example.com`, with no trailing slash. The API rejects requests for any other origin, and passkeys belong to its host: moving the site to another host invalidates every passkey, and each person then needs a recovery link. |
| `database_name`, `database_id` | `testready-prod` and its ID from step 1. |
| `bucket_name` of `FILES` | The bucket from step 1, for every stored file. Give it to this application alone: the daily cleanup removes the objects in it that the database does not claim, a bounded part of the bucket each day. |
| `id` of `OAUTH_KV` | The namespace ID from step 1. |
| `CONVERSATION_RUNS` and `[[migrations]]` | Keep them as they are. They give each conversation with the assistant a Durable Object, in which its answers go on when the page is closed. The first deployment with them creates the class. |
| `[browser]` | Optional. Cloudflare's Browser Run takes the pictures in which a connected agent sees the lesson it is writing. The Workers Free plan allows 10 minutes of browser time a day and a picture every 10 seconds. Remove the section to do without. |
| `namespace_id` of each `[[ratelimits]]` | A number unique within your Cloudflare account, as a string such as `"2002"`. Give every environment its own numbers. |
| `AI_ALLOWED_ENDPOINTS` | Optional; see [Configure AI](#configure-ai). |

Keep `compatibility_flags = ["nodejs_compat"]`, `workers_dev = false`, `preview_urls = false`, the `[triggers]` cron (it
runs the daily cleanup of expired records and unused stored files) and `[observability.logs]`.

**`workers/site.prod.toml`**: paste the contents of `workers/wrangler.toml`, then set:

| Setting | Value |
| --- | --- |
| `name` | `testready`. It must equal the site Worker's name in step 6. |
| `routes` | Leave it commented out. You add the custom domain in the dashboard in step 6, and a deploy leaves dashboard domains alone only when the file has no `routes`. |
| `service` under `[[services]]` | `testready-app`, the application Worker's name. |
| `namespace_id` of `LOGIN_LIMIT` | A number unique within your account, different from the application's. It limits passkey challenges and sign-ins, one-time link reads and claims, provider sign-in starts, agent registration and agent token requests per address, each under its own key. |
| `run_worker_first` under `[assets]` | Keep it exactly as in `workers/wrangler.toml`: the API and the two `/.well-known/oauth-*` discovery paths. Without the discovery paths, agents cannot connect. |

**Confirm:** both files are on your production branch and contain no `<…>` placeholders.

## 3. Initialize the database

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
the single command in [DEPLOYMENT.md step 4](DEPLOYMENT.md#4-initialize-the-database), run once from any machine with
Wrangler.

A new environment is an empty platform: it has no collections, study materials, practice sets, exams, learnings or tutor
skills (the repository's `tutor-skills/` folder holds examples, which an admin imports under **Manage → AI → Tutor skills**
with **Import SKILL.md**). Once
you are the owner (step 7), add content in the manager workspace: create a collection and choose its audience, import or
write its practice sets, add study materials, define exams, and author learnings from them; publish each part for
learners to see it. A connected agent can also read your collections and draft learnings over MCP (see
[Connect an agent](GUIDE.md#connect-an-agent)); a person reviews and publishes its drafts.

## 4. Deploy the application Worker

The command-line script deploys nothing unless the release checks pass. Here the build command runs the same checks,
`pnpm check`, as `scripts/deploy-cf.sh` does, so a failing check stops the build before the deploy command runs:

1. the shared contract tests and their type check,
2. the Worker type check (source and tests),
3. the module boundary check,
4. the frontend design-system guard and the frontend tests,
5. the unused-code check (in every package, and in production code alone),
6. the third-party licence check (the list matches the dependencies, and every licence is on the allowlist: permissive
   licences and MPL-2.0, never GPL, AGPL, LGPL or other strong copyleft),
7. the type-checked frontend build,
8. the Worker tests: unit tests in Node, then the Worker/D1 integration tests.

Create the Worker from the repository: in **Workers & Pages**, select **Create application**, choose **GitHub** or
**GitLab**, authorize Cloudflare's access to your copy of the repository if asked, select it and enter these settings
before **Save and Deploy**:

| Setting | Value |
| --- | --- |
| Worker name | `testready-app` |
| Production branch | `main` (or the branch that holds your configuration files) |
| Root directory | The repository root (`/`), where `pnpm-lock.yaml` and `pnpm-workspace.yaml` are |
| Build command | `pnpm check` |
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
Bindings** lists `DB`, `OAUTH_KV` and the `FILES` R2 bucket, and **Settings > Triggers > Cron Triggers** shows
`15 4 * * *`. The rate limits do not appear in the dashboard. **Domains & Routes** is empty: the application Worker has
no public URL. Until step 5 it has no `CONFIG_ENCRYPTION_KEY`, so AI and sign-in providers stay unavailable; nothing public reaches it yet.

## 5. Store the secrets

Secrets go to the application Worker. Open `testready-app`, then **Settings > Variables and Secrets**, select **Add**,
choose the **Secret** type, enter each name and value, and select **Deploy**.
[Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

| Secret | Value |
| --- | --- |
| `CONFIG_ENCRYPTION_KEY` | A random 32-byte key in base64 (44 characters ending in `=`). It encrypts the secrets staff save in TestReady: AI provider keys and sign-in providers' client secrets. Generate it with `openssl rand -base64 32`, or in your browser's developer console with `btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))`. |

Keep a secure copy of `CONFIG_ENCRYPTION_KEY`. Restoring a database backup needs the key that was in use when the
backup was taken.

Add only secrets here, not plain-text variables: the next build replaces dashboard variables with the configuration
file's `[vars]`. Secrets stay until you delete them.

**Confirm:** the secrets you added appear under **Variables and Secrets** with their values hidden.

## 6. Deploy the site Worker

The site Worker's Service Binding needs the application Worker to exist, so do this after step 4.

1. In **Workers & Pages**, select **Create application** again, choose the same repository and enter the same settings
   as in step 4, except:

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

## 7. Create the owner

The first owner is created directly in D1 by a trusted operator; staff can never create or recover an owner.

1. On any machine with Node.js and a clone of the repository (after `pnpm install`), print the SQL for an invited owner.
   The one-time link that activates the account appears on screen, and the SQL goes to `owner.sql`:

   ```sh
   node workers/scripts/owner-link.mjs --origin https://learn.example.com --name "Your Name" --email you@example.com > owner.sql
   ```

2. Paste the contents of `owner.sql` into the D1 **Console** of `testready-prod` and run it.
3. Open the link in your browser and select **Create passkey**: your device or password manager stores the passkey, and
   you are signed in as the owner. The link works once and expires after 14 days. Treat it like a password until you
   use it.

Record who created the owner, the account ID the script printed and when, in your restricted deployment log.

## 8. Check the deployment

- Signing in with your passkey and signing out work, and the site's address bar never shows `workers.dev`.
- `https://learn.example.com/api/v1/health` returns `{"ok":true}`.
- The application Worker has no public URL: its **Domains & Routes** list is empty.
- Both Workers' logs are under **Observability** on each Worker's page
  ([Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)).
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

AI features stay off until the deployment allows provider endpoints and staff save a model profile. What each setting
means is in [DEPLOYMENT.md → Configure AI](DEPLOYMENT.md#configure-ai); here is where each one goes.

| Setting | Where |
| --- | --- |
| `AI_ALLOWED_ENDPOINTS` | `[vars]` in `workers/app.prod.toml`: a comma-separated list of exact HTTPS base URLs, such as `"https://api.openai.com/v1,https://api.anthropic.com"`. Leave it unset to disable external providers. Prefer exact URLs to `*` in production. |
| Provider keys, model profiles, and speech, transcription and image settings | **AI → Models** in TestReady's manager workspace. Approve the endpoints of the media providers too, such as `https://api.fish.audio/v1`. |

Change a `[vars]` setting by editing the file in your repository and committing it; the push rebuilds and redeploys the
application Worker. Learners also need the
**Listen to tutor replies read aloud** (`speech.use`) or **Let the tutor create images** (`images.generate`) grant.

### Rotate the encryption key

Replace the `CONFIG_ENCRYPTION_KEY` secret's value under **Variables and Secrets** and select **Deploy**. Then follow
[DEPLOYMENT.md → Rotate the encryption key](DEPLOYMENT.md#rotate-the-encryption-key): in **AI → Models**, choose **Replace key** on each
API key, and under **Manage → Site → Sign-in** edit each provider and enter its client secret again (an empty field keeps
the old secret, which no longer opens).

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
[design/saas.md](design/saas.md) (revoke restored sessions and reapply account deletions made after the restore point
before reopening the site). A restore also needs the `CONFIG_ENCRYPTION_KEY` that was in use at that time.
[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## Sign-in with Google or Microsoft

The site owner sets up providers under **Manage → Site → Sign-in**; nothing changes in the configuration or the
dashboard. See [DEPLOYMENT.md → Sign-in with Google or Microsoft](DEPLOYMENT.md#sign-in-with-google-or-microsoft) for
registering the clients.

## Admit and remove people

Follow [DEPLOYMENT.md → Admit and remove people](DEPLOYMENT.md#admit-and-remove-people).

## Hand over or recover the owner

Follow [DEPLOYMENT.md → Hand over or recover the owner](DEPLOYMENT.md#hand-over-or-recover-the-owner), running its SQL
(the part in quotes after `--command`, and the contents of `owner.sql`) in the D1 **Console** instead of with Wrangler.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Every API call returns `404 not_found` | `APP_ORIGIN` does not match the address in the browser, including `https://` and any `www`. |
| Saving anything returns `403 invalid_origin` | The request came from another origin, such as a `workers.dev` address. Use the custom domain. |
| The browser offers no passkey, or creating one fails | `APP_ORIGIN`'s host differs from the address in the browser (passkeys belong to that host), or the person's passkey was made for another environment. Issue a recovery link. |
| **Continue with …** ends with "Sign-in didn't complete" | See the same row in [DEPLOYMENT.md → Troubleshooting](DEPLOYMENT.md#troubleshooting). |
| A link says it expired or was already used | Links work once and expire. Issue a new invitation or recovery link; for an owner, run `owner-link.mjs` again. |
| The tutor reports AI as unavailable | No endpoint is allowed, no model profile is saved as the site default or assigned to the learner's group, `CONFIG_ENCRYPTION_KEY` is not set, or the learner's daily AI allowance is 0. |
| Every AI request fails with `500 internal_error` | An AI setting is invalid, or a stored key no longer opens. The application Worker's **Observability** log entry `TestReady request failed` names `AI_ALLOWED_ENDPOINTS` or `CONFIG_ENCRYPTION_KEY`, never a value; a key that does not open (because `CONFIG_ENCRYPTION_KEY` changed) is named by its id: enter it again in **AI → Models**. |
| Lecture narration, materials' original files, board, lesson or question images, the assistant or other AI requests fail with `500 internal_error` | A required binding (`FILES`, `LEARNING_AI_LIMIT` or, for the assistant, `CONVERSATION_RUNS`) is missing from `workers/app.prod.toml`; copy them from `workers/wrangler.app.example.toml`. |
| An agent cannot find the authorization server, or `/.well-known/oauth-*` returns the app's page | `run_worker_first` in `workers/site.prod.toml` lacks the discovery paths; copy it from `workers/wrangler.toml`. |
| A build stops before deploying | A release check failed; the build log names the failing test or type error. |
| The build fails while installing dependencies | `PNPM_VERSION` is not set on that Worker's build. |
| The build log says the name in the Wrangler configuration must match the Worker's name | The `name` in the configuration file differs from the dashboard Worker's name. [Troubleshooting builds](https://developers.cloudflare.com/workers/ci-cd/builds/troubleshoot/) |
| The site Worker's deploy fails on its service binding | The application Worker does not exist yet, or `service` in `workers/site.prod.toml` is not its name. |
| The build is stopped as timed out | Workers Builds allows [20 minutes per build](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/); retry, and if it recurs, run the checks once with [DEPLOYMENT.md](DEPLOYMENT.md#5-deploy) to see which is slow. |
| The custom domain disappears after a build | `workers/site.prod.toml` has a `routes` entry; remove it, or manage the domain only there. |
