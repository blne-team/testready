# TestReady

TestReady is a hosted exam-preparation site. Collections hold the study materials and question banks for an exam; learnings turn them into a syllabus of lectures that learners study with the tutor, and saved Practice checks what they learned.

## Language

**Learner group**
A named set of accounts that can receive shared **Learning grants**, qualify for a **Collection audience**, or use an assigned AI profile. An account can belong to several groups.

**Learning grant**
An assignment to one account or a **Learner group** that contributes to the ability to use a learner workflow, such as studying learnings, keeping boards, creating learnings, submitting practice answers, or requesting tutor explanations.

**Collection audience**
The signed-in accounts eligible to see a collection's published content. Eligibility can include all signed-in accounts or members of specified **Learner groups**.

**Collection preview**
Part of a collection offered free to members of chosen **Learner groups** who are not in its **Collection audience**, such as people who registered themselves: its preview items (practice sets, exams, study materials and modules of its staff **Learnings**), which they read and practise as the audience does while the collection is published. Everything else in the collection stays invisible to them, and the tutors stay with the audience.

**Staff assignment**
A management responsibility assigned to a manager at site scope, for a named **Learner group**, or for a collection.

**Invitation**
An account staff create for a person before they arrive, with its groups and grants, plus a one-time link staff hand to that person. Claiming the link with a new **Passkey** activates the account. TestReady sends no email; staff share the link themselves.

**Recovery link**
A one-time link that lets a person who lost every **Passkey** add a new one to their existing account. Issuing one is a sensitive staff assignment, because whoever opens the link can sign in as that account.

**Passkey**
A credential on the person's device, phone or password manager that signs an active account in to the site, without a password or an email. Settings lists them under **Sign-in methods**. An email address never signs anyone in; it is contact data staff use to find people.

**Registration**
Joining through a sign-in provider without an invitation: while the owner allows it, a sign-in with a verified email in an allowed domain creates an account with no permissions of its own, which joins the owner's registration group, if one is named, and otherwise waits for staff to add it to groups.

**Linked account**
An identity at a sign-in provider the site offers, such as Google or Microsoft, that a person linked to their account when claiming its link or in Settings. It signs them in on any computer, alongside their passkeys.

**Collection**
The resources for one exam: study materials and practice sets (the question bank), with a **Collection audience**. A collection can hold several **Learnings**.

**Course pack**
One collection's content kept outside the repository for local development: its practice sets, study materials and exams, and a **Learning** exported from a site. The local preview can seed one; a deployment never loads one and starts empty.

**Learning**
A course built on one collection's resources: a description, the material sections it draws on, a teaching guide for the tutor, and a **Syllabus**. Its lectures cite, show and ask only the materials and practice sets of that collection. Staff author learnings for the collection audience and publish them. An account with the `learning.create` grant can author a learning of its own from a collection it can read; it is private to that account and live as it is saved.

**Syllabus**
A learning's modules, each holding lectures: two levels, with no modules inside modules. The syllabus can be written by hand or drafted by the AI planner.

**Lecture**
A lesson taught from one **Slide deck**, with objectives, cited material sections, links, an optional recording and an optional **Checkpoint**. Its quizzes and checkpoint keep the practice set release the author chose, even after a newer release is published. The deck has a fixed place on the lecture canvas; a learner studies on their own layer above it, which they cannot move or change, and can have the deck presented with its **Narration**.

**Slide deck**
The ordered slides that teach a lecture. Each slide uses one of a few designed layouts (title, concept, formula, worked example, comparison, table, visual, **Quiz** or summary) within text budgets that keep it readable, cites the material sections it teaches from, and carries its **Beats**.

**Beat**
One stretch of a slide's narration. A beat that names an element of the slide, such as a point, a step or the visual, reveals and highlights it as the beat plays; elements no beat names show from the start.

**Narration**
A deck's beats voiced ahead of time. When a lecture is published, or an author prepares it, each beat is synthesized once with the site's speech provider into a clip, and presenting a slide plays its clips in order. A site without a speech provider shows the beats as captions.

**Slides player**
A canvas item that shows a study material's original document, which the learner pages through on a board. Asking about the page on screen gives the tutor that page's text to cite. A slide can also show one page as its visual.

**Anchored note**
A note linked to a lecture slide, or to a page of a slides player or a moment of a recording clip on the same board. Opening the note shows the place it refers to.

**Quiz**
A slide that asks one question of a practice set in the learning's collection, at the release the lecture names. The learner answers in place; the Worker grades it and reveals the reference answer, and the learner can discuss their answer with the tutor.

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
An account-owned run of one published practice-set edition, with saved position, submissions, and outcomes. It asks its questions in one **Practice mode**. A learner can end it once a question is answered; a **Checkpoint** attempt ends only when every question is answered.

**Exam**
A mock exam staff define on a collection: a time limit, a pass mark, and sections that draw a number of questions at random from the collection's practice sets. Learners take it under a timer kept by the Worker, may change answers until they submit or time runs out, and see their score, pass or fail and every answer only then. An exam attempt is a **Practice attempt** in exam mode.

**Practice mode**
How an attempt picks its questions from a set: *in order* (the whole set), *shuffled* (a random draw of a chosen size) or *my mistakes* (the questions whose latest answer in the set was wrong; answering one right clears it).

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
