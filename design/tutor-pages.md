# When should the tutor start a new page?

**Implementation and research · 14 December 2026**

This note explains the teaching pages in [Learning §7](learning.md#7-the-tutor) and the evidence behind the design.

**Start a replayable page for a new explanation that unfolds in steps. Keep a local correction next to the work it explains.** Keep both on the learner’s existing board. Let the tutor decide what to teach and let TestReady find space for it. A crowded screen is a layout problem. It should never force a one-line answer into a narrated lesson.

The [board conversation](board-conversation.md) keeps the learner’s place while the camera shows the thread. A short answer appears in its turn. A correction or page appears alongside its explanation. **Open board** shows the drawing in context. **Back to previous view** returns to that turn. A follow-up can refer to a paused step even after later turns have been added.

## Why placement belongs to the application

The original model supplied coordinates. In a direct tool test it could place two pages at (0, 80) inside a lecture frame. The first missed the heading at the top, so it reported no collisions. The second reported a collision and still appeared in the proposal.

[The model’s working copy](../workers/src/learning/board-items.ts#L94) includes selected items and nearby items within a context budget. An empty area can contain an omitted item or a later step of the lecture. [The browser](../packages/shared/src/board.ts) can find candidate positions using all loaded items. [The Worker](../workers/src/learning/board-proposals.ts) can verify them against current readable items in D1. The [page tool](../workers/src/tutor/board-tools.ts) takes only the content and optional macros.

## What other projects do

| Project | Mechanism in the source | What to take from it |
| --- | --- | --- |
| OpenMAIC | Its optional [project tutor instructions](https://github.com/THU-MAIC/OpenMAIC/blob/7bb9782af9cfac8481d967d2140d5b81f53b9cbf/lib/server/pbl-v3/whiteboard-config.ts#L3-L12) keep the old diagram during the introduction. [The first stroke can start a page](https://github.com/THU-MAIC/OpenMAIC/blob/7bb9782af9cfac8481d967d2140d5b81f53b9cbf/lib/chat/pi/tools/native-whiteboard.ts#L670-L715). [The board state](https://github.com/THU-MAIC/OpenMAIC/blob/7bb9782af9cfac8481d967d2140d5b81f53b9cbf/lib/whiteboard/runtime/fold.ts#L68-L89) then contains just that stroke. | Switch focus only when valid content exists. Preserve the earlier page as a separate board item in TestReady. |
| Chalk | Its [lesson and follow-up prompts](https://github.com/NEER4J/ai-whiteboard-tutor/blob/32a75b6dc79474d61ba07acffd2e9301d9210439/src/lib/prompts.ts#L129-L157) mark board boundaries explicitly. A visual follow-up starts a fresh board. The [follow-up input](https://github.com/NEER4J/ai-whiteboard-tutor/blob/32a75b6dc79474d61ba07acffd2e9301d9210439/src/lib/prompts.ts#L178-L195) includes the narration at the pause. | Capture the paused step by ID. A fixed number of pages would be excessive for a quick correction. |
| OpenBoard | [Adding a page](https://github.com/OpenBoard-org/OpenBoard/blob/cba6c69fe19e16ebc9595f5e8ec347b2a0503927/src/board/UBBoardController.cpp#L653-L680) saves the current scene and view position and normally inserts after it. [Navigation and duplication](https://openboard.ch/download/OpenBoard1.5_interface-EN.pdf#page=1) are explicit actions. | Preserve a return position. Learners should be able to resume what they were looking at. |
| tldraw | Its [agent context](https://tldraw.dev/starter-kits/agent) distinguishes selected shapes, viewport content and offscreen clusters. Its [slideshow example](https://tldraw.dev/examples/slideshow) focuses the camera on a frame in one canvas. | Use the existing frame and camera model. Keep full placement checks independent of the model’s limited view. |

These projects illustrate implementation choices. They do not establish learning outcomes.

## What the learning studies tested

[Rey and colleagues’ meta-analysis](https://maria-wirzberger.de/wp-content/uploads/2019/01/Rey2019_Article_AMeta-analysisOfTheSegmentingE.pdf#page=1) covered 56 investigations and 88 comparisons. Breaking multimedia into meaningful segments had small to medium benefits for retention and transfer, reduced cognitive load and increased study time. A segment in TestReady could be one step within a page. These results give no reason to start a page for every step.

**Pacing a sequence.** In [Mayer and Chandler’s second experiment](https://tecfa.unige.ch/tecfa/teaching/methodo/Mayer_Chandler01.pdf#page=6), 29 college students watched a narrated explanation of lightning twice. Students who advanced through 16 segments themselves produced more valid solutions to new problems than those who watched continuously (5.73 vs. 3.71 on average). Recall scores showed no significant difference. Both groups saw the lesson twice, so the experiment leaves the value of replay open.

**Replay and prior knowledge.** [Tabbers and de Koeijer](https://link.springer.com/article/10.1007/s11251-009-9119-4) found better transfer with replay, navigation and narration controls offered together. Study time rose from about 3½ to 6 minutes. The experiment cannot isolate the effect of replay. In [Spanjers and colleagues’ animated probability examples](https://doi.org/10.1016/j.chb.2010.05.011), students with less prior knowledge reported less effort with segmented examples at similar test scores. That advantage disappeared at higher levels of prior knowledge.

**Keeping an explanation near its subject.** [Johnson and Mayer](https://pubmed.ncbi.nlm.nih.gov/22309059/) placed explanations beside the relevant parts of a brake diagram. Learners scored higher on new problems in two experiments using a paragraph below the diagram as the comparison. A third experiment using a legend found no significant transfer difference.

None of these studies compared tutor pages with canvas annotations. A design hypothesis worth testing is to annotate the learner’s diagram when the question turns on a visible detail and offer a replayable page when the learner needs to follow a sequence of changes.

## Implemented behaviour

### Give the tutor one decision rule

The [board instructions](../workers/src/tutor/board-tools.ts#L41) apply these choices within the existing rules for evidence, unanswered questions and the learner’s requested level of help.

1. Respect explicit requests for words only, a fresh page, or work beside the selection. Explain any limitation briefly. For an unsolved exercise, a page can teach a related example without revealing the answer.
2. If a short answer suffices, answer in place. If the learner needs to see **where** something is wrong or how two visible things relate, annotate beside them. Use the existing board tools for standalone drawings, generated images and edits the learner requested.
3. If the learner needs to see **how one state leads to the next**, call `teach_page` once. A worked example with dependent steps qualifies even if the learner never says “step by step”. Keep intermediate steps of the same argument together. Move to another page for a different example or a separate idea that needs its own sequence.
4. For a follow-up, use the selected work or paused step first. A short clarification stays there. Offer the next substantial sequence on a new page. If a sequence would crowd the page, finish one coherent part and ask whether to continue. Never shrink the text to fit.

The model makes the choice in its existing tool call. The learner can select **New teaching page** in the composer for one request. In that mode the Worker offers only `read_board` and `teach_page` as board tools and disables image generation. If the model finishes without trying the requested tool, the agent gives it one reminder when tool rounds and allowance remain and the learner has not steered the request. If the tutor still returns words alone, the reply explicitly says that no page was created. Rules for evidence and unanswered questions still apply.

### How the page gets its place

1. After saving edits the browser suggests up to [the shared limit](../packages/shared/src/limits.ts#L62) of positions beside the selection, below the current lecture frame or near the centre of a personal board. It accounts for the player and spacing between items.
2. The Worker reserves the entire horizontal band for a lecture, including future frames and titles. It checks candidate positions against all readable items. No open spot means the tool reports failure and leaves the board alone.
3. One page occupies a whole proposal. Invalid content can be corrected using the same placement. A second successful page or additional edits in that turn are blocked. Staging verifies the position again.
4. **Keep** rechecks the space at the learner’s revision inside the D1 batch. If the space is taken, the batch removes the blocked proposal before the ordinary board write checks for it. The learner must request another preview. Keeping the clearance query separate from the permission, evidence and quota checks stays within D1’s expression depth.

### Where a follow-up starts

The camera follows a growing reply until the learner moves it. **Back to previous view** returns from the drawing to its turn. On a phone the same player works in a reading column. Playing a tutor page leaves the lecture’s progress unchanged.

For a page in the [board conversation](board-conversation.md), **Ask about this step** sends `taughtTurn` and `taughtStep`. The Worker reads the original page in this thread, before or after Keep. For a single selected page on the learner's board, the selection identifies the editable copy and the browser sends `taughtStep`. [The Worker](../workers/src/learning/tutor-kind.ts) validates the reference, checks the step range and replays the page to recover the narration, visible objects and marks. The existing [permissions](authorization.md#learning-and-practice-access), captions, speech access and [proposal evidence](saas.md#hosted-ai-rollout) apply.

## How to decide whether to ship

1. **Measure the choice first.** Run the same synthetic conversations against the original prompt and the revised prompt on each configured test model. Include a local correction, a worked sequence, a follow-up on a paused step, a words-only request, an explicit page request, a full board, a new topic requiring one fact, and an unanswered question stop. Use paraphrases in English, Chinese and an RTL locale. Repeat each case and report counts by scenario and model for appropriate choices, unnecessary pages, missed pages, invalid calls, time to first usable preview and token cost. Review borderline cases with a teacher. A model that always draws pages should fail the local cases.
2. **Prove placement separately.** Keep the overlap regression in [the board tool tests](../workers/tests/unit/board-tools.test.ts#L92). Exercise an omitted nearby item, unseen lecture frames, simultaneous edits, a stale proposal, permission loss, a second account and a restricted group in [Worker tests](../workers/tests/tutor-board.test.ts#L142). Require zero accepted overlaps for new pages, zero unauthorized changes and one identical preview and kept position. Test invalid input followed by repair and a second successful call attempt.
3. **Verify what learners see.** Use the seeded preview on desktop and phone. Pause mid-step, ask, pan away during streaming, undo, keep, reopen, replay and return. Check a long translation, keyboard focus, captions without speech and the phone keyboard. Confirm the original question and playback position survive.
4. **Test the teaching hypothesis.** Compare versions of the tutor on matched problems with learners, alternating the order. Measure performance on a fresh problem, time spent and whether learners can find the original step again. Track unwanted page switches. A higher Keep rate by itself cannot establish better learning.

**Focused checks.** The integration tests supply tool calls from a simulated model. They exercise the Worker and D1. Live model choice and learning outcomes require separate evaluation.

```sh
pnpm --dir workers exec vitest run tests/unit/board-tools.test.ts tests/unit/board-layout.test.ts tests/tutor-board.test.ts tests/board-items.test.ts
```
