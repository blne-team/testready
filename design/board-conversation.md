# Follow a conversation on the board

> **Planned change.** This document describes the system as built. The agreed [platform redesign](platform-redesign.md) will change how proposals are stored and kept: see [Learning with agents](platform/learning-with-agents.md) and [Board rooms](platform/board-rooms.md). Nothing of it is built yet.

A learner can read their questions in order, replay what the tutor drew for each answer and ask about a paused step. Editing their own copy later leaves the original explanation intact.

## The reading surface

[LearningBoard](../frontend/src/features/learning/LearningBoard.vue) gives lectures, personal boards and Mistake boards the same [transcript](../frontend/src/features/learning/conversations/BoardTranscript.vue). Asking opens the active conversation. **Tutor history** closes or reopens it without clearing the input. The conversation menu switches threads. Search, Practice and the learning overview use the dock.

On a wide screen the transcript grows down the board to the left of the leftmost item or lesson frame. It pans and zooms with the same camera. The camera remembers where the learner was working. That area remains the reference for retrieval, placement and questions about a selection. Reading the transcript never creates editable items, advances a board revision or adds words to the model's input.

The camera follows the streamed answer until the learner moves it. On completion it frames the latest exchange at a readable size, starting at the question for a long answer. **Jump to latest** resumes following. Earlier turns load above the visible ones. On a phone, native scrolling takes over in the reading column, with the same questions, drawings, citations, player and actions in reading order.

## What belongs to a turn

[One conversation](../frontend/src/tutor/useConversation.ts) supplies the draft, submitted question, messages sent during the run, streamed text and drawing, retry and stop. The recorded turn supersedes the live preview. Reopening uses the same paged read, ordered by turn index. An unavailable reply stays unavailable. Only the messages and images the Worker retains can reappear after a reload.

| Learner action | Conversation | Editable board |
| --- | --- | --- |
| Ask a question | Show the question and reply together, including a drawing or playable page when supplied | Leave the learner's items alone |
| Continue a lecture | Close the transcript and keep the run and conversation available in Tutor history | Resume the paused step. At a question stop or either end, **Back to lecture** shows the current page without playing |
| Open board | Leave the transcript to inspect the drawing in context | Show the preview in its proposed position, or locate the remaining kept items at their current positions |
| Keep | Retain the drawing as it was taught and retire its actions | Apply the whole proposal once at the learner's revision |
| Move, edit or erase kept items | Preserve the explanation | Change the learner's copy |
| Undo all | Discard the pending drawing and preserve the rest of the exchange | Leave the learner's items alone |
| Delete conversation | Remove the thread and its drawings | Preserve kept items with their evidence |

[BoardProposals](../workers/src/learning/board-proposals.ts) records the accepted state in the same D1 batch that writes the board. The turn owns a single drawing, returned as `proposal` before Keep and `drawing` afterward. Its original edit checks are needed only while pending. The board and conversation foreign keys govern its lifetime. The [image store](../workers/src/learning/board-images.ts) counts files referenced by drawings toward the owner's file quota. Conversation reads and exports use the same access and evidence checks.

## Asking about a step

**Ask about this step** captures a turn index and step number, including on a page the learner has yet to keep. A learner can clear that choice in the input. A single selected page on the editable board uses its item ID and step instead.

The [conversation store](../workers/src/tutor/conversations.ts) resolves the turn within the current account and thread. A focused turn outside recent history displaces an older unfocused turn within the same history and evidence limits. The [learning tutor](../workers/src/learning/tutor-kind.ts) reconstructs visible objects, marks and narration by replaying the authorized page. It rejects mixed selections, document pages, missing drawings and invalid steps. Playing a page in the conversation leaves lecture progress alone.

## Verification

- [Worker integration tests](../workers/tests/tutor-board.test.ts) cover paused steps before Keep, cross-account isolation, discard, kept pages after deleting the learner's copy, older turns, unrelated conversations, missing pages, placement, explicit page requests and invalid step references.
- [Camera tests](../frontend/tests/boardItems.test.mjs) cover framing long and short answers, zoom, manual movement, the working area and returning to it.
- For a release, exercise the seeded site on desktop and phone. Ask a follow-up before Keep, reopen the thread after Keep, inspect the drawing, return, switch threads, load earlier turns and verify access after a source is withdrawn. Use a real configured model to evaluate when it chooses to draw. [Teaching pages](tutor-pages.md) describes the evaluation.
