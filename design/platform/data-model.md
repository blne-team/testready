# Data model

**Status: agreed direction, not built.** Part of the [platform redesign](../platform-redesign.md). It lists how each table of the schema before it changes, and how a new deployment starts. No existing data is carried over. The new tables themselves, with their types and classes, are in the [models](../models/README.md), and in full in [schema.sql](../../workers/schema.sql).

## How each table changes

This is about the design of the tables, not their contents. Every table of today's schema is in the list. "Keyed" means it gains `organization_id` in its keys, and `member_id` in place of `user_id` where it had one.

| Tables today | Becomes |
| --- | --- |
| `users` | Split: `accounts` for the person, `memberships` for their place in an organization |
| `passkeys`, `auth_identities`, `login_challenges`, `sign_in_providers` | Kept, on the account or platform |
| `provider_sign_ins` | Kept. Also carries the organization a person is registering into |
| `account_links` | Split: invitations name a membership, recovery links name an account |
| `sessions` | Kept for browsers. The `agent_*` columns move to `agent_connections` |
| `account_permissions`, `management_grants`, `collection_management_grants`, `collection_groups`, `collection_preview_groups`, `collection_preview_items` | Replaced by `role_assignments` |
| `learner_groups` | `groups`, keyed. Its `permissions` become assignments |
| `group_members` | Keyed |
| `collections` | Keyed. `audience` becomes an assignment |
| `practice_set_drafts` | `practice_sets`, keyed. One id for the set across its releases, in place of a slug |
| `practice_set_questions`, `catalog_releases`, `catalog_questions`, `catalog_answer_keys`, `question_images`, `collection_exams` | Keyed. A release is named by its set and version |
| `catalog_question_search`, `material_search` | `material_search` is rebuilt, with the organization as a search term. The search of questions is gone with its page: people and the assistant find practice sets by title |
| `materials`, `material_files`, `material_sections`, `material_passages` | Keyed |
| `learning_lectures` | Keyed. Gains the revision submitted for review |
| `learnings`, `learning_modules`, `lecture_pages`, `lecture_media`, `lecture_narration`, `learning_guides` | Keyed |
| `lecture_progress`, `lecture_feedback` | Keyed |
| `attempts`, `attempt_items`, `attempt_answers`, `attempt_mutations` | Keyed |
| `stored_files`, `stored_file_uploads` | Keyed. The file's key starts with the organization |
| `stored_file_sweep` | Kept, on the platform |
| `rewritten_lectures` | New. The lectures whose clips the daily sweep looks at |
| `learning_boards` | `boards`, keyed. Keeps title, goal, place and size. Its revision and write token go in phase 3 |
| `board_items`, `tutor_proposals` | Replaced by board rooms in phase 3 |
| `board_images` | Keyed. From phase 3 it also records whether its board still uses the image, as the room reports |
| `tutor_conversations`, `tutor_turns`, `tutor_runs` | Replaced by `conversations`, `conversation_turns` and `assistant_runs`, one kind for [every page](assistant.md) |
| `active_tutor_runs`, `tutor_steers` | Removed. A conversation has one running row in `assistant_runs` |
| `ai_credentials`, `hosted_ai_profiles`, `ai_media_settings`, `ai_speech_voices`, `tutor_skills`, `hosted_ai_group_routes` | Keyed. `hosted_ai_profiles` becomes `ai_profiles`, and `hosted_ai_group_routes` becomes `ai_group_assignments`. The platform's optional default profile and key live in platform settings |
| `hosted_ai_settings`, `ai_trace_settings`, `site_language_settings`, `site_sign_in_settings`, `site_limits` | `organization_settings` and `ai_settings`, one row per organization |
| `ai_account_allowances`, `account_quotas`, `group_quotas`, `ai_daily_usage` | Keyed. The first two become `ai_member_allowances` and `member_quotas` |
| `manager_audit` | Split: `audit_log`, keyed, for what happens in an organization, also naming the agent connection. `platform_audit` for sign-in providers, account sign-in methods, organizations and recovery by operators |

New tables: `organizations`, `platform_settings`, `organization_limits`, `memberships`, `invitation_links`, `recovery_links`, `roles`, `role_permissions`, `role_assignments`, `resources`, `resource_scopes`, `agent_connections`, `lecture_reviews`, `narration_times`, `upload_grants`, `platform_audit`, `platform_ai_usage`, `room_cleanup`. Until phase 3, `board_items`, `tutor_proposals`, `active_tutor_runs` and `tutor_steers` stay, keyed.

## Starting fresh

**Nothing is carried over.** Phases 1 and 3 change the schema, and each starts from an empty database, file bucket and set of board rooms. The product has no conversion code, and none is written outside it.

So at each of these changes, everything on the site is gone unless someone adds it again: accounts and passkeys, courses, narration, AI keys, learners' progress, boards and conversations. The old database stays until the owner asks for it to be deleted.

A new deployment is set up like this:

```mermaid
flowchart LR
  A[Create the database<br/>from schema.sql] --> B[Deployment procedure<br/>issues the first operator's link]
  B --> C[Operator creates<br/>an organization]
  C --> D[Its Owner adds AI keys,<br/>groups and people]
  D --> E[Content: course packs,<br/>imports or agents]
```

Two existing tools change with the schema. The script that makes the first owner's link makes the first operator's instead. The course pack loader names the organization it loads into, so a course kept as a pack can be loaded again.

## Size

The Free plan allows a 500 MB database. `resources` and `resource_scopes` add a few small rows for each item, and longer keys add a little to every row. From phase 3, board content no longer counts, because it lives in the rooms. Phase 1 measures a sample course against the limit.
