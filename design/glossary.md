# TestReady

TestReady is a hosted exam-preparation site. Collections hold the materials and question banks for an exam; learnings turn them into a syllabus of lectures that learners study with the tutor, and saved Practice checks what they learned.

## Language

**Course**
The word people see for a collection: its materials, practice sets, exams and learnings, with a title, a summary and at most one **Subject**. The code says `collection`. A learning is one *learning path* of its course.

**Subject**
One of the short list by which an organization sorts its courses. It is a setting of the organization, in its own words.

**Home**
A person's own page: where they stopped, what waits, and their courses, which are those given to them or their groups, begun or added by themselves. **Explore** holds all they can reach or may know of.

**Learner group**
A named set of accounts that can receive shared **Learning grants**, qualify for a **Collection audience** or a **Collection preview**, use an assigned AI profile, or have **Quotas** of its own. An account can belong to several groups.

**Learning grant**
An assignment to one account or a **Learner group** that contributes to the ability to use a learner workflow, such as studying learnings, keeping boards, creating learnings, submitting practice answers, or requesting tutor explanations.

**Collection audience**
The signed-in accounts eligible to see a collection's published content. Eligibility can include all signed-in accounts or members of specified **Learner groups**.

**Collection preview**
Part of a collection offered free to members of chosen **Learner groups** who are not in its **Collection audience**, such as people who registered themselves: its preview items (practice sets, exams, materials and modules of its staff **Learnings**), which they read and practise as the audience does while the collection is published. The rest of its published sets, exams and learning modules is its **Paid content** to them: listed and marked paid, never opened, with the note the collection's staff write on how to get access. The tutors stay with the audience.

**Coming-soon lecture**
A lecture of a staff learning its authors announce before publishing it: learners who see its module find its title in the syllabus marked coming soon, and cannot open it until it is published.

**Staff assignment**
A management responsibility assigned to a manager at site scope, for a named **Learner group**, or for a collection.

**Quota**
What one account may keep and send: the bytes of files it stores (its own materials' originals, the images on its boards and in the lectures of its own learnings), the bytes of text it stores (its own materials' sections, its boards' items and its own learnings' lesson pages), its own learnings, its own boards in each learning (a **Lecture board** does not count), and the longest written answer its model grades. An account's quotas are its own, set by the owner in Users, else those of its **Learner group** with the lowest priority that has quotas, else the site default the owner sets under Site → Limits, beside the site's own limits: the largest upload and how much of a board the tutor reads.

**Invitation**
An account staff create for a person before they arrive, with its groups and grants, plus a one-time link staff hand to that person. Claiming the link with a new **Passkey** or a **Linked account** activates the account. TestReady sends no email; staff share the link themselves.

**Recovery link**
A one-time link that lets a person who lost every **Passkey** add a new one, or link an account at a sign-in provider, to their existing account. Issuing one is a sensitive staff assignment, because whoever opens the link can sign in as that account.

**Passkey**
A credential on the person's device, phone or password manager that signs an active account in to the site, without a password or an email. Settings lists them under **Sign-in methods**. An email address never signs anyone in; it is contact data staff use to find people.

**Registration**
Joining through a sign-in provider without an invitation: while the owner allows it, a sign-in with a verified email in an allowed domain creates an account with no permissions of its own, which joins the owner's registration group, if one is named, and otherwise waits for staff to add it to groups.

**Linked account**
An identity at a sign-in provider the site offers, such as Google or Microsoft, that a person linked to their account when claiming its link or in Settings. It signs them in on any computer, alongside their passkeys.

**Collection**
The resources for one exam: materials, practice sets (the question bank) and **Exams**, with a **Collection audience**. A collection can hold several **Learnings**.

**Course pack**
One collection's content for local development and the tests: its practice sets, materials and exams, and a **Learning** with its lessons, loaded through the site's own calls. The local site opens with the sample in `workers/tests/fixtures/course-pack`, or another pack it is given; a deployment never loads one and starts empty.

**Learning**
A course built on one collection's resources: a description, the material sections it draws on, a teaching guide for the tutor, and a **Syllabus**. Its lectures cite and ask only the materials and practice sets of that collection. Staff author learnings for the collection audience and publish them. An account with the `learning.create` grant can author a learning of its own from a collection it can read; it is private to that account and live as it is saved.

**Syllabus**
A learning's modules, each holding lectures: two levels, with no modules inside modules. Authors write it in the learning editor, or a **Connected agent** drafts it.

**Lecture**
An item of a module, taught from one **Lesson** under the lecture's title, with objectives, cited material sections and an optional **Checkpoint**. The lesson's start card shows the title and objectives. Its checkpoint keeps the practice set release the author chose, even after a newer release is published. A learner studies the lesson at their own pace and works on it on their **Lecture board**; reaching its last step marks the lecture complete.

**Lesson**
What a lecture teaches: a board built up in **Steps** over one or more **Pages**, in the language the lesson names. Authors import it as a lesson file (JSON) or have a connected agent write it; an imported file is validated as a whole, with each problem listed by its path, and the lesson checks (`lessonProblems`) name what a valid lesson can still do better, such as objects that overlap or text that repeats the voice. The editor's **Storyboard** shows every step at once. The lesson is kept and read a page at a time, and saved in batches of pages. [Lesson format](../packages/shared/src/lesson/lesson.ts)

**Page**
One screen of a lesson, divided into regions: a figure region places its objects in boxes in percent of the region, and a flow region stacks them in order. Its objects are **Board objects** on the page: headings, Markdown text, labels, callouts, drawings, plots, illustrations, images, animations, controls, scenarios and questions (each one **Item**). Pages stay on the board side by side in a row as the lesson moves on, each fitted to the screen; on a phone a page reflows into one column.

**Board object**
Anything on a board, in one model for lessons, learners and the tutor: content (heading, text, label, callout, note, and a readout: a number the page works out from its controls), drawings (rectangle, ellipse, line, arrow, path, stroke), media (image, animation, document viewer), figures (a **Plot**, an illustration, and a model: a 3D thing of named parts that the learner turns), activities (question, holding one **Item**, control, scenario) and **Taught pages**. Each has an id and a kind and sits either on a lesson page, in a region, or on the board layer, at board coordinates; each kind lists where it may sit. All take their colours from one palette: ink, yellow, green, blue, red and violet. [Board objects](../packages/shared/src/board/board-object.ts)

**Step**
One move on a page: it adds, emphasizes (underline, circle or highlight) or erases objects of its page while its **Narration** plays, with captions. The learner moves through steps with Previous and Next, or Play to go on by itself. A step can ask one of its page's questions: the lesson then waits until the learner answers it correctly; TestReady grades and records each answer and shows the author's feedback for it, and once the lesson moves past it the question collapses to the learner's right answer.

**Item**
One question in the one model every question uses, in practice sets, exams, checkpoints and lessons, shaped after QTI 3: a prompt, an interaction (choose one or several, fill in blanks against accepted answers, or a written answer the tutor judges against a reference), feedback for each option, a hint and an explanation. TestReady grades every answer on the server; the answer key shows only with **See answers and explanations**, except a lesson's own feedback. [Item model](../packages/shared/src/questions/item.ts)

**Narration**
The text a step says, voiced ahead of time. An author, or a connected agent, prepares a lecture's narration in rounds before publishing it: each round synthesizes some of the clips the lesson lacks with the site's speech provider and voice, in the lesson's language, until none remain. A step's narration is said in one or more clips, split between sentences where it can be; a clip already stored for the same words and voice is kept, and a change of voice means preparing again. Publishing synthesizes nothing and needs every clip prepared. Captions always show the text; a site without a speech provider publishes without narration and has captions only.

**Plot**
A board object that draws functions of x over a range, and sets of points, on one pair of axes, on a lesson page or a board. Its expressions are plain arithmetic of x, checked when the lesson or drawing is saved. [Plots](../packages/shared/src/board/plot.ts)

**Taught page**
A page the tutor writes on a learner's board in the lesson format when asked: objects built up in steps, each step's words spoken as it is drawn when the learner may hear speech. The learner plays it with the lesson player and keeps or discards it like any **Staged drawing**; kept, it stays on their board to replay.

**Board state**
When the learner asks a question, the tutor sees the current step, the lesson objects and their positions, the learner's items and selection, and the area in view. A question stop the learner has not answered goes without its answer.

**Lecture board**
A learner's own work on a lecture: their **Board** for it, holding the board objects they draw over and around the lesson's pages. Their first change makes it, or the tutor's first drawing for them there; it takes the lecture's title, is private to the learner, included in their data export, and deleted with the lecture or their account.

**Material**
A document or media file kept as its original, or text with no original, with a structured text of sections, each Markdown or plain text: a PDF's pages, a document's headings, a presentation's slides, a workbook's sheets, or a recording's transcript with the moment each section starts. The browser reads the sections from the original; a recording is transcribed in rounds, and is accepted only while the site configures transcription. A collection's material is edited as a draft and published by revision; a learner's own material is added to one of their learnings, private to them, and never changes. Lectures, lesson objects and the tutor cite a material by section (`materialReference`).

**Excerpt**
A text item on a board that cites the material section it was taken from, added from a **Document viewer**.

**Document viewer**
A board object (kind `document`) that shows a material: a PDF page by page, audio and video in a player from a section's moment, and any other format section by section. Asking about the page on screen gives the tutor that page's text to cite.

**Anchored note**
A note linked to a page of a document viewer on the same board. Opening the note shows the page it refers to.

**Checkpoint**
Questions from one of the collection's practice sets that test a lecture, at the release the lecture names. Starting one creates a **Practice attempt** that links back to the lecture.

**Board**
A learner's working surface inside a learning: one they create, alongside materials they add for their own study, or their **Lecture board**. Its items are **Board objects** on the board layer. A **Mistake board** is a board laid out from the learner's open **Mistakes** in the learning as they were when they made it, as notes with the question and the learner's answer. TestReady creates it whole when the mistakes fit one request. It offers a retry of the mistakes still open. The reference answers are in Records with **See answers and explanations**. Tutor notes and drawings the learner keeps are items of the board like their own.

**Tutor conversation**
A learner's exchange with the tutor about one place: what they searched for (Search, for 30 minutes in one sign-in), a question they answered in an attempt (Practice), or a learning, one of its lectures or one of their boards (Learning). It is titled by its first question and keeps its turns until the learner deletes it or their account is deleted; a Search conversation ends after its 30 minutes. The site's retention applies to tutor run records, never to conversations. Search, Practice and Learning share one model.

**Content language**
The single language a site's exams, lectures, practice sets and materials are written in, chosen by the owner on the Languages page. Content is not translated; only the interface is offered in several languages. A **Lesson** names its own language, which its narration uses.

**Interface language**
The language of the site's own labels and of tutor replies for one visitor, chosen from the languages the owner offers.

**Attempt**
An account-owned run of items with the learner's graded answers: the one store of every graded answer. Each **Attempt slot** names the item at its position. A learner's answers to one lecture's question stops at a published revision are one lesson attempt; practice and exams run **Practice attempts**.

**Attempt slot**
A position in an **Attempt** that names a practice set question at a release or a lesson question at a published revision. Practice and Exam reads return the position as `unavailable` if the learner loses access to that question.

**Practice attempt**
An **Attempt** in Practice, with saved position, submissions, and outcomes: one published practice-set edition, or a learning's open **Mistakes**. It asks its questions in one **Practice mode**. A finished attempt's review is read separately, a page at a time. A learner can end it once a question is answered; a **Checkpoint** attempt ends only when every question is answered.

**Mistake**
An item whose latest graded answer by the learner, in any attempt, is wrong. It is open until a later right answer, in a lesson or in practice, closes it. A learning's open mistakes (from its lessons' question stops and its checkpoints' questions) are listed on its Records page, practised as one attempt in *my mistakes* mode and laid out on **Mistake boards**; a practice set's are practised from the set.

**Exam**
A mock exam staff define on a collection: a time limit, a pass mark, and sections that draw a number of questions at random from the collection's practice sets. A practice set published as **exams only** is asked by the collection's exams alone: Practice, Search, the tutor, lecture checkpoints and the free preview's practice sets leave it out, so its questions are new to a learner who sits the exam. Learners take an exam under a timer kept by the Worker, may change answers until they submit or time runs out, and see their score, pass or fail and a paged review only then. An exam attempt is a **Practice attempt** in exam mode.

**Practice mode**
How an attempt picks its questions from a set: *in order* (the whole set), *shuffled* (a random draw of a chosen size) or *my mistakes* (the learner's open **Mistakes** among the set's questions, or a learning's; answering one right closes it).

**Tutor run**
Inference for one Search, Practice or Learning question. The run can make several model requests to use tools and produces at most one recorded reply. Its **Tutor run record** (the trace, and the run's content when the learner saves tutor conversations) is kept for the site's retention period, which the owner sets under Data & privacy.

**Steer**
An extra learner message sent while the tutor is running. It appears in the exchange and reaches the Agent before its next model request.

**Tutor skill**
A teaching routine stored as `SKILL.md`, with a name and description in YAML front matter and instructions in the Markdown body. The tutor uses the description to decide when to load the instructions. AI configuration editors import skills in Manage → AI → Tutor skills; a new site has none, and the repository's `tutor-skills/` folder holds examples.

**System prompt**
The site's own instructions for every AI request it makes with a text model: the tutor, question generation and written-answer grading. AI configuration editors write it in Manage → AI; it comes first, and the task's instructions, teaching guides and tutor skills apply within it. A new site has none.

**Connected agent**
An AI agent, such as Claude or Codex, that a person connected to their account through the MCP server. It acts in a session of its own, at the access the person chose (read, or read and draft), and never beyond the account's grants. Disconnecting it in Settings ends that session.

**Staged drawing**
A tutor's live board changes awaiting the learner's choice. **Keep** applies the changes to the board and preserves the original drawing with its turn for replay. **Undo all** discards them. Notes follow the same rule as every other board item.
