<img src="./frontend/public/logo.png" width="72" height="72" alt="">

# TestReady

TestReady is a responsive exam preparation website. Open it in your phone, tablet, or desktop browser and sign in to study learnings with the tutor, practise question sets, take timed mock exams under **Exams**, and resume on another browser. Staff build the content in the manager workspace: a new site starts empty.

## Run locally

From the repo root:

```sh
pnpm install --frozen-lockfile
pnpm preview:local
```

For live frontend updates with the same sign-in, run `pnpm dev:local` from the repo root instead. Vite watches frontend changes and updates the browser while the preview Worker and its in-memory data stay running. Restart the command to apply Worker or database schema changes. Both commands use port 8790, so stop one with Ctrl+C before starting the other.

The command prints a one-time link for the preview learner and one for the preview owner. Open each in the browser to create that person's passkey (your device, browser or password manager stores it); afterwards, **Sign in** offers the passkeys and signs you in as the one you choose. The learner saves and resumes practice; the owner opens **Manager workspace**. Sign out to switch accounts. With `--persist`, the links are printed again until each person has a passkey. To try sign-in with Google or Microsoft locally, register a client for the redirect URI `http://localhost:8790/api/v1/auth/provider/callback` and add it as the preview owner under **Manage → Site → Sign-in** (see [Sign-in with Google or Microsoft](DEPLOYMENT.md#sign-in-with-google-or-microsoft)); until then the preview offers passkeys only. In a dev container, forward port 8790 to the same port on your machine and use the localhost URL, which browsers accept for passkeys.

Both commands run the preview Workers against an in-memory D1 database seeded with the test fixture: a **Construction Electrician** collection with a four-question practice set. Restarting clears changes; `--persist <dir>` keeps the database and stored files in `dir` between runs. To test AI locally, sign in as the preview owner and open **AI → Models** in the manager workspace. The preview lets you enter any HTTPS endpoint by default. Add a key on that page, or set `AI_PROVIDER_KEYS` in the root `.env` (same shape as the deployment secret below) to use server-side credentials. AI is unavailable until a model profile is saved as the site default or assigned to the learner’s group.

### Develop with a course pack

To work with a full course locally, keep a course pack outside the repository, for example in the git-ignored `.kb/course-309a/`, and pass its folder to either command:

```sh
pnpm preview:local --course .kb/course-309a
pnpm dev:local --course .kb/course-309a
```

A course pack holds one collection. Its `index.ts` exports `coursePack`: the collection, its practice sets, study materials and exams, in the shape [learning-pack.ts](workers/scripts/catalog/learning-pack.ts) defines. Its `learning.json` holds a learning authored on a site. To export one, run the preview with `--persist <dir>`, author and publish the learning, then run `node workers/scripts/export-learning.mjs <d1 sqlite file> <learning id> <pack>/learning.json`. The database file is the `.sqlite` file under `<dir>/d1/miniflare-D1DatabaseObject/` other than `metadata.sqlite`. The script refuses stored images, recordings and documents, which stay on the site that stored them. Deployments never load a course pack.

## Deploy TestReady on Cloudflare

TestReady deploys as two Workers: a public site Worker that serves the Vue app and forwards `/api/v1/*` through a Service
Binding, and a private application Worker with D1, R2 and the AI settings. [DEPLOYMENT.md](DEPLOYMENT.md) walks through
creating the resources, secrets, the first deploy, the first owner, inviting people, updates and rollback. See
[SAAS_DESIGN.md](SAAS_DESIGN.md) for the trust boundaries and release checks.

### Configure hosted AI

The deployment decides which provider endpoints staff may use and holds the key that encrypts saved provider keys; see
[Configure AI](DEPLOYMENT.md#configure-ai) in the deployment guide.

Sign in as an owner or as a manager with **View AI configuration** and **Edit AI provider settings and rotate the API key**. Open **AI → Models** in the manager workspace to see the site default and saved profiles. Select **Create a model profile** and choose the provider, endpoint, credential, and model. Choosing a provider fills in its API root; edit the endpoint to use another base URL, such as a gateway in front of the provider or NVIDIA NIM with **OpenAI-compatible**. When the deployment lists specific endpoints, the field becomes a choice between them. **Fetch Models** lists the models available to the key and supported by the provider’s pi catalogue. OpenAI-compatible profiles take the endpoint’s own model IDs and use text input. Advanced settings include reasoning effort, token budget, temperature, and Top P. API-key connections also support a timeout and retries. **Save profile** verifies that the selected model can return a result through a tool call. When there is no usable default or saved profile, the first profile suggests **Use as the site default**. Clear that option to save a profile for group assignment.

Multiple profiles can share an endpoint and a named key. Select a key under **API Key** or choose **Add a new API key**. Saving stores the choice with the profile and encrypts a new key in D1. To replace a stored key, open a saved profile that uses it and choose **Rotate stored API key**. TestReady verifies the replacement with each linked profile and switches them together. If verification fails, the current key stays active. Rotate deployment keys through the private Worker secret.

Open **Group assignments** directly from the manager navigation or select **Assign to a group** on a saved profile. The assignments page lists each visible learner group, its profile, and its priority. The profile list also shows whether a profile is assigned to a group visible to your account. Select a learner group, choose a saved model profile, and enter a unique priority. You can also choose **Uses site default** to clear an assignment. Viewing this page requires AI configuration read access and learner group read access. Assigning a profile requires AI configuration edit access and edit access to that group. Generation, explanations, and short-answer grading use the assigned profile. If several assignments match, the lowest priority number wins. Learners without a matching assignment use the site default. The groups and accounts still need the learning-tool permissions for each operation.

#### Speech, transcription, and images

Voice and images are optional. Learners can always type and read. The deployment configures each capability
([Speech, transcription and images](DEPLOYMENT.md#speech-transcription-and-images)). Learners also need the **Listen to
tutor replies read aloud** (`speech.use`) or **Let the tutor create images** (`images.generate`) grant. Voice questions
use the existing tutor grants. For the local preview, set `AI_CAPABILITIES` in the root `.env` and provide each secret
named in its `apiKeySecret` entries.

#### Tutor skills

Open **Tutor skills** to edit, import or export a `SKILL.md` file. Start a new skill to create one or import within an existing skill to update it. The file uses YAML front matter with `name` and `description` and a Markdown body with the teaching instructions. Try the draft on a sample question before saving it.

#### Tutor traces and saved conversations

Tutor replies stream to the browser as Server-Sent Events and are recorded after the Worker rechecks access. Learners can send another message while a reply is in progress. The tutor reads it after the current tool round. **Stop** aborts the run. Every tutor run keeps a trace with the model, timing, token usage, tool outcomes, and source references. Only the site owner sets how many days to keep these records (30 by default, up to 365) under **Data & privacy → Conversation records** in the manager workspace; the change is audited, and the daily cleanup applies it to existing records. Practice Tutor conversations that learners can still resume are kept until they close.

Saving tutor conversations is on by default. Each run then also stores the conversation content (prompt, context, learner messages sent during the run, tool calls and results, reply) in the `content` column of `tutor_runs`, for the owner's retention period. Learners can turn off **Save my tutor conversations** in **Settings → Privacy & data** at any time; turning it off deletes that learner's saved content and stops saving new content. The privacy policy states the same. Treat this data as learner data, and remove identifying details before building evaluation sets. In Practice Tutor, **Report this answer** shares a selected exchange with the owner. Open **Data & privacy → Tutor reports** in the manager workspace to inspect the conversation excerpt and trace or download the report for review. Treat downloaded reports as learner data and remove identifying details before preparing evaluation cases.

Run `pnpm --dir workers test` for the local Worker/D1 integration test, which signs its accounts in with a software passkey authenticator. Run `pnpm --dir frontend run type-check` to check the Vue app. `scripts/deploy-cf.sh` runs the shared contract tests, the Worker type check and tests, the frontend design-system guard and unused-code check, and the type-checked frontend build before it deploys.

### Provision or recover a site owner

Only a D1 operator can make the first owner or replace one, with `workers/scripts/owner-link.mjs`. Follow [Create the owner](DEPLOYMENT.md#6-create-the-owner)
and [Hand over or recover the owner](DEPLOYMENT.md#hand-over-or-recover-the-owner).

## Manage learning resources

1. Invite the learner under **People → Users** (**Invite person**): give their name, an optional email and their groups, and send them the one-time link TestReady shows once. They open it and create a passkey, which activates the account; afterwards they sign in with that passkey. Grant learning permissions directly on the account, or through **People → Learner groups**, before or after they join. Staff find accounts by name, email or ID. A site owner can also grant or remove the manager role.
2. Under **Collections**, create a collection, choose its audience, and save it. Create a practice set, preview its questions, save its draft, and publish the saved version. Publish the collection to make its sets available to the chosen audience.

   A practice set holds up to 1,000 questions. A question can show an image, stored privately, with a short description that screen readers and the tutor read instead. To bring in an existing bank, choose **Import from file** and select a JSON file:

   ```json
   {
     "title": "Bank 1",
     "questions": [
       { "type": "single_choice", "stem": "Refer to the image. What does point X show?", "options": ["Wet insulation", "Dry insulation"],
         "answer": "B", "analysis": "Why B is right.", "image": { "data": "data:image/png;base64,iVBORw0…", "description": "Insulation resistance rising over 10 minutes" } },
       { "type": "true_false", "stem": "A fuse protects against overcurrent.", "answer": "True" }
     ]
   }
   ```

   `type` is `single_choice`, `multi_choice`, `true_false`, `fill_blank` or `short_answer`. Choice answers are option letters (`A`, or `AC` for several), and option labels such as `a.` are removed. Options keep their order. The browser checks every question before anything is saved and names the question number of each problem. The import saves a draft to review before publishing.
3. Use **Audit history** to review changes. Archiving a collection removes it from the learner catalog. Existing attempts keep their original question versions and remain available to learners who still have access.

Under a collection, open **Study materials** and select **Add study material**. Importing a slide deck or other PDF also keeps the file as the material's original document when it is within the page limit; saving the draft attaches it, and **Remove PDF** takes it off. Lectures and boards then show it in a slides player at a page, and each page's text stays searchable and citable. Import document text or paste a section, enter the source title and any edition or original HTTPS link, and choose the practice sets that should use it. PDF import keeps the page numbers of extracted text. Review the text, save the draft, and publish the material. The parent collection must also be published for learners to find the material. A collection may contain study materials without practice sets.

## Build learnings from a collection

A collection holds the resources for an exam: its study materials and practice sets. A **learning** turns them into a course: a description, the material sections it draws on, a teaching guide for the tutor, and a syllabus of modules and lectures. One collection can hold several learnings, such as a full course and a short exam-week roadmap.

In the collection's **Learnings** tab, choose **New learning**, then open it in the learning editor. Write the syllabus by hand, or let the agents draft it:

1. **Plan with AI** drafts modules and lectures from the collection's published materials and question bank: each lecture's objectives, cited sections and checkpoint.
2. **Draft lecture with AI** (or **Draft all lectures**) writes each lecture's slide deck from its cited sections: a title slide with the objectives, concepts, formulas, worked examples, diagrams, a page of a material's document or a moment of the lecture recording where they help, quizzes from the question bank and a summary, each slide with its narration. It replaces the deck only after you confirm.

Everything the agents create is a draft. Edit each lecture's slides in the deck editor: add, reorder or duplicate slides, choose each slide's layout and visual (a diagram, a formula, an uploaded or generated image, a material page or a recording clip), and write its narration as beats, each naming the element it reveals. **Prepare narration** voices the beats with the site's speech provider so you can listen before publishing; publishing a lecture voices any beats still unvoiced. The lecture canvas around the deck holds your own items. In the side panel, set the objectives, cited sections, links and checkpoint. Staff can upload an MP4 or MP3 recording (up to 24 MB and 30 minutes) with a timed WebVTT transcript; a cue identifier such as `Chapter: Transformer turns ratio` creates a chapter link. Saving the lecture details without touching the recording keeps it; removing it is a separate action. Lectures cite, show and ask only the collection's own materials and practice sets, and a lecture keeps the practice set release it was written with. Write the learning's tutor guide in the editor; staff with **Test draft tutor guides** can try it on a sample question. Publish the learning, each module and each lecture to show them to the collection audience. Withdrawing a module hides its lectures. A published learning or lecture cannot be deleted, nor a module that is published or holds a published lecture; withdraw them first. Learners keep their chats about a deleted lecture.

On a board, **Show slides** from the Materials menu places a slides player for any material with a document. Notes added while a player is selected are anchored to the slide or moment on screen, and **Ask about this slide** sends that page to the tutor.

Grant **Open learnings and study lectures** to show **Learning** to a learner or group. A learner opens a lecture and presses **Present**. Each slide plays its narration from clips voiced once when the lecture was published (captioned when the site offers no speech), revealing each element as its beat begins. Playback pauses at each quiz slide until the learner answers. The Worker grades the answer, shows the reference answer and analysis, and **Discuss with tutor** opens the tutor on that answer. The learner can pause at any moment to ask about the slide on screen, and outside Present mode they annotate the lecture canvas on their own layer and anchor notes to a slide. The lecture card shows the objectives, recording, links, sources, a **Practise checkpoint** action and **Mark complete**. A checkpoint attempt asks the lecture's checkpoint questions and returns to its lecture. The learning's page shows **Lecture progress**, quiz results and recent checkpoint results, and **Checkpoint results** in its sidebar lists every checkpoint attempt. **Make a Mistake board** turns the questions missed in a checkpoint into a board in the same learning, with each question, the learner's answer and the reference answer laid out to work through with the tutor.

**Ask the Learning tutor** enables cited questions and drawing proposals on lectures and boards. Select canvas items, including cards of the lecture canvas, and source excerpts before asking. Drawing changes appear as the tutor works. Choose **Keep** to save them at their previewed positions or **Undo all** to discard them. A short plain-text note can be pinned from the reply. Saved tutor output follows the current access to its sources. Ask the tutor to check your working, quiz you, hear you teach a concept back, work through your mistakes, find the rule in the reference, give the key concepts or show a worked solution; it loads the matching skill. When a recording is open, **Ask about this moment** pauses it and attaches the playback time to the next question. The tutor accepts spoken questions of up to 30 seconds when the site configures transcription, and **Read aloud** uses the configured voice.

In **Search**, the tutor can use all published materials the learner can access. In **Learning** it uses the sections the lecture cites, or the sections the learning cites in a chat about the learning or a board, plus the learner's own materials in that learning. For Practice questions in a lecture checkpoint, the Practice Tutor uses that lecture's sections and its learning's guide; other Practice questions use the published materials linked to the bank. Withdrawing a material removes it from the reader, tutor retrieval and citation links.

**Exams** lists the published mock exams of the collections a signed-in learner can open, with their time limit, pass mark and the learner's latest result; it needs **practice** access, and starting an exam also needs the grant to submit answers. **My practice** lists every set the learner can access under **All practice sets**. A learner practises a set in order, as a shuffled draw of 10 to 100 questions, or as **My mistakes**: the questions they last answered wrongly, each cleared by a right answer. They can end a session at any point after answering a question, and **Read aloud** speaks a question and its options when the site configures speech.

Under **People → Learner groups** and **People → Users**, a site owner can edit a group's learning permissions or assign learning permissions directly to an account. Access combines direct grants and grants from every group the account belongs to. New accounts start without protected learning permissions. Signed-in users can open and export their own practice records. Owners can use staff presets or individual grants to give managers site-wide access, group assignments, or collection assignments. The account editor shows direct and inherited learner grants.

Generate and Search appear in the main navigation when the account can generate questions or search the catalog. Each tutor has its own additional grant. Changing access affects subsequent API requests immediately. Users can refresh to see their updated navigation.

Generate accepts pasted text and documents parsed in the browser. Staff with collection access can save the generated questions as a draft and review them in the practice set editor. Search offers Text Search and Photo Search for published sets. The tutor composer accepts a JPEG, PNG, or WebP attachment when the assigned model supports image input. Learners can attach a photo or paste a screenshot into the composer. Photo Search reads the image in the browser and lets the user edit the extracted text before submitting it. Learner results respect group membership and leave answer keys in the practice flow. Staff with content management permission can review keys for the material they manage.

For learner offboarding, verify the TestReady account ID and suspend the account in **Manager workspace → Users**. Suspension revokes its sessions and blocks new ones. A learner who lost every passkey gets a **Recovery link** from staff with account recovery. For a verified data deletion request, record the account ID in a restricted recovery log outside that database, then, as the owner, open the account in **Manager workspace → Users** and choose **Delete account**. Deletion is permanent and audited; owner accounts and your own account cannot be deleted. The schema's foreign keys delete the account's passkeys, sessions, grants, group memberships, practice history, own learnings, boards, materials, study chats, progress, tutor records and saved conversations. Staff learnings and their lecture recordings are collection content and stay. On restore, revoke restored sessions and reapply logged deletions before opening the API.

## Study with your own boards and learnings

Inside any learning you can open, choose **New board** to work on a canvas of your own, and add documents or pasted text under **Materials**. File import extracts text in the browser and keeps PDF page labels; only the text is stored. Images you upload to a board, and images the tutor creates there, are stored with the board. Chats in a learning are about the whole learning, one lecture or one of your boards; each saves its own conversation and the source selection from its latest question. Grant **Create boards and add private materials** to enable boards and materials.

Grant **Create and edit own learnings** to let a learner build learnings of their own from any collection they can read, by hand or with **Plan with AI** (which also needs **Ask the Learning tutor**). An own learning is private and live as it is saved; staff cannot see it. Each account keeps up to 20 own learnings, 50 boards and 24 materials per learning, and 500 study chats. Download your learnings, boards, lecture layers, materials, the tutor notes and drawings you kept, chat titles, goals, questions, quiz answers and progress with **Download my Learning data** under **Settings → Privacy & data**, including after feature access ends.

## Connect an agent

Agents such as Claude or Codex can work with TestReady through its MCP server. Copy the address from **Settings → Connected agents** (`https://<your-site>/api/v1/mcp`, or `http://localhost:8790/api/v1/mcp` in the local preview) and add it as a remote MCP server in the agent. The agent opens TestReady's **Connect an agent** page, where you sign in, check the agent's name and where its access goes, and choose its access:

- **Read**: learnings, collections, materials and question banks available to your account;
- **Read and draft**: also create learnings and write drafts of their syllabus and lectures, by hand as slide decks or with TestReady's planner and drafter.

The agent can do only what your account can do, and never publishes or deletes: a person reviews its drafts in the learning editor and publishes them. A learning you own is live as the agent saves it. **Settings → Connected agents** lists your agents; **Disconnect** ends an agent's access at once. [How agents connect](SAAS_DESIGN.md#agents-through-mcp)

## Customize TestReady

| Change | File |
| --- | --- |
| App name, logo path, and repository link | [product.ts](frontend/src/app/product.ts) |
| Interface languages offered to visitors, the default language and the content language | Manager workspace → **Site → Languages** (owner) |
| Interface text, one module per language (English defines the keys) | [i18n](frontend/src/i18n) |
| The test fixture the Worker tests and the local preview seed | [Fixture practice set](workers/scripts/catalog/construction-electrician.ts) |
| Privacy and terms templates | [policies](frontend/src/features/account/policies) |

- Edit the [TestReady logo source](assets/brand/testready.svg) and update the browser logo and favicons in [frontend/public](frontend/public).
- Visitors change the interface language from the header or **Settings** in the account menu. Every supported language translates the whole interface and all are offered until the owner narrows them: the owner chooses which languages are offered and the default under **Site → Languages** in the manager workspace. A visitor whose saved language is turned off sees the default; visitors without a saved choice get their browser language when it is offered. The setting is stored in D1, audited, and delivered with the session response, so it applies before sign-in. Study content is not translated: the same page also sets the site's single **content language**, the language every exam, lecture, practice set and study material is written in. Content elements carry its `lang` and direction whatever interface language a visitor picks; question generation, short-answer grading and material search use it, while tutor replies, read aloud and transcription follow the visitor's interface language. To change a label, edit its key in every language module under `frontend/src/i18n`: English (`en.ts`) defines the keys, and each other module is typed `Messages`, so the type check fails until every language translates a new or renamed key. Keep placeholders such as `{n}` in translated values. The privacy policy and terms are likewise translated for every language, one folder per locale under `frontend/src/features/account/policies`, listed in its `index.ts`.
- Review the policy templates for your deployment.

Edit these files in the repository and rebuild to ship changes.

---

## Contributing to TestReady

See the [contribution guide](CONTRIBUTING.md) and [Contributor License Agreement](CLA.md) before submitting changes. Report TestReady issues in the [project issue tracker](https://github.com/blne-team/testready/issues).

## Acknowledgements

TestReady began as a fork of Exameow (Apache-2.0) and thanks its contributors.

## License

Apache-2.0

## Third-Party Licenses

This project uses third-party open source software. [THIRD_PARTY_LICENSES.csv](THIRD_PARTY_LICENSES.csv) lists every production package and bundled asset with its license. Regenerate it with `pnpm licenses:report` after changing dependencies.
