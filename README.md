<img src="./frontend/public/logo.png" width="72" height="72" alt="">

# TestReady

TestReady is a responsive exam preparation website built on [Exameow](https://github.com/heshengtao/exameow). Open it in your phone, tablet, or desktop browser. Browse the catalog under **Exams**. Sign in under **My practice** to try the Red Seal Construction Electrician set, save attempts, and resume on another browser.

## Run locally

```sh
pnpm install --frozen-lockfile
pnpm dev --host 0.0.0.0
```

Open the Vite URL on port 5273 for the public catalog.

To review sign-in, saved practice, and the manager workspace locally, run from the repo root:

```sh
pnpm preview:local
```

For live frontend updates with the same local sign-in and practice features, run `pnpm dev:local` from the repo root. Vite watches frontend changes and updates the browser while the preview Worker and its in-memory data stay running. Restart the command to apply Worker or database schema changes. Both commands use port 8790, so stop one with Ctrl+C before starting the other.

Open [My practice](http://localhost:8790/#/my-practice) and select **Sign in**. Choose **Continue as learner** to save and resume practice, or **Continue as owner** to open **Manager workspace**. Sign out to switch accounts. In a dev container, forward port 8790 to the same port on your machine and use the localhost URL.

Both commands run the preview Workers against a seeded, in-memory D1 database. Restarting clears changes. The preview uses a local sign-in provider. To test AI locally, sign in as the preview owner and open **AI Config**. The preview lets you enter any HTTPS endpoint by default. Add a key on that page, or set `AI_PROVIDER_KEYS` in the root `.env` (same shape as the deployment secret below) to use server-side credentials. AI is unavailable until a model profile is saved as the site default or assigned to the learner’s group.

## Deploy TestReady on Cloudflare

1. Install dependencies with `pnpm install --frozen-lockfile` from the repo root. Create an empty TestReady D1 database and a private R2 bucket for the target environment. Copy `workers/wrangler.app.example.toml` and `workers/wrangler.toml` to separate `workers/*.local.toml` configuration files. Set the database name and ID, the `LESSON_MEDIA` bucket name, Worker names, public custom domain, and application Service Binding target. Use separate resources and rate-limit namespaces per environment.
2. Create a Generic OIDC SaaS application in Cloudflare Access. Set the allowed redirect to the exact TestReady origin plus `/api/v1/auth/callback`, enable S256 PKCE, and grant access to the invited learners. Set `APP_ORIGIN`, `OIDC_ISSUER`, and `OIDC_CLIENT_ID` in the private Worker configuration. Stage `OIDC_CLIENT_SECRET` in the private Worker's secret bindings. [Cloudflare Access OIDC setup](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/)
3. From the repo root, initialize the empty database once, then deploy. In the commands below, use your environment's config paths.

   ```sh
   export TESTREADY_APP_CONFIG=workers/app.local.toml
   export TESTREADY_SITE_CONFIG=workers/site.local.toml
   seed_file=$(mktemp)
   cat workers/schema.sql > "$seed_file"
   node workers/scripts/catalog-sql.mjs >> "$seed_file"
   workers/node_modules/.bin/wrangler d1 execute DB --remote --config "$TESTREADY_APP_CONFIG" --file "$seed_file"
   rm "$seed_file"
   bash scripts/deploy-cf.sh "$TESTREADY_APP_CONFIG" "$TESTREADY_SITE_CONFIG"
   ```

The private Worker has the D1 binding and no public route. The public Worker serves the Vue assets and forwards `/api/v1/*` through a Service Binding. See [SAAS_DESIGN.md](SAAS_DESIGN.md) for the trust boundaries and release checks.


### Configure hosted AI

Keep `LEARNING_AI_LIMIT` and `SEARCH_LIMIT` enabled. TestReady uses pi to connect to OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, and OpenAI-compatible endpoints that support tool calls. Set `AI_ALLOWED_ENDPOINTS` in the private Worker config to a comma-separated list of exact base URLs (for example `https://api.openai.com/v1,https://api.anthropic.com`), or to `*` to let managers enter any public HTTPS API base URL, such as `https://integrate.api.nvidia.com/v1` for NVIDIA NIM. Leave it unset to disable external providers. Prefer exact base URLs in production: with `*`, any account that can edit AI provider settings (`ai.config.write`) can route learner prompts, uploaded study text and tutor context to any HTTPS host it chooses. Use the wildcard only when every such account is trusted with learner data, and review **Audit history** for profile changes. Endpoints must use HTTPS with a DNS hostname; IP addresses, ports, query strings, and embedded credentials are rejected, and provider redirects are not followed. Generate a 32-byte encryption key and store it as the private Worker secret `AI_CONFIG_ENCRYPTION_KEY`.

```sh
openssl rand -base64 32 | workers/node_modules/.bin/wrangler secret put AI_CONFIG_ENCRYPTION_KEY --config "$TESTREADY_APP_CONFIG"
```

To rotate `AI_CONFIG_ENCRYPTION_KEY`, put a new value with the same command. Keys stored under the old value can no longer be decrypted: the Worker logs `Stored AI credential could not be decrypted` and AI features that use them report that an API key is required. Open each saved profile in **AI Config** and choose **Rotate stored API key** to enter its provider key again, which encrypts it with the new value. Rotate during a quiet period, and keep the old value only as long as you may restore a D1 backup taken before the rotation.

Sign in as an owner or as a manager with **View AI configuration** and **Edit AI provider settings and rotate the API key**. Open **AI Config** in the manager workspace to see the site default and saved profiles. Select **Create a model profile** and choose the provider, endpoint, credential, and model. Choosing a provider fills in its API root; edit the endpoint to use another base URL, such as a gateway in front of the provider or NVIDIA NIM with **OpenAI-compatible**. When the deployment lists specific endpoints, the field becomes a choice between them. **Fetch Models** lists the models available to the key and supported by the provider’s pi catalogue. OpenAI-compatible profiles take the endpoint’s own model IDs and use text input. Advanced settings include reasoning effort, token budget, temperature, and Top P. API-key connections also support a timeout and retries. **Save profile** verifies that the selected model can return a result through a tool call. When there is no usable default or saved profile, the first profile suggests **Use as the site default**. Clear that option to save a profile for group assignment.

Multiple profiles can share an endpoint and a named key. Select a key under **API Key** or choose **Add a new API key**. Saving stores the choice with the profile and encrypts a new key in D1. To replace a stored key, open a saved profile that uses it and choose **Rotate stored API key**. TestReady verifies the replacement with each linked profile and switches them together. If verification fails, the current key stays active. Rotate deployment keys through the private Worker secret.

Open **Group assignments** directly from the manager navigation or select **Assign to a group** on a saved profile. The assignments page lists each visible learner group, its profile, and its priority. The profile list also shows whether a profile is assigned to a group visible to your account. Select a learner group, choose a saved model profile, and enter a unique priority. You can also choose **Uses site default** to clear an assignment. Viewing this page requires AI configuration read access and learner group read access. Assigning a profile requires AI configuration edit access and edit access to that group. Generation, explanations, and short-answer grading use the assigned profile. If several assignments match, the lowest priority number wins. Learners without a matching assignment use the site default. The groups and accounts still need the learning-tool permissions for each operation.

#### Speech, transcription, and images

Voice and images are optional. Learners can always type and read. Configure each capability in the private Worker's `AI_CAPABILITIES` variable with a provider, a model, and `apiKeySecret`, the name of the Wrangler secret that holds that provider's key. Speech and transcription support Fish Audio, OpenAI and Google Gemini through guarded HTTP. For generated images, configure an image entry with provider `pi-image` and the gateway’s HTTPS `baseURL`. The gateway serves the pi-image protocol at `<baseURL>/image`. Omit a capability to leave it off. The example config uses Fish Audio for both.

```sh
workers/node_modules/.bin/wrangler secret put FISH_API_KEY --config "$TESTREADY_APP_CONFIG"
```

Learners also need the **Listen to tutor replies read aloud** (`speech.use`) or **Let the tutor create images** (`images.generate`) grant. Voice questions use the existing tutor grants. For the local preview, set `AI_CAPABILITIES` in the root `.env` and provide each secret named in its `apiKeySecret` entries.

#### Tutor skills

Open **Tutor skills** to edit, import or export a `SKILL.md` file. Start a new skill to create one or import within an existing skill to update it. The file uses YAML front matter with `name` and `description` and a Markdown body with the teaching instructions. Try the draft on a sample question before saving it.

#### Tutor traces and saved conversations

Tutor replies stream to the browser as Server-Sent Events and are recorded after the Worker rechecks access. Learners can send another message while a reply is in progress. The tutor reads it after the current tool round. **Stop** aborts the run. Every tutor run keeps a trace with the model, timing, token usage, tool outcomes, and source references. Only the site owner sets how many days to keep these records (30 by default, up to 365) under **Data & privacy → Conversation records** in the manager workspace; the change is audited, and the daily cleanup applies it to existing records. Practice Tutor conversations that learners can still resume are kept until they close.

Saving tutor conversations is on by default. Each run then also stores the conversation content (prompt, context, learner messages sent during the run, tool calls and results, reply) in the `content` column of `tutor_runs` or `practice_tutor_runs`, for the owner's retention period. Learners can turn off **Save my tutor conversations** in **Settings → Privacy & data** at any time; turning it off deletes that learner's saved content and stops saving new content. The privacy policy states the same. Treat this data as learner data, and remove identifying details before building evaluation sets. In Practice Tutor, **Report this answer** shares a selected exchange with the owner. Open **Data & privacy → Tutor reports** in the manager workspace to inspect the conversation excerpt and trace or download the report for review. Treat downloaded reports as learner data and remove identifying details before preparing evaluation cases.

The optional private Worker secret `AI_PROVIDER_KEYS` maps exact approved base URLs to objects of key names and secret values. For example, use the shape `{"https://api.openai.com/v1":{"Primary":"<secret>","Evaluation":"<secret>"}}`. Keep the encryption secret stable within each deployment and retain it securely for restores that include the corresponding D1 data. [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

Run `pnpm --dir workers test` for the local Worker/D1 integration test with a mock OIDC issuer. Run `pnpm --dir frontend run type-check` to check the Vue app. `scripts/deploy-cf.sh` runs the shared contract tests, the Worker type check and tests, and the type-checked frontend build before it deploys.

### Provision or recover a site owner

1. Admit the intended owner in the target environment's Cloudflare Access policy and have them sign in. Confirm their TestReady account ID from the signed-in `/api/v1/auth/session` response. A trusted D1 operator verifies that ID against its `auth_identities` issuer and subject in the target database.
2. Set the verified account's `users.role` to `owner` in that database, advance its `access_revision`, and record the operator, account ID, and change in the restricted deployment audit record. Have the owner verify that their session reports the `owner` role and that they can open the management workspace.
3. For a handover, complete that verification with the replacement owner before retiring the old one. Remove the old owner's Cloudflare Access admission if they are leaving the site. In D1, change their role to `learner`, clear their staff grants, revoke their sessions, and suspend the account if it is leaving the site. Apply these D1 changes together and record the handover in the deployment audit record. Verify the replacement owner still has management access.

## Manage learning resources

1. Invite the learner through Cloudflare Access and have them sign in once to create the TestReady account. As an owner, open **Manager workspace → Users** to grant learning permissions directly, or **Groups** to add the account to a group with those permissions. In Cloudflare Access, include the OIDC `email` scope so staff can find accounts by email. Use the TestReady account ID if more than one account matches. A site owner can also grant or remove the manager role.
2. Under **Collections**, create a collection, choose its audience, and save it. Create a practice set, preview its questions, save its draft, and publish the saved version. Publish the collection to make its sets available to the chosen audience.
3. Use **Audit history** to review changes. Archiving a collection removes it from the learner catalog. Existing attempts keep their original question versions and remain available to learners who still have access.

Under a collection, open **Study materials** and select **Add study material**. Import document text or paste a section, enter the source title and any edition or original HTTPS link, and choose the practice sets that should use it. PDF import keeps the page numbers of extracted text. Review the text, save the draft, and publish the material. The parent collection must also be published for learners to find the material. A collection may contain study materials without practice sets.

Under **Learning**, create a top-level space or add child spaces for specific topics. Each space has an outline, approved sources and its own tutor context. Publish each space on the path to make it visible to the collection audience. Withdrawing a space hides its branch. Select a space under **Learning spaces**, then add a lesson with its order, objectives and Markdown text. Link published material sections, outside resources such as videos, and an optional practice set. Select individual questions to give the Practice tutor the lesson’s linked sections. Preview the lesson, save the draft and publish it. Under **Tutor guide**, write or import Markdown teaching instructions for the collection. Staff with **Test draft tutor guides** can test a draft on a sample question before publishing.

Grant **Read learning spaces and lessons** to show **Learning** to a learner or group. The learner can open a lesson on a full-page canvas with its reading, sources, progress, and practice link. Choose a note or shape on the board to edit it. Notes, shapes, arrows and freehand ink save to the learner’s account. An existing space note opens as a card on the first published lesson in that space.

After saving a lesson draft, upload an MP4 or MP3 under **Lesson video or audio**. The limit is 24 MB and 30 minutes. Add and review a timed WebVTT transcript before publishing. Include visual descriptions in brackets where narration leaves out an important detail. A cue identifier such as `Chapter: Transformer turns ratio` creates a chapter link. Mark one cue `Practice checkpoint` to reveal an action for the linked practice set when learners reach that moment. Preview the recording and captions before publishing. Learners can play and seek within the lesson. The Worker checks lesson access for each request to the private R2 recording.

**Use the guided Learning tutor** enables cited questions and drawing proposals in a lesson. Select canvas items and source excerpts before asking. The tutor decides when an editable drawing would help. Drawing changes appear as the tutor works. Choose **Keep** to save the changes at their previewed positions or **Undo all** to discard them. A short plain-text note can be pinned from the reply. Saved tutor output follows the current access to its sources. Ask the tutor for the key concepts, a study guide or self-check questions; it loads the matching skill. Practice continues to use its own tutor. Starting a linked set requires the existing practice permissions. The local preview includes a transformer lesson in English, French and Simplified Chinese.

When a recording is open, **Ask about this moment** pauses it and attaches the playback time to the next tutor question. The reply can cite a transcript cue that opens the player at that time. The guided and personal canvas tutors accept recordings of up to 30 seconds with browser microphone permission. Fish Audio transcribes the clip into an editable question. TestReady discards the recording. **Read aloud** uses the configured Fish Audio voice.

In **Search**, the tutor can use all published materials the learner can access. In **Learning** and for explicitly mapped Practice questions, it uses the linked sections. Other Practice questions use the published materials linked to the bank. The published collection guide applies to Learning and answered Practice questions. Withdrawing a material removes it from the reader, tutor retrieval and citation links. To change a lesson’s source revision or practice edition, update its links and publish the new lesson revision.

The public **Exams** page shows curated exam descriptions. Its sample links carry the selected exam through sign-in to the current published edition in **My practice**. All sets a learner can access are available under **All practice sets**.

Under **Accounts and groups**, a site owner can edit a group's learning permissions or assign learning permissions directly to an account. Access combines direct grants and grants from every group the account belongs to. New accounts start without protected learning permissions. Signed-in users can open and export their own practice records. Owners can use staff presets or individual grants to give managers site-wide access, group assignments, or collection assignments. The account editor shows direct and inherited learner grants.

Generate and Search appear in the main navigation when the account can generate questions or search the catalog. Each tutor has its own additional grant. Changing access affects subsequent API requests immediately. Users can refresh to see their updated navigation.

Generate accepts pasted text and documents parsed in the browser. Staff with collection access can save the generated questions as a draft and review them in the practice set editor. Search offers Text Search and Photo Search for published sets. The tutor composer accepts a JPEG, PNG, or WebP attachment when the assigned model supports image input. Learners can attach a photo or paste a screenshot into the composer. Photo Search reads the image in the browser and lets the user edit the extracted text before submitting it. Learner results respect group membership and leave answer keys in the practice flow. Staff with content management permission can review keys for the material they manage.

For learner offboarding, verify the TestReady account ID, suspend the account in **Manager workspace → Users**, and remove its Cloudflare Access admission. Suspension revokes its TestReady sessions and blocks new ones. For a verified data deletion request, record the account ID in a restricted recovery log outside that database, then, as the owner, open the account in **Manager workspace → Users** and choose **Delete account**. Deletion is permanent and audited; owner accounts and your own account cannot be deleted. The schema's foreign keys delete the account's sign-ins, sessions, grants, group memberships, practice history, notebooks, boards, study chats, progress, tutor records and saved conversations. Lesson recordings are staff content and stay. On restore, revoke restored sessions and reapply logged deletions before opening the API.

## Study in a personal learning space

In **Learning → My learning spaces**, create a space and choose **New canvas**. Add a study goal, take notes, or draw directly on the canvas. Add documents or pasted text under **Sources**, and link any available guided topic to bring in its sources and practice sets. File import extracts text in the browser and keeps PDF page labels. The space stores the extracted text.

Open **Learning sessions** in a guided or personal space to start or resume a study thread. Give it a title and an optional goal, then choose a question, key concepts, study guide, or self-check. You can also start a session from the tutor on a lesson or personal canvas. Each session saves its own conversation and the source selection from its latest saved question. Select private uploads before sending them to the tutor. Cited replies link to supporting passages, and a session linked to a canvas can save notes or drawings there.

Grant **Create personal spaces and upload private sources** to enable the workspace and **Use the Personal Learning tutor** to enable messages. Linking guided topics requires guided Learning access. Download your own notebooks, linked topics, uploads, boards, the tutor notes and drawings you kept, session titles, goals, questions, and progress under **Settings → Learning data**, including after feature access ends. Each account keeps up to 50 notebooks with up to 50 boards each, and up to 500 study chats; delete older ones to make room.

## Customize TestReady

| Change | File |
| --- | --- |
| App name, logo path, and repository link | [product.ts](frontend/src/app/product.ts) |
| Interface languages offered to visitors, the default language and the content language | Manager workspace → **Site → Languages** (owner) |
| Interface text, one module per language (English defines the keys) | [i18n](frontend/src/i18n) |
| Catalog entries on the Exams page | [Shared catalog](packages/shared/src/catalog/construction-electrician.ts) · [Exams page list](frontend/src/features/catalog/catalog.ts) |
| Construction Electrician titles and descriptions | [Catalog metadata](packages/shared/src/catalog/construction-electrician.ts) |
| Preview and initial deployment questions, choices, answers, and explanations | [Server-side seed questions](workers/scripts/catalog/construction-electrician.ts) |
| Privacy and terms templates | [policies](frontend/src/features/account/policies) |

- Edit the [TestReady logo source](assets/brand/testready.svg) and update the browser logo and favicons in [frontend/public](frontend/public).
- Visitors change the interface language from the header or **Settings** in the account menu. The owner chooses which languages are offered and the default under **Site → Languages** in the manager workspace. The page shows how much of the interface each language translates; English is always offered because untranslated text falls back to it. A visitor whose saved language is turned off sees the default; visitors without a saved choice get their browser language when it is offered. The setting is stored in D1, audited, and delivered with the session response, so it applies before sign-in. Study content is not translated: the same page also sets the site's single **content language**, the language every exam, lesson, practice set and study material is written in. Content elements carry its `lang` and direction whatever interface language a visitor picks; question generation, short-answer grading and material search use it, while tutor replies, read aloud and transcription follow the visitor's interface language. To change a label, edit its key in the language module under `frontend/src/i18n`; English (`en.ts`) defines every key and other languages fall back to it. Keep placeholders such as `{n}` in translated values.
- Each shared catalog set has a slug, version, and at least an English edition. Increment the version when changing a published question so saved attempts continue to reference the original edition.
- Review the policy templates for your deployment.

Edit these files in the repository and rebuild to ship changes.

---

## Contributing to TestReady

See the [contribution guide](CONTRIBUTING.md) and [Contributor License Agreement](CLA.md) before submitting changes. Report TestReady issues in the [project issue tracker](https://github.com/blne-team/testready/issues).

## Acknowledgements

TestReady began as a fork of [Exameow](https://github.com/heshengtao/exameow) (Apache-2.0) and thanks its contributors.

## License

Apache-2.0

## Third-Party Licenses

This project uses third-party open source software. [THIRD_PARTY_LICENSES.csv](THIRD_PARTY_LICENSES.csv) lists every production package and bundled asset with its license. Regenerate it with `pnpm licenses:report` after changing dependencies.
