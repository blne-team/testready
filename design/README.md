# Design documents

Each fact lives in one place. This page says which.

## How TestReady works today

| Document | Owns |
| --- | --- |
| [glossary.md](glossary.md) | What each term means |
| [saas.md](saas.md) | Architecture, data ownership, AI providers, deployment and release checks |
| [authorization.md](authorization.md) | Sign-in, roles, groups and access rules |
| [source-map.md](source-map.md) | Where code, features and settings live |
| [ai-and-tutor.md](ai-and-tutor.md) | AI providers, the tutor's run, voice and narration as they work today |
| [conventions.md](conventions.md) | The code conventions behind the `AGENTS.md` files, in full |
| [learning.md](learning.md) | Lessons, boards, practice and materials, and the order they are built in |
| [board-components.md](board-components.md) | The kinds of objects on a page, and how to add one |
| [board-conversation.md](board-conversation.md), [tutor-pages.md](tutor-pages.md) | Asking on the board, and pages the tutor teaches |
| [lesson-visuals.md](lesson-visuals.md), [lesson-visuals-research.md](lesson-visuals-research.md), [lesson-equipment-assets.md](lesson-equipment-assets.md) | Animation, simulation and equipment in lessons |
| [lesson-3d.md](lesson-3d.md) | 3D models in lessons (built for lesson authors, not yet for the tutor) |

## What comes next

Lesson timing is built, and of the second step the guide, the checks, the storyboard and pictures for agents. Of organizations and access, everything but boards is built in the Worker, on a branch, and with it the assistant that replaces the tutor, the pages of the Learn area, those of courses and what is in them, and those of people, groups, roles, AI and settings. There the documents of today, [GUIDE.md](../GUIDE.md) and [DEPLOYMENT.md](../DEPLOYMENT.md) still describe the released version, until the phase is complete and rewrites them. Nothing else below is. Build in this order:

| Order | Why and how it behaves | Tables, types and classes |
| --- | --- | --- |
| 1. **Lesson timing** | [lesson-timing.md](lesson-timing.md) | [Lessons](models/lessons.md) |
| 2. **Seeing and submitting lectures** | [lesson-presentation.md](lesson-presentation.md), [authoring-with-agents.md](authoring-with-agents.md) | [Lessons](models/lessons.md), [Content](models/content.md), [Settings and files](models/settings-and-files.md#upload-grants-on-todays-schema) |
| 3. **Organizations and access** (phases 1 and 2) | [organizations.md](platform/organizations.md), [access.md](platform/access.md), [pages.md](platform/pages.md) for the pages and the API they need, and [courses.md](platform/courses.md) for finding courses (Home, Explore and the course page, built), [opening-content.md](platform/opening-content.md) for what is free or closed and asking for access (built) | [Organizations and access](models/organizations-and-access.md), [Settings and files](models/settings-and-files.md), [Content](models/content.md) |
| Beside 3, built: **agents that prepare and manage** | [agents.md](platform/agents.md) | In the same document |
| Beside 3, partly built: **one assistant on every page** | [assistant.md](platform/assistant.md), and [assistant-runs.md](platform/assistant-runs.md) for how an answer goes on when its page is closed (built) | In the same document |
| 4. **Live boards and agents** (phases 3 to 5) | [board-rooms.md](platform/board-rooms.md), [learning-with-agents.md](platform/learning-with-agents.md) | [Boards](models/boards.md), [Records and the tutor](models/records-and-tutor.md) |

The [platform overview](platform-redesign.md) has the decisions, risks and phases of steps 3 and 4. The [models overview](models/README.md) has the organization of the code. [data-model.md](platform/data-model.md) lists what becomes of each current table.

## Keeping these documents right

- **Behaviour** belongs in a design document, and **tables, types and classes** in a model. Link instead of repeating.
- **When something is built,** the same change moves it from *What comes next* into the documents of today, and removes the plan.
- **Every plan says so** in its first line, with the date of the last decision.
