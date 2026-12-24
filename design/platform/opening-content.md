# Opening content: free, by role, or on its own

**Status: plan, 24 December 2026. Not built. The rule was tried on a local D1.** How staff say of each course, module, lecture, practice set, exam and material who may open it, and how a learner asks for what is closed to them. Part of [access](access.md).

## What is wrong today

- **"Learner" for the whole organization opens every course,** the paid ones and those published later too. Roles only add, so no course can be kept out.
- **Something free takes a role at each free item,** for each group. Nobody looking at the lecture can see that it is free.
- **Someone who meets a closed course can only read a note.** Staff then have to find the person and the course, and give the role by hand.

## One setting on each item

Every item has one setting, **Who can open this**:

| Setting | Who opens it |
| --- | --- |
| **As above** (default) | Whoever opens what it is in. For a course: whoever has a learner role at the course or the organization |
| **Free** | Every member who may know of it |
| **Only people given this** | Those with a learner role at this item or at something in it. A role given above it, at the course or the whole organization, does not count |

- **The nearest setting decides.** In a course only for people given it, one free module is free. In a free module, a lecture may be only for people given it.
- **Free is for members.** Nothing opens to a visitor who is not signed in.
- **What is closed stays listed** as *Locked* to those who may know of it (`content.discover`). To hide something, do not give that permission, or do not publish.
- **Staff are not shut out.** A role that also reads the item's drafts (`content.read`) at the same place opens it whatever its setting.

### Examples

| Wanted | Settings | Roles |
| --- | --- | --- |
| Everyone studies everything but one paid course | That course: *only people given this* | Everyone is *Learner* at the organization. Buyers are *Learner* at that course |
| The first module of the paid course as a taste | And its first module: *free* | The same |
| One lecture and its practice set for the evening class | Both: *only people given this* | The class is *Learner* at both |

## Organizations and groups

A setting says how an item opens. **Who** gets in is still decided by roles, given to a person, a group or everyone in the organization.

| | Rule |
| --- | --- |
| **Organizations** | An item, its setting, the roles on it and requests for it belong to one organization. Everyone who may know of an item means members of that organization. A person in two organizations has the access of each, and never both at once |
| **Groups** | Different groups get different parts by their roles: the day class is *Learner* at the course, the evening class at one module of it. The setting is the same for all of them |
| **Someone in several groups** | Has what any of them gives |
| **Leaving a group, or a role that ends** | Closes at the next request what only that gave |
| **Staff of one course** | Change settings and answer requests in that course only. They see the people who asked there, and no others |
| **Connected agents** | Open an item only if both the person and the agent's own role do |

So a course for one class is *only people given this* with a role for that class. There is no list of groups in the setting itself: that would be a second place to look for who gets in.

## This is attribute-based access, in the rule there is

[Access](access.md#the-model) already says that roles decide who gets what and where, and that a fixed list of attribute conditions narrows it. This setting is one more attribute, of the item. It is not a second system: the same SQL rule reads it, for lists, pages, search, tutors and writes alike.

Organizations choose the setting. They do not write conditions of their own, such as "on weekdays" or "from the campus". A policy language would need every list translated into SQL, and nobody has asked for more than this yet. When a real need comes, it becomes one more named condition.

**Preview reader goes.** *Free* replaces a role at each free item, so there is one way to make something free. *Preview visitor* stays: it says who may know of a course.

## Asking for access

| Page | The person wants to | It shows | They can |
| --- | --- | --- | --- |
| **A closed course, or a closed item in one** | Get in | That it does not open, the staff's note, and what became of their request | **Ask for access**, with a few words if they like. Take the request back |
| **Requests** (Manage) | Let people in | Who asks, for what, since when, their words. Oldest first, with a count in the sidebar | Give a role, *Learner* at that item unless they choose another, with an end date if they like. Or decline, with a reason if they like |
| **Access** of a course (Teach) | See who gets in, and decide it | The course as a tree with each item's setting, who holds roles there, and its requests | Change a setting, give and take roles |

- **Whoever may give the role answers the request,** and nobody else sees it: `content.audience.write` or `access.assign` at the item.
- **Giving the role is what answers it.** It is the write that exists, in one batch with the end of the request and the audit entry. The course is then on the person's Home, under *New for you*, as anything given to them is.
- **One can ask only for what one may know of and cannot open.** So a request never confirms that something hidden exists. There is one waiting request for each item, and a limit to how many wait for each person.
- **After a refusal** they see the reason, and may ask again after a week.
- **Agents cannot ask,** nor answer.
- **There is no e-mail.** Staff see the count when they come, and learners the answer on the course and on Home.

**Payment** can later answer a request the same way: a payment provider confirms, and the site gives the role with its end date.

## A warning before opening everything

When staff choose a learner role at the whole organization, the dialog says what that does, with the numbers: *"This opens all 42 courses, and every course published later. 3 courses are only for people given them, and stay closed."* It asks for no second confirmation: the sentence stands where they decide, beside what the role allows.

## Data

```sql
-- resources gains the setting. NULL is "as above".
opening TEXT CHECK (opening IN ('free', 'own'))
-- resource_scopes, one row for an item and each place above it, gains what follows from the settings. Triggers write both.
closed INTEGER NOT NULL DEFAULT 0  -- a role at this place does not reach the item
free   INTEGER NOT NULL DEFAULT 0  -- the nearest setting is free

CREATE TABLE access_requests (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, resource_id TEXT NOT NULL,
  words TEXT NOT NULL DEFAULT '', asked_at INTEGER NOT NULL,
  declined_at INTEGER, reason TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (organization_id, member_id, resource_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, resource_id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
```

For a permission that opens content, a role at a place reaches the item when the row is not `closed`, or when the role also holds `content.read` there. `learning.view`, `practice.view` and `practice.submit` are also held on a `free` row by whoever holds `content.discover`. Other permissions do not change: keeping boards, the tutor and seeing answers still take a role, also where something is free.

### Tried on a local D1

100 courses of 60 lectures and 20 practice sets, with the rule as it is in the code and with this condition:

| | Rows today | With the setting |
| --- | --- | --- |
| A learner opens one lecture | 24 | 27 |
| A preview visitor opens one | 16 | 21 |
| A learner lists 20 sets | 83 | 103 |
| A preview visitor lists them | 57 | 117 |

With two classes, someone in both, someone whose role had ended, an agent, a second organization and a person in both organizations, each setting opened what it should to each of them and nothing else. A free course in one organization opened nothing to the other.

Each case in the table of settings gave the right answer for an owner, an author, someone with a role at the organization, at the course and at one module, a visitor and someone with nothing, also after a lecture moved to another module. The settings must be worked out in the same trigger that moves the lecture, after its places: in a trigger of its own it read the old ones.

Changing the setting of a course of 88 items wrote 390 rows and read 10,000. The reading must come down before it is built.

## API

| Call | Does |
| --- | --- |
| `PUT …/access/:resource/opening` `{ opening, expected }` | Changes the setting. Needs `content.audience.write` |
| `GET …/access/:resource` | As today, with the setting, what it comes from, and how many courses a learner role there opens |
| `PUT`, `DELETE …/requests/:resource` | Ask, and take it back |
| `GET …/requests?cursor=` | The requests this person may answer |
| `PUT …/access/:resource/:principal/:role` | As today. It also ends that member's request there |
| `PUT …/requests/:resource/:member/refusal` `{ reason }` | Declines |

## Build order

1. The setting in the schema and the rule, without *Preview reader*. Lists of courses count what is free. The code's names for "paid" content become "locked".
2. The warning, which needs only the counts.
3. Asking, and the Requests page.
4. The Access page of a course, with Teach. Until then the setting goes through the API.

## Tests it must bring

- In `access-rule`: each setting for a role at the organization, a course, a module and an item; for a person, a group, overlapping groups and everyone; for an ended role, an agent, and a person in two organizations.
- In `isolation`, which already calls every route as an owner of another organization: the new routes and the new table, by themselves.
- For lists, search, tutors, narration, pictures and counts: a closed item gives nothing away but its title, to those who may know of it.
- For requests: someone who may not know of an item is told that there is none, and staff of one course neither see nor answer another's.
- A browser journey: a learner asks, staff let them in, and the course is on the learner's Home.
