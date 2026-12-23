-- An account: invited by staff (or created as an owner by a deployment operator), active once its invitation link is
-- claimed, and suspended by staff. Only an active account can hold a session. The email is contact data staff use to find
-- people, never a credential. Passkeys name the account by its WebAuthn user handle, a random value that is not its id.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'learner',
  status TEXT NOT NULL DEFAULT 'invited',
  webauthn_user_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(32)))),
  access_revision INTEGER NOT NULL DEFAULT 0 CHECK (access_revision >= 0),
  access_write_token TEXT,
  -- Learners can turn off saving full tutor conversations; run metadata is always kept for its retention period.
  save_ai_conversations INTEGER NOT NULL DEFAULT 1 CHECK (save_ai_conversations IN (0, 1))
);
CREATE UNIQUE INDEX users_email ON users(email COLLATE NOCASE);

CREATE TABLE account_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

-- An account's one-time link: an invitation while the account is invited, a recovery link once it is active. Only its
-- token's digest is kept. Issuing a new link replaces the account's previous one, and claiming it deletes it.
CREATE TABLE account_links (
  token_digest TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX account_links_expiry ON account_links(expires_at);

-- A WebAuthn credential that signs its account in. `credential_id` and `public_key` are base64url.
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK (counter >= 0),
  transports TEXT NOT NULL CHECK (json_valid(transports) AND json_type(transports) = 'array'),
  backed_up INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX passkeys_user ON passkeys(user_id, id);

-- A signed-in session: a browser's, or an agent's the account connected through the MCP server. An agent's session is
-- its connection: the agent columns say who it is, where its access went and how much it may do, so anything that ends
-- the session, such as expiry, revoking the account's sessions, suspending or deleting the account, or disconnecting the
-- agent in Settings, ends the connection. `agent_id` names the connection to the browser without revealing the token.
CREATE TABLE sessions (
  token_digest TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  agent_id TEXT UNIQUE,
  agent_client_name TEXT,
  agent_redirect_host TEXT,
  agent_access TEXT,
  agent_created_at INTEGER,
  CHECK ((agent_id IS NULL) = (agent_client_name IS NULL) AND (agent_id IS NULL) = (agent_redirect_host IS NULL)
    AND (agent_id IS NULL) = (agent_access IS NULL) AND (agent_id IS NULL) = (agent_created_at IS NULL))
);
CREATE INDEX sessions_user ON sessions(user_id, agent_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

-- An external OpenID Connect provider the owner offers for signing in (Site → Sign-in), its client secret sealed with
-- CONFIG_ENCRYPTION_KEY. Linked identities name their provider by issuer, so removing a provider pauses their sign-ins
-- and adding the same issuer back restores them.
CREATE TABLE sign_in_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  issuer TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL,
  emails_verified INTEGER NOT NULL CHECK (emails_verified IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT;

-- An identity at a sign-in provider (its issuer and subject), linked to one account by claiming the account's one-time
-- link, from Settings, or by registering, and never by email. The email is what the provider reported, kept to tell
-- links apart.
CREATE TABLE auth_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  email TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  UNIQUE (issuer, subject)
);
CREATE INDEX auth_identities_user ON auth_identities(user_id, id);

-- A provider sign-in in progress, bound to the browser that started it by the digest of its provider cookie and found by
-- its OAuth state: signing in, claiming the one-time link whose token digest it keeps, or linking the identity to the
-- account `user_id` that was signed in. The SPA path to return to is kept here, not in the browser.
CREATE TABLE provider_sign_ins (
  state_digest TEXT PRIMARY KEY,
  browser_digest TEXT NOT NULL,
  provider TEXT NOT NULL REFERENCES sign_in_providers(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  link_digest TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK ((purpose = 'claim') = (link_digest IS NOT NULL) AND (purpose = 'link') = (user_id IS NOT NULL))
);
CREATE INDEX provider_sign_ins_expiry ON provider_sign_ins(expires_at);
CREATE INDEX provider_sign_ins_user ON provider_sign_ins(user_id);
CREATE INDEX provider_sign_ins_provider ON provider_sign_ins(provider);

-- A WebAuthn ceremony in progress, bound to the browser that started it by the digest of its sign-in cookie: a sign-in
-- (no account), or a passkey registration for `user_id` through a link or in Settings. Starting another replaces it.
CREATE TABLE login_challenges (
  browser_digest TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX login_challenges_user ON login_challenges(user_id);
CREATE INDEX login_challenges_expiry ON login_challenges(expires_at);

CREATE TABLE learner_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- Learner permissions; the Worker accepts only known values.
  permissions TEXT NOT NULL CHECK (json_valid(permissions) AND json_type(permissions) = 'array'),
  permission_revision INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES learner_groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user ON group_members(user_id, group_id);

CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  audience TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  published_at INTEGER,
  archived_at INTEGER,
  -- What preview members read on how to get access when they open the collection's paid content.
  paid_note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX collections_title ON collections(title COLLATE NOCASE, id);

CREATE TABLE collection_groups (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES learner_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (collection_id, group_id)
);
CREATE INDEX collection_groups_group ON collection_groups(group_id);

-- A collection's free preview, apart from its audience: the learner groups whose members read the preview items while the
-- collection is published and live, and those items. An item is a practice set by slug (so it spans the set's releases),
-- an exam, a study material, or a module of one of the collection's staff learnings, by id; saving the preview checks
-- that each belongs to the collection. A module's item goes with its module; a collection's exams and materials are never
-- deleted, only withdrawn.
CREATE TABLE collection_preview_groups (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES learner_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (collection_id, group_id)
);
CREATE INDEX collection_preview_groups_group ON collection_preview_groups(group_id);
CREATE TABLE collection_preview_items (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  PRIMARY KEY (collection_id, kind, item_id)
);
CREATE INDEX collection_preview_items_item ON collection_preview_items(kind, item_id);

-- A practice set's draft: its title and revision, with its questions in `practice_set_questions`. Each save request
-- advances the revision; `write_token` marks the request that last wrote the draft, so its question rows change in the
-- same batch only when the draft's own write succeeded. `exam_only` says the set is for exams only, which each release
-- keeps as it was published (`catalog_releases.exam_only`).
CREATE TABLE practice_set_drafts (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  title TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  published_revision INTEGER,
  write_token TEXT,
  exam_only INTEGER NOT NULL DEFAULT 0 CHECK (exam_only IN (0, 1))
);
CREATE INDEX practice_set_drafts_collection ON practice_set_drafts(collection_id);

-- The questions of a practice set's draft, in `position` order (then by id, as a save of several requests may leave two
-- at one position until its last request). `item` is the whole item with its key; `view` what learners see of it
-- (`itemView`) and `terms` the words Search finds it by (its prompt and options), both kept as the question is saved, so
-- publishing copies rows. The image is a stored file of the collection (`question_images`), with its description.
CREATE TABLE practice_set_questions (
  practice_set_id TEXT NOT NULL REFERENCES practice_set_drafts(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  item TEXT NOT NULL CHECK (json_valid(item)),
  view TEXT NOT NULL CHECK (json_valid(view)),
  terms TEXT NOT NULL,
  image_id TEXT,
  image_description TEXT,
  CHECK ((image_id IS NULL) = (image_description IS NULL)),
  PRIMARY KEY (practice_set_id, id)
);
CREATE INDEX practice_set_questions_order ON practice_set_questions(practice_set_id, position, id);
CREATE INDEX practice_set_questions_image ON practice_set_questions(image_id) WHERE image_id IS NOT NULL;

-- A release of a practice set: its questions as published (`catalog_questions`), which learners practise at its latest
-- version. An exam-only release (`exam_only`) is asked by its collection's exams alone: Practice, Search, the tutor and
-- lecture checkpoints leave it out (`practisedRelease`).
CREATE TABLE catalog_releases (
  id INTEGER PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  slug TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  publication_id TEXT UNIQUE,
  exam_only INTEGER NOT NULL DEFAULT 0 CHECK (exam_only IN (0, 1)),
  UNIQUE (slug, version)
);
CREATE INDEX catalog_releases_collection ON catalog_releases(collection_id);

-- Every stored file (workers/src/platform/stored-objects.ts) lives in the one private R2 bucket FILES under its key, and
-- is claimed here with its kind, its size and the upload time of its bytes; the size counts toward the stored files of
-- the learner whose kind's row names it (`fileUse`). The bytes are stored first and the claim written within
-- their claim window, in the batch that writes the kind's own row naming the key; the daily sweep deletes claims past the
-- window that nothing uses, with the kinds' rows naming them, then the objects no claim names.
CREATE TABLE stored_files (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX stored_files_created ON stored_files(created_at);

-- Stored files uploading in R2 multipart parts (`beginParts` in stored-objects.ts), each with its R2 upload id, the tag
-- the Worker set on that upload (its object's `customMetadata.upload`, by which a retried completion knows it), its kind,
-- the owner its kind names (`owner`, such as a collection or a learner's learning) and its media type and size. Its parts
-- go to that upload alone; completing it stores and claims the file and ends the row, and the daily sweep aborts uploads
-- left past the claim window.
CREATE TABLE stored_file_uploads (
  key TEXT PRIMARY KEY,
  upload_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  kind TEXT NOT NULL,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX stored_file_uploads_created ON stored_file_uploads(created_at);

-- Where the daily sweep of stored objects (`sweepStoredFiles` in stored-objects.ts) stopped listing R2: the last key it
-- judged, from which the next run lists on, or NULL to list from the first key. One row.
CREATE TABLE stored_file_sweep (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  after TEXT
) STRICT;
INSERT INTO stored_file_sweep (id, after) VALUES (1, NULL);

-- A learning: a syllabus of modules and lectures built on one collection's materials and question banks. A
-- collection can hold several. A staff learning (no owner) reaches the collection audience once published; a learning an
-- account creates for itself is private to it and published as it is saved. `write_token` marks the syllabus order an
-- author's request claimed, so the statements of that one guarded batch apply together or not at all.
CREATE TABLE learnings (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  write_token TEXT,
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX learnings_collection ON learnings(collection_id);
CREATE INDEX learnings_owner ON learnings(owner_id);

-- The syllabus: modules, each holding lectures. A withdrawn module hides the lectures published in it. A module's and a
-- lecture's place (`$.position` in the draft, from 1 among its siblings) is the server's: a new one is appended, and only
-- the syllabus order moves it.
CREATE TABLE learning_modules (
  id TEXT PRIMARY KEY,
  learning_id TEXT NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  UNIQUE (id, learning_id),
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX learning_modules_learning ON learning_modules(learning_id);
CREATE TRIGGER learning_modules_unpreviewed AFTER DELETE ON learning_modules BEGIN DELETE FROM collection_preview_items WHERE kind = 'module' AND item_id = old.id; END;

-- A lecture teaches one lesson (a board its author builds in steps) under its title, with objectives, cited sections and
-- a practice checkpoint. `$.lesson` is the lesson's header (its version, language and macros), null until a lesson is
-- written; its pages are rows of `lecture_pages`. Saving its details or its lesson advances the one revision, and
-- publishing copies the draft and its pages. `module_id` is where the draft sits;
-- learners find the lecture under `published_module_id`, the module it was published in, so moving a draft changes
-- nothing for learners until it is published again. A module goes only while no lecture is published in it, which that
-- key enforces; a lecture whose draft sits in a deleted module goes with it. `write_token` marks the lesson save that last
-- wrote the draft, so its page rows change in the same batch only under it.
CREATE TABLE learning_lectures (
  id TEXT PRIMARY KEY,
  learning_id TEXT NOT NULL,
  module_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  published_module_id TEXT REFERENCES learning_modules(id),
  write_token TEXT,
  FOREIGN KEY (module_id, learning_id) REFERENCES learning_modules(id, learning_id) ON DELETE CASCADE,
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK ((published_revision IS NULL) = (published_module_id IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX learning_lectures_learning ON learning_lectures(learning_id);
CREATE INDEX learning_lectures_module ON learning_lectures(module_id);
CREATE INDEX learning_lectures_published_module ON learning_lectures(published_module_id);

-- The pages of a lecture's lesson, one row each, in the lesson's `copy`: the author's draft, or the publication learners
-- read, which publishing replaces with the draft's pages. `position` orders a copy's pages from 0; `id` is the page's own
-- id (`$.id` of `page`), unique in its copy. `bytes` is the page's size, which a draft page of a learner's own learning
-- counts toward their stored text (`textUse`), summed from `lecture_pages_bytes` without reading the pages.
CREATE TABLE lecture_pages (
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  copy TEXT NOT NULL CHECK (copy IN ('draft', 'publication')),
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  page TEXT NOT NULL CHECK (json_valid(page) AND json_extract(page, '$.id') = id),
  bytes INTEGER GENERATED ALWAYS AS (length(CAST(page AS BLOB))) VIRTUAL,
  PRIMARY KEY (lecture_id, copy, id)
) STRICT;
CREATE INDEX lecture_pages_order ON lecture_pages(lecture_id, copy, position);
CREATE INDEX lecture_pages_bytes ON lecture_pages(lecture_id, copy, bytes);
-- Publishing a lecture (a new `published_revision`) replaces its publication's pages with its draft's, so every way of
-- publishing records the pages of the revision it publishes; withdrawing it removes them.
CREATE TRIGGER lecture_pages_published AFTER UPDATE OF published_revision ON learning_lectures
  WHEN new.published_revision IS NOT old.published_revision BEGIN
  DELETE FROM lecture_pages WHERE lecture_id = new.id AND copy = 'publication';
  INSERT INTO lecture_pages (lecture_id, copy, id, position, page)
    SELECT lecture_id, 'publication', id, position, page FROM lecture_pages
    WHERE lecture_id = new.id AND copy = 'draft' AND new.published_revision IS NOT NULL;
END;

-- The files authors add to a lecture's lesson, stored files (see `stored_files`), each for the kind of lesson object that
-- shows it (`kind`: an image or an animation, `lessonMedia`), used while the draft or the publication of their lecture
-- shows them through an object of that kind.
CREATE TABLE lecture_media (
  id TEXT PRIMARY KEY REFERENCES stored_files(key) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  kind TEXT NOT NULL
) STRICT;
CREATE INDEX lecture_media_lecture ON lecture_media(lecture_id);

-- The narration clips a lecture's lessons say, stored files (see `stored_files`) keyed by their content: the SHA-256 of
-- the speech provider, model, voice, the lesson's language and its text (`said`), one part of a step's narration split
-- between sentences (`speechParts`), so lectures share identical clips.
-- A clip is used while the draft or the publication of a lecture naming it says its text; its claim outlives the
-- lectures naming it until the sweep, so a lecture saying the same text meanwhile names the clip again.
CREATE TABLE lecture_narration (
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  clip TEXT NOT NULL REFERENCES stored_files(key) ON DELETE CASCADE,
  said TEXT NOT NULL,
  PRIMARY KEY (lecture_id, clip)
) STRICT;
CREATE INDEX lecture_narration_clip ON lecture_narration(clip);
-- When each word of a clip is said, for steps timed by phrases of their narration: `encodeClipTimes`, copied from the
-- metadata of the clip's own bytes as it is claimed. A clip without a row has no word times that can be trusted.
CREATE TABLE narration_times (
  clip TEXT PRIMARY KEY REFERENCES stored_files(key) ON DELETE CASCADE,
  words TEXT NOT NULL
) STRICT;

-- The teaching guide the tutor follows in one learning.
CREATE TABLE learning_guides (
  learning_id TEXT PRIMARY KEY REFERENCES learnings(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  instructions TEXT NOT NULL,
  published_revision INTEGER,
  publication TEXT,
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);

-- Where a learner is in a lecture's lesson at the published revision `revision`: how many of its steps are on their board
-- (`step`). `completed` once they reached the last step with every question stop answered (their lesson attempt's
-- answers, see `attempts`); it stays
-- set at that revision when they go back. A save at a newer published revision replaces the row, completion included.
CREATE TABLE lecture_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  step INTEGER NOT NULL CHECK (step >= 0),
  completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
  PRIMARY KEY (user_id, lecture_id)
);
CREATE INDEX lecture_progress_lecture ON lecture_progress(lecture_id);

-- What a learner told the site about a lecture (`LectureFeedbackInput`): its kind and message, and where in the lesson they
-- were, at the published revision they read (`page` from 1, `step` on that page from 0). The site's owner reads it without
-- who sent it; it goes with the learner's account or the lecture.
CREATE TABLE lecture_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  page INTEGER NOT NULL CHECK (page >= 1),
  step INTEGER NOT NULL CHECK (step >= 0),
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX lecture_feedback_newest ON lecture_feedback(created_at, id);
CREATE INDEX lecture_feedback_user ON lecture_feedback(user_id, created_at);
CREATE INDEX lecture_feedback_lecture ON lecture_feedback(lecture_id);

CREATE TABLE catalog_questions (
  release_id INTEGER NOT NULL REFERENCES catalog_releases(id),
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  -- The question's item as learners see it before answering (`itemView`): no key.
  item TEXT NOT NULL CHECK (json_valid(item)),
  -- The question's image, a stored file, and the description read in its place.
  image_id TEXT,
  image_description TEXT,
  -- The words Search finds the question by (its set's title, prompt and options), as `catalog/material-text.ts` segments them.
  terms TEXT NOT NULL,
  CHECK ((image_id IS NULL) = (image_description IS NULL)),
  PRIMARY KEY (release_id, id),
  UNIQUE (release_id, position)
);

CREATE INDEX catalog_questions_image ON catalog_questions(image_id) WHERE image_id IS NOT NULL;
-- `catalog_question_search` indexes the questions' terms by rowid, as `material_search` indexes passages.
CREATE VIRTUAL TABLE catalog_question_search USING fts5(terms, content = 'catalog_questions');
CREATE TRIGGER catalog_questions_indexed AFTER INSERT ON catalog_questions BEGIN INSERT INTO catalog_question_search (rowid, terms) VALUES (new.rowid, new.terms); END;
CREATE TRIGGER catalog_questions_unindexed AFTER DELETE ON catalog_questions BEGIN INSERT INTO catalog_question_search (catalog_question_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); END;
CREATE TRIGGER catalog_questions_reindexed AFTER UPDATE ON catalog_questions BEGIN INSERT INTO catalog_question_search (catalog_question_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); INSERT INTO catalog_question_search (rowid, terms) VALUES (new.rowid, new.terms); END;

-- Practice question images, stored files (see `stored_files`) uploaded by staff to a collection before a draft names them,
-- and used while a draft of their collection or a release names them.
CREATE TABLE question_images (
  id TEXT PRIMARY KEY REFERENCES stored_files(key) ON DELETE CASCADE,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE
);
CREATE INDEX question_images_collection ON question_images(collection_id);

-- The whole item of each released question, with its key: correct options or accepted answers, the reference answer,
-- feedback per option and the explanation. Learners read it only with `practice.answers` (`answerKeyShown`).
CREATE TABLE catalog_answer_keys (
  release_id INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  item TEXT NOT NULL CHECK (json_valid(item)),
  PRIMARY KEY (release_id, question_id),
  FOREIGN KEY (release_id, question_id) REFERENCES catalog_questions(release_id, id)
);

-- Mock exams staff define on a collection. `draft` and `publication` hold the exam's terms: title, minutes, pass mark and
-- sections, each drawing a number of questions from one of the collection's practice sets by slug.
CREATE TABLE collection_exams (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX collection_exams_collection ON collection_exams(collection_id);

-- A learner's attempt: one run of items, each a slot of `attempt_items` whose answers are graded once into
-- `attempt_answers` (after Moodle's question usages, attempts and steps). Every graded answer is an answer of an attempt.
-- `mode` says what it runs, and `collection_id` is the collection that governs access to it:
--   'sequential', 'random' or 'mistakes' at a practice set release (`release_id`), from a lecture's checkpoint when
--     `checkpoint` (`lecture_id`, the lecture that started it, which the attempt outlives);
--   'mistakes' of a learning (`learning_id`): the learner's open mistakes in its lessons and checkpoints;
--   'exam' at an exam (`exam_id`), keeping the exam's terms as they were when it started, over at `deadline_at` even if
--     never submitted;
--   'lesson': the question stops of a lecture's lesson at one published revision (`lesson_lecture_id`,
--     `lesson_revision`), one per learner, lecture and revision, its slots added as the learner meets them. It goes with
--     its lecture.
CREATE TABLE attempts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  release_id INTEGER REFERENCES catalog_releases(id),
  exam_id TEXT REFERENCES collection_exams(id),
  learning_id TEXT REFERENCES learnings(id) ON DELETE CASCADE,
  lesson_lecture_id TEXT REFERENCES learning_lectures(id) ON DELETE CASCADE,
  lesson_revision INTEGER CHECK (lesson_revision >= 0),
  status TEXT NOT NULL,
  mode TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  write_token TEXT,
  start_digest TEXT,
  updated_at INTEGER NOT NULL,
  -- Checkpoint completion rules outlive the lecture link.
  checkpoint INTEGER NOT NULL CHECK (checkpoint IN (0, 1)),
  lecture_id TEXT REFERENCES learning_lectures(id) ON DELETE SET NULL,
  -- The exam's title and pass mark when the attempt started, when it started and when it ends; null for practice.
  exam_title TEXT,
  pass_percent INTEGER,
  started_at INTEGER,
  deadline_at INTEGER CHECK (deadline_at > started_at),
  CHECK ((mode = 'exam') = (exam_id IS NOT NULL AND started_at IS NOT NULL AND deadline_at IS NOT NULL AND pass_percent IS NOT NULL
    AND exam_title IS NOT NULL)),
  CHECK ((mode = 'lesson') = (lesson_lecture_id IS NOT NULL AND lesson_revision IS NOT NULL)),
  CHECK ((lesson_lecture_id IS NULL) = (lesson_revision IS NULL)),
  -- A practice mode runs a release or, practising mistakes, a learning; an exam or a lesson runs neither.
  CHECK (CASE WHEN mode IN ('exam', 'lesson') THEN release_id IS NULL AND learning_id IS NULL
    ELSE (release_id IS NULL) = (learning_id IS NOT NULL) AND (learning_id IS NULL OR mode = 'mistakes') END),
  CHECK (checkpoint = 0 OR release_id IS NOT NULL),
  CHECK (lecture_id IS NULL OR checkpoint = 1),
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, lesson_lecture_id, lesson_revision)
);
CREATE INDEX attempts_history ON attempts(user_id, updated_at DESC, id DESC);
CREATE INDEX attempts_lecture ON attempts(lecture_id);
CREATE INDEX attempts_exam ON attempts(exam_id);
CREATE INDEX attempts_collection ON attempts(collection_id);
CREATE INDEX attempts_release ON attempts(release_id);
CREATE INDEX attempts_learning ON attempts(learning_id);
CREATE INDEX attempts_lesson ON attempts(lesson_lecture_id);

-- The items one attempt asks, its slots, in order (`position`, which `attempts.position` refers to). An item is a question
-- of a practice set release (`release_id`, `question_id`) or a question stop of a lecture's lesson at one published
-- revision (`lecture_id`, `lecture_revision`, `question_id`: the question object's id in the lesson). An item is the same
-- across its set's releases and its lecture's revisions: a practice set's question by its set's slug and its id, a
-- lesson's question by its lecture and its id.
CREATE TABLE attempt_items (
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  release_id INTEGER,
  lecture_id TEXT REFERENCES learning_lectures(id) ON DELETE CASCADE,
  lecture_revision INTEGER CHECK (lecture_revision >= 0),
  question_id TEXT NOT NULL,
  CHECK ((release_id IS NULL) = (lecture_id IS NOT NULL)),
  CHECK ((lecture_id IS NULL) = (lecture_revision IS NULL)),
  PRIMARY KEY (user_id, attempt_id, position),
  UNIQUE (user_id, attempt_id, release_id, question_id),
  UNIQUE (user_id, attempt_id, lecture_id, question_id),
  FOREIGN KEY (user_id, attempt_id) REFERENCES attempts(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (release_id, question_id) REFERENCES catalog_questions(release_id, id)
);
-- A learner's answers to one item across attempts, for their mistakes.
CREATE INDEX attempt_items_question ON attempt_items(user_id, question_id);
CREATE INDEX attempt_items_release ON attempt_items(release_id, question_id);
CREATE INDEX attempt_items_lecture ON attempt_items(lecture_id);

-- The graded answers to an attempt's items, in the order given (`submission_order`): the learner's `ItemResponse`, whether
-- it is right, and the tutor's judgement of a written answer. Practice answers an item once; an exam answer may be
-- replaced until the exam is over, which gives it a new `submission_order`; a lesson's question stop records each
-- distinct response once, misses included, up to `lessonAnswerLimits.perQuestion`.
CREATE TABLE attempt_answers (
  submission_order INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  response TEXT NOT NULL CHECK (json_valid(response)),
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  ai_feedback TEXT,
  answered_at INTEGER NOT NULL,
  UNIQUE (user_id, attempt_id, position, response),
  FOREIGN KEY (user_id, attempt_id, position) REFERENCES attempt_items(user_id, attempt_id, position) ON DELETE CASCADE
);

CREATE TABLE attempt_mutations (
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  mutation_id TEXT NOT NULL,
  action_digest TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, attempt_id, mutation_id),
  FOREIGN KEY (user_id, attempt_id) REFERENCES attempts(user_id, id) ON DELETE CASCADE
);
CREATE INDEX mutations_age ON attempt_mutations(created_at);

-- One record per tutor run, of every kind: its models, tools, retrieval references and status, for evaluation. The run's
-- lifecycle is tutor/run.ts. A run is removed after the site's trace retention; the conversation turn it answered stays.
CREATE TABLE tutor_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  -- The interface language the learner asked in; the reply is written in it.
  locale TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  status INTEGER,
  trace TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(trace)),
  -- Prompts, tool activity and reply; kept only while the learner allows saving AI conversations.
  content TEXT CHECK (content IS NULL OR json_valid(content))
);
CREATE INDEX tutor_runs_started ON tutor_runs(started_at);
CREATE INDEX tutor_runs_user ON tutor_runs(user_id);

-- One inbox per active inference, shared by all tutor conversations. `conversation_id` names the conversation the run
-- answers in, which its first turn creates when the run is recorded.
CREATE TABLE active_tutor_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'running',
  UNIQUE (id, user_id)
) STRICT;
CREATE INDEX active_tutor_runs_expiry ON active_tutor_runs(expires_at);
CREATE INDEX active_tutor_runs_user ON active_tutor_runs(user_id);
CREATE TABLE tutor_steers (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  claimed_at INTEGER,
  FOREIGN KEY (run_id, user_id) REFERENCES active_tutor_runs(id, user_id) ON DELETE CASCADE
) STRICT;
CREATE INDEX tutor_steers_run ON tutor_steers(run_id, id);

-- Site-wide retention for tutor run records (traces and saved run content), set by the owner under Data & privacy.
-- It never removes conversations or their turns.
-- The site's one retention setting, seeded with aiTraceRetentionLimits.defaultDays at revision 0.
CREATE TABLE ai_trace_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_days INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0)
) STRICT;
INSERT INTO ai_trace_settings (id, retention_days, revision) VALUES (1, 30, 0);


-- Interface languages offered to visitors and the single language of the site's content: one row, seeded with
-- defaultSiteLanguages (every supported locale offered, English as default and content language) at revision 0.
CREATE TABLE site_language_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled_locales TEXT NOT NULL CHECK (json_valid(enabled_locales) AND json_type(enabled_locales) = 'array'),
  default_locale TEXT NOT NULL,
  content_locale TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0)
) STRICT;
INSERT INTO site_language_settings (id, enabled_locales, default_locale, content_locale, revision)
VALUES (1, '["zh","en","ja","ko","es","fr","de","ru","ar"]', 'en', 'en', 0);

-- Whether a sign-in with a provider identity linked to no account creates an active account with no permissions of its own,
-- for a provider-verified email in one of the allowed domains (any when empty), and the learner group it joins, if any.
-- One row that only an owner changes; off at first.
CREATE TABLE site_sign_in_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  registration INTEGER NOT NULL CHECK (registration IN (0, 1)),
  allowed_domains TEXT NOT NULL CHECK (json_valid(allowed_domains) AND json_type(allowed_domains) = 'array'),
  registration_group_id TEXT REFERENCES learner_groups(id) ON DELETE SET NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0)
) STRICT;
INSERT INTO site_sign_in_settings (id, registration, allowed_domains, revision) VALUES (1, 0, '[]', 0);

CREATE TABLE manager_audit (
  id INTEGER PRIMARY KEY,
  actor_id TEXT NOT NULL,
  -- The connected agent that acted for the account, by its name at the time; null when the person acted.
  agent_name TEXT,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);
-- The audit log names a deleted account, or one whose invitation was revoked, by what its removal recorded.
CREATE INDEX manager_audit_deleted_accounts ON manager_audit(target_id) WHERE action IN ('account.deleted', 'account.invitation_revoked');
CREATE TABLE management_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id TEXT REFERENCES learner_groups(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  UNIQUE (user_id, group_id, permission)
);
CREATE UNIQUE INDEX management_grants_global ON management_grants(user_id, permission) WHERE group_id IS NULL;
CREATE INDEX management_grants_group ON management_grants(group_id) WHERE group_id IS NOT NULL;

CREATE TABLE collection_management_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, collection_id, permission)
);
CREATE INDEX collection_management_grants_collection ON collection_management_grants(collection_id);

-- A provider API key staff entered in Manage -> AI, sealed with CONFIG_ENCRYPTION_KEY to its id and endpoint
-- (platform/secrets.ts). Model profiles and media capabilities name it and use its endpoint; it is deleted only while
-- nothing names it.
CREATE TABLE ai_credentials (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  name TEXT NOT NULL,
  sealed_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (endpoint, name)
) STRICT;

-- A named model profile: a text provider, the key it connects with and its request settings (hostedAiProfileLimits).
CREATE TABLE hosted_ai_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  provider TEXT NOT NULL,
  credential_id TEXT NOT NULL REFERENCES ai_credentials(id),
  model TEXT NOT NULL,
  max_tokens INTEGER CHECK (max_tokens > 0),
  temperature REAL,
  top_p REAL,
  reasoning_effort TEXT,
  timeout_seconds INTEGER NOT NULL,
  retries INTEGER NOT NULL CHECK (retries >= 0)
) STRICT;
CREATE INDEX hosted_ai_profiles_credential ON hosted_ai_profiles(credential_id);

-- The media capabilities the site offers (speech, transcription, images), each with its provider, key, model and voice.
CREATE TABLE ai_media_settings (
  capability TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  credential_id TEXT NOT NULL REFERENCES ai_credentials(id),
  model TEXT NOT NULL,
  voice TEXT
) STRICT;
CREATE INDEX ai_media_settings_credential ON ai_media_settings(credential_id);

-- The speech capability's voice for one language (`AiSpeechVoice`), by its primary subtag: speech in that language,
-- lecture narration and read aloud alike, uses it in place of the capability's voice, at its pace (a multiple of the
-- voice's own, 1 for its own). Saved and removed with speech.
CREATE TABLE ai_speech_voices (
  language TEXT PRIMARY KEY,
  voice TEXT NOT NULL,
  speed REAL NOT NULL DEFAULT 1
) STRICT;

-- The site's one AI setting, seeded at revision 0 with no default profile and aiUsageLimits.defaultDailyTokens. Its
-- revision guards every change to the AI configuration: keys, profiles, media capabilities, group assignments, the default
-- daily allowance and the system prompt.
CREATE TABLE hosted_ai_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  -- The site default profile; NULL until one is chosen, when learners without a group assignment have no model.
  active_profile TEXT REFERENCES hosted_ai_profiles(id),
  -- The default daily tutor allowance, for learners without a group or personal allowance; 0 means no tutor.
  daily_tokens INTEGER NOT NULL CHECK (daily_tokens >= 0),
  -- The site's system prompt, sent first with every text-model request; empty sends none.
  system_prompt TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO hosted_ai_settings (id, revision, active_profile, daily_tokens) VALUES (1, 0, NULL, 200000);

-- An account's own daily tutor allowance, set in Users; it applies before the account's group and the site default.
CREATE TABLE ai_account_allowances (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  daily_tokens INTEGER NOT NULL CHECK (daily_tokens >= 0)
) STRICT;

-- The site's limits, one row only an owner changes (Site -> Limits), seeded with siteLimitDefaults and
-- learnerQuotaDefaults at revision 0: the largest file anyone uploads, how much of a board the tutor reads with each
-- question, and the quotas of an account with none of its own and none from a learner group (platform/quotas.ts).
CREATE TABLE site_limits (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  upload_bytes INTEGER NOT NULL,
  tutor_board_tokens INTEGER NOT NULL,
  tutor_object_chars INTEGER NOT NULL,
  file_bytes INTEGER NOT NULL,
  text_bytes INTEGER NOT NULL,
  learnings INTEGER NOT NULL,
  boards INTEGER NOT NULL,
  answer_chars INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0)
) STRICT;
INSERT INTO site_limits (id, upload_bytes, tutor_board_tokens, tutor_object_chars, file_bytes, text_bytes, learnings, boards, answer_chars, revision)
VALUES (1, 25165824, 8000, 600, 268435456, 4194304, 20, 50, 2000, 0);

-- An account's own quotas, set by the owner in Users; they apply before its learner groups' and the site default.
CREATE TABLE account_quotas (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  file_bytes INTEGER NOT NULL,
  text_bytes INTEGER NOT NULL,
  learnings INTEGER NOT NULL,
  boards INTEGER NOT NULL,
  answer_chars INTEGER NOT NULL
) STRICT;

-- A learner group's quotas, set by the owner on the group. An account in several groups with quotas gets those of the one
-- with the lowest priority, ties broken by the lowest group id (`groupSetting`, the rule of the AI group assignments).
CREATE TABLE group_quotas (
  group_id TEXT PRIMARY KEY REFERENCES learner_groups(id) ON DELETE CASCADE,
  priority INTEGER NOT NULL,
  file_bytes INTEGER NOT NULL,
  text_bytes INTEGER NOT NULL,
  learnings INTEGER NOT NULL,
  boards INTEGER NOT NULL,
  answer_chars INTEGER NOT NULL
) STRICT;
CREATE INDEX group_quotas_order ON group_quotas(priority, group_id);

-- Tutor tokens (input and output) each account used per UTC day, including staff skill trials.
CREATE TABLE ai_daily_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Days since the Unix epoch, in UTC.
  day INTEGER NOT NULL,
  tokens INTEGER NOT NULL CHECK (tokens >= 0),
  PRIMARY KEY (user_id, day)
) STRICT;

-- Tutor skills: the tutor sees each enabled skill's name and description and loads its instructions with use_skill.
-- AI configuration editors manage them; tutorSkillLimits bounds the fields and how many are enabled.
CREATE TABLE tutor_skills (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  markdown TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  updated_at INTEGER NOT NULL
) STRICT;

-- A learner group's model profile and daily tutor allowance. A learner in several assigned groups gets both from the one
-- with the lowest priority, ties broken by the lowest group id (ai/learner-model.ts).
CREATE TABLE hosted_ai_group_routes (
  group_id TEXT PRIMARY KEY REFERENCES learner_groups(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES hosted_ai_profiles(id),
  priority INTEGER NOT NULL,
  daily_tokens INTEGER NOT NULL CHECK (daily_tokens >= 0)
) STRICT;
CREATE INDEX hosted_ai_group_routes_profile ON hosted_ai_group_routes(profile_id);
CREATE INDEX hosted_ai_group_routes_order ON hosted_ai_group_routes(priority, group_id);

-- A learner's boards inside a learning: the boards of their own, titled and with a goal (a Mistake board among them), and
-- their board on a lecture, the learner layer over its lesson's pages, which takes the lecture's title and goes with it.
-- Its items are rows of `board_items`. A write of items moves `revision` on and sets `write_token`, which the batch's
-- item statements require, so they apply only with the guarded write that admitted them; they keep `item_bytes`, the
-- size of its items, which counts toward the learner's stored text without reading the items.
CREATE TABLE learning_boards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_id TEXT NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  -- The lecture a lecture's board is about; null for the learner's own boards.
  lecture_id TEXT REFERENCES learning_lectures(id) ON DELETE CASCADE,
  title TEXT,
  goal TEXT NOT NULL DEFAULT '',
  details_revision INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  item_bytes INTEGER NOT NULL DEFAULT 0 CHECK (item_bytes >= 0),
  -- 1 for a Mistake board: a board of the learner's own laid out from their open mistakes in the learning when they made it.
  mistakes INTEGER NOT NULL DEFAULT 0 CHECK (mistakes IN (0, 1)),
  CHECK ((lecture_id IS NULL) = (title IS NOT NULL)),
  CHECK (lecture_id IS NULL OR (goal = '' AND mistakes = 0)),
  UNIQUE (user_id, lecture_id)
);
CREATE INDEX learning_boards_owner ON learning_boards(user_id, learning_id, id);
CREATE INDEX learning_boards_lecture ON learning_boards(lecture_id);
CREATE INDEX learning_boards_learning ON learning_boards(learning_id);

-- The items of a board, one row each (`BoardItem` without its evidence, under its id), in board order: by id, as items
-- are UUIDv7s made in the order they are drawn. `evidence` holds the sources a tutor item the learner kept rests on,
-- written by the Worker alone; null for the learner's own items. `media` names the stored image of an image item.
CREATE TABLE board_items (
  board_id TEXT NOT NULL REFERENCES learning_boards(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  item TEXT NOT NULL CHECK (json_valid(item) AND json_type(item) = 'object' AND json_extract(item, '$.id') = id),
  evidence TEXT CHECK (evidence IS NULL OR (json_valid(evidence) AND json_type(evidence) = 'array')),
  media TEXT GENERATED ALWAYS AS (json_extract(item, '$.media')) VIRTUAL,
  -- Independent 31-bit contributions to the fingerprint of hidden evidence-bearing items.
  visibility_a INTEGER NOT NULL DEFAULT (random() >> 33),
  visibility_b INTEGER NOT NULL DEFAULT (random() >> 33),
  PRIMARY KEY (board_id, id)
) WITHOUT ROWID;
CREATE INDEX board_items_evidence ON board_items(board_id) WHERE evidence IS NOT NULL;
CREATE INDEX board_items_media ON board_items(board_id, media) WHERE media IS NOT NULL;

-- Materials (design/learning.md §8), one store for both scopes: a collection's material (`collection_id`), which staff
-- edit as a `draft` at `revision` and publish as `publication` at `published_revision`, and a learner's own material in a
-- learning (`user_id`, `learning_id`), private to them, which has no draft: it is added once as its publication at
-- revision 0 and never changes, so its id and revision name its text. Readers read `publication` alone. Its details are a
-- `MaterialDetails` (title, citation details and the original file, `$.file`); its sections are rows of
-- `material_sections` at their revision. A save writes its details as `pending` for `pending_revision` under the token
-- `pending_save`, then its sections in batches; the last batch makes it the draft (a learner's own: the publication).
-- Until then readers read the revision before it; a collection material's first save has no draft yet. A save left
-- unfinished past the claim window is swept with its rows.
CREATE TABLE materials (
  id TEXT PRIMARY KEY,
  collection_id TEXT REFERENCES collections(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  learning_id TEXT REFERENCES learnings(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT CHECK (draft IS NULL OR json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  pending TEXT CHECK (pending IS NULL OR json_valid(pending)),
  pending_revision INTEGER,
  pending_save TEXT,
  pending_at INTEGER,
  CHECK ((collection_id IS NULL) = (user_id IS NOT NULL)),
  CHECK ((user_id IS NULL) = (learning_id IS NULL)),
  CHECK (collection_id IS NOT NULL OR draft IS NULL),
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision),
  CHECK (user_id IS NULL OR (revision = 0 AND COALESCE(published_revision, 0) = 0)),
  CHECK ((pending IS NULL) = (pending_save IS NULL) AND (pending IS NULL) = (pending_revision IS NULL) AND (pending IS NULL) = (pending_at IS NULL)),
  CHECK (pending IS NOT NULL OR draft IS NOT NULL OR publication IS NOT NULL)
);
CREATE INDEX materials_collection ON materials(collection_id);
CREATE INDEX materials_owner ON materials(user_id, learning_id);
CREATE INDEX materials_learning ON materials(learning_id);

-- Materials' originals: stored files uploaded to a scope, a collection's (claimed as `material_file`) or a learner's in a
-- learning (`own_material_file`), with their media type (their size is their claim's, `stored_files.bytes`); a material
-- of that scope names one in its content,
-- and a file is used while a material's draft or publication names it.
CREATE TABLE material_files (
  id TEXT PRIMARY KEY REFERENCES stored_files(key) ON DELETE CASCADE,
  collection_id TEXT REFERENCES collections(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  learning_id TEXT REFERENCES learnings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  CHECK ((collection_id IS NULL) = (user_id IS NOT NULL)),
  CHECK ((user_id IS NULL) = (learning_id IS NULL))
) STRICT;
CREATE INDEX material_files_collection ON material_files(collection_id);
CREATE INDEX material_files_owner ON material_files(user_id, learning_id);
CREATE INDEX material_files_learning ON material_files(learning_id);

-- The sections of each material revision that has them, of both scopes, in order: a draft's, a publication's and a save's
-- in progress. Its revision's details name the material's original, whose `page` (a PDF's) or `start` (a transcript's
-- moment, in milliseconds) a section may name. `format` says how its text reads (`MaterialTextFormat`). `bytes` is its
-- text's size in UTF-8, which a learner's own material counts toward their stored text, summed from
-- `material_sections_bytes` without reading the text.
CREATE TABLE material_sections (
  material_id TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  id TEXT NOT NULL,
  locator TEXT NOT NULL,
  text TEXT NOT NULL,
  format TEXT NOT NULL,
  page INTEGER CHECK (page IS NULL OR page >= 1),
  start INTEGER CHECK (start IS NULL OR start >= 0),
  batch_size INTEGER CHECK (batch_size > 0),
  bytes INTEGER GENERATED ALWAYS AS (length(CAST(text AS BLOB))) VIRTUAL,
  PRIMARY KEY (material_id, revision, position),
  UNIQUE (material_id, revision, id)
) STRICT;
CREATE INDEX material_sections_bytes ON material_sections(material_id, bytes);

-- Searchable passages of each material revision's sections, written with them, batch by batch. `material_search` indexes
-- their terms by rowid; readers search a publication's.
CREATE TABLE material_passages (
  material_id TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  section_id TEXT NOT NULL,
  locator TEXT NOT NULL,
  body TEXT NOT NULL,
  terms TEXT NOT NULL,
  PRIMARY KEY (material_id, revision, position)
);
CREATE INDEX material_passages_section ON material_passages(material_id, revision, section_id, position);
CREATE VIRTUAL TABLE material_search USING fts5(terms, content = 'material_passages');
CREATE TRIGGER material_passages_indexed AFTER INSERT ON material_passages BEGIN INSERT INTO material_search (rowid, terms) VALUES (new.rowid, new.terms); END;
CREATE TRIGGER material_passages_unindexed AFTER DELETE ON material_passages BEGIN INSERT INTO material_search (material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); END;
CREATE TRIGGER material_passages_reindexed AFTER UPDATE ON material_passages BEGIN INSERT INTO material_search (material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); INSERT INTO material_search (rowid, terms) VALUES (new.rowid, new.terms); END;

-- A learner's tutor conversations, of every kind, each about one place: a Search conversation belongs to the sign-in it
-- started in and can be continued until `expires_at`; a Practice one to an answered question of an attempt; a learning's
-- to the learning, and to one lecture or one of the learner's boards when it is about one, which it outlives. The first
-- question creates the conversation, titled by that question, in the batch that records its turn.
CREATE TABLE tutor_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  session_digest TEXT REFERENCES sessions(token_digest) ON DELETE CASCADE,
  attempt_id TEXT,
  question_id TEXT,
  learning_id TEXT REFERENCES learnings(id) ON DELETE CASCADE,
  lecture_id TEXT REFERENCES learning_lectures(id) ON DELETE SET NULL,
  board_id TEXT REFERENCES learning_boards(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER,
  CHECK (CASE kind
    WHEN 'search' THEN session_digest IS NOT NULL AND expires_at IS NOT NULL AND attempt_id IS NULL AND question_id IS NULL
      AND learning_id IS NULL AND lecture_id IS NULL AND board_id IS NULL
    WHEN 'practice' THEN attempt_id IS NOT NULL AND question_id IS NOT NULL AND session_digest IS NULL AND expires_at IS NULL
      AND learning_id IS NULL AND lecture_id IS NULL AND board_id IS NULL
    ELSE learning_id IS NOT NULL AND session_digest IS NULL AND expires_at IS NULL AND attempt_id IS NULL AND question_id IS NULL
      AND (lecture_id IS NULL OR board_id IS NULL) END),
  FOREIGN KEY (user_id, attempt_id) REFERENCES attempts(user_id, id) ON DELETE CASCADE
);
CREATE INDEX tutor_conversations_place ON tutor_conversations(user_id, kind, updated_at DESC, id DESC);
CREATE INDEX tutor_conversations_practice ON tutor_conversations(user_id, attempt_id, question_id);
CREATE INDEX tutor_conversations_learning ON tutor_conversations(learning_id);
CREATE INDEX tutor_conversations_lecture ON tutor_conversations(lecture_id);
CREATE INDEX tutor_conversations_board ON tutor_conversations(board_id);
CREATE INDEX tutor_conversations_session ON tutor_conversations(session_digest);
CREATE INDEX tutor_conversations_expiry ON tutor_conversations(expires_at) WHERE expires_at IS NOT NULL;

-- The turns of a conversation, one per answered question. A turn has the id of the run that answered it, whose trace in
-- `tutor_runs` follows the site's trace retention; the turn belongs to its conversation and lives as long as it does. A
-- turn follows the last one the learner saw (`turn_index` one more), and a retry of the same `submission_id` with the
-- same request returns it. It keeps what it was taught from: the material versions (`evidence`) and catalog searches
-- (`catalog`) it and the turns before it relied on, and the teaching (`revisions`: `lectureId`, `lectureRevision` and
-- `guideRevision`, each null when it had none); its reply is shown, and the turn continued from, only while they are
-- still in the learner's reach. `locale` is the interface language the reply is written in. `steers` are the messages
-- the learner sent during the run, kept only while the learner allows saving tutor conversations. A reply that proposed
-- something on a board names the proposal (`proposalId`), which `tutor_proposals` alone keeps.
CREATE TABLE tutor_turns (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES tutor_conversations(id) ON DELETE CASCADE,
  turn_index INTEGER NOT NULL CHECK (turn_index >= 1),
  submission_id TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  locale TEXT NOT NULL,
  question TEXT,
  reply TEXT NOT NULL CHECK (json_valid(reply)),
  steers TEXT CHECK (steers IS NULL OR (json_valid(steers) AND json_type(steers) = 'array')),
  evidence TEXT NOT NULL CHECK (json_valid(evidence) AND json_type(evidence) = 'array'),
  catalog TEXT NOT NULL CHECK (json_valid(catalog) AND json_type(catalog) = 'array'),
  revisions TEXT NOT NULL CHECK (json_valid(revisions) AND json_type(revisions) = 'object'),
  reported_at INTEGER,
  UNIQUE (conversation_id, turn_index),
  UNIQUE (conversation_id, submission_id)
);
CREATE INDEX tutor_turns_reports ON tutor_turns(reported_at DESC, id DESC) WHERE reported_at IS NOT NULL;

-- One drawing per turn. Recording the turn clears expiry. Discard deletes the pending drawing.
-- Keep writes the editable items and sets kept_at together. The original drawing stays with the turn for replay.
CREATE TABLE tutor_proposals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES learning_boards(id) ON DELETE CASCADE,
  turn_id TEXT REFERENCES tutor_turns(id) ON DELETE CASCADE,
  kept_at INTEGER,
  expires_at INTEGER,
  evidence TEXT NOT NULL CHECK (json_valid(evidence)),
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  CHECK ((turn_id IS NULL) = (expires_at IS NOT NULL))
);
CREATE INDEX tutor_proposals_owner ON tutor_proposals(user_id, board_id);
CREATE INDEX tutor_proposals_board ON tutor_proposals(board_id);
CREATE UNIQUE INDEX tutor_proposals_turn ON tutor_proposals(turn_id);
CREATE INDEX tutor_proposals_expiry ON tutor_proposals(expires_at) WHERE expires_at IS NOT NULL;

-- Images on one of a learner's boards, uploaded by the learner or generated by the tutor: stored files (see `stored_files`)
-- used while an item on their board or a tutor proposal names them. A tutor image carries the evidence of the proposal
-- that made it, written when the proposal is staged; past its claim window it is served only while that evidence is
-- readable, whichever item names it.
CREATE TABLE board_images (
  id TEXT PRIMARY KEY REFERENCES stored_files(key) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES learning_boards(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  evidence TEXT CHECK (evidence IS NULL OR (json_valid(evidence) AND json_type(evidence) = 'array')),
  CHECK (origin = 'tutor' OR evidence IS NULL)
);
CREATE INDEX board_images_owner ON board_images(user_id, board_id);
CREATE INDEX board_images_board ON board_images(board_id);
