# Courses: Home, Explore and the course page

**Status: plan, agreed in outline on 24 December 2026. Nothing here is built.** How a person finds their courses, and everything else they can reach, once an organization has many courses in different subjects. Part of the [platform redesign](../platform-redesign.md). It changes the Learn area of [pages.md](pages.md); who may open what stays as in [access.md](access.md).

## What is wrong today

- **Home does not know what is theirs.** It lists every learning that opens for the person, up to 50. With many courses that list is a catalogue, not a home.
- **Nothing says what a course is about.** A collection has a title and no subject, summary or picture.
- **A course has no page.** Its learnings, practice sets and exams are on three lists, where its name is only a heading.

## Decisions

1. **A course is a collection.** That is the word people see, everywhere. A learning becomes a *learning path* of its course. The code keeps `collection` and `learning`, and the [glossary](../glossary.md) says so when this is built.
2. **Home is what is mine, Explore is what I can reach.** No list does both.
3. **What is given to someone, or to a group of theirs, is on their Home by itself.** What is open to everyone is in Explore until they add it or start it. They may take any course off Home.
4. **Each organization has its own short list of subjects, and a course is in at most one.** One level, no free tags: tags drift into near-duplicates, and [too many categories hide things](https://baymard.com/research/homepage-and-category-usability).

## The pages

| Page | The person wants to | The read answers | They can |
| --- | --- | --- | --- |
| **Home** | Do the next thing | The board where they stopped; courses given to them and not begun, and through which group; what waits; their week; their courses, last used first, six of them; the subjects there are | Go on, open, take off Home |
| **Explore** | Find something | The subjects with how many courses each has for them, and the first page of courses: title, summary, subject, counts, whether it opens, whether it is on Home, its picture | Search, choose a subject, show learning paths, practice or exams instead, add to Home |
| **A course** | See all of one course | What it is, how far they are, its paths, practice sets, exams, their open mistakes, and paths they made themselves | Go on, practise, take an exam, make a path of their own, add or take off Home |

The sidebar is Home, Explore, Practice, Exams, Records. **Learnings goes:** Explore and the course page replace it. **Practice and Exams keep to the person's own courses,** and lead to Explore for the rest. **Records stays whole,** also for courses taken off Home.

- **Staff have the same Home.** What needs them comes first (notes from learners, reviews, drafts not published) and the courses they work on, once Teach exists. Below is what they study themselves. Nobody chooses a kind of Home: a part shows when there is something in it.
- **A course with one path shows that path** as its page. One with several shows each with its lectures, and a path's own page remains for a long one.
- **Breadcrumbs start at Explore,** the one place every course is: *Explore › Trades › Electrical circuits › Ohm's law*. A course is in one subject, so there is one way down.
- **Nobody meets an empty page.** With nothing on Home, the subjects are the invitation. With nothing to reach at all, today's welcome stays.

## What is on Home

A course is on someone's Home while it opens for them, at least in part, and:

| | On Home |
| --- | --- |
| They took it off | Not until they study in it again |
| They added it | Yes |
| They have been in one of its lectures or attempts | Yes |
| It is given to them or to one of their groups | Yes, under *New for you* until they begin |
| It is only open to everyone | No |

*Given* means a role that opens content (`learning.view` or `practice.view`), held by the person or a group of theirs, at the course or something in it. A role held at the whole organization, or by everyone, gives nobody a course in particular. A role that only lets one know of a course does not put it on Home.

So the database stores **only what someone chose**. Everything else follows from roles and records that exist already. Giving a class a course writes nothing for its members, and taking the role away takes the course off every Home at once.

## What Explore shows

- **What opens, and what one may know of** (`content.discover`). A course that does not open is marked *Locked*, one that opens in part *Free preview*, each with the note its staff write. Its lectures are named only as far as they may be known of.
- **Search looks through titles:** courses, paths, lectures, practice sets and exams. It answers only what the person may know of, filtered before it is ranked and counted, so a count never gives away what is hidden. Asking questions of the content itself is the tutor's Search, which moves later.
- **A course's picture is the board of its first lecture,** as everywhere else ([pages.md](pages.md#how-pages-behave)). One with only practice has a plain board.
- **Counts are what the person would find,** not what the course holds.

## Data

```sql
CREATE TABLE subjects (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, id TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE, position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (organization_id, id), UNIQUE (organization_id, name)
) STRICT, WITHOUT ROWID;

-- collections gains:  summary TEXT NOT NULL DEFAULT '', subject_id TEXT, with a foreign key to subjects

-- What a member chose about their Home, and when. No row: roles and records decide.
CREATE TABLE home_courses (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, collection_id TEXT NOT NULL,
  shown INTEGER NOT NULL CHECK (shown IN (0, 1)), chosen_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, member_id, collection_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
```

- **Last used** is the newest place or attempt in a course, read from `lecture_progress` and `attempts`. "Study in it again" compares that time with `chosen_at`, so studying writes nothing more than today.
- **A subject in use is not deleted from under its courses:** they go to *Other*, and the page says how many before it asks.
- **Subjects are the organization's words,** in its content language, and are not translated. They are one of its settings (`settings.write`). A course's staff choose its subject with `content.write`.
- `home_courses` is personal: it goes into the account export, and agents may neither read nor change it.

## API

| Call | Answers |
| --- | --- |
| `GET …/home?today=` | As today, with `courses` (six), `courseCount`, `given` and `subjects` in place of `learnings` |
| `GET …/courses?subject=&mine=&cursor=` | A page of courses. The first also has the subjects with their counts |
| `GET …/courses/:id` | The course page |
| `GET …/explore?kind=&subject=&q=&cursor=` | A page of paths, lectures, practice sets or exams, each with its course. With `q`, the first page also counts every kind |
| `PUT …/courses/:id/home` `{ shown }` | The course as it is listed now. Repeating it changes nothing |
| `GET`, `PUT …/subjects` | The list, and the list as it should be, with its revision |

`GET …/learnings` goes with its page. `GET …/practice/sets` and `…/exams` take `mine`.

## To settle by measuring

- **Rows read.** D1 counts them. Counting lectures, sets and exams for a page of 24 courses must begin at those courses. Measure with 200 courses of 50 lectures before choosing the page size.
- **Search.** A search table of titles, kept by the publications, against reading the titles that are reachable. The first must also find two-character words in Chinese, Japanese and Korean.
- **Pictures.** Twenty-four boards on a page: one read of them, a page at a time, as a path does.

## Build order

1. Subjects and a course's summary: the tables, their calls, the sample courses. Staff set them through the API until Teach has its pages.
2. The course page, then breadcrumbs from Explore.
3. Explore with subjects, then its other kinds and search.
4. Home from the rule above. Learnings leaves the sidebar, and the words change in nine languages.

Each step has browser journeys for the five kinds of learner, with people who were given a course themselves, through a group, through everyone, in part, only to know of, and not at all.
