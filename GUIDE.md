# Using TestReady

This guide is for the people who run and use a TestReady site: owners, staff and learners. A new site starts empty.
Staff build its content in the **manager workspace**, which they open from the header (from the account menu on phones).
Learners use the pages in the top navigation (a bottom bar on phones): **Exams**, **Learning**, **My practice**,
**Practice Records**, and **Generate** or **Search** when granted. Each account's own preferences are under
**Settings** in the account menu.

To deploy a site and create its first owner, follow [DEPLOYMENT.md](DEPLOYMENT.md).

- [People and access](#people-and-access)
- [Collections and content](#collections-and-content)
- [Learnings](#learnings)
- [Practice and exams](#practice-and-exams)
- [Your own boards and learnings](#your-own-boards-and-learnings)
- [AI settings](#ai-settings)
- [Tutor records and privacy](#tutor-records-and-privacy)
- [Connect an agent](#connect-an-agent)
- [Languages](#languages)

## People and access

### Invite people

Invite a learner under **People → Users** with **Invite person**. Give their name, an optional email and their
groups, then send them the one-time link TestReady shows once. They open it and create a passkey, which activates the
account; after that they sign in with the passkey. Staff find accounts by name, email or ID.

People can also sign in with a Google, Microsoft or other OpenID Connect account they have linked, and the owner can let
people register this way. See [Sign-in with Google or Microsoft](DEPLOYMENT.md#sign-in-with-google-or-microsoft).

### Grant permissions

- Grant learning permissions directly on an account, or through **People → Learner groups**, before or after the
  person joins. Access combines direct grants with the grants of every group the account belongs to. The account
  editor shows both the direct and the inherited grants.
- New accounts start without protected learning permissions.
- A site owner can grant or remove the manager role. Owners give managers site-wide access, group assignments or
  collection assignments with staff presets or individual grants.
- **Generate** and **Search** appear in the navigation when the account can generate questions or search the catalog.
  Each tutor needs its own additional grant.
- Access changes apply to the next API request. People refresh the page to see their updated navigation.

### Suspend, recover or delete an account

- **Suspend:** to offboard a learner, verify their TestReady account ID and suspend the account under **Manager
  workspace → Users**. Suspension revokes its sessions and blocks new ones.
- **Recover:** a learner who lost every passkey gets a **Recovery link** from staff with account recovery.
- **Delete:** for a verified data deletion request, record the account ID in a restricted recovery log outside the
  database. Then, as the owner, open the account under **Manager workspace → Users** and choose **Delete account**.
  - Deletion is permanent and audited. Owner accounts and your own account can't be deleted.
  - The account's passkeys, sessions, grants, group memberships, practice history, own learnings, boards, materials,
    study chats, progress, tutor records and saved conversations are deleted with it.
  - Staff learnings and their lecture recordings are collection content, so they stay.
  - After restoring a backup, revoke the restored sessions and reapply the logged deletions before opening the API.

To create or recover the site owner, see [Hand over or recover the owner](DEPLOYMENT.md#hand-over-or-recover-the-owner).

## Collections and content

A collection holds the resources for one exam: its study materials, practice sets and exams.

### Create a collection and its practice sets

1. Under **Collections**, create a collection, choose its audience and save it.
2. Create a practice set, preview its questions, save its draft, and publish the saved version.
3. Publish the collection to make its sets available to the chosen audience.

A collection's **Free preview** tab can show chosen items to preview groups, such as people who registered themselves.

A practice set holds up to 1,000 questions. A question can show an image, stored privately, with a short description
that screen readers and the tutor read instead.

### Import a question bank

To bring in an existing bank, choose **Import from file** and select a JSON file:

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

- `type` is `single_choice`, `multi_choice`, `true_false`, `fill_blank` or `short_answer`.
- Choice answers are option letters: `A`, or `AC` for several. Option labels such as `a.` are removed, and options keep
  their order.
- The browser checks every question before anything is saved and names the question number of each problem.
- The import saves a draft for you to review before publishing.

### Add study materials

Under a collection, open **Study materials** and select **Add study material**.

1. Import document text or paste a section. PDF import keeps the page numbers of the extracted text.
2. Enter the source title and any edition or original HTTPS link, and choose the practice sets that should use it.
3. Review the text, save the draft, and publish the material.

Importing a slide deck or other PDF also keeps the file as the material's original document when it is within the
page limit. Saving the draft attaches it, and **Remove PDF** takes it off. Lectures and boards then show it in a slides
player at a page, and each page's text stays searchable and citable.

Learners find a material only once its collection is published too. A collection may contain study materials without
practice sets.

### Review and archive

Use **Audit history** to review changes. Archiving a collection removes it from the learner catalog. Existing attempts
keep their original question versions and stay available to learners who still have access.

## Learnings

A **learning** turns a collection into a course: a description, the material sections it draws on, a teaching guide for
the tutor, and a syllabus of modules and lectures. One collection can hold several learnings, such as a full course and a
short exam-week roadmap.

### Build a learning

In the collection's **Learnings** tab, choose **New learning** and open it in the learning editor. Write the syllabus by
hand, or let the agents draft it:

1. **Plan with AI** drafts modules and lectures from the collection's published materials and question bank: each
   lecture's objectives, cited sections and checkpoint.
2. **Draft lecture with AI** (or **Draft all lectures**) writes each lecture's slide deck from its cited sections. A deck
   has a title slide with the objectives; concepts, formulas, worked examples and diagrams; a page of a material's
   document or a moment of the lecture recording where they help; quizzes from the question bank; and a summary. Each
   slide has its narration. The drafter replaces a deck only after you confirm.

Everything the agents create is a draft. In the deck editor you can:

- add, reorder or duplicate slides;
- choose each slide's layout and visual: a diagram, a formula, an uploaded or generated image, a material page or a
  recording clip;
- write the narration as beats, each naming the element it reveals.

**Prepare narration** voices the beats with the site's speech provider so you can listen before publishing. Publishing a
lecture voices any beats still unvoiced. The lecture canvas around the deck holds your own items.

In the side panel, set the lecture's objectives, cited sections, links and checkpoint.

- **Recordings:** staff can upload an MP4 or MP3 recording (up to 24 MB and 30 minutes) with a timed WebVTT transcript.
  A cue identifier such as `Chapter: Transformer turns ratio` creates a chapter link. Saving the lecture details keeps
  the recording; removing it is a separate action.
- **Sources:** lectures cite, show and ask only the collection's own materials and practice sets. A lecture keeps the
  practice set release it was written with.
- **Tutor guide:** write the learning's tutor guide in the editor. Staff with **Test draft tutor guides** can try it on a
  sample question.

### Publish

Publish the learning, each module and each lecture to show them to the collection's audience.

- Withdrawing a module hides its lectures.
- A published learning or lecture can't be deleted, nor can a module that is published or holds a published lecture.
  Withdraw them first.
- Learners keep their chats about a deleted lecture.

Grant **Open learnings and study lectures** to show **Learning** to a learner or group.

### Study a lecture

A learner opens a lecture and presses **Present**.

- Each slide plays its narration from clips voiced once, when the lecture was published, and reveals each element as its
  beat begins. When the site has no speech provider, narration shows as captions.
- Playback pauses at each quiz slide until the learner answers. The Worker grades the answer and shows the reference
  answer and analysis; **Discuss with tutor** opens the tutor on that answer.
- The learner can pause at any moment to ask about the slide on screen.
- Outside Present mode, learners annotate the lecture canvas on their own layer and anchor notes to a slide.

The lecture card shows the objectives, recording, links, sources, a **Practise checkpoint** action and **Mark
complete**. A checkpoint attempt asks the lecture's checkpoint questions and returns to the lecture.

The learning's page shows **Lecture progress**, quiz results and recent checkpoint results. **Checkpoint results** in its
sidebar lists every checkpoint attempt. **Make a Mistake board** turns the questions missed in a checkpoint into a board
in the same learning, with each question, the learner's answer and the reference answer, to work through with the tutor.

On a board, **Show slides** from the Materials menu places a slides player for any material with a document. Notes added
while a player is selected are anchored to the slide or moment on screen, and **Ask about this slide** sends that page to
the tutor.

### The Learning tutor

**Ask the Learning tutor** enables cited questions and drawing proposals on lectures and boards.

- Select canvas items, including cards of the lecture canvas, and source excerpts before asking.
- Drawing changes appear as the tutor works. Choose **Keep** to save them at their previewed positions, or **Undo all**
  to discard them. A short plain-text note can be pinned from the reply.
- Ask the tutor to check your working, quiz you, hear you teach a concept back, work through your mistakes, find the rule
  in the reference, give the key concepts or show a worked solution. It loads the matching skill.
- When a recording is open, **Ask about this moment** pauses it and attaches the playback time to the next question.
- The tutor accepts spoken questions of up to 30 seconds when the site configures transcription, and **Read aloud** uses
  the configured voice.
- Saved tutor output follows the current access to its sources.

What each tutor reads:

| Tutor | Sources |
| --- | --- |
| **Search** | All published materials the learner can access |
| **Learning**, in a lecture | The sections the lecture cites, plus the learner's own materials in that learning |
| **Learning**, about the learning or a board | The sections the learning cites, plus the learner's own materials in that learning |
| **Practice Tutor**, on a lecture checkpoint | That lecture's sections and its learning's guide |
| **Practice Tutor**, on other questions | The published materials linked to the bank |

Withdrawing a material removes it from the reader, tutor retrieval and citation links.

## Practice and exams

- **Exams** lists the published mock exams of the collections a learner can open, with their time limit, pass mark and
  the learner's latest result. It needs practice access; starting an exam also needs the grant to submit answers.
- **My practice** lists every set the learner can access under **All practice sets**. A learner practises a set:
  - in order;
  - as a shuffled draw of 10 to 100 questions;
  - as **My mistakes**: the questions they last answered wrongly, each cleared by a right answer.

  They can end a session at any point after answering a question. **Read aloud** speaks a question and its options when
  the site configures speech.
- Signed-in learners can open and export their own practice records.

### Generate and Search

- **Generate** accepts pasted text and documents parsed in the browser. Staff with collection access can save the
  generated questions as a draft and review them in the practice set editor.
- **Search** offers Text Search and Photo Search for published sets. Photo Search reads the image in the browser and
  lets the user edit the extracted text before submitting it.
- The tutor composer accepts a JPEG, PNG or WebP attachment, attached or pasted, when the assigned model supports image
  input.
- Learner results respect group membership and leave answer keys in the practice flow. Staff with content management
  permission can review the keys for the material they manage.

## Your own boards and learnings

Inside any learning you can open, choose **New board** to work on a canvas of your own, and add documents or pasted text
under **Materials**. Grant **Create boards and add private materials** to enable this.

- File import extracts text in the browser and keeps PDF page labels; only the text is stored.
- Images you upload to a board, and images the tutor creates there, are stored with the board.
- A chat in a learning is about the whole learning, one lecture or one of your boards. Each saves its own conversation
  and the source selection from its latest question.

Grant **Create and edit own learnings** to let a learner build learnings of their own from any collection they can read,
by hand or with **Plan with AI**, which also needs **Ask the Learning tutor**. An own learning is private and live as it
is saved; staff can't see it.

Each account keeps up to 20 own learnings, 50 boards and 24 materials per learning, and 500 study chats.

**Download my Learning data** under **Settings → Privacy & data** downloads your learnings, boards, lecture layers,
materials, the tutor notes and drawings you kept, chat titles, goals, questions, quiz answers and progress. It works
even after feature access ends.

## AI settings

The deployment decides which provider endpoints staff may use and holds the key that encrypts saved provider keys; see
[Configure AI](DEPLOYMENT.md#configure-ai). AI stays unavailable until a model profile is saved as the site default or
assigned to the learner's group.

### Model profiles

Sign in as an owner, or as a manager with **View AI configuration** and **Edit AI provider settings and rotate the API
key**, and open **AI → Models** in the manager workspace. It shows the site default and the saved profiles.

1. Select **Create a model profile** and choose the provider, endpoint, credential and model.
   - Choosing a provider fills in its API root. Edit the endpoint to use another base URL, such as a gateway in front of
     the provider, or NVIDIA NIM with **OpenAI-compatible**. When the deployment lists specific endpoints, the field
     becomes a choice between them.
   - **Fetch Models** lists the models available to the key and supported by the provider's pi catalogue.
     OpenAI-compatible profiles take the endpoint's own model IDs and use text input.
   - Advanced settings include reasoning effort, token budget, temperature and Top P. API-key connections also support a
     timeout and retries.
2. **Save profile** verifies that the selected model can return a result through a tool call.
3. When there is no usable default or saved profile, the first profile suggests **Use as the site default**. Clear that
   option to save a profile for group assignment only.

### API keys

Several profiles can share an endpoint and a named key. Select a key under **API Key**, or choose **Add a new API key**;
saving stores the choice with the profile and encrypts a new key in D1.

To replace a stored key, open a saved profile that uses it and choose **Rotate stored API key**. TestReady verifies the
replacement with each linked profile and switches them together; if verification fails, the current key stays active.
Rotate deployment keys through the private Worker secret.

### Group assignments

Open **Group assignments** from the manager navigation, or select **Assign to a group** on a saved profile. The page
lists each visible learner group with its profile and priority, and the profile list shows whether a profile is assigned
to a group visible to you.

- Select a learner group, choose a saved model profile and enter a unique priority, or choose **Uses site default** to
  clear the assignment.
- Generation, explanations and short-answer grading use the assigned profile. If several assignments match, the lowest
  priority number wins; learners without a matching assignment use the site default.
- Viewing the page needs AI configuration read access and learner group read access. Assigning a profile needs AI
  configuration edit access and edit access to that group.
- The groups and accounts still need the learning-tool permissions for each operation.

### Speech, transcription and images

Voice and images are optional; learners can always type and read. The deployment configures each capability (see
[Speech, transcription and images](DEPLOYMENT.md#speech-transcription-and-images)). Learners also need the **Listen to
tutor replies read aloud** (`speech.use`) or **Let the tutor create images** (`images.generate`) grant. Voice questions
use the existing tutor grants.

### Tutor skills

Open **Tutor skills** to edit, import or export a `SKILL.md` file. Start a new skill to create one, or import within an
existing skill to update it. The file has YAML front matter with `name` and `description`, and a Markdown body with the
teaching instructions. Try the draft on a sample question before saving it.

## Tutor records and privacy

Tutor replies stream to the browser and are recorded after the Worker rechecks access. Learners can send another message
while a reply is in progress; the tutor reads it after the current tool round, and **Stop** ends the run.

- **Traces:** every tutor run keeps a trace with the model, timing, token usage, tool outcomes and source references.
- **Retention:** only the site owner sets how many days to keep these records (30 by default, up to 365), under **Data &
  privacy → Conversation records**. The change is audited, and the daily cleanup applies it to existing records.
  Practice Tutor conversations that learners can still resume are kept until they close.
- **Saved conversations:** saving tutor conversations is on by default. Each run then also stores the conversation
  content (prompt, context, learner messages sent during the run, tool calls and results, and the reply) in the
  `content` column of `tutor_runs`, for the owner's retention period. Learners can turn off **Save my tutor
  conversations** under **Settings → Privacy & data** at any time; this deletes their saved content and stops saving
  new content. The privacy policy says the same.
- **Reports:** in Practice Tutor, **Report this answer** shares a selected exchange with the owner. Open **Data &
  privacy → Tutor reports** to inspect the excerpt and trace, or download the report for review.

Treat saved conversations and downloaded reports as learner data: remove identifying details before building evaluation
sets or cases.

## Connect an agent

Agents such as Claude or Codex can work with TestReady through its MCP server. Copy the address from **Settings →
Connected agents** (`https://<your-site>/api/v1/mcp`, or `http://localhost:8790/api/v1/mcp` in the local preview) and
add it as a remote MCP server in the agent. The agent opens TestReady's **Connect an agent** page, where you sign in,
check the agent's name and where its access goes, and choose its access:

- **Read:** the learnings, collections, materials and question banks available to your account.
- **Read and draft:** also create learnings and write drafts of their syllabus and lectures, by hand as slide decks or
  with TestReady's planner and drafter.

The agent can do only what your account can do, and it never publishes or deletes: a person reviews its drafts in the
learning editor and publishes them. A learning you own is live as the agent saves it. **Settings → Connected agents**
lists your agents, and **Disconnect** ends an agent's access at once. See
[how agents connect](SAAS_DESIGN.md#agents-through-mcp).

## Languages

Every supported language translates the whole interface. The owner chooses the languages offered to visitors and the
default under **Site → Languages** in the manager workspace; until then all are offered.

- Visitors change the interface language from the header or **Settings**. A visitor whose saved language is turned off
  sees the default, and visitors without a saved choice get their browser language when it is offered.
- The setting is stored in D1, audited, and delivered with the session, so it applies before sign-in.
- Study content isn't translated. The same page sets the site's single **content language**, the language every exam,
  lecture, practice set and study material is written in. Content keeps its `lang` and direction in every interface
  language. Question generation, short-answer grading and material search use the content language, while tutor
  replies, read aloud and transcription follow the visitor's interface language.
