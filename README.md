<img src="./frontend/public/logo.png" width="72" height="72" alt="">

# TestReady

TestReady is an exam preparation website. Learners study narrated slide-deck lectures, practise question banks, take
timed mock exams and work through their mistakes with an AI tutor, on any phone, tablet or desktop browser. Staff
build the courses in a manager workspace, and the site runs on Cloudflare Workers.

<p>
  <img src="./assets/v7-slides.png" width="49%" alt="A lecture presented as a narrated slide deck">
  <img src="./assets/v7-canvas.png" width="49%" alt="A lecture canvas with the learner's notes and the tutor">
</p>

## Features

**For learners**

- **Learnings:** courses of modules and lectures. Each lecture is a narrated slide deck with quizzes, cited study
  materials, a checkpoint and a canvas for the learner's own notes.
- **Practice and exams:** practise a set in order, as a random draw or as *My mistakes*, and take timed mock exams.
- **AI tutor:** answers with citations from the course materials. It can check your working, quiz you, draw on the
  board, and turn missed questions into a *Mistake board*.
- **Your own boards and learnings:** add private materials, and download all your data at any time.

**For staff**

- **Content:** collections of study materials (PDF or text), question banks with images and JSON import, and timed
  exams.
- **Authoring:** an AI planner drafts a learning's syllabus, and an AI drafter writes each lecture's slide deck from
  the cited sections. Staff review and publish every draft.
- **People:** invitations, learner groups, collection audiences and free previews. Sign-in uses passkeys, or Google,
  Microsoft and other OpenID Connect providers.
- **AI and privacy:** model profiles per group, tutor skills, and conversation retention controlled by the owner.

**For agents:** Claude, Codex and other MCP clients can read collections and draft learnings for people to review.

The interface is available in English, Arabic, Chinese, French, German, Japanese, Korean, Russian and Spanish.

## Quick start

You need Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm preview:local
```

Open the two one-time links the command prints, one for a learner and one for an owner, and create a passkey for each.
The preview runs at http://localhost:8790 with a small sample collection. To set up AI, live reload and course packs,
see [DEVELOPMENT.md](DEVELOPMENT.md).

## Documentation

| Document | Covers |
| --- | --- |
| [GUIDE.md](GUIDE.md) | Using TestReady: content, learnings, practice, the tutor, people, AI settings and agents |
| [DEVELOPMENT.md](DEVELOPMENT.md) | The local preview, course packs, tests and customization |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Deploying to Cloudflare with Wrangler ([from the dashboard](DEPLOYMENT-DASHBOARD.md)) |
| [SAAS_DESIGN.md](SAAS_DESIGN.md) | Architecture, data ownership and release checks |
| [AUTHORIZATION_DESIGN.md](AUTHORIZATION_DESIGN.md) | Accounts, roles, groups and collection access |
| [GLOSSARY.md](GLOSSARY.md) | Domain terms |
| [AGENTS.md](AGENTS.md) | Architecture reference for contributors and coding agents |

## Contributing

Read the [contribution guide](CONTRIBUTING.md) and the [Contributor License Agreement](CLA.md) first. Report issues in
the [issue tracker](https://github.com/blne-team/testready/issues).

## License

[Apache-2.0](LICENSE).
[THIRD_PARTY_LICENSES.csv](THIRD_PARTY_LICENSES.csv) lists every production package and bundled asset with its
license; regenerate it with `pnpm licenses:report` after changing dependencies.
