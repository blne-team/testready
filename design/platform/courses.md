# Courses: Home, Explore and the course page

**Status: built on 24 December 2026, but for what the end of this page lists.** How a person finds their courses, and everything else they can reach, once an organization has many courses in different subjects. Part of the [platform redesign](../platform-redesign.md). It changes the Learn area of [pages.md](pages.md); who may open what stays as in [access.md](access.md).

## Decisions

1. **A course is a collection.** That is the word people see, everywhere. It holds lectures in learning paths, practice sets (its question banks), exams and study materials: documents, slides, recordings and text. A learning becomes a *learning path* of its course. The code keeps `collection` and `learning`, as the [glossary](../glossary.md) says.
2. **Home is what is mine, Explore is what I can reach.** No list does both.
3. **What is given to someone, or to a group of theirs, is on their Home by itself.** What is open to everyone is in Explore until they add it. They may take any course off Home.
4. **Each organization has its own short list of subjects, and a course is in at most one.** One level, no free tags: tags drift into near-duplicates, and [too many categories hide things](https://baymard.com/research/homepage-and-category-usability).

## The pages

| Page | The person wants to | The read answers | They can |
| --- | --- | --- | --- |
| **Home** | Do the next thing | The board where they stopped; courses given to them and not begun, and through which group; what waits; their week; their courses, last used first, six of them; the subjects there are | Go on, open, take off Home |
| **Explore** | Find something | The subjects with how many courses each has for them, and the first page of courses: title, summary, subject, counts, whether it opens, whether it is on Home, its picture | Search, choose a subject, show lectures, learning paths, practice, exams or study materials instead, add to Home |
| **A course** | See all of one course | What it is, how far they are, its paths, practice sets, exams, study materials, their open mistakes, and paths they made themselves | Go on, practise, take an exam, make a path of their own, add or take off Home |

The sidebar is Home, Explore, Practice, Exams, Records. **Practice and Exams keep to the person's own courses,** and lead to Explore for the rest. **Records stays whole,** also for courses taken off Home.

- **Staff have the same Home.** What needs them comes first (notes from learners, reviews, drafts not published) and the courses they work on, once Teach exists. Below is what they study themselves. Nobody chooses a kind of Home: a part shows when there is something in it.
- **A course with one path shows that path** as its page. One with several shows each with its lectures, and a path's own page remains for a long one.
- **Breadcrumbs start at Explore,** the one place every course is: *Explore › Trades › Electrical circuits › Ohm's law*. A course is in one subject, so there is one way down.
- **Nobody meets an empty page.** With nothing on Home, the subjects are the invitation. With nothing to reach at all, Home says that what they are given will appear there.
- **A choice about Home can be undone** from its message, also after the course has gone from the page (`app/content/homeChoice.ts`).
- **What someone looks for in Explore is in its address,** so going back finds it again.

## What is on Home

A course is on someone's Home while it opens for them, at least in part, and:

| | On Home |
| --- | --- |
| They took it off | No |
| They added it | Yes |
| It is given to them or to one of their groups | Yes, under *New for you* until they begin, unless they took it off |
| It is only open to everyone | No |

**Someone may study whatever opens for them straight from Explore,** and then decide whether to keep the course on their Home. Studying puts nothing there. Home does lead back to the last lecture they were in, wherever that was.

*Given* means a role that opens content (`learning.view` or `practice.view`), held by the person or a group of theirs, at the course or something in it. A role held at the whole organization, or by everyone, gives nobody a course in particular. A role that only lets one know of a course does not put it on Home.

So the database stores **only what someone chose**. Everything else follows from roles and records that exist already. Giving a class a course writes nothing for its members, and taking the role away takes the course off every Home at once.

## What Explore shows

- **What opens, and what one may know of** (`content.discover`). A course that does not open is marked *Locked*, one that opens in part *Partly open*, each with the note its staff write. Its lectures are named only as far as they may be known of.
- **Search looks through titles:** courses, paths, lectures, practice sets and exams. It answers only what the person may know of, so a count never gives away what is hidden. What the study materials say is searched by agents ([below](#study-materials)).
- **A course's picture is the board of its first lecture,** as everywhere else ([pages.md](pages.md#how-pages-behave)). One with only practice has a plain board.
- **Counts are what the person would find,** not what the course holds.

## Study materials

**Learners read them** on the course's page and in Explore. A material has a page of its own: its original (a PDF or slides page by page, a recording to play) and its text by sections. The address `?section=` opens it at a section. Each opens as everything in a course does ([opening-content.md](opening-content.md)).

**They are one source for people and for agents.** People open and read them; agents search and read the same ones. There is one store, one search index and one access rule, so an agent never finds what its person could not open, and no material is for agents alone. What learners may not read is not published, or is only for people given it.

**Agents search them** through the one search there is (`Materials.search`):

- **It looks through the published materials of the courses that open for the person,** with the same filter as every list (`course`, `subject`), and answers passages, best first, each with its material, section and place in it.
- **It finds words, not meanings,** in every language the interface has, without the common words of the organization's content language. So an agent is told to look for the words the material would use, and to try others.
- **What is closed is never used or mentioned.** The search has the access rule in it, as every list does.
- **Every passage has an address,** which opens the material at that section, where the person can check it.
- **A connected agent** has it as a tool, beside those that list materials and read one ([access.md](access.md#agents)).
- **During a timed exam** no agent of that person can use it, or anything else ([access.md](access.md#conditions)).

**The assistant uses the same search.** A question asked anywhere may use every material that opens for the person, and the answer links to the sections it used.

## Data

- **`home_courses`** holds what a member chose about their Home, and when. Without a row, roles and records decide.
- **A collection** has a `summary` and a `subject_id`.
- **Subjects are a section of the organization's settings** (`subjects`, a list of ids and names in their order), saved as the other sections are. A table of their own would have been a second way to save a short list.
- **What a course is to someone is defined once,** in `catalog/courses.ts`: whether it opens, what is in it for them, and whether it is on their Home. Every list and page reads it from there.
- **Last used** is the newest place or attempt in a course, read from `lecture_progress` and `attempts`. It only puts their courses in order.
- **A subject in use is not deleted from under its courses:** they go to *Other*.
- **Subjects are the organization's words,** in its content language, and are not translated. Changing them takes `settings.write`. A course's staff choose its subject with `content.write`.
- `home_courses` is personal: agents may neither read nor change it.

## API

| Call | Answers |
| --- | --- |
| `GET …/home?today=` | Where they stopped, their week and what waits, with `given`, `courses` (six of each), `total` and `subjects` |
| `GET …/courses` | A page of courses. The first also has the subjects with their counts |
| `GET …/courses/:id` | The course page: the course, the first page of its paths, sets and exams, and its path whole when it has only one |
| `GET …/learnings`, `…/lectures`, `…/practice/sets`, `…/practice/exams`, `…/materials` | A page of what is in courses |
| `GET …/materials/:id/published` | A published material, or that it is there and locked |
| `GET …/material-passages?question=` | The passages of materials that answer a question, with the filter below |
| `PUT …/courses/:id/home` `{ shown }` | The course as it is listed now. Repeating it changes nothing |
| `PUT …/collections/:id` | A course's title, summary and subject, by its staff |
| `PUT …/settings/subjects` | The subjects |

**Every list takes the same filter:** `course`, `subject` (`none` for *Other*), `home=1` and `q`, words in the title. So Explore, the course page, Practice, Exams and the command menu read the same lists, and none has a call of its own.

## What it costs

Rows read in D1, for a member who may open all of 200 courses of 50 lectures each:

| Read | Rows |
| --- | --- |
| Home | about 4,500 |
| A page of Explore (24 courses) | about 12,000 |
| A course's page | 2,000 to 3,000 |
| Lectures by a word, in every course | about 53,000 |
| Lectures by a word, in one course | about 3,000 |
| Study materials by a word, in 200 materials of 40 passages | 4,000 for a word in a tenth of them, 25,000 for one in all |

The first version read 900,000 for Home and 3.6 million for Explore. What brought it down: the roles are read once for a request, the tables are joined in a fixed order (`CROSS JOIN`) by a named index, since D1 keeps no statistics to choose by, and counting begins at the courses on the page. Finding the courses is most of what is left, so a page and its subjects are read in one statement. No lecture is asked about by itself in a course that someone may know all of, and no course that nothing they hold could open.

**Search reads the titles that are reachable.** It finds any part of a word, two-character words in Chinese, Japanese and Korean too. A search table of titles becomes worth its upkeep if organizations grow well beyond this size.

## Not there yet

- Pages where staff write a course's summary, choose its subject and arrange the subjects. Until Teach and the settings pages exist, that goes through the API.
- What needs staff first on their Home, which comes with Teach.
- Making a path of one's own from a course's page, which comes with own learnings.
- `home_courses` in the account export, when the export moves.
