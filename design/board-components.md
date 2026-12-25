# Teaching components on the board

**Implementation and direction · 18 December 2026**

This extends [Learning §5](learning.md#5-the-board). The current engine supports timed figures, sliders, switches and finite state scenarios in the same lesson pages that authors preview, learners play and tutors teach. See the [authoring guide](../GUIDE.md#animate-a-figure-or-let-the-learner-operate-it) and the [importable circuit lesson](../packages/shared/tests/fixtures/holding-circuit.lesson.json).

## Current implementation

1. [Object capabilities](../packages/shared/src/board-object.ts) determine placement, resizing, motion capabilities and tutor eligibility. The [shared validator](../packages/shared/src/board-object-schema.ts) checks operations and references in page scope. For each step, resolve all additions and removals before bindings and cues. An active binding requires a compatible, visible target. Only one source owns a property. Controls and scenarios cannot target one another.
2. [Lesson motion](../packages/shared/src/lesson-motion.ts) defines tracks and inputs. [Lesson scene](../packages/shared/src/lesson-scene.ts) compiles validated cues into keyframes per object or named part. At each reachable step it resolves visibility, active sources and bindings once. Only an active track reads the clock. Seeking uses the same keyframes as playing. Erasing an object clears the history of its parts. Timed tracks can move, turn, scale and fade a figure or highlight a stroke. A control produces a normalized value. A scenario has named states, each with a description and permitted actions. The first state is initial. A state cue and a learner action both require an allowed transition. No course script executes.
3. [Playback](../frontend/src/features/learning/lesson/useLessonPlayback.ts) owns each experiment. The [step clock](../frontend/src/features/learning/lesson/useStepClock.ts) follows the media element or integrates silent reading time at the current rate. Each clip gets an equal fraction of the step. Within a clip the fraction follows actual playback. Interrupting speech saves the clip and offset. Seek reconstructs a settled pose. Reduced motion shows the final pose while the narration continues.
4. [LessonPageView](../frontend/src/features/learning/lesson/LessonPageView.vue) places visible objects. Each view reads its presentation from the scene. [BoardControl](../frontend/src/features/learning/objects/BoardControl.vue) handles input. A manual change pauses playback and overrides that source locally. Reset releases that override. Play, replay and navigation clear experiments. The phone and board use one session. Independent taught pages and transcript replays have their own sessions.
5. A view samples its own properties inside a stable box. SVG paths are projected into local drawing units by `svgpath`, so trace length follows the rendered geometry. A photograph can be a normal image object controlled by the same source as its schematic. Access still goes through the lecture file routes. The editor's JSON download preserves these definitions. Playback of that file requires importing it into TestReady.
6. [BoardIllustration](../frontend/src/features/learning/objects/BoardIllustration.ts) mounts an authored vector drawing. The Worker and browser use [one drawing grammar](../packages/shared/src/illustration.ts) parsed with `saxes`: shapes, groups, text and `use`, with the definitions they reach by local reference (gradients, patterns, clip paths, masks, filters, markers, symbols), each reference checked against the kind of definition it names; only drawn elements outside the definitions are parts. Vue emits individual SVG nodes and text. IDs and gradient references are scoped per mount. A part is a local shape, text or group ID, never a selector. A moving part samples its own pose inside a wrapper that preserves the authored transform. A trace overlays a second stroke. The same control can drive a schematic, a part of the drawing and a photographic detail through separate bindings.

7. An image on a lesson page names `parts` in its own coordinates. [ImageParts](../frontend/src/features/learning/objects/ImageParts.ts) draws them in an SVG whose view box is the image's natural size, fitted as the image is, so a part stays on its feature through letterboxing. One rule reads every object's parts in the shared validator: every part (a tagged formula term, an illustration element, an image part) takes marks, and illustration elements and image parts take motion by their role. A marked illustration part draws copies of its shapes in the accent, a glow under it or an outline over it, which move with the part. A part shows while a step marks it or a cue or control presents it. The photograph stays an ordinary image object, so the Worker's lecture file lookup still finds it.
8. The lecture editor adds pages from a file through [one builder](../frontend/src/features/learning/authoring/figurePages.ts): a PDF deck's pages, drawn with pdf.js and stored as lecture images with the slide's text layer as alt text; a picture, stored as an image; a Lottie animation, stored as one; and an SVG figure, which [SVGO normalizes](../frontend/src/ui/svgFigure.ts) into the illustration vocabulary (styles as attributes, editors' data removed, ids kept as parts) so it stays vector with named parts. An SVG that still needs an embedded picture, an external resource or CSS a style attribute cannot hold is stored as a picture, and the author is told. Authors and agents then narrate the pages, mark their parts and add questions in the lesson file.
9. Motion is a set of track families per component and part (`transform`, `trace`, `value`, `state`, and a [model's](lesson-3d.md) `view`), so a stroke takes transforms and a trace, a control a value, and an [animation](../frontend/src/features/learning/objects/BoardAnimation.vue) transforms and a value, its playhead. A cue sets a value with the narration and a control or scenario binding sets it from the learner's input; a binding never targets another control or scenario. A lecture's files are one store ([lecture_media](../workers/src/learning/lecture-media.ts)), each for the kind of object its media type names ([lessonMedia](../packages/shared/src/lesson-media.ts)): raster images and Lottie animations. The Worker checks a file's type and first bytes; the browser checks an animation whole ([readAnimation](../packages/shared/src/lottie.ts): embedded images only, no font files) before storing it and again before the player gets it, as the Free plan's CPU budget leaves the Worker no room to parse it.

## Further design goals

The following sections describe the extension points for richer domain models, visual editing, new media and portable playback. These are design targets unless identified above as implemented.

## What an author can build

An author puts a vector, a graph and a numerical readout on the board. They drag the arrow, watch the point move and record that action against a sentence. They pause the lesson and let the learner drag the same arrow. A learner can ask about the selected point, rewind the explanation and keep a note where they put it.

The same construction works for a machine. An author connects a diagram to a cutaway and a photograph. A learner can select a terminal in either view and operate a control. One model determines what all three views show. Changing the photo, translating a label or switching to a phone leaves the model intact.

**A component is an implementation of a board object kind.** A course contains instances and their connections. TestReady ships the implementations. The board owns space, input routing and selection. The lesson owns the teaching sequence. Each interactive component owns the meaning of its actions. These responsibilities apply equally to a plot, a simulation and a document viewer.

```mermaid
flowchart LR
  A[Author or agent] --> D[Validated board objects]
  D --> S[Board session]
  P[Playback position] --> S
  U[Learner input] --> S
  S -->|Typed action| M[Model]
  M -->|Observable values| B[Bindings]
  B --> V[Component views]
  S -->|Layout and motion| V
  V --> H[Preview, learner or export]
```

For a static object the route goes straight from the session to its view. A paused session can produce a complete frame without waiting for a user gesture or an animation callback.

## Where the interfaces belong

| Module | Interface and responsibility |
| --- | --- |
| [Shared object vocabulary](../packages/shared/src/board-object.ts) | `boardComponents[kind]` declares family, placements, permission to appear on a tutor-taught page, board layer, resize rule and permission for the tutor's drawing tool to create it. The supported kinds and TypeScript placement types follow from this table. |
| [Shared validation](../packages/shared/src/board-object-schema.ts) | `boardObject(placement)` validates the typed content. The container checks references, order, layout and budgets. A question still has a separate learner projection. |
| [Board](../frontend/src/features/learning/LearningBoard.vue) and [stage](../frontend/src/features/learning/board/BoardStage.vue) | Own the camera, layout, focus, input routing, measuring, selection, undo and the learner layer. The board works in world coordinates. A page owns its regions. A component sees its local box. |
| [Object views](../frontend/src/features/learning/objects/BoardObjectView.vue) and [viewers](../frontend/src/features/learning/board/BoardViewerLayer.vue) | Render through Vue. Keep selectable text and controls in HTML, diagrams in SVG and selection handles in Konva. Canvas, video and WebGL can occupy individual boxes. |
| [Lesson playback](../frontend/src/features/learning/lesson/useLessonPlayback.ts) | Own position, reachability, playback rate, interruptions and the single [speech claim](../frontend/src/ui/speechOutput.ts). Supply time to visible views. |
| Application Worker | Own access, stored files, projections, publication, evidence and grading. Capability declarations describe supported operations. They never grant an account access. |

The capability table replaces separate hand-maintained lists of families, placements and tutor tools. It is small enough for the shell to import. Keep Zod, mathjs, Vue, rendering libraries and equipment models out of that table. Use the same kind discriminant for the schema, view and model, with compile-time coverage checks in their own modules. Import expensive views on demand. Courses cannot supply a module URL or executable code.

### What a new kind provides

1. Declare its capabilities and strict content schema. Include accessible words, supported languages, citations, bounds and any stored asset references. Use an existing kind when only the content changes.
2. Provide a Vue view for the learner projection. Its inputs are the object, local box, current presentation, resolved assets and available actions. It can emit a typed action or select a named part. It has no session credentials, router, grade writer or board store in its interface.
3. For an editable kind, provide an inspector that proposes a validated change to the same document. For an interactive kind, provide the model below. A line needs neither a simulation nor a timer.
4. Exercise placement, learner projection, screen reader text, rendering, cleanup and any enabled editor, tutor or export paths. A new kind must opt into each tutor tool. The authoring agent uses the author's schema and grants.

Ordinary objects go through `BoardObjectView`. [BoardViewerHost](../frontend/src/features/learning/board/BoardViewerHost.vue) places documents and taught pages, routes focus and reports visibility. The document view owns paging. The taught page keeps its session mounted when its rendering surface leaves the viewport. The stage must never dispatch on the subject, equipment type or course ID.

## State and composition

Keep four kinds of state separate.

| State | Owner | Lifetime |
| --- | --- | --- |
| Content, initial parameters, part IDs, connections, scripted actions and cues | Author or board owner | Saved through the existing revision-guarded page or board writes |
| Demonstration at a given position | Lesson playback | Derived from the document, reproducible after seek |
| Learner experiment, selected part, local viewpoint and held controls | Active board or playback session | Private in memory. Reset and return are explicit. Saving a result creates a separate learner item. |
| Question answers, progress and kept tutor proposals | Worker | Existing attempt, progress and proposal records |

A pure model can serve several views. An illustrative TypeScript interface follows. Each kind supplies the concrete types. A controlled physics model can advance from the last event to the requested simulation time inside these operations.

```ts
interface Model<Config, State, Action, Output> {
  initial(config: Config): State
  apply(state: State, action: Action, atMs: number): State
  observe(state: State, atMs: number): Output
}
```

Both a recorded action and a learner action call `apply`. A view samples `observe`. Action schemas constrain payloads and units. Models use explicit time and, when required, an authored seed. Animation callbacks, rendering speed and the browser clock have no authority over outcomes. Keep simulation time explicit when a lesson slows an event down to explain it. For numerical integration use fixed increments and repeatable checkpoints. Record the model assumptions and accuracy expected for that subject.

### Integrating a rendering library

Use a Vue adapter for a library that draws into its own element. Vue owns mounting and disposal. The adapter translates local coordinates, typed values and presentation time into library calls. Use a separate adapter only when the library needs that lifecycle. A label remains ordinary markup.

| Shared operation | SVG diagram | 3D assembly | Plot |
| --- | --- | --- | --- |
| Resolve a selected part | Path or group ID | Reviewed node ID | Series and point ID |
| Show the requested position | Set transform or trace fraction | Set the pose or seek a clip | Set the point and visible range |
| Report a gesture | Send a named control action | Select a part or change the viewpoint | Send the dragged point in axis units |
| Show a static equivalent | Settled drawing and explanation | Corresponding labelled view | Values and axis labels |

The adapter never interprets the lesson sequence. A recording can be paused, exported at a requested frame or played at a new speed using the same operation. The [library review](lesson-visuals-research.md) describes candidate implementations.

### Connecting objects

Use stable object and part IDs. A part is a name in a component's local coordinate system, such as a hinge, path, terminal, graph point or mesh node. It is selectable without becoming an independent board item. The board measures the enclosing object once. A view can project a part's bounds for focus and highlighting.

A receiving object can bind one of its declared inputs to a typed output of a source. For example, these are fragments of three objects on the same page, with placement and labels omitted.

```json
[
  { "id": "velocity", "kind": "vector", "angleDeg": 30, "length": 5 },
  { "id": "tip", "kind": "plot", "bindings": {
    "point": { "object": "velocity", "output": "endpoint" }
  } },
  { "id": "xValue", "kind": "readout", "bindings": {
    "value": { "object": "velocity", "output": "horizontal" }
  } }
]
```

- A model owns its state. Views consume its outputs and can direct named actions back to the owner. A connected readout never publishes a second copy of the same fact. Bindings carry values, never code, DOM selectors or arbitrary property paths.
- Connect within one page or within one learner board. Each taught page is its own scope. Keep the learner layer independent of published content. A note may refer to a lesson part without gaining permission to change it.
- Check output and input types, units, ownership and target existence. Permit one writer per input. Reject cycles between objects. Put physical feedback, such as a holding circuit, inside one model.
- A page is saved whole. Check that each required source exists whenever its consumer is shown. When duplicating a selection remap its internal IDs together. Prompt for an explicit replacement or disconnection of external references.
- A board is saved as changed items and can have evidence-filtered rows. Resolve links only among readable objects. While a required source is unavailable, disable the linked view and offer reconnection. Never reveal whether an inaccessible item exists or silently display a stale value. Recheck references when using a connection for a tutor reply or saved result.
- An object's own output, the choice of view and an author's emphasis are independent. With a circuit model, a trace can direct attention to a wire. It cannot energize a coil. With a vector, dragging the tip changes its coordinates. Highlighting the tip leaves the coordinates alone.

## Time and interaction

Use [lessonBoardAt](../packages/shared/src/lesson.ts) for page membership, additions, erasures and emphasis. Extend each step with optional cues targeting an object and, where needed, a part. Define two operations. **Actions** change model state at a point. **Tracks** interpolate visual properties over an interval. Move, rotate, fade, scale and trace are common tracks. A part declares which properties it supports. Reject simultaneous writers for the same property.

For any requested position, first clamp to the [reachable step](../frontend/src/features/learning/lesson/useLessonPlayback.ts). Apply that step's existing board operations, then sample its cues. Use document order for actions at the same instant. At a boundary apply actions through that instant exactly once. Earlier tracks hold their final value unless explicitly transient. A jump reconstructs the result from the initial state or a checkpoint for this revision. A cache may improve performance without changing the result.

A cue or an operation can name a phrase of the narration, whose time in the current clip decides when it happens ([Timing a lesson](lesson-timing.md)). Freeze on buffering, pause or loss of speech ownership. Capture position before releasing speech. Resume there, and reserve starting over for replay. Detailed [timing and capture rules](lesson-visuals.md#how-playback-works) apply across subjects.

| Interaction | Routing rule |
| --- | --- |
| Select, move, resize, draw or erase | The board owns the gesture. When editing a component, the selection frame still identifies its outer box. |
| Operate a switch, drag a vector or orbit a model | Enter the component through its control or keyboard focus. Capture only the active gesture. Escape returns focus to the board. Cancel held actions on lost capture, blur, tool change or disposal. |
| Explore during a demonstration | Pause and copy the reachable state. Reset restores the copy. Return restores the exact demonstration position. Playing an experiment never solves a question. |
| Change layout or representation | Keep the active session. A hidden measurement view is inert. A separate transcript replay has its own playhead, as [taught pages do today](../frontend/src/features/learning/board/useTaughtPlayback.ts). Only one player owns speech. |
| Leave the viewport | Release expensive render resources. Restore the current pose from the session when visible again. Release object URLs, listeners and GPU allocations on disposal. |

Keep reading order, captions, keyboard controls, text observations and reduced motion available. Use the content language for the explanation and the interface language for application controls. A photo marker follows the fitted image including letterboxing. A moving part stays within its enclosing figure. A whole-object move that changes layout is a document edit.

## Authoring and reuse

The editor, MCP, imports and the tutor create typed data. They have different authority over it.

- **Authors** insert objects, connect compatible outputs, name parts and record actions while scrubbing the narration. Timeline edits, object edits and rewiring share undo and validation. Preview uses a disposable playback session. A read-only reviewer can operate the preview without changing a draft.
- **Templates** package ordinary objects, connections, assets and actions. Insert by value with fresh IDs. Template edits cannot change a published lesson. A different photograph or language rarely needs a new kind.
- **MCP** exposes the allowed kinds, action schemas and diagnostics by page, object, part and cue. Use the existing revision-guarded lesson write. Keep publication under the site's existing grants.
- **Tutor** uses explicit creation capabilities, the existing proposal and Keep flow, and the current conversation's evidence. The browser can send selected IDs, position and bounded learner inputs. The Worker derives descriptions from accessible content and reconstructs observations when possible. Identify any unreproducible observation as learner-reported. Withhold inaccessible steps, answer keys and protected feedback. Never infer completion from client state.
- **Assessment** uses the existing item and attempt system. When an action itself must be graded, define a response schema, replay or evaluate on the Worker, and return the permitted feedback. An ungraded exploration needs no request per action or frame.

## Assets and delivery

Keep educational sources as materials with revisioned section citations. Store display assets such as photographs, recordings, meshes and texture maps through the [stored file protocol](../workers/src/platform/stored-objects.ts). The author identifies provenance, rights, equipment model and review status. See [equipment and material rendering](lesson-equipment-assets.md) for practical constraints on 2D and 3D views.

An asset-bearing kind must declare every reference, including fallback images. The [lecture file lookup](../workers/src/learning/lecture-media.ts) finds top-level objects that name `media`, each of the kind its file is for. A nested asset string would escape that lookup. Define a typed list of direct asset references per owning object for new media. Use the same references for serving, draft and publication retention, board evidence, quota accounting, export and [cleanup](../workers/src/learning/stored-file-uses.ts). Validate claims and scope before committing the save. Keep existing account overrides, group precedence and site limits. Use shared limits for decoded resources as well as upload bytes.

| Context | Inputs to the same renderer |
| --- | --- |
| Author preview | Draft projection, authorized draft media and local answer checking with no recorded attempt |
| Hosted learner | Published projection, authorized media and Worker grading. Respect collection previews, private ownership and current revisions. |
| Personal board and tutor history | Readable items and evidence only. The retained transcript and an edited copy can be played independently. |
| Editable transfer | Document plus referenced files and hashes. Validate, claim and remap references at the destination. This is distinct from an account data export. |
| Portable playback | Bundle the same Vue views, models and player with approved assets and an explicit local resolver. Exclude restricted files and keys. A protected check requires the hosted assessment. |
| PDF and video | Capture settled poses or sample at fixed times with scripted inputs. Keep labels and captions. Only interactive formats can accept learner actions. |

These contexts supply content, asset resolution and answer handling. They share the interpretation of actions, timing and layout. An unsupported view offers its accessible fallback. An unavailable graded interaction must never be treated as passed.

## Delivery and verification

Organize the work by shared interfaces. A course is a consumer at every stage.

1. **Object contract.** Consolidate existing kinds and eligibility. Verify the schemas, tutor tools, board, transcript and resizing against every kind. The capability table and placement checks are in use.
2. **Host and session.** Documents and taught pages share the viewer host. Exercise simultaneous viewers, phone reflow, interrupted playback, selection and undo before adding new controls.
3. **Composition and time.** Extend the existing controls, scenarios, bindings and clock with visual editing of named parts. Compare vector projections, an equipment model and an animated drawing with no model. Require play, seek, replay and capture to agree at the same position.
4. **Media and distribution.** Verify real photographs, cutaways, audio, 3D and static fallbacks through the complete storage and delivery paths. Compare author, learner and export observations from the same fixture. Inspect portable bundles for missing assets, network dependencies and protected content.
5. **Release across roles and devices.** Exercise a full learner, a preview-only learner, overlapping groups, a private owner, an editor, a read-only reviewer and a connected agent. Include revoked access, changed revisions, a phone, keyboard-only interaction, reduced motion and a device without WebGL. Measure frame time, retained memory and requests on representative lessons before setting limits.

A useful acceptance test is to add a subject-specific model and a new rendering library without editing the camera, lesson navigation, question gates, transcript, save protocol or course loader. A new kind of stored asset or assessed response legitimately adds work to its owning module.
