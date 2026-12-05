# TestReady

TestReady is a hosted exam-preparation site. Collections hold the study materials and question banks for an exam; learnings turn them into a syllabus of lecture canvases that learners study with the tutor, and saved Practice checks what they learned.

## Language

**Learner group**
A named set of accounts that can receive shared **Learning grants**, qualify for a **Collection audience**, or use an assigned AI profile. An account can belong to several groups.

**Learning grant**
An assignment to one account or a **Learner group** that contributes to the ability to use a learner workflow, such as studying learnings, keeping boards, creating learnings, submitting practice answers, or requesting tutor explanations.

**Collection audience**
The signed-in accounts eligible to see a collection's published content. Eligibility can include all signed-in accounts or members of specified **Learner groups**.

**Staff assignment**
A management responsibility assigned to a manager at site scope, for a named **Learner group**, or for a collection.

**Collection**
The resources for one exam: study materials and practice sets (the question bank), with a **Collection audience**. A collection can hold several **Learnings**.

**Learning**
A course built on one collection's resources: a description, the material sections it draws on, a teaching guide for the tutor, and a **Syllabus**. Its lectures cite, show and ask only the materials and practice sets of that collection. Staff author learnings for the collection audience and publish them. An account with the `learning.create` grant can author a learning of its own from a collection it can read; it is private to that account and live as it is saved.

**Syllabus**
A learning's modules, each holding lectures: two levels, with no modules inside modules. The syllabus can be written by hand or drafted by the AI planner.

**Lecture**
A canvas its author lays out as a sequence of **Steps**, with objectives, cited material sections, links, an optional recording and an optional **Checkpoint**. A lecture keeps the practice set release it was written against for its quizzes and checkpoint, even after a newer release is published. A learner studies on their own layer above the lecture canvas, which they cannot move or change, and can have it presented step by step.

**Step**
One stage of a lecture: a titled frame holding its explanation, a diagram, key points, a worked example, a clip of the recording, a **Slides player** and a **Quiz**, with a narration script. When the lecture is presented, the narration is read aloud or captioned and the step's items appear in their cue order.

**Slides player**
A canvas item that shows a page of a study material's original document, such as a slide deck, which the learner pages through on the board. Asking about the slide on screen gives the tutor that page's text to cite.

**Anchored note**
A note or other item linked to a slides player or recording clip on the same board, at a page or moment. Opening it shows the player there.

**Quiz**
A card on a lecture canvas that asks one question of a practice set in the learning's collection, at the release the lecture names. The learner answers it in place; the Worker grades it and reveals the reference answer, and the learner can discuss their answer with the tutor.

**Checkpoint**
Questions from one of the collection's practice sets that test a lecture, at the release the lecture names. Starting one creates a **Practice attempt** that links back to the lecture.

**Board**
A canvas a learner creates inside a learning, alongside materials they add for their own study. A **Mistake board** is a board laid out from the questions a learner missed in one of their checkpoint attempts.

**Learning session**
A learner's saved study chat in one learning, about the whole learning, one lecture or one of their boards. Each session has its own goal, conversation, and source choices.

**Content language**
The single language a site's exams, lectures, practice sets and study materials are written in, chosen by the owner on the Languages page. Content is not translated; only the interface is offered in several languages.

**Interface language**
The language of the site's own labels and of tutor replies for one visitor, chosen from the languages the owner offers.

**Practice attempt**
An account-owned run of one published practice-set edition, with saved position, submissions, and outcomes.

**Tutor run**
Inference for one Search, Practice or Learning question. The run can make several model requests to use tools and produces at most one recorded reply.

**Steer**
An extra learner message sent while the tutor is running. It appears in the exchange and reaches the Agent before its next model request.

**Tutor skill**
A teaching routine stored as `SKILL.md`, with a name and description in YAML front matter and instructions in the Markdown body. The tutor uses the description to decide when to load the instructions.

**Connected agent**
An AI agent, such as Claude or Codex, that a person connected to their account through the MCP server. It acts in a session of its own, at the access the person chose (read, or read and draft), and never beyond the account's grants. Disconnecting it in Settings ends that session.

**Staged drawing**
A tutor's live board changes awaiting the learner's choice. **Keep** applies the changes to the board. **Undo all** discards them. A plain-text note can be pinned separately.
