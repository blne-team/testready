# Showing real equipment in a lesson

Research note, 17 December 2026. These are proposed authoring and playback choices for the [starter lesson](lesson-visuals.md#how-the-starter-lesson-uses-the-board).

## What the learner needs to see

| Task | Author prepares | Player shows |
| --- | --- | --- |
| Find a part on a real contactor | A front photograph and a close-up of the same unit. Record its model, diagram revision, image rights and instructor review. | Highlight the chosen part on both the photo and the schematic. Give the learner a keyboard-accessible list of parts in the lesson language. |
| See what moves inside | Two cutaway renders from one fixed camera, with the housing and stationary parts aligned. Mark them as illustrations. | Switch between the renders from the same experiment state that drives the schematic. Keep the selected part when the view changes. |
| Identify a part from an unfamiliar angle | An inspected 3D assembly with separately selectable parts, plus labelled fixed views. | Offer rotation on demand. Keep the fixed views usable while loading and on devices without [WebGL 2](https://threejs.org/docs/pages/WebGLRenderer.html). |

**The first two tasks can use lecture images today.** The [image upload](../frontend/src/ui/documents/image.ts) rasterizes SVG files, while **Add pages from a file** keeps an SVG figure as a drawing in the [illustration vocabulary](../frontend/src/ui/svgFigure.ts). For the proposed interactive overlay, save each photo or render as a regular [lecture image](../workers/src/learning/lectures/lecture-media.ts). Put its image and Vue-drawn markers inside one [SVG viewBox](https://www.w3.org/TR/SVG2/coords.html#ViewBoxAttribute) sized to the finished crop. Map a stable part ID to a separate outline per view. Recheck outlines when a crop changes. Keep text outside the artwork for translation.

For original renders, [Poly Haven's Metal Plate](https://polyhaven.com/a/metal_plate) illustrates the available surface maps. [Poly Haven](https://polyhaven.com/license) and [ambientCG](https://docs.ambientcg.com/license/) offer CC0 assets. Download the asset files for offline authoring. Record the source and terms separately for every photograph, drawing and model, including permission for any downloadable edition. Verify the parts and markings against the actual device.

## If rotation earns its place

Lessons now show [3D models made of simple shapes](lesson-3d.md). These are the rules for files from a 3D program, its last step.

1. **Prepare the assembly offline.** Give each selectable node a unique identifier and put each moving part's origin at its pivot. Start with [glTF metallic and roughness factors](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#materials) with [metalness](https://threejs.org/docs/pages/MeshStandardMaterial.html) of 1 for bare metal and 0 for plastic. Generate reflections with [RoomEnvironment](https://threejs.org/docs/pages/RoomEnvironment.html) to avoid a separate lighting file. Run [`gltf-transform inspect`](https://gltf-transform.dev/cli) to review geometry, textures and draw calls, then the [Khronos validator](https://github.com/KhronosGroup/glTF-Validator). Check part bindings and movement on the final file after optimization.
2. **Require a self-contained file.** [GLB permits external resources](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#glb-file-format-specification). Before loading, have the application Worker enforce a small subset of glTF 2.0 with one embedded binary buffer, no URIs, no extensions and initially no images. Bound bytes, nodes, geometry, animation samples and decoded memory in shared limits informed by phone measurements. Give models their own file type under the [private storage protocol](../workers/src/platform/storage/stored-objects.ts) and the same [access, quota and publication rules](authorization.md#rules-by-api-surface) as lecture images.
3. **Check the loaded materials.** A successful load can still leave an important texture missing. If part identification depends on markings, show the labelled photograph whenever they are absent.

### What loaded under the site's security policy

A local HTTP test in headless Chrome 159 used [`GLTFLoader.parseAsync`](https://threejs.org/docs/pages/GLTFLoader.html) from Three.js 0.187.0 on a generated single-triangle GLB. It checked parsed materials only. WebGL rendering and device performance remain untested.

| Test file | With [TestReady's CSP](../frontend/public/_headers) | Without CSP |
| --- | --- | --- |
| Material factors only | Metalness 0.8 and roughness 0.4 preserved | Loaded |
| Embedded 2 × 2 PNG | `connect-src` blocked the blob URL. Parsing resolved with `material.map === null` | Texture loaded |
| Same-origin PNG by URL | Texture loaded | Texture loaded |

[GLTFLoader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js) creates blob URLs for embedded images. [ImageBitmapLoader](https://github.com/mrdoob/three.js/blob/r187/src/loaders/ImageBitmapLoader.js) uses [fetch under `connect-src`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src). A separate same-policy test reproduced the block with `fetch(URL.createObjectURL(new Blob(["ok"])))`.

If textures become essential, use a trusted preparation step to extract and bound the images. Have the Worker validate a manifest mapping texture IDs to files claimed by that lecture. Let [Three.js resolve](https://threejs.org/docs/pages/LoadingManager.html) only those IDs to authorized same-origin routes. Reject arbitrary URLs and missing entries. This would extend the initial texture-free format and needs separate access and cleanup tests.

[Three.js](https://github.com/mrdoob/three.js/blob/dev/LICENSE) and the [glTF Transform CLI](https://github.com/donmccurdy/glTF-Transform/blob/main/packages/cli/package.json) use MIT. [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator/blob/main/LICENSE) uses Apache-2.0. Both licences are [allowed](../scripts/third-party-licenses.mjs). Keep preparation tools offline and run `pnpm licenses:report` for any new production dependencies. This review checked upstream licences only.

## Keep every view on the same cue

The [player](../frontend/src/lesson/player/useLessonPlayback.ts) plays [ordered clips per step](../workers/src/learning/lectures/narration-clips.ts). Extend its [speech claim](../frontend/src/ui/audio/speechOutput.ts) to expose the active clip's [current time](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime) and [duration](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/duration). For a cue halfway through clip two, wait for that clip's finite, positive duration, then trigger at half its media time. Derive the pose from the current position on every seek. Drive the SVG and [Three.js mixer](https://threejs.org/docs/pages/AnimationMixer.html) from the same fraction. Set mixer time to that fraction times the animation length in seconds. Keep its time scale at 1 so the audio rate applies only once. Check replay at different speeds, interruption by the tutor and [silent reading](lesson-visuals.md#how-playback-works) against the same final pose.
