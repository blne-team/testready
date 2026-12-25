# Frontend

Vue 3 with `<script setup lang="ts">`, Pinia, Vue Router (hash history), Tailwind CSS 4 and shadcn-vue. Rules for the whole repository are in [../AGENTS.md](../AGENTS.md), and the details behind these in [../design/conventions.md](../design/conventions.md).

## Where code goes

| Folder | Holds |
| --- | --- |
| `src/features/<name>/` | One workflow: its views, composables and `api.ts`. Features never import each other |
| `src/app/` | Shell, router, session, HTTP client, and what several features call |
| `src/assistant/` | [The assistant](../design/platform/assistant.md) on every page. A page says what is open on it with `useAssistantPlace` |
| `src/tutor/` | The released tutor's view, which boards still wait with. Nothing new goes here |
| `src/ui/` | Shared presentation. `ui/components/` is generated: add with `pnpm --dir frontend run ui:add <name>`, customize through `ui/theme.css` or a wrapper |
| `src/i18n/` | One complete module per language |

## Building a page

- Compose shadcn-vue components and lucide icons with theme tokens (`bg-primary`, `text-muted-foreground`; `--board-*` on a board). No raw colours, inline styles or new button and card classes. A concept's icon comes from `ui/domainIcons.ts`.
- Use the one control that exists: `FilePicker`, `CopyButton`, `ConfirmAction`, `LoadingState`, `DiscardChangesGuard`, and `ui/DialogContent` and `ui/SheetContent` for overlays.
- Every page stands on the same templates, and none sets its own width, heading or list style:

  | Template | For |
  | --- | --- |
  | `app/AreaLayout` | The site's one frame, with the sidebar. The shell has it; a page never does |
  | `ui/PageFrame` | A page in the frame: the places above it, title, actions, one of three widths, the distance between its parts |
  | `ui/SurfaceHeader` | The bar over a page that has the window to itself (`meta.layout: 'study'`) |
  | `ui/PageTrail` | The places above a page, which both of these show from their `trail`: breadcrumbs, or the link back to the nearest |
  | `ui/PageSection` | A named part of a page, or of a panel |
  | `ui/RowList`, `ui/ListRow` | A list, and its rows: a link, a button, or holding their own |
  | `ui/ListDetail` | A list with the record chosen from it |
  | `app/ReadState`, `app/PagedRows` | What is read, once or a page at a time: loading, failed, empty, there |

- The generated components come first: `Item` for a row, `ToggleGroup` and `RadioGroup` for choices, `Sidebar` inside `AreaLayout` for navigation. Write one only when neither they nor Reka UI have it.
- A lecture named on a page shows its own board (`LectureBoard`), never a stock picture.
- Phones are first-class. Arrange a page's controls as a whole, not one by one as features arrive. Lay out with logical properties (`ms-`, `start-`), since Arabic runs right to left.
- Real HTML in reading order, a name on every control, keyboard use, and reduced motion.
- Every string goes through `useI18nStore()`: `t`, `n`, `d`. Add a key to all nine languages; the type check fails otherwise. A count lists one branch per plural category of its language. Study content is never translated: bind `lang` and direction from the content's language.

## Steps, feedback and motion

[pages.md](../design/platform/pages.md#how-pages-behave) has the reasons.

- A record chosen from a list is in the address. A task of several steps shows them with `StepTrack`.
- Offer what the Worker will accept, and say what a choice does before it is made. What can be taken back is done at once with Undo in its toast; what cannot, or shuts someone out, is asked about first.
- Animate what changed, never decoration: a row that joins, leaves or moves, a step reached, a setting that changed with another (`animate-mark`). Under 300 ms with `ease-out-strong`, and nothing for a key press. `theme.css` turns motion off for people who ask for less.

## State and requests

- An organization's pages call the Worker through `orgRequest` (`app/organization.ts`), typed with the shared contract, in the feature's `api.ts`, or in `app/` when several features make the call. Only signing in and the platform use `hostedRequest`.
- **New pages of an organization read with `useOrganizationQuery` and save with `useSave`** (`app/queries.ts`, over Pinia Colada). What was read is kept in memory, shared between pages and changed by a save, so going back costs no request. A key begins with what it holds, and a save puts its answer in the cache (`setQueryData`) or invalidates the key. Older pages move to it one area at a time; until then they use the two helpers below.
- `useRequestTask` runs one request at a time and holds its message. `useDraft` holds an editor's draft, and `useEditedPart` with `DraftForm` a part of a shared record: saving it over what was read, and saying when a colleague was first. `usePagedList` and `readWhole` read pages, and `PagedRows` shows a paged list in each of its states. Do not write another.
- Requests cost money. Keep interface state in the browser, combine reads, and never poll.
- A page declares whom it is for (`meta.for`) and the permissions that open it (`meta.needs`), and its area lists it in `app/areas.ts`. `AccessGate` enforces it; pages do not check again. What a person may do with a record, the record says (`can`).
- What differs by kind (an attempt's source, a mistake's, an action on a member) is a table keyed by the kind, which the type check keeps complete, never a chain of conditions.
- A name from the content among the interface's words goes in `ContentName`, so both read right when their directions differ.
- Private learner data stays in memory. Local storage holds only language, theme and accent.

## Lessons and boards

- A kind of board object has one view (`learning/objects/`), used by lessons, boards, the tutor's drawings and the storyboard. A file format is an entry in a registry, never a branch.
- What an object draws after it mounts (a plot, an animation) sets `data-drawing` until it is done, so a picture of the page waits for it (`lesson/drawn.ts`).
- Render Markdown only through `ui/MarkdownText.vue`.

## Checking

Type check, `lint`, the tests and the browser journeys (`pnpm e2e`), then look at the page itself in `pnpm dev:local`, as the preview learner and as the owner.
