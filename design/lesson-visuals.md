# Native animation and experiments in TestReady lessons

Worked example for the [board component design](board-components.md). [Import the circuit lesson](../packages/shared/tests/fixtures/holding-circuit.lesson.json) to run the state transitions in TestReady. The file uses native page objects. The later sections describe possible additions for real equipment and export.

**Keep the lesson as the source of truth for what the teacher demonstrates. Let a model determine what happens when the learner changes an input.** A schematic, a photograph with highlights and an illustration can show the same result. An author should be able to change the language, move a symbol or replace a photograph without editing the rules of the experiment.

## How the starter lesson uses the board

Open the 309A starter lecture with the conveyor stopping when the operator releases START. Ask the learner which part of the circuit they would look at. Show the same sequence in the working model, then let them reproduce the symptom by changing one condition.

| Moment | On the schematic | Beside the schematic | Learner action |
| --- | --- | --- | --- |
| Observe | Keep the cause hidden | Show a short illustration of the reported symptom | Predict what changes at release |
| Watch the working example | Rotate the START contact, trace the pickup path, then indicate the auxiliary contact | Highlight the corresponding parts of the contactor and start the illustrated conveyor | Pause, step back or replay |
| Release START | Open the upper gap and trace the remaining path | Keep the drive indicator on and the belt moving | Answer the existing question about the holding path |
| Try it | Show the contact positions and active path computed for each input | Show the same drive state on the illustration and in words | Hold and release START, press STOP, repeat with the auxiliary fault, then reset |
| Explain | Return to the exact worked example | Compare the two outcomes at release | Answer a fresh prediction through a lesson question stop |

This is the candidate's simplified teaching model. Label its assumptions and have an instructor verify the example and the pictured equipment before publication. A symptom can have several causes. The fault switch demonstrates one.

On desktop show both views together. On a phone use the existing reading column, with the controls immediately below the active figure. Allow switching between schematic and equipment without resetting the experiment. Keep the observation in text, for example “START released. The auxiliary contact is closed. The drive stays on.” Give momentary controls keyboard, touch and explicit press/release alternatives. Release held inputs on cancellation, lost focus or exit.

## What we can reuse

The local candidate in `.kb/309a-board-candidate` has 17 lessons. Its `verify.mjs` passed against the shared schema, layout checks, draft and publication copies in the local pack, references and recording hashes. It counted 155 pages, 630 steps and 115 question stops. A separate native edition in the local workspace uses 41 inline illustrations and 435 timed cues. Chrome exercised all 630 steps and 115 question stops in the author preview. A phone learner and a desktop author exercised the starter's fault, release and recovery sequence. This checks navigation and rendering. Teaching accuracy and timing against every recording still need review.

In that edition the starter scenario offers separate press and release actions. Its bindings move contact blades, the parcel and rollers, change the drive indicator and show the fault. The learner and the demonstration share one state description. The course supplies the artwork and bindings as data. The application contains no course IDs, coordinate matching or course JavaScript. The original recordings remain separate from the lesson documents.

The five steps on `starter.json` page `trace0` make 68 additions and 40 erasures, including captions. The standalone `animation.js` recognizes a contact by its path text, infers state from labels such as “ON” and chooses illustrations by course key. `bench.js` opens the experiment at a particular page and beat, then searches for matching coordinates in a different page. Use these files as examples of intended behaviour. Keep course scripts out of the application.

| TestReady component | Role |
| --- | --- |
| [Lesson schema](../packages/shared/src/board-object-schema.ts) and [replay](../packages/shared/src/lesson.ts) | Keep page objects, steps, visibility, emphasis and question stops. Step cues address objects. A cue or control binding may also name an SVG part in an illustration. |
| [Author preview](../frontend/src/features/learning/lesson/LessonPreview.vue) and [playback](../frontend/src/features/learning/lesson/useLessonPlayback.ts) | Both views use the same playback module and step clock. |
| [Page view](../frontend/src/features/learning/lesson/LessonPageView.vue), [object view](../frontend/src/features/learning/objects/BoardObjectView.vue) and [SVG drawings](../frontend/src/features/learning/objects/BoardShape.vue) | Apply motion inside a figure. Keep HTML text, KaTeX, existing plots and the Konva selection layer. Keep the outer box stable for annotations, selection and [tutor measurements](../frontend/src/features/learning/lesson/LessonFrames.vue). |
| [Lecture files](../workers/src/learning/lecture-media.ts) | Keep photos as ordinary image objects. The Worker already finds these for access, retention and cleanup. Bind their markers to a model output. |

## What authors write

In the [complete file](../packages/shared/tests/fixtures/holding-circuit.lesson.json), the scenario named `starter` owns the state. Two of its states are shown below. Each action offers a destination that both the lesson and the learner can reach.

```json
[
  { "id": "pressed", "text": "Coil on. Both contacts are closed.", "actions": [{ "text": "Release START", "to": "running" }] },
  { "id": "testing", "text": "Only START supplies the coil. The auxiliary contact is still open.", "actions": [{ "text": "Release START", "to": "fault" }] }
]
```

These two bindings turn the auxiliary contact and highlight the holding path. The same state can drive opacity on a stored image, for example to reveal an equipment detail.

```json
[
  { "object": "aux", "track": "rotate", "pivot": [0,50], "from": -27, "to": 0, "when": ["pressed","running"] },
  { "object": "hold", "track": "trace", "from": 0, "to": 1, "when": ["running"] }
]
```

The second step demonstrates the normal sequence. The following step returns to idle so the learner can add a fault.

```json
{
  "id": "demonstrate",
  "say": "Press START. The auxiliary contact closes. Release START and follow the lower path. The coil stays on.",
  "ops": [],
  "cues": [
    { "object": "starter", "track": "state", "at": 0.08, "to": "pressed" },
    { "object": "starter", "track": "state", "at": 0.43, "to": "running" }
  ]
}
```

This is an authored finite state illustration. It represents only the choices and outcomes in the file. A circuit solver or physics model would need its own assumptions, validation and tests. The [author guide](../GUIDE.md#animate-a-figure-or-let-the-learner-operate-it) covers the other supported tracks and controls.

## How playback works

The [clock](../frontend/src/features/learning/lesson/useStepClock.ts) samples the current clip through the [speech claim](../frontend/src/ui/speechOutput.ts). Each clip occupies the same share of a step. A stall holds the visual and the media element handles the playback rate. Silent steps use the existing reading pace. Step fractions cannot guarantee word alignment. Split the narration into steps for important teaching actions.

Pause saves the clip and offset. Replay starts the step over. Seeking shows the settled state and respects unanswered questions. Saved progress stays at step granularity. A local action pauses the clock, Reset restores the paused state and Play resumes the demonstration. No action or frame needs a Worker request. A future editor could expose within-step scrubbing and markers tied to a recording's hash.

## Real equipment and real materials

Begin with an original or licensed equipment photograph and a matching manufacturer drawing. Keep the device model, source, usage rights and review status with the authoring assets. Use the existing material citation to point to the relevant section. Use the lesson language for labels and descriptions, and the interface locale for controls.

Place markers in normalized **image** coordinates. Project through the fitted image rectangle, including any letterboxing. A learner selecting the auxiliary contact on a schematic should see the matching visible block or terminal marking in the photograph. For an internal mechanism, show a labelled cutaway or an illustration. Keep a clear distinction between a photographed feature and a simulated state.

Use 3D when the learner needs to turn an assembly, see behind a panel or inspect internal movement. A future model viewer can use [Three.js glTF loading](https://threejs.org/docs/pages/GLTFLoader.html) and [metallic and roughness materials](https://threejs.org/docs/pages/MeshStandardMaterial.html) for metal, insulation and housings. Require self-contained, inspected assets with limits on geometry, textures and decoded memory, plus a labelled 2D fallback. A model file would need its own stored-file validation, authorization and lifecycle. See the [equipment asset design](lesson-equipment-assets.md) for preparation and delivery.

## One renderer across delivery formats

The [editor's lesson download](../frontend/src/features/learning/authoring/LectureEditor.vue) serializes a draft to `.lesson.json`. Keep it as the editable source. For playable exports, isolate the existing Vue player from its hosted inputs. It needs a learner lesson, media resolution and a way to handle questions. A preview, a hosted lecture and a portable build can supply those differently while sharing every drawing and timing decision.

| Destination | What it receives |
| --- | --- |
| Author preview | Draft pages and draft assets. Exercise the same controls, clock and figure. Keep preview answers local. |
| Hosted lesson | Published learner projection, authorized assets and existing Worker-graded questions. Only recorded answers and existing progress rules count toward completion. |
| Course transfer | [The current exporter](../workers/scripts/export-learning.mjs) writes editable data, omits narration and refuses stored images. Extend the authorized transfer format with a manifest of referenced files, types and hashes. Import through the destination's file claims, remap image IDs and verify references before saving. Keep author transfers separate from learner delivery. |
| Portable review | Package a build of the same Vue lesson player with approved pages, illustrations and recordings, resolved locally. Include engine and lesson versions. For a learner copy, omit protected assessment content and provide a link to the hosted question. Never simulate a passing grade or bundle keys. |
| PDF or video | Render selected settled states or sample the same player at fixed times with scripted inputs. Explain the comparison in stills or captions. Only the browser version offers controls. |

The local 309A pack has 630 MP3s totaling 39,334,464 bytes. Keep these outside page JSON. Exact replay needs the approved recordings. For hosted reuse, support uploaded recordings as an explicit lecture asset with its own provenance and claims, or prepare speech on the destination and review the timing again. Never pass imported MP3s off as the destination provider's synthesized clips.

Keep [existing author and audience permissions](authorization.md#rules-by-api-surface), including collection previews, private learning ownership, quotas and separate publish rights. An author with read access alone can preview. Offline distribution needs an explicit decision about what can leave the site because downloaded files cannot be revoked. Begin with local review of approved material.

## How to decide whether it works

1. Compare the starter's working demonstration and fault exercise, including a photo or reviewed illustration. Verify the same control sequence in author preview, learner playback and a local replay build. Test ordinary release, failed auxiliary release, STOP while START is held, lost touch and reset. Compare model state, labels and visible frames.
2. Check that continuous play and direct seek agree, including at clip changes, after pause, at different rates, with captions alone and in reduced motion. Compare a narrow phone and desktop. Test restricted preview access, a full learner, a read-only author and a private learning owner. Inspect the learner export for answer keys, private assets and remote requests.
3. Compare the same interactions in other subjects. For example, let a learner change the angle of a vector and observe its projections and plotted point. Reuse the clock, controls, labels and export process. Keep the mathematics in its own model. Decide then whether a larger animation or simulation library earns its cost.

See the [library comparison and source links](lesson-visuals-research.md).
