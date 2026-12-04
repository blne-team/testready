CREATE TABLE users (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'learner' CHECK (role IN ('learner', 'manager', 'owner')),
  disabled_at INTEGER,
  access_revision INTEGER NOT NULL DEFAULT 0 CHECK (access_revision >= 0),
  access_write_token TEXT,
  -- Learners can turn off saving full tutor conversations; run metadata is always kept for its retention period.
  save_ai_conversations INTEGER NOT NULL DEFAULT 1 CHECK (save_ai_conversations IN (0, 1))
);
CREATE INDEX users_email ON users(email COLLATE NOCASE);

CREATE TABLE account_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN (
    'practice.view', 'practice.submit',
    'practice.explain', 'generate.run', 'search.view', 'search.explain',
    'learning.view', 'learning.explain', 'personal.use', 'personal.explain',
    'speech.use', 'images.generate'
  )),
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE auth_identities (
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (issuer, subject)
);
CREATE INDEX auth_identities_user ON auth_identities(user_id);

CREATE TABLE sessions (
  token_digest TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE login_challenges (
  state_digest TEXT PRIMARY KEY,
  browser_digest TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX login_challenges_expiry ON login_challenges(expires_at);

CREATE TABLE learner_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  permissions TEXT NOT NULL CHECK (json_valid(permissions) AND json_type(permissions) = 'array' AND json_array_length(permissions) <= 10),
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
  group_id TEXT NOT NULL REFERENCES learner_groups(id),
  PRIMARY KEY (collection_id, group_id)
);

CREATE TABLE resource_drafts (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  title TEXT NOT NULL,
  locale TEXT NOT NULL,
  questions TEXT NOT NULL CHECK (json_valid(questions) AND json_array_length(questions) BETWEEN 1 AND 50),
  revision INTEGER NOT NULL DEFAULT 0,
  published_revision INTEGER
);
CREATE INDEX resource_drafts_collection ON resource_drafts(collection_id);

CREATE TABLE catalog_releases (
  id INTEGER PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  slug TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  locale TEXT NOT NULL,
  title TEXT NOT NULL,
  publication_id TEXT UNIQUE,
  UNIQUE (slug, version, locale)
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

CREATE VIRTUAL TABLE study_material_search USING fts5(
  material_id UNINDEXED, revision UNINDEXED, position UNINDEXED, section_id UNINDEXED, locator UNINDEXED, body UNINDEXED, terms
);

CREATE TABLE learning_spaces (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  parent_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  UNIQUE (id, collection_id),
  FOREIGN KEY (parent_id, collection_id) REFERENCES learning_spaces(id, collection_id) ON DELETE CASCADE,
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX learning_spaces_collection_parent ON learning_spaces(collection_id, parent_id);

CREATE TABLE learning_lessons (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER,
  publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  FOREIGN KEY (space_id, collection_id) REFERENCES learning_spaces(id, collection_id) ON DELETE CASCADE,
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);
CREATE INDEX learning_lessons_collection ON learning_lessons(collection_id);
CREATE INDEX learning_lessons_space ON learning_lessons(space_id);

CREATE TABLE learning_canvases (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL REFERENCES learning_lessons(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  items TEXT NOT NULL CHECK (json_valid(items) AND json_type(items) = 'array'),
  PRIMARY KEY (user_id, lesson_id)
);

CREATE TABLE learning_guides (
  collection_id TEXT PRIMARY KEY REFERENCES collections(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  instructions TEXT NOT NULL,
  published_revision INTEGER,
  publication TEXT,
  CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision)
);

CREATE TABLE learning_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL REFERENCES learning_lessons(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
  PRIMARY KEY (user_id, lesson_id)
);

CREATE TABLE tutor_turns (
  id TEXT PRIMARY KEY,
  session_digest TEXT NOT NULL REFERENCES sessions(token_digest) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  context TEXT NOT NULL CHECK (json_valid(context))
);
CREATE INDEX tutor_turns_expiry ON tutor_turns(expires_at);
CREATE INDEX tutor_turns_session ON tutor_turns(session_digest);

CREATE TABLE catalog_questions (
  release_id INTEGER NOT NULL REFERENCES catalog_releases(id),
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  question_type TEXT NOT NULL CHECK (question_type IN ('single_choice', 'multi_choice', 'true_false', 'fill_blank', 'short_answer')),
  stem TEXT NOT NULL,
  options TEXT NOT NULL CHECK (json_valid(options) AND json_type(options) = 'array' AND
    CASE WHEN question_type IN ('single_choice', 'multi_choice') THEN json_array_length(options) BETWEEN 2 AND 8
      ELSE json_array_length(options) = 0 END),
  PRIMARY KEY (release_id, id),
  UNIQUE (release_id, position)
);

CREATE TABLE catalog_answer_keys (
  release_id INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  answer TEXT NOT NULL CHECK (length(answer) BETWEEN 1 AND 1600),
  analysis TEXT NOT NULL,
  PRIMARY KEY (release_id, question_id),
  FOREIGN KEY (release_id, question_id) REFERENCES catalog_questions(release_id, id)
);

CREATE TABLE practice_attempts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  release_id INTEGER NOT NULL REFERENCES catalog_releases(id),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed')),
  position INTEGER NOT NULL CHECK (position >= 0),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  write_token TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, id, release_id)
);
CREATE INDEX attempts_history ON practice_attempts(user_id, updated_at DESC, id DESC);

CREATE TABLE practice_answers (
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  release_id INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  selected TEXT NOT NULL CHECK (length(selected) BETWEEN 1 AND 2000),
  ai_feedback TEXT CHECK (ai_feedback IS NULL OR length(ai_feedback) <= 1600),
  correct INTEGER NOT NULL CHECK (correct IN (0, 1)),
  PRIMARY KEY (user_id, attempt_id, question_id),
  FOREIGN KEY (user_id, attempt_id, release_id) REFERENCES practice_attempts(user_id, id, release_id) ON DELETE CASCADE,
  FOREIGN KEY (release_id, question_id) REFERENCES catalog_answer_keys(release_id, question_id)
);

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

CREATE TABLE practice_tutor_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  status INTEGER,
  trace TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(trace)),
  -- Prompts, tool activity and reply; kept only while the learner allows saving AI conversations.
  content TEXT CHECK (content IS NULL OR json_valid(content)),
  FOREIGN KEY (user_id, attempt_id, question_id) REFERENCES practice_answers(user_id, attempt_id, question_id) ON DELETE CASCADE
);
CREATE INDEX practice_tutor_runs_started ON practice_tutor_runs(started_at);

-- Execution traces for Search, Guided and Personal Learning tutor runs. Practice runs use practice_tutor_runs.
CREATE TABLE tutor_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('search', 'lesson', 'space', 'personal')),
  started_at INTEGER NOT NULL,
  status INTEGER,
  trace TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(trace)),
  content TEXT CHECK (content IS NULL OR json_valid(content))
);
CREATE INDEX tutor_runs_started ON tutor_runs(started_at);

-- Site-wide retention for tutor run records and saved conversations, set by AI configuration managers.
CREATE TABLE ai_trace_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_days INTEGER NOT NULL CHECK (retention_days BETWEEN 1 AND 365),
  revision INTEGER NOT NULL CHECK (revision > 0)
) STRICT;

CREATE TABLE practice_tutor_turns (
  id TEXT PRIMARY KEY REFERENCES practice_tutor_runs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  scope TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  message TEXT,
  reply TEXT NOT NULL CHECK (json_valid(reply)),
  context TEXT NOT NULL CHECK (json_valid(context)),
  reported_at INTEGER,
  FOREIGN KEY (user_id, attempt_id, question_id) REFERENCES practice_answers(user_id, attempt_id, question_id) ON DELETE CASCADE,
  UNIQUE (conversation_id, position)
);
CREATE INDEX practice_tutor_turns_latest ON practice_tutor_turns(user_id, attempt_id, question_id, locale, scope, created_at DESC, id DESC);
CREATE INDEX practice_tutor_reports ON practice_tutor_turns(reported_at DESC, id DESC) WHERE reported_at IS NOT NULL;

-- Interface languages offered to visitors. No row means every supported locale is offered with English as the default.
CREATE TABLE site_language_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled_locales TEXT NOT NULL CHECK (json_valid(enabled_locales) AND json_type(enabled_locales) = 'array'),
  default_locale TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0)
) STRICT;

CREATE TABLE manager_audit (
  id INTEGER PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE management_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id TEXT REFERENCES learner_groups(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (
    (group_id IS NULL AND permission IN (
      'accounts.read', 'accounts.grants.read', 'accounts.status.write', 'accounts.sessions.revoke',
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

CREATE TABLE hosted_ai_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision > 0),
  -- The site default profile; NULL uses the deployment's Workers AI model.
  active_profile TEXT REFERENCES hosted_ai_profiles(id)
) STRICT;

CREATE TABLE hosted_ai_endpoint_keys (
  endpoint TEXT PRIMARY KEY,
  encrypted_keys TEXT NOT NULL CHECK (json_valid(encrypted_keys))
) STRICT;

CREATE TABLE hosted_ai_group_routes (
  group_id TEXT PRIMARY KEY REFERENCES learner_groups(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES hosted_ai_profiles(id),
  priority INTEGER NOT NULL UNIQUE CHECK (priority BETWEEN 1 AND 1000000)
) STRICT;

CREATE TABLE personal_learning_spaces (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX personal_learning_spaces_owner ON personal_learning_spaces(user_id, created_at);

CREATE TABLE personal_learning_topics (
  space_id TEXT NOT NULL REFERENCES personal_learning_spaces(id) ON DELETE CASCADE,
  topic_id TEXT NOT NULL REFERENCES learning_spaces(id) ON DELETE CASCADE,
  PRIMARY KEY (space_id, topic_id)
);

CREATE TABLE personal_learning_sources (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  space_id TEXT NOT NULL REFERENCES personal_learning_spaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  sections TEXT NOT NULL CHECK (json_valid(sections) AND json_type(sections) = 'array')
);
CREATE INDEX personal_learning_sources_space ON personal_learning_sources(space_id);

CREATE VIRTUAL TABLE personal_learning_passages USING fts5(
  source_id UNINDEXED, position UNINDEXED, section_id UNINDEXED, locator UNINDEXED, body UNINDEXED, terms
);
CREATE TRIGGER personal_learning_source_remove_passages AFTER DELETE ON personal_learning_sources
  BEGIN DELETE FROM personal_learning_passages WHERE source_id = OLD.id; END;

CREATE TABLE personal_learning_canvases (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES personal_learning_spaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  details_revision INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  items TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items) AND json_type(items) = 'array'),
  created_at INTEGER NOT NULL
);
CREATE INDEX personal_learning_canvases_space ON personal_learning_canvases(space_id, created_at);

CREATE TABLE learning_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guided_space_id TEXT REFERENCES learning_spaces(id) ON DELETE CASCADE,
  personal_space_id TEXT REFERENCES personal_learning_spaces(id) ON DELETE CASCADE,
  lesson_id TEXT REFERENCES learning_lessons(id) ON DELETE CASCADE,
  canvas_id TEXT REFERENCES personal_learning_canvases(id) ON DELETE SET NULL,
  -- Empty until the first question is recorded, which titles the session.
  title TEXT NOT NULL DEFAULT '',
  goal TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((guided_space_id IS NULL) <> (personal_space_id IS NULL)),
  CHECK (lesson_id IS NULL OR guided_space_id IS NOT NULL),
  CHECK (canvas_id IS NULL OR personal_space_id IS NOT NULL)
);
CREATE INDEX learning_sessions_guided ON learning_sessions(user_id, guided_space_id, updated_at DESC, id DESC);
CREATE INDEX learning_sessions_personal ON learning_sessions(user_id, personal_space_id, updated_at DESC, id DESC);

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
  kind TEXT NOT NULL CHECK (kind IN ('lesson', 'personal')),
  canvas_id TEXT NOT NULL,
  lesson_revision INTEGER,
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
