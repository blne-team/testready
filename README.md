<img src="./frontend/public/logo.png" width="72" height="72" alt="">

# TestReady

TestReady is an exam preparation website. Learners study narrated lessons, practise question banks, take
timed mock exams and work through their mistakes with an AI tutor, on any phone, tablet or desktop browser. Staff
build the courses in a manager workspace, and the site runs on Cloudflare Workers.

<p>
  <img src="./assets/lesson-note-and-ink.png" width="49%" alt="The water cycle lesson on its board at step 8 of 11, with the learner's red ink under the cloud and a note pinned to the condensation text">
  <img src="./assets/lesson-question.png" width="49%" alt="The water cycle lesson paused at a question with three options, and the caption asking the learner to answer it to go on">
</p>

## Features

**For learners**

- **Learnings:** courses of modules and lectures. Each lecture teaches a lesson: pages the board builds up step by step
  with narration and questions, at the learner's own pace, where the learner pins notes and draws. Lectures also cite
  study materials and can end with a practice checkpoint.
- **Practice and exams:** practise a set in order, as a random draw or as *My mistakes*, and take timed mock exams.
- **AI tutor** keeps each question, explanation and drawing together on lecture and personal boards. Ask about a selection, watch a worked example take
  shape and keep the changes you want. The tutor can cite course materials, help you revisit missed questions on a
  *Mistake board* and use skills enabled by staff to check your working or quiz you.
- **Your own boards and learnings:** add private materials, and download all your data at any time.

**For staff**

- **Content:** collections of study materials (PDF with scanned pages recognized on the device, Word, slides,
  spreadsheets, e-books, text, and recordings the site transcribes), question banks with images and JSON import, and
  timed exams.
- **Authoring:** a syllabus editor, and a lecture editor that plays the draft lesson as learners see it, imports lesson
  files and prepares narration. Staff review and publish every draft.
- **People:** invitations, learner groups, collection audiences, free previews, and quotas per account or group. Sign-in
  uses passkeys, or Google, Microsoft and other OpenID Connect providers.
- **AI and privacy:** model profiles per group, the site's system prompt, tutor skills, and retention of tutor run
  records (traces and saved run content) controlled by the owner.

**For agents:** Claude, Codex and other MCP clients can read collections and draft learnings and their lessons for
people to review.

The interface is available in English, Arabic, Chinese, French, German, Japanese, Korean, Russian and Spanish.

## Quick start

You need Node.js 24.12 or later and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm preview:local
```

Open the two one-time links the command prints, one for a learner and one for an owner, and create a passkey for each.
The preview runs at http://localhost:8790 with a sample learning of three short lessons and the example tutor skills of
[tutor-skills](tutor-skills). To set up AI, live reload and course packs, see [DEVELOPMENT.md](DEVELOPMENT.md).

## Documentation

| Document | Covers |
| --- | --- |
| [GUIDE.md](GUIDE.md) | Using TestReady: content, learnings, practice, the tutor, people, AI settings, agents, languages and limits |
| [DEVELOPMENT.md](DEVELOPMENT.md) | The local preview, course packs, tests and customization |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Deploying to Cloudflare with Wrangler ([from the dashboard](DEPLOYMENT-DASHBOARD.md)) |
| [design/saas.md](design/saas.md) | Architecture, data ownership and release checks |
| [design/learning.md](design/learning.md) | The design of lessons and boards, and the order they are built in |
| [design/authorization.md](design/authorization.md) | Accounts, roles, groups and collection access |
| [design/glossary.md](design/glossary.md) | Domain terms |
| [design/README.md](design/README.md) | All design documents, and the plans not built yet |
| [AGENTS.md](AGENTS.md) | The rules every change follows, for people and coding agents |

## Contributing

Read the [contribution guide](CONTRIBUTING.md) and the [Contributor License Agreement](CLA.md) first. Report issues in
the [issue tracker](https://github.com/blne-team/testready/issues).

## License

[Apache-2.0](LICENSE).
[THIRD_PARTY_LICENSES.csv](THIRD_PARTY_LICENSES.csv) lists every production package and bundled asset with its
license; regenerate it with `pnpm licenses:report` after changing dependencies.
