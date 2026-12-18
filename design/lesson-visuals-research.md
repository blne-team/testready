# Animation, simulation and equipment in lessons

Research note, 17 December 2026. Library choices for the [board component design](board-components.md).

**A photograph and a schematic can share one model of the equipment.** For example, ask a learner to locate an auxiliary contact on a photograph of a contactor. Highlight its symbol on the schematic. Ask what will happen when they release Start, then let them try it with a working contact and again with a simulated fault. Replaying the animation can show the sequence. Changing the fault lets the learner test an explanation.

## Equipment example

Use an authorized photograph of a specific device. Have the author identify its model, cite the corresponding diagram and match each visible part to its symbol by ID. Give each part a named keyboard control and a text description in the lesson language. Scale the photo and its markers together in an [SVG viewBox](https://www.w3.org/TR/SVG2/coords.html#ViewBoxAttribute). Keep images and citations under the [lecture's access rules](authorization.md#learning-and-practice-access).

The [player](../frontend/src/features/learning/lesson/useLessonPlayback.ts) already navigates by step, waits at questions and plays narration or allows reading time. [Lesson replay](../packages/shared/src/lesson.ts) rebuilds the board from the applied steps. Extend the player to expose progress within the active step for motion. On a jump, reconstruct the destination directly. For reduced motion, show the settled state and describe the change.

For exploration, pause the demonstration. Start with the step's equipment state and apply each learner action through a tested TypeScript function. Both views read the result. Reset restores that starting state. Keep experiments local and use the [existing Worker-graded question](authorization.md#rules-by-api-surface) for a recorded prediction. Check that switching views preserves the fault, and that replay, captions alone and a phone layout all show the same outcome.

## Browser options

| Option | When it earns a place | Limits and practical use |
| --- | --- | --- |
| Vue ([MIT](https://github.com/vuejs/core/blob/main/LICENSE)), SVG and Web Animations | Start here for labels, moving parts and tracing a path. [BoardShape](../frontend/src/features/learning/objects/BoardShape.vue) already draws SVG in Vue. | Bind validated values to fixed elements, avoiding [raw HTML](https://vuejs.org/guide/essentials/template-syntax.html#raw-html). Set a paused animation's [currentTime](https://www.w3.org/TR/web-animations-1/) from step progress. No new package is needed. |
| Anime.js ([MIT](https://github.com/juliangarnier/anime/blob/master/LICENSE.md)) | Add when several [SVG paths and moving parts](https://animejs.com/documentation/svg/) need overlapping cues that are hard to coordinate by hand. | Turn [autoplay](https://animejs.com/documentation/timeline/timeline-playback-settings/autoplay/) off. Call [`timeline.seek(time, true)`](https://animejs.com/documentation/timeline/timeline-methods/seek/) from playback. Children added with `sync()` can still fire callbacks, so keep simulation changes outside animation callbacks. |
| XState ([MIT](https://github.com/statelyai/xstate/blob/main/LICENSE)) | Consider [Vue's useMachine integration](https://stately.ai/docs/xstate/v5/xstate-vue) when several [parallel states](https://stately.ai/docs/xstate/v5/parallel-states) and [guarded transitions](https://stately.ai/docs/xstate/v5/guards) govern which actions are possible. | A few switch and fault rules fit a plain function. Either approach needs an author to verify expected outcomes against the equipment documentation. |
| Matter.js ([MIT](https://github.com/liabru/matter-js/blob/master/LICENSE)) | Use for [2D rigid bodies](https://brm.io/matter-js/) when changing mass or contact affects the result, such as a lever moving a load. | Advance [Engine.update](https://brm.io/matter-js/docs/classes/Engine.html) by [fixed increments](https://brm.io/matter-js/docs/classes/Runner.html). To rewind, restore a known state and replay inputs. Skip it for electrical logic or prescribed motion. |
| Three.js ([MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE)) | Add when learners must [rotate](https://threejs.org/docs/pages/OrbitControls.html) an assembly to find a hidden part. Load an approved model with [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) and seek its animation with [AnimationMixer.setTime](https://threejs.org/docs/pages/AnimationMixer.html) in seconds. | Load on demand. Keep labelled photographs available when [WebGL 2](https://threejs.org/docs/pages/WebGLRenderer.html) is unavailable. Check model rights and part accuracy separately. Try front and rear photos first. |

## Educational reference and licensing

[PhET's Circuit Construction Kit, figure 4](https://phet.colorado.edu/publications/MPTL_2010_PhET_final.pdf#page=6) shows lifelike and schematic views alongside measuring instruments. Borrow the teaching idea of changing the representation while keeping the experiment intact. Use original assets and code. [PhET's licensing page](https://phet.colorado.edu/en/licensing/) lists regular HTML simulations under CC BY-NC 4.0 and describes commercial partnerships.

The [production licence check](../scripts/third-party-licenses.mjs) accepts MIT and excludes GPL, AGPL and LGPL. This rules out bundling [CircuitJS1](https://github.com/sharpie7/circuitjs1#license), which uses GPL version 2 or later. The check covers the production dependency tree. Run `pnpm licenses:report` after adding a package and review the resulting report. This comparison checked upstream licences only.
