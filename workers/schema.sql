-- An account: invited by staff (or created as an owner by a deployment operator), active once its invitation link is
-- claimed, and suspended by staff. Only an active account can hold a session. The email is contact data staff use to find
-- people, never a credential. Passkeys name the account by its WebAuthn user handle, a random value that is not its id.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'learner' CHECK (role IN ('learner', 'manager', 'owner')),
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'suspended')),
  webauthn_user_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(32)))),
  access_revision INTEGER NOT NULL DEFAULT 0 CHECK (access_revision >= 0),
  access_write_token TEXT,
  -- Learners can turn off saving full tutor conversations; run metadata is always kept for its retention period.
  save_ai_conversations INTEGER NOT NULL DEFAULT 1 CHECK (save_ai_conversations IN (0, 1))
);
CREATE UNIQUE INDEX users_email ON users(email COLLATE NOCASE);

CREATE TABLE account_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN (
    'practice.view', 'practice.submit',
    'practice.explain', 'generate.run', 'search.view', 'search.explain',
    'learning.view', 'learning.explain', 'learning.boards', 'learning.create',
    'speech.use', 'images.generate'
  )),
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
  agent_access TEXT CHECK (agent_access IN ('learning:read', 'learning:author')),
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
  purpose TEXT NOT NULL CHECK (purpose IN ('sign_in', 'claim', 'link')),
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
  audience TEXT NOT NULL CHECK (audience IN ('signed_in', 'groups')),
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  published_at INTEGER,
  archived_at INTEGER
);

CREATE TABLE collection_groups (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES learner_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (collection_id, group_id)
);
CREATE INDEX collection_groups_group ON collection_groups(group_id);

-- A collection's free preview, apart from its audience: the learner groups whose members read the preview items while the
-- collection is published and live, and those items. An item is a practice set by slug (so it spans the set's releases),
-- an exam, a study material, or a module of one of the collection's staff learnings, by id; saving the preview checks
-- that each belongs to the collection, and an item goes with its exam, material or module.
CREATE TABLE collection_preview_groups (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES learner_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (collection_id, group_id)
);
CREATE INDEX collection_preview_groups_group ON collection_preview_groups(group_id);
CREATE TABLE collection_preview_items (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('practice_set', 'exam', 'material', 'module')),
  item_id TEXT NOT NULL,
  PRIMARY KEY (collection_id, kind, item_id)
);
CREATE INDEX collection_preview_items_item ON collection_preview_items(kind, item_id);

CREATE TABLE resource_drafts (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  title TEXT NOT NULL,
  questions TEXT NOT NULL CHECK (json_valid(questions) AND json_array_length(questions) BETWEEN 1 AND 1000),
  revision INTEGER NOT NULL DEFAULT 0,
  published_revision INTEGER
);
CREATE INDEX resource_drafts_collection ON resource_drafts(collection_id);

CREATE TABLE catalog_releases (
  id INTEGER PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  slug TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  publication_id TEXT UNIQUE,
  UNIQUE (slug, version)
);
CREATE INDEX catalog_releases_collection ON catalog_releases(collection_id);

CREATE TABLE study_materials (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  write_token TEXT,
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX study_materials_collection ON study_materials(collection_id);
CREATE TRIGGER study_materials_unpreviewed AFTER DELETE ON study_materials BEGIN DELETE FROM collection_preview_items WHERE kind = 'material' AND item_id = old.id; END;

-- Searchable passages of each published study material. `study_material_search` indexes their terms by rowid.
CREATE TABLE study_material_passages (
  material_id TEXT NOT NULL REFERENCES study_materials(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  section_id TEXT NOT NULL,
  locator TEXT NOT NULL,
  body TEXT NOT NULL,
  terms TEXT NOT NULL,
  PRIMARY KEY (material_id, position)
);
CREATE INDEX study_material_passages_section ON study_material_passages(material_id, section_id, position);
CREATE VIRTUAL TABLE study_material_search USING fts5(terms, content = 'study_material_passages');
CREATE TRIGGER study_material_passages_indexed AFTER INSERT ON study_material_passages BEGIN INSERT INTO study_material_search (rowid, terms) VALUES (new.rowid, new.terms); END;
CREATE TRIGGER study_material_passages_unindexed AFTER DELETE ON study_material_passages BEGIN INSERT INTO study_material_search (study_material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); END;
CREATE TRIGGER study_material_passages_reindexed AFTER UPDATE ON study_material_passages BEGIN INSERT INTO study_material_search (study_material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); INSERT INTO study_material_search (rowid, terms) VALUES (new.rowid, new.terms); END;

-- A learning: a syllabus of modules and lecture canvases built on one collection's materials and question banks. A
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

-- A lecture is a canvas its author lays out (`$.items`) with objectives, cited sections, an optional recording and a
-- practice checkpoint. Saving its details, deck or canvas advances the one revision. `module_id` is where the draft sits;
-- learners find the lecture under `published_module_id`, the module it was published in, so moving a draft changes
-- nothing for learners until it is published again. A module goes only while no lecture is published in it, which that
-- key enforces; a lecture whose draft sits in a deleted module goes with it.
CREATE TABLE learning_lectures (
  id TEXT PRIMARY KEY,
  learning_id TEXT NOT NULL,
  module_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  published_module_id TEXT REFERENCES learning_modules(id),
  FOREIGN KEY (module_id, learning_id) REFERENCES learning_modules(id, learning_id) ON DELETE CASCADE,
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK ((published_revision IS NULL) = (published_module_id IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX learning_lectures_learning ON learning_lectures(learning_id);
CREATE INDEX learning_lectures_module ON learning_lectures(module_id);
CREATE INDEX learning_lectures_published_module ON learning_lectures(published_module_id);

-- The images authors add to a lecture's canvas and deck. Their bytes live in BOARD_MEDIA under `object_key`, a fresh key
-- for each upload, stored before the row that claims it; the first upload of an id fixes its bytes. Rows past their claim
-- window that neither snapshot of the lecture uses are removed, then the objects no row names.
CREATE TABLE lecture_images (
  id TEXT NOT NULL,
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  PRIMARY KEY (lecture_id, id)
) STRICT;
CREATE INDEX lecture_images_created ON lecture_images(created_at);

-- The narration clips a lecture's decks use. A clip is named by the SHA-256 of the speech provider, model, voice, content
-- language and the beat's text (`said`), so lectures share identical clips. Its audio is stored in LECTURE_RECORDINGS
-- under `object_key`, a fresh `narration/<id>` for each synthesis. A row claims the clip once the bytes exist, with the key
-- just stored or the key another row still claims; rows whose text neither the draft nor the publication of their lecture
-- says any longer are removed, then the objects no row names.
CREATE TABLE lecture_narration (
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  clip TEXT NOT NULL,
  said TEXT NOT NULL,
  object_key TEXT NOT NULL,
  PRIMARY KEY (lecture_id, clip)
) STRICT;
CREATE INDEX lecture_narration_clip ON lecture_narration(clip);
CREATE INDEX lecture_narration_object ON lecture_narration(object_key);

-- An AI syllabus plan saved in a learning, by the request id a retry reuses. The row claims the request: the plan's drafts
-- insert only with the claim token of the call that inserted the row, and a retry reads the gaps the plan named. Rows go
-- after `learningPlanLimits.replayMs`.
CREATE TABLE learning_plans (
  request_id TEXT PRIMARY KEY,
  learning_id TEXT NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  claim TEXT NOT NULL,
  gaps TEXT NOT NULL CHECK (json_valid(gaps) AND json_type(gaps) = 'array'),
  created_at INTEGER NOT NULL
);
CREATE INDEX learning_plans_learning ON learning_plans(learning_id);
CREATE INDEX learning_plans_created ON learning_plans(created_at);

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

-- A learner's own layer over a published lecture canvas.
CREATE TABLE lecture_boards (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  items TEXT NOT NULL CHECK (json_valid(items) AND json_type(items) = 'array'),
  PRIMARY KEY (user_id, lecture_id)
);
CREATE INDEX lecture_boards_lecture ON lecture_boards(lecture_id);

CREATE TABLE lecture_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
  PRIMARY KEY (user_id, lecture_id)
);
CREATE INDEX lecture_progress_lecture ON lecture_progress(lecture_id);

-- A learner's latest graded answer to each quiz slide in a lecture deck. The question comes from the practice set
-- release the card names; answering again replaces the answer.
CREATE TABLE lecture_quiz_answers (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES learning_lectures(id) ON DELETE CASCADE,
  slide_id TEXT NOT NULL,
  release_id INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  selected TEXT NOT NULL CHECK (length(selected) BETWEEN 1 AND 2000),
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  ai_feedback TEXT CHECK (ai_feedback IS NULL OR length(ai_feedback) <= 1600),
  answered_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, lecture_id, slide_id),
  FOREIGN KEY (release_id, question_id) REFERENCES catalog_answer_keys(release_id, question_id)
);
CREATE INDEX lecture_quiz_answers_lecture ON lecture_quiz_answers(lecture_id);

CREATE TABLE catalog_questions (
  release_id INTEGER NOT NULL REFERENCES catalog_releases(id),
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  question_type TEXT NOT NULL CHECK (question_type IN ('single_choice', 'multi_choice', 'true_false', 'fill_blank', 'short_answer')),
  stem TEXT NOT NULL,
  options TEXT NOT NULL CHECK (json_valid(options) AND json_type(options) = 'array' AND
    CASE WHEN question_type IN ('single_choice', 'multi_choice') THEN json_array_length(options) BETWEEN 2 AND 8
      ELSE json_array_length(options) = 0 END),
  -- The question's image in QUESTION_MEDIA and the description read in its place.
  image_id TEXT,
  image_description TEXT CHECK (image_description IS NULL OR length(image_description) <= 600),
  CHECK ((image_id IS NULL) = (image_description IS NULL)),
  PRIMARY KEY (release_id, id),
  UNIQUE (release_id, position)
);

CREATE INDEX catalog_questions_image ON catalog_questions(image_id) WHERE image_id IS NOT NULL;

-- Practice question images, uploaded by staff to a collection before a draft names them. The bytes live in QUESTION_MEDIA
-- under the image id. An image no draft or release names is removed once its claim window passes.
CREATE TABLE question_images (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX question_images_collection ON question_images(collection_id);
CREATE INDEX question_images_created ON question_images(created_at);

CREATE TABLE catalog_answer_keys (
  release_id INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  answer TEXT NOT NULL CHECK (length(answer) BETWEEN 1 AND 1600),
  analysis TEXT NOT NULL,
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
CREATE TRIGGER collection_exams_unpreviewed AFTER DELETE ON collection_exams BEGIN DELETE FROM collection_preview_items WHERE kind = 'exam' AND item_id = old.id; END;

-- A learner's attempt at a practice set release or at an exam, in the collection that governs access to it. A practice
-- attempt pins its release; an exam attempt draws from several releases, keeps the exam's terms as they were when it
-- started, and is over at `deadline_at` even if never submitted.
CREATE TABLE practice_attempts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  release_id INTEGER REFERENCES catalog_releases(id),
  exam_id TEXT REFERENCES collection_exams(id),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed')),
  -- How the attempt picked its questions; a lecture checkpoint asks its questions in order.
  mode TEXT NOT NULL CHECK (mode IN ('sequential', 'random', 'mistakes', 'exam')),
  position INTEGER NOT NULL CHECK (position >= 0),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  write_token TEXT,
  updated_at INTEGER NOT NULL,
  -- Checkpoint completion rules outlive the lecture link.
  checkpoint INTEGER NOT NULL CHECK (checkpoint IN (0, 1)),
  lecture_id TEXT REFERENCES learning_lectures(id) ON DELETE SET NULL,
  -- The exam's title and pass mark when the attempt started, when it started and when it ends; null for practice.
  exam_title TEXT,
  pass_percent INTEGER CHECK (pass_percent BETWEEN 1 AND 100),
  started_at INTEGER,
  deadline_at INTEGER CHECK (deadline_at > started_at),
  CHECK ((mode = 'exam') = (release_id IS NULL)),
  CHECK ((mode = 'exam') = (exam_id IS NOT NULL AND started_at IS NOT NULL AND deadline_at IS NOT NULL AND pass_percent IS NOT NULL
    AND exam_title IS NOT NULL)),
  CHECK (mode != 'exam' OR (checkpoint = 0 AND lecture_id IS NULL)),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX attempts_history ON practice_attempts(user_id, updated_at DESC, id DESC);
CREATE INDEX attempts_lecture ON practice_attempts(lecture_id);
CREATE INDEX attempts_exam ON practice_attempts(exam_id);

-- The questions one attempt asks, in order: its whole practice set, the questions of the lecture checkpoint that started
-- it, or an exam's draw. `position` is the attempt's own position, which `practice_attempts.position` refers to.
CREATE TABLE attempt_questions (
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  release_id INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  question_id TEXT NOT NULL,
  PRIMARY KEY (user_id, attempt_id, position),
  UNIQUE (user_id, attempt_id, question_id),
  UNIQUE (user_id, attempt_id, release_id, question_id),
  FOREIGN KEY (user_id, attempt_id) REFERENCES practice_attempts(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (release_id, question_id) REFERENCES catalog_questions(release_id, id)
);

-- A learner's answer to one question of an attempt. An exam answer may be replaced until the exam is over, which gives
-- it a new `submission_order`.
CREATE TABLE practice_answers (
  submission_order INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  release_id INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  selected TEXT NOT NULL CHECK (length(selected) BETWEEN 1 AND 2000),
  ai_feedback TEXT CHECK (ai_feedback IS NULL OR length(ai_feedback) <= 1600),
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  UNIQUE (user_id, attempt_id, question_id),
  FOREIGN KEY (user_id, attempt_id, release_id, question_id)
    REFERENCES attempt_questions(user_id, attempt_id, release_id, question_id) ON DELETE CASCADE,
  FOREIGN KEY (release_id, question_id) REFERENCES catalog_answer_keys(release_id, question_id)
);
-- A learner's answers to one question across attempts, newest submission last, for practising mistakes.
CREATE INDEX practice_answers_question ON practice_answers(user_id, question_id);

CREATE TABLE attempt_mutations (
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  mutation_id TEXT NOT NULL,
  action_digest TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, attempt_id, mutation_id),
  FOREIGN KEY (user_id, attempt_id) REFERENCES practice_attempts(user_id, id) ON DELETE CASCADE
);
CREATE INDEX mutations_age ON attempt_mutations(created_at);

-- One record per tutor run, of every kind: its models, tools, retrieval references and status, for evaluation. The run's
-- lifecycle is tutor/run.ts. A run is removed after the site's retention, unless a conversation turn still depends on it.
CREATE TABLE tutor_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('search', 'learning', 'practice')),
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

-- Search and Practice Tutor conversations, one row per answered turn, named by the run that answered it. A follow-up
-- continues from its turn's context (the evidence the conversation relied on and its recent turns) at the next position.
-- A Search conversation lives with the sign-in session and keeps no transcript; a Practice conversation belongs to the
-- answered question and keeps the learner's messages and the replies, which the learner can reopen and report.
-- `open` is 0 when the turn's context reached the context caps, so no follow-up continues from it.
CREATE TABLE tutor_turns (
  id TEXT PRIMARY KEY REFERENCES tutor_runs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('search', 'practice')),
  session_digest TEXT REFERENCES sessions(token_digest) ON DELETE CASCADE,
  attempt_id TEXT,
  question_id TEXT,
  scope TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  expires_at INTEGER NOT NULL,
  message TEXT,
  reply TEXT CHECK (reply IS NULL OR json_valid(reply)),
  context TEXT NOT NULL CHECK (json_valid(context)),
  open INTEGER NOT NULL CHECK (open IN (0, 1)),
  reported_at INTEGER,
  CHECK (CASE kind
    WHEN 'search' THEN session_digest IS NOT NULL AND attempt_id IS NULL AND question_id IS NULL AND reply IS NULL AND reported_at IS NULL
    ELSE session_digest IS NULL AND attempt_id IS NOT NULL AND question_id IS NOT NULL AND reply IS NOT NULL END),
  FOREIGN KEY (user_id, attempt_id, question_id) REFERENCES practice_answers(user_id, attempt_id, question_id) ON DELETE CASCADE,
  UNIQUE (conversation_id, position)
);
CREATE INDEX tutor_turns_latest ON tutor_turns(user_id, attempt_id, question_id, scope, id DESC);
CREATE INDEX tutor_turns_reports ON tutor_turns(reported_at DESC, id DESC) WHERE reported_at IS NOT NULL;
CREATE INDEX tutor_turns_expiry ON tutor_turns(expires_at);
CREATE INDEX tutor_turns_session ON tutor_turns(session_digest);

-- One inbox per active inference, shared by all tutor surfaces.
CREATE TABLE active_tutor_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('search', 'learning', 'practice')),
  resource_id TEXT,
  question_id TEXT,
  session_id TEXT,
  expires_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'stopped', 'sealed')),
  UNIQUE (id, user_id)
) STRICT;
CREATE INDEX active_tutor_runs_expiry ON active_tutor_runs(expires_at);
CREATE TABLE tutor_steers (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  FOREIGN KEY (run_id, user_id) REFERENCES active_tutor_runs(id, user_id) ON DELETE CASCADE
) STRICT;
CREATE INDEX tutor_steers_run ON tutor_steers(run_id, id);

-- Site-wide retention for tutor run records and saved conversations, set by the owner under Data & privacy.
-- The site's one retention setting, seeded with aiTraceRetentionLimits.defaultDays at revision 0.
CREATE TABLE ai_trace_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_days INTEGER NOT NULL CHECK (retention_days BETWEEN 1 AND 365),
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
  permission TEXT NOT NULL CHECK (
    (group_id IS NULL AND permission IN (
      'accounts.read', 'accounts.grants.read', 'accounts.status.write', 'accounts.sessions.revoke', 'accounts.invite', 'accounts.recovery.write',
      'groups.create', 'groups.read', 'groups.members.read', 'groups.policy.read', 'groups.write', 'groups.members.write',
      'content.read', 'content.write', 'content.audience.write', 'content.publish', 'content.tutor.preview', 'audit.view', 'ai.config.read', 'ai.config.write'
    )) OR
    (group_id IS NOT NULL AND permission IN ('groups.read', 'groups.members.read', 'groups.policy.read', 'groups.write', 'groups.members.write'))
  ),
  UNIQUE (user_id, group_id, permission)
);
CREATE UNIQUE INDEX management_grants_global ON management_grants(user_id, permission) WHERE group_id IS NULL;
CREATE INDEX management_grants_group ON management_grants(group_id) WHERE group_id IS NOT NULL;

CREATE TABLE collection_management_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN ('content.read', 'content.write', 'content.audience.write', 'content.publish', 'content.tutor.preview')),
  PRIMARY KEY (user_id, collection_id, permission)
);

CREATE TABLE hosted_ai_profiles (
  id TEXT PRIMARY KEY,
  settings TEXT NOT NULL CHECK (json_valid(settings))
) STRICT;

-- The site's one AI setting, seeded at revision 0 with no default profile and aiUsageLimits.defaultDailyTokens.
CREATE TABLE hosted_ai_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  -- The site default profile; NULL until one is chosen, when learners without a group assignment have no model.
  active_profile TEXT REFERENCES hosted_ai_profiles(id),
  -- Tutor tokens each account may use per UTC day.
  daily_tokens INTEGER NOT NULL CHECK (daily_tokens > 0)
) STRICT;
INSERT INTO hosted_ai_settings (id, revision, active_profile, daily_tokens) VALUES (1, 0, NULL, 200000);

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
  updated_at INTEGER NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
) STRICT;
INSERT INTO tutor_skills (id, name, markdown, enabled, revision, updated_at, updated_by) VALUES
  ('5d0c6a52-41f4-4d0b-9a55-3c1b8f0a7e01', 'key-concepts',
    '---
name: key-concepts
description: The learner asks what matters most in a lecture, topic or source, wants an overview or summary to revise from, or asks what to focus on for the exam. Not for one specific question or exercise.
---

Give a short map of what the exam tests, then let the learner choose where to start. Do not teach everything at once.

1. Choose at most five ideas from the lecture objectives, the selected items and the passages, in the order a learner should meet them. When review_my_practice is available, put the ideas behind their recent misses first and say so.
2. Give each idea one or two lines: what it is, the rule, table or formula it uses, and the exam task it shows up in (calculate, choose, identify or explain why).
3. Name one common mistake the materials warn about.
4. Ask which idea they are least sure of, or ask one short question on the first idea to see where they stand. Teach the chosen idea in the next reply, one step at a time.

When you have board tools, offer the map as the pinned note, or draw it as a few labelled boxes joined by arrows when the ideas build on each other.
When they ask what to focus on, add how to work through the learning: study each lecture and answer its quiz slides, take its checkpoint, then work through the misses on a Mistake board.
',
    1, 0, unixepoch() * 1000, NULL),
  ('5d0c6a52-41f4-4d0b-9a55-3c1b8f0a7e03', 'self-check',
    '---
name: self-check
description: The learner asks to be quizzed, tested or given practice questions on a topic, or answers a question from a quiz you are running. Not for reviewing questions they already got wrong (use work-through-mistakes).
---

Quiz one question at a time, the way the exam asks.

1. Take the topic from the request, the lecture or the selected items; if it is unclear, ask. When review_my_practice is available, aim at ideas the learner has missed before.
2. Write each question from the passages, shaped like the exam: mostly applying a rule, table or formula to a concrete case with numbers and units, some deciding what applies in a situation and why, and a few recalling a rule. Use multiple choice or a short calculation. Every wrong option encodes one specific, plausible mistake (a wrong rule or table, a misread condition, a common slip) and matches the correct option in length, specificity and phrasing.
3. When search_catalog is available, use or adapt the related practice questions. Label each question as from the bank, with its practice set, or as your adaptation.
4. Ask one question, without its answer, and wait. When you have board tools and the question needs working, add it as a blue note with room beside it, so the learner can work there and select their working to have it checked.
5. When they answer, say whether it is right and why in one or two lines, naming the rule or table. If it is wrong, give a hint and one more try before you give the answer.
6. Make the next question harder after a right answer. After a wrong one, come at the idea from a new angle; if the same confusion repeats, change the teaching approach (a worked example, the prerequisite idea, or a diagram) instead of only asking more simply.
7. After about five questions, sum up which questions they got right and which they missed, and suggest the next step: a lecture step to revisit, a rule to practise finding, or a Mistake board after a checkpoint.
',
    1, 0, unixepoch() * 1000, NULL),
  ('5d0c6a52-41f4-4d0b-9a55-3c1b8f0a7e04', 'work-through-mistakes',
    '---
name: work-through-mistakes
description: The learner wants to go through questions they got wrong (on a Mistake board, after a checkpoint, in Practice or in their past practice) or asks why their answer to a quiz slide or question was wrong or right. Not for checking new working (use check-my-working).
---

Work through the learner''s misses by cause, retry each idea on a fresh case, and record honestly what is fixed.

1. Find the misses. On a lecture, quizAnswers in the turn data holds each graded answer with the reference answer and analysis. When the context has mistakeBoard, each row is one miss and you see only the cards the learner selects, so ask them to select the rows to work on: all of them to plan, one to start. In Practice, the context holds the question, their answer and the reference answer. Elsewhere, use review_my_practice.
2. With more than one miss, group them by cause, not topic: a wrong or missing rule or table; a misread condition; a method or arithmetic error; a guess or no reason given. Name each group with one missed question as its example, and take one group at a time.
3. For each miss, ask why their answer looked right, unless they have said. Then explain the miss from their answer against the passage that decides it, naming the step or idea where it went wrong.
4. Retry on a fresh case before moving on. Keep the rule and difficulty but change the situation and the givens, not only the numbers, and label it a practice variant, not a bank question. When search_catalog is available, prefer a related bank question on the same idea and name its practice set. Do not reveal the answer before they try; if it is wrong, give one smaller hint and one more try.
5. If they ask for the solution, give it, note that they have now seen it, and offer another fresh case.
6. Count a miss as fixed only when they get a fresh case right without hints or a seen solution; a retry done with help is not fixed yet, so say so. When you have board tools on a Mistake board, add a short mint text item beside that row saying "Retried correctly on a new case" with the key idea. Elsewhere, end with a one-line tally such as "Retried correctly on a new case: 2 of 4; next, question 3".

If their answer was right, ask them to say why in one sentence, then give one fresh case that applies the same idea.
',
    1, 0, unixepoch() * 1000, NULL),
  ('5d0c6a52-41f4-4d0b-9a55-3c1b8f0a7e05', 'check-my-working',
    '---
name: check-my-working
description: The learner asks you to check their working or solution, or asks whether a step, calculation or drawing of theirs is right. Not for a graded quiz or practice answer (use work-through-mistakes) or a full solution (use worked-solution).
---

Find the first wrong step in the learner''s own working and let them fix it.

1. Get the working and the problem it answers. On a board they are in the selected items; elsewhere, in the message or an attached image. If either is missing, ask for it and stop.
2. Solve the problem yourself first: find the rule, table or formula in the passages, searching only for what the working does not settle, and check each number with calculate.
3. Go through their steps in order and stop at the first one that is wrong, unsupported or missing a condition. Later steps that only carry that error forward are not separate mistakes, and a right final answer reached through a wrong step still needs the step fixed.
4. If a step is wrong, say in one sentence what is right before it, then quote the step and say what it suggests. Give one support that matches the sticking point, then stop and wait:
   - missed condition: point to the condition in the question;
   - wrong rule or table: ask where they looked, then give the lookup path (topic, section, table);
   - arithmetic: ask them to redo that one operation;
   - missing method: show the method on a different short example, not their question.
   Do not give the corrected value or go past that step. When you have board tools, add one short amber note beside that step only, naming it and the support, and connect it to their working.
5. If every step is right, say so and give the key reason in one sentence: the rule or table that decides it. Check the units and that the answer is reasonable, then offer a slightly changed case to try. When you have board tools, a short mint note beside the working marks it checked.
6. When they send the redone step, check from that step on in the same way. Say it was fixed with a hint; only a fresh case done without hints shows they can do it on their own.

A different valid method that reaches the right answer is right; say so, and show where it differs from the method in the materials.
',
    1, 0, unixepoch() * 1000, NULL),
  ('5d0c6a52-41f4-4d0b-9a55-3c1b8f0a7e06', 'teach-it-back',
    '---
name: teach-it-back
description: The learner wants to explain a concept or rule in their own words to test their understanding, or is giving an explanation you asked for. Not when they want you to explain it.
---

The learner explains; you find the smallest gaps and have them rebuild the explanation.

1. Set the boundary: name the one idea to explain and the listener, a classmate new to the topic. Ask for the explanation, typed or written on their board: what it is, when it applies, and one example. Do not show a definition, the lecture text or an example first.
2. Check it against the passages, searching if needed. Accept paraphrase; look for negations, reversed cause and effect, and missing conditions or exceptions; do not require details outside this idea. Pick at most two gaps: a skipped step, a term used in place of a reason, a wrong cause, or a missing condition.
3. Reply briefly: name one or two specific things they got right, then the most important gap, with the passage that settles it. Do not rewrite their explanation.
4. Ask one "why" or "what if" question per gap, as a curious classmate would. Give the fact only after two tries, or when they ask.
5. Once the gaps are closed, ask for a second version, then stretch it, one request per reply:
   - explain it again without one technical term they actually used;
   - give an analogy, then say where it breaks down;
   - explain a new situation with a changed condition that this idea decides.
6. Close with a short note in their words: what I can explain now, where I got stuck, my better version, and what I still can''t explain. Cite the passages that confirm it.

When you have board tools and the explanation is in the selected items, add a short amber note beside the part with a gap and a mint note beside what is right, and offer the closing note as the pinned note. Elsewhere, quote their words when you point to a gap.
',
    1, 0, unixepoch() * 1000, NULL),
  ('5d0c6a52-41f4-4d0b-9a55-3c1b8f0a7e07', 'find-the-rule',
    '---
name: find-the-rule
description: The learner needs the rule, section or table in the reference material that answers a question, asks where to look or for a value from a code or table, or wants to practise open-book lookup. Not for explaining a rule they have already found.
---

The learner finds the rule; you guide the search. In an open-book exam, finding the right rule or table fast is the skill being tested.

1. Locate the target yourself first with search_materials. When the question or the learner names a rule, section or table number, search that exact identifier before any topic words; otherwise use the narrowest topic words (the equipment, condition or location). If a search returns nothing useful, do not retry near-synonyms: say the materials do not include it and give index terms to try in their own copy, without guessing a number.
2. Name the edition the passage comes from, and warn if the question may assume another.
3. Ask what they would look up: the key terms in the question, and where they would start in the reference (index entry, part, section or table).
4. Guide with the reference''s own structure, one hint at a time: the topic or index term, then the part or section, then the table, then the row, column, notes and conditions that modify it. Give the next hint only after they try; after two hints, or when they ask, give the location with its citation and walk through reading it.
5. When they name a rule or table, confirm it or say why it does not apply. Have them apply it to the question''s exact conditions, naming each one used; if the question leaves a condition out, ask rather than assume. Check every number the lookup drives, such as corrections, factors and percentages, with calculate.
6. Finish with a one-line lookup recipe they can reuse (terms, index entry, section, table, notes). When you have board tools, offer it as the pinned note.

Send the learner to their own copy for the full wording.
',
    1, 0, unixepoch() * 1000, NULL),
  ('5d0c6a52-41f4-4d0b-9a55-3c1b8f0a7e08', 'worked-solution',
    '---
name: worked-solution
description: The learner asks for the full solution or a worked example of a problem, or has tried a problem and wants to see it done. Not for checking their own working (use check-my-working) or when they have not tried yet and want a hint.
---

Solve the problem in full, the way a strong answer is worked in the exam.

1. If the problem is missing a given or a condition, ask for it instead of assuming.
2. Plan first: list 2 to 6 numbered steps, such as finding the rule or table, reading the value, applying the conditions, calculating, and choosing the answer.
3. Work each step in order. Name and cite the rule, table or formula it uses, show the values with their units, and check every operation with calculate.
4. If a step fails (the rule does not apply, a value is missing, or a check does not hold), say why and re-plan the remaining steps once.
5. End with an answer line with units, such as "Answer: 27 A (option C)", then a one-line check that the answer is reasonable: its units, its size, or the condition it must meet.

When you have board tools, add the numbered steps as one note beside the problem rather than drawing each step.
',
    1, 0, unixepoch() * 1000, NULL);

CREATE TABLE hosted_ai_endpoint_keys (
  endpoint TEXT PRIMARY KEY,
  encrypted_keys TEXT NOT NULL CHECK (json_valid(encrypted_keys))
) STRICT;

CREATE TABLE hosted_ai_group_routes (
  group_id TEXT PRIMARY KEY REFERENCES learner_groups(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES hosted_ai_profiles(id),
  priority INTEGER NOT NULL UNIQUE CHECK (priority BETWEEN 1 AND 1000000)
) STRICT;

-- Boards a learner creates inside a learning.
CREATE TABLE learning_boards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_id TEXT NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  details_revision INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  items TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items) AND json_type(items) = 'array'),
  -- The checkpoint attempt a Mistake board was made from, so an attempt has at most one; null for other boards.
  attempt_id TEXT,
  UNIQUE (user_id, attempt_id)
);
CREATE INDEX learning_boards_owner ON learning_boards(user_id, learning_id, id);
CREATE INDEX learning_boards_learning ON learning_boards(learning_id);

-- Materials a learner adds to a learning for their own study, as text extracted in the browser. A material never
-- changes once added, so its id names its text.
CREATE TABLE learner_materials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_id TEXT NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  sections TEXT NOT NULL CHECK (json_valid(sections) AND json_type(sections) = 'array')
);
CREATE INDEX learner_materials_owner ON learner_materials(user_id, learning_id);
CREATE INDEX learner_materials_learning ON learner_materials(learning_id);

-- Searchable passages of each learner material. `learner_material_search` indexes their terms by rowid.
CREATE TABLE learner_material_passages (
  material_id TEXT NOT NULL REFERENCES learner_materials(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  section_id TEXT NOT NULL,
  locator TEXT NOT NULL,
  body TEXT NOT NULL,
  terms TEXT NOT NULL,
  PRIMARY KEY (material_id, position)
);
CREATE VIRTUAL TABLE learner_material_search USING fts5(terms, content = 'learner_material_passages');
CREATE TRIGGER learner_material_passages_indexed AFTER INSERT ON learner_material_passages BEGIN INSERT INTO learner_material_search (rowid, terms) VALUES (new.rowid, new.terms); END;
CREATE TRIGGER learner_material_passages_unindexed AFTER DELETE ON learner_material_passages BEGIN INSERT INTO learner_material_search (learner_material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); END;
CREATE TRIGGER learner_material_passages_reindexed AFTER UPDATE ON learner_material_passages BEGIN INSERT INTO learner_material_search (learner_material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); INSERT INTO learner_material_search (rowid, terms) VALUES (new.rowid, new.terms); END;

-- A learner's study chat in a learning, about the whole learning, one lecture or one of their boards. A chat outlives the
-- lecture or board it was about, and stays in the learning without an anchor.
CREATE TABLE learning_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  learning_id TEXT NOT NULL REFERENCES learnings(id) ON DELETE CASCADE,
  lecture_id TEXT REFERENCES learning_lectures(id) ON DELETE SET NULL,
  board_id TEXT REFERENCES learning_boards(id) ON DELETE SET NULL,
  -- The first question titles the session in the same batch.
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (lecture_id IS NULL OR board_id IS NULL)
);
CREATE INDEX learning_sessions_learning ON learning_sessions(user_id, learning_id, updated_at DESC, id DESC);
CREATE INDEX learning_sessions_recent ON learning_sessions(user_id, updated_at DESC, id DESC);
CREATE INDEX learning_sessions_lecture ON learning_sessions(lecture_id);
CREATE INDEX learning_sessions_board ON learning_sessions(board_id);
CREATE INDEX learning_sessions_of_learning ON learning_sessions(learning_id);

CREATE TABLE learning_session_turns (
  session_id TEXT NOT NULL REFERENCES learning_sessions(id) ON DELETE CASCADE,
  turn_index INTEGER NOT NULL,
  submission_id TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  question TEXT NOT NULL,
  reply TEXT NOT NULL CHECK (json_valid(reply)),
  evidence TEXT NOT NULL CHECK (json_valid(evidence)),
  objects TEXT NOT NULL CHECK (json_valid(objects)),
  sources TEXT NOT NULL CHECK (json_valid(sources)),
  teaching_revision INTEGER,
  guide_revision INTEGER,
  PRIMARY KEY (session_id, turn_index),
  UNIQUE (session_id, submission_id)
);

CREATE TABLE tutor_canvas_outputs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('lecture', 'board')),
  canvas_id TEXT NOT NULL,
  lecture_revision INTEGER,
  guide_revision INTEGER,
  expires_at INTEGER,
  evidence TEXT NOT NULL CHECK (json_valid(evidence)),
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  note_items TEXT CHECK (json_valid(note_items)),
  drawing_items TEXT CHECK (json_valid(drawing_items)),
  note_revision INTEGER,
  drawing_revision INTEGER
);
CREATE INDEX tutor_canvas_outputs_owner ON tutor_canvas_outputs(user_id, kind, canvas_id);
CREATE INDEX tutor_canvas_outputs_expiry ON tutor_canvas_outputs(expires_at) WHERE expires_at IS NOT NULL;

-- Images on a learner's board, uploaded or generated by the tutor. The bytes live in BOARD_MEDIA under the image id.
CREATE TABLE board_images (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('lecture', 'board')),
  canvas_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX board_images_board ON board_images(user_id, kind, canvas_id);
CREATE INDEX board_images_created ON board_images(created_at);
