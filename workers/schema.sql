-- The target schema of the platform redesign, as it stands after phase 3. A design, not deployed: workers/schema.sql is what
-- runs today. The documents beside this file explain each part.
--
-- Conventions
--   * A tenant table's keys start with organization_id. The platform's own tables are in the first section.
--   * `resources` holds one row for everything that can be given a role or be a scope. A record that is a resource shares its
--     id with that row and goes with it: delete the resource, never the record. Foreign keys cascade from a resource to its
--     record and from a record to its details. Between records they only check, so a deletion that forgets one is refused:
--     README.md has the one statement that finds everything that goes together. D1 allows ten levels of cascades.
--   * Times are epoch milliseconds, ids UUIDv7. JSON columns are checked for shape only; code lists live in packages/shared.

-- ───────────────────────────── Platform ─────────────────────────────

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  webauthn_user_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(32)))),
  operator INTEGER NOT NULL DEFAULT 0 CHECK (operator IN (0, 1)),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK (counter >= 0),
  transports TEXT NOT NULL CHECK (json_valid(transports) AND json_type(transports) = 'array'),
  backed_up INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
) STRICT;
CREATE INDEX passkeys_account ON passkeys(account_id, id);

-- A browser's session, or the session a connected agent acts in (`agent_connections`).
CREATE TABLE sessions (
  token_digest TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  -- An agent's session is marked for good, so it never passes for its person's own once the connection is gone.
  agent INTEGER NOT NULL DEFAULT 0 CHECK (agent IN (0, 1))
) STRICT;
CREATE INDEX sessions_account ON sessions(account_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE recovery_links (
  token_digest TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX recovery_links_expiry ON recovery_links(expires_at);

CREATE TABLE sign_in_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  issuer TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL,
  emails_verified INTEGER NOT NULL CHECK (emails_verified IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT;

CREATE TABLE auth_identities (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  email TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  UNIQUE (issuer, subject)
) STRICT;
CREATE INDEX auth_identities_account ON auth_identities(account_id, id);

CREATE TABLE login_challenges (
  browser_digest TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX login_challenges_account ON login_challenges(account_id);
CREATE INDEX login_challenges_expiry ON login_challenges(expires_at);

CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  -- When a closing organization is deleted for good; null while it is not closing.
  delete_after INTEGER,
  created_at INTEGER NOT NULL,
  CHECK ((status = 'closing') = (delete_after IS NOT NULL))
) STRICT;

-- A sign-in with a provider in progress: signing in, claiming a link, linking an identity, or registering into an
-- organization.
CREATE TABLE provider_sign_ins (
  state_digest TEXT PRIMARY KEY,
  browser_digest TEXT NOT NULL,
  provider TEXT NOT NULL REFERENCES sign_in_providers(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  link_digest TEXT,
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK ((purpose = 'claim') = (link_digest IS NOT NULL) AND (purpose = 'link') = (account_id IS NOT NULL)
    AND (purpose = 'register') = (organization_id IS NOT NULL))
) STRICT;
CREATE INDEX provider_sign_ins_expiry ON provider_sign_ins(expires_at);
CREATE INDEX provider_sign_ins_account ON provider_sign_ins(account_id);
CREATE INDEX provider_sign_ins_provider ON provider_sign_ins(provider);
CREATE INDEX provider_sign_ins_organization ON provider_sign_ins(organization_id);

-- One row: the optional AI default the platform offers, and the bounds on what organizations may set.
CREATE TABLE platform_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_ai TEXT CHECK (default_ai IS NULL OR json_valid(default_ai)),
  bounds TEXT NOT NULL CHECK (json_valid(bounds) AND json_type(bounds) = 'object'),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT;
INSERT INTO platform_settings (id, bounds) VALUES (1, '{}');

-- Sign-in providers, sign-in methods, organizations, operators and operators' recovery links.
CREATE TABLE platform_audit (
  id INTEGER PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT CHECK (detail IS NULL OR json_valid(detail)),
  created_at INTEGER NOT NULL
) STRICT;

-- Where the daily sweep of stored files stopped listing R2.
CREATE TABLE stored_file_sweep (id INTEGER PRIMARY KEY CHECK (id = 1), after TEXT) STRICT;
INSERT INTO stored_file_sweep (id) VALUES (1);

-- Roles: built in (no organization), or an organization's own.
CREATE TABLE roles (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- 'general' roles are given on the access pages. The others come with a space, by sharing a board, or at an agent's consent.
  kind TEXT NOT NULL DEFAULT 'general' CHECK (kind IN ('general', 'personal', 'board', 'agent')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  CHECK (organization_id IS NULL OR kind = 'general')
) STRICT;
CREATE INDEX roles_organization ON roles(organization_id);
CREATE UNIQUE INDEX roles_name ON roles(COALESCE(organization_id, ''), name COLLATE NOCASE);
CREATE TABLE role_permissions (
  permission TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (permission, role_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX role_permissions_role ON role_permissions(role_id);

-- Where each role lets a learner in, by how an item and the place the role is given at stand to each other (`resource_scopes`):
-- `state` is 1 for an item that is free, and 2 more while something from the item up to the place opens only for people given
-- it. A role gives its learner permissions in the states 0 and 1, and in all four with the right to read drafts. Knowing of an
-- item is held in all four, and is enough to study and practise what is free. Written by the triggers alone.
CREATE TABLE role_opens (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  state INTEGER NOT NULL,
  PRIMARY KEY (role_id, permission, state)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER role_permissions_added AFTER INSERT ON role_permissions WHEN new.permission IN ('content.read', 'content.discover', 'learning.view', 'learning.boards', 'learning.create', 'learning.explain', 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain', 'search.view', 'search.explain', 'generate.run', 'speech.use', 'images.generate') BEGIN
  INSERT OR IGNORE INTO role_opens (role_id, permission, state)
    SELECT held.role_id, held.permission, state.value FROM role_permissions held JOIN json_each('[0,1,2,3]') state
    WHERE held.role_id = new.role_id AND held.permission IN ('content.discover', 'learning.view', 'learning.boards', 'learning.create', 'learning.explain', 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain', 'search.view', 'search.explain', 'generate.run', 'speech.use', 'images.generate')
      AND (state.value < 2 OR held.permission = 'content.discover' OR EXISTS (SELECT 1 FROM role_permissions drafts WHERE drafts.role_id = new.role_id AND drafts.permission = 'content.read'))
    UNION SELECT held.role_id, free.value, state.value FROM role_permissions held JOIN json_each('["learning.view","practice.view","practice.submit"]') free JOIN json_each('[1,3]') state
    WHERE held.role_id = new.role_id AND held.permission = 'content.discover';
END;
CREATE TRIGGER role_permissions_removed AFTER DELETE ON role_permissions WHEN old.permission IN ('content.read', 'content.discover', 'learning.view', 'learning.boards', 'learning.create', 'learning.explain', 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain', 'search.view', 'search.explain', 'generate.run', 'speech.use', 'images.generate') BEGIN
  DELETE FROM role_opens WHERE role_id = old.role_id;
  INSERT INTO role_opens (role_id, permission, state) SELECT * FROM (
    SELECT held.role_id, held.permission, state.value FROM role_permissions held JOIN json_each('[0,1,2,3]') state
    WHERE held.role_id = old.role_id AND held.permission IN ('content.discover', 'learning.view', 'learning.boards', 'learning.create', 'learning.explain', 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain', 'search.view', 'search.explain', 'generate.run', 'speech.use', 'images.generate')
      AND (state.value < 2 OR held.permission = 'content.discover' OR EXISTS (SELECT 1 FROM role_permissions drafts WHERE drafts.role_id = old.role_id AND drafts.permission = 'content.read'))
    UNION SELECT held.role_id, free.value, state.value FROM role_permissions held JOIN json_each('["learning.view","practice.view","practice.submit"]') free JOIN json_each('[1,3]') state
    WHERE held.role_id = old.role_id AND held.permission = 'content.discover') WHERE EXISTS (SELECT 1 FROM roles WHERE id = old.role_id);
END;
-- The built-in roles, by their ids. A release that changes one changes these rows for every organization.
INSERT INTO roles (id, name, kind) VALUES
  ('owner', 'Owner', 'general'),
  ('administrator', 'Administrator', 'general'),
  ('people-manager', 'People manager', 'general'),
  ('account-recovery', 'Account recovery', 'general'),
  ('ai-manager', 'AI manager', 'general'),
  ('auditor', 'Auditor', 'general'),
  ('group-manager', 'Group manager', 'general'),
  ('content-manager', 'Content manager', 'general'),
  ('author', 'Author', 'general'),
  ('publisher', 'Publisher', 'general'),
  ('learner', 'Learner', 'general'),
  ('learner-with-tutor', 'Learner with tutor', 'general'),
  ('practice-learner', 'Practice learner', 'general'),
  ('preview-visitor', 'Preview visitor', 'general'),
  ('personal', 'Personal', 'personal'),
  ('board-editor', 'Board editor', 'board'),
  ('board-viewer', 'Board viewer', 'board'),
  ('agent-reader', 'Agent reader', 'agent'),
  ('agent-author', 'Agent author', 'agent'),
  ('agent-board-partner', 'Agent board partner', 'agent');
INSERT INTO role_permissions (role_id, permission) SELECT 'owner', value FROM json_each('["content.discover","learning.view","learning.boards","learning.create","learning.explain","practice.view","practice.submit","practice.answers","practice.explain","search.view","search.explain","generate.run","speech.use","images.generate","content.read","content.write","content.publish","content.audience.write","content.tutor.preview","members.read","members.invite","members.suspend","members.recover","members.sessions.revoke","members.delete","groups.create","groups.read","groups.members.read","groups.write","groups.members.write","access.read","access.assign","roles.manage","ai.config.read","ai.config.write","settings.write","limits.write","audit.view","privacy.manage","reports.read","organization.close"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'administrator', value FROM json_each('["content.discover","learning.view","learning.boards","learning.create","learning.explain","practice.view","practice.submit","practice.answers","practice.explain","search.view","search.explain","generate.run","speech.use","images.generate","content.read","content.write","content.publish","content.audience.write","content.tutor.preview","members.read","members.invite","members.suspend","members.recover","members.sessions.revoke","groups.create","groups.read","groups.members.read","groups.write","groups.members.write","access.read","access.assign","roles.manage","ai.config.read","ai.config.write","settings.write","limits.write","audit.view"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'people-manager', value FROM json_each('["members.read","members.invite","members.suspend","access.read","groups.read","groups.members.read","groups.members.write"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'account-recovery', value FROM json_each('["members.read","members.recover","members.sessions.revoke"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'ai-manager', value FROM json_each('["ai.config.read","ai.config.write","groups.read","members.read"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'auditor', value FROM json_each('["audit.view"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'group-manager', value FROM json_each('["groups.read","groups.members.read","groups.members.write"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'content-manager', value FROM json_each('["content.read","content.write","content.publish","content.audience.write","content.tutor.preview"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'author', value FROM json_each('["content.read","content.write","content.tutor.preview"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'publisher', value FROM json_each('["content.read","content.publish"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'learner', value FROM json_each('["content.discover","learning.view","learning.boards","practice.view","practice.submit","practice.answers"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'learner-with-tutor', value FROM json_each('["content.discover","learning.view","learning.boards","practice.view","practice.submit","practice.answers","learning.explain","practice.explain"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'practice-learner', value FROM json_each('["content.discover","practice.view","practice.submit"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'preview-visitor', value FROM json_each('["content.discover"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'personal', value FROM json_each('["personal.view","personal.manage","board.view","board.edit","board.agents","board.share"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'board-editor', value FROM json_each('["board.view","board.edit","board.agents"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'board-viewer', value FROM json_each('["board.view"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'agent-reader', value FROM json_each('["content.discover","learning.view","content.read","personal.view"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'agent-author', value FROM json_each('["content.discover","learning.view","content.read","personal.view","content.write","learning.boards","learning.create","images.generate","speech.use","personal.manage"]');
INSERT INTO role_permissions (role_id, permission) SELECT 'agent-board-partner', value FROM json_each('["board.view","board.edit"]');

-- ───────────────────────────── Organizations and access ─────────────────────────────

-- Everything that can hold or be given access: the organization, its groups, each member's personal space (whose id is the
-- member's), agent connections, content and boards.
CREATE TABLE resources (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  parent_id TEXT,
  -- Who can open it: every member who may know of it (free), or only those given a role at it or in it (given). NULL is as
  -- what it is in.
  opening TEXT CHECK (opening IS NULL OR (opening IN ('free', 'given') AND kind IN ('collection', 'learning', 'module', 'lecture', 'set', 'exam', 'material'))),
  PRIMARY KEY (organization_id, id),
  CHECK ((parent_id IS NULL) = (kind IN ('organization', 'space'))),
  CHECK (kind <> 'organization' OR id = organization_id),
  FOREIGN KEY (organization_id, parent_id) REFERENCES resources(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX resources_parent ON resources(organization_id, parent_id, kind);

-- Each resource with itself and all its ancestors, written by the triggers alone, with what follows from the openings. From
-- the resource up to the scope, without the scope: `closed` counts what only people given it open, and `settled` what has an
-- opening. `free` is on every row of a resource whose nearest opening is free. `role_opens` says what a role gives then.
-- `opening` is the resource's own, to find what has one in a place.
CREATE TABLE resource_scopes (
  organization_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  closed INTEGER NOT NULL,
  settled INTEGER NOT NULL,
  free INTEGER NOT NULL,
  opening TEXT,
  PRIMARY KEY (organization_id, resource_id, scope_id),
  FOREIGN KEY (organization_id, resource_id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX resource_scopes_scope ON resource_scopes(organization_id, scope_id, resource_id);
CREATE INDEX resource_scopes_opening ON resource_scopes(organization_id, scope_id, opening, resource_id) WHERE opening IS NOT NULL;

CREATE TRIGGER organizations_created AFTER INSERT ON organizations BEGIN
  INSERT INTO resources (organization_id, id, kind) VALUES (new.id, new.id, 'organization');
END;
CREATE TRIGGER resources_scoped AFTER INSERT ON resources BEGIN
  SELECT RAISE(ABORT, 'opening_is_changed_later') WHERE new.opening IS NOT NULL;
  INSERT INTO resource_scopes (organization_id, resource_id, scope_id, closed, settled, free)
    SELECT new.organization_id, new.id, s.scope_id, s.closed, s.settled, s.free FROM resource_scopes s
      WHERE s.organization_id = new.organization_id AND s.resource_id = new.parent_id
    UNION ALL SELECT new.organization_id, new.id, new.id, 0, 0, IFNULL((SELECT s.free FROM resource_scopes s
      WHERE s.organization_id = new.organization_id AND s.resource_id = new.parent_id AND s.scope_id = new.parent_id), 0);
END;
CREATE TRIGGER resources_opened AFTER UPDATE OF opening ON resources WHEN new.opening IS NOT old.opening BEGIN
  UPDATE resource_scopes SET closed = closed + (new.opening IS 'given') - (old.opening IS 'given'), settled = settled + (new.opening IS NOT NULL) - (old.opening IS NOT NULL)
    WHERE organization_id = new.organization_id AND resource_id IN (SELECT resource_id FROM resource_scopes WHERE organization_id = new.organization_id AND scope_id = new.id)
      -- The plus keeps SQLite from beginning at the places, which hold the whole organization.
      AND +scope_id IN (SELECT scope_id FROM resource_scopes WHERE organization_id = new.organization_id AND resource_id = new.id AND scope_id <> new.id);
  UPDATE resource_scopes SET opening = new.opening WHERE organization_id = new.organization_id AND resource_id = new.id;
  -- What has an opening of its own, or is in something below that has one, keeps it.
  UPDATE resource_scopes SET free = CASE WHEN new.opening IS NULL
      THEN IFNULL((SELECT s.free FROM resource_scopes s WHERE s.organization_id = new.organization_id AND s.resource_id = new.parent_id AND s.scope_id = new.parent_id), 0) ELSE new.opening = 'free' END
    WHERE organization_id = new.organization_id AND resource_id IN (SELECT resource_id FROM resource_scopes WHERE organization_id = new.organization_id AND scope_id = new.id)
      AND (SELECT s.settled FROM resource_scopes s WHERE s.organization_id = new.organization_id AND s.resource_id = resource_scopes.resource_id AND s.scope_id = new.id) = 0;
END;
-- Only a lecture moves, with its publication. Nothing changes its kind.
CREATE TRIGGER resources_fixed BEFORE UPDATE ON resources WHEN new.kind <> old.kind OR (new.parent_id IS NOT old.parent_id AND old.kind <> 'lecture') BEGIN
  SELECT RAISE(ABORT, 'resource_is_fixed');
END;
CREATE TRIGGER resources_moved AFTER UPDATE OF parent_id ON resources WHEN new.parent_id IS NOT old.parent_id BEGIN
  DELETE FROM resource_scopes WHERE organization_id = new.organization_id
    AND resource_id IN (SELECT resource_id FROM resource_scopes WHERE organization_id = new.organization_id AND scope_id = new.id)
    AND scope_id IN (SELECT scope_id FROM resource_scopes WHERE organization_id = new.organization_id AND resource_id = old.parent_id);
  INSERT INTO resource_scopes (organization_id, resource_id, scope_id, closed, settled, free, opening)
    SELECT new.organization_id, below.resource_id, above.scope_id, below.closed + (new.opening IS 'given') + above.closed, below.settled + (new.opening IS NOT NULL) + above.settled, below.free, below.opening
    FROM resource_scopes below JOIN resource_scopes above ON above.organization_id = new.organization_id AND above.resource_id = new.parent_id
    WHERE below.organization_id = new.organization_id AND below.scope_id = new.id;
  UPDATE resource_scopes SET free = (SELECT s.free FROM resource_scopes s WHERE s.organization_id = new.organization_id AND s.resource_id = new.parent_id AND s.scope_id = new.parent_id)
    WHERE new.opening IS NULL AND organization_id = new.organization_id AND resource_id IN (SELECT resource_id FROM resource_scopes WHERE organization_id = new.organization_id AND scope_id = new.id)
      AND (SELECT s.settled FROM resource_scopes s WHERE s.organization_id = new.organization_id AND s.resource_id = resource_scopes.resource_id AND s.scope_id = new.id) = 0;
END;

-- A person's place in an organization. `account_id` is null until they join.
CREATE TABLE memberships (
  organization_id TEXT NOT NULL,
  id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id),
  name TEXT NOT NULL,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'invited',
  save_conversations INTEGER NOT NULL DEFAULT 1 CHECK (save_conversations IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, account_id),
  CHECK ((status = 'invited') = (account_id IS NULL)),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX memberships_email ON memberships(organization_id, email COLLATE NOCASE) WHERE email IS NOT NULL;
CREATE INDEX memberships_account ON memberships(account_id);

CREATE TABLE invitation_links (
  token_digest TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (organization_id, member_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX invitation_links_expiry ON invitation_links(expires_at);

CREATE TABLE groups (
  organization_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, name),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

CREATE TABLE group_members (
  organization_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  PRIMARY KEY (organization_id, member_id, group_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, group_id) REFERENCES groups(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX group_members_group ON group_members(organization_id, group_id);

CREATE TABLE role_assignments (
  organization_id TEXT NOT NULL,
  -- A member (by their space), a group, the organization (everyone) or an agent connection.
  principal_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id),
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, principal_id, scope_id, role_id),
  FOREIGN KEY (organization_id, principal_id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, scope_id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX role_assignments_scope ON role_assignments(organization_id, scope_id);
CREATE INDEX role_assignments_role ON role_assignments(role_id);

-- What members ask to be given: a course, or an item of one that opens only for people given it. A request waits until it is
-- declined, and goes once the item opens for the member.
CREATE TABLE access_requests (
  organization_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  words TEXT NOT NULL,
  asked_at INTEGER NOT NULL,
  declined_at INTEGER,
  reason TEXT,
  PRIMARY KEY (organization_id, member_id, resource_id),
  CHECK ((declined_at IS NULL) = (reason IS NULL)),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, resource_id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX access_requests_waiting ON access_requests(organization_id, asked_at, member_id, resource_id) WHERE declined_at IS NULL;
CREATE INDEX access_requests_resource ON access_requests(organization_id, resource_id);
CREATE TRIGGER role_assignments_checked BEFORE INSERT ON role_assignments BEGIN
  SELECT RAISE(ABORT, 'role_of_another_organization') WHERE NOT EXISTS (SELECT 1 FROM roles
    WHERE id = new.role_id AND (organization_id IS NULL OR organization_id = new.organization_id));
  SELECT RAISE(ABORT, 'role_does_not_fit') WHERE NOT EXISTS (SELECT 1 FROM roles role
    JOIN resources principal ON principal.organization_id = new.organization_id AND principal.id = new.principal_id
    JOIN resources scope ON scope.organization_id = new.organization_id AND scope.id = new.scope_id
    WHERE role.id = new.role_id AND CASE role.kind
      WHEN 'general' THEN principal.kind IN ('organization', 'group', 'space') AND scope.kind NOT IN ('space', 'board', 'agent')
      WHEN 'personal' THEN principal.kind = 'space' AND scope.id = principal.id
      WHEN 'board' THEN principal.kind = 'space' AND scope.kind = 'board'
      ELSE principal.kind = 'agent' AND scope.kind NOT IN ('agent', 'group') AND (scope.kind <> 'space' OR scope.id = principal.parent_id) END);
  -- Owner is given to a person directly and for good, so counting Owners is counting these rows.
  SELECT RAISE(ABORT, 'owner_is_direct') WHERE new.role_id = 'owner' AND (new.expires_at IS NOT NULL OR new.scope_id <> new.organization_id
    OR NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.principal_id AND kind = 'space'));
END;

-- An agent a member connected: a resource under their space, acting in its own session.
CREATE TABLE agent_connections (
  organization_id TEXT NOT NULL,
  id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  session_digest TEXT NOT NULL UNIQUE REFERENCES sessions(token_digest),
  client_name TEXT NOT NULL,
  redirect_host TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX agent_connections_member ON agent_connections(organization_id, member_id);
CREATE TRIGGER agent_connections_marked BEFORE INSERT ON agent_connections BEGIN
  SELECT RAISE(ABORT, 'not_an_agent_session') WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE token_digest = new.session_digest AND agent = 1);
END;
-- A connection takes its session with it. Sessions are ended by deleting the connection first.
CREATE TRIGGER agent_connections_ended AFTER DELETE ON agent_connections BEGIN
  DELETE FROM sessions WHERE token_digest = old.session_digest;
END;

CREATE TABLE audit_log (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id INTEGER PRIMARY KEY,
  actor_id TEXT NOT NULL,
  agent_id TEXT,
  agent_name TEXT,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT CHECK (detail IS NULL OR json_valid(detail)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX audit_log_newest ON audit_log(organization_id, id DESC);
-- A record's last change, and the name of a member who is gone, by what their removal recorded.
CREATE INDEX audit_log_target ON audit_log(organization_id, target_id, id DESC);

-- ───────────────────────────── Settings ─────────────────────────────

-- What an operator allows the organization in all; null is no limit of its own.
CREATE TABLE organization_limits (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  members INTEGER, file_bytes INTEGER, text_bytes INTEGER, platform_ai_tokens INTEGER,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT;

CREATE TABLE organization_settings (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  enabled_locales TEXT NOT NULL CHECK (json_valid(enabled_locales) AND json_type(enabled_locales) = 'array'),
  default_locale TEXT NOT NULL,
  content_locale TEXT NOT NULL,
  registration INTEGER NOT NULL DEFAULT 0 CHECK (registration IN (0, 1)),
  allowed_domains TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allowed_domains) AND json_type(allowed_domains) = 'array'),
  registration_group_id TEXT,
  -- What its courses are about, in order: a course names one by its id.
  subjects TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(subjects) AND json_type(subjects) = 'array'),
  shared_boards INTEGER NOT NULL DEFAULT 0 CHECK (shared_boards IN (0, 1)),
  trace_days INTEGER NOT NULL,
  upload_bytes INTEGER NOT NULL, tutor_board_tokens INTEGER NOT NULL, tutor_object_chars INTEGER NOT NULL,
  -- The default quotas of a member with none of their own and none from a group.
  file_bytes INTEGER NOT NULL, text_bytes INTEGER NOT NULL, learnings INTEGER NOT NULL, boards INTEGER NOT NULL, answer_chars INTEGER NOT NULL,
  -- The organization's own page of lesson_guide.
  lesson_guide TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (organization_id, registration_group_id) REFERENCES groups(organization_id, id)
) STRICT;
CREATE TRIGGER groups_unregistered BEFORE DELETE ON groups BEGIN
  UPDATE organization_settings SET registration_group_id = NULL WHERE organization_id = old.organization_id AND registration_group_id = old.id;
END;

CREATE TABLE member_quotas (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL,
  file_bytes INTEGER NOT NULL, text_bytes INTEGER NOT NULL, learnings INTEGER NOT NULL, boards INTEGER NOT NULL, answer_chars INTEGER NOT NULL,
  PRIMARY KEY (organization_id, member_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE TABLE group_quotas (
  organization_id TEXT NOT NULL, group_id TEXT NOT NULL, priority INTEGER NOT NULL,
  file_bytes INTEGER NOT NULL, text_bytes INTEGER NOT NULL, learnings INTEGER NOT NULL, boards INTEGER NOT NULL, answer_chars INTEGER NOT NULL,
  PRIMARY KEY (organization_id, group_id),
  FOREIGN KEY (organization_id, group_id) REFERENCES groups(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX group_quotas_order ON group_quotas(organization_id, priority, group_id);

CREATE TABLE ai_credentials (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  endpoint TEXT NOT NULL, name TEXT NOT NULL, sealed_key TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, id), UNIQUE (organization_id, endpoint, name)
) STRICT, WITHOUT ROWID;
CREATE TABLE ai_profiles (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, id TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE, provider TEXT NOT NULL, credential_id TEXT NOT NULL, model TEXT NOT NULL,
  max_tokens INTEGER CHECK (max_tokens > 0), temperature REAL, top_p REAL, reasoning_effort TEXT,
  timeout_seconds INTEGER NOT NULL, retries INTEGER NOT NULL CHECK (retries >= 0),
  PRIMARY KEY (organization_id, id), UNIQUE (organization_id, name),
  FOREIGN KEY (organization_id, credential_id) REFERENCES ai_credentials(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ai_profiles_credential ON ai_profiles(organization_id, credential_id);
CREATE TABLE ai_media_settings (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, capability TEXT NOT NULL,
  provider TEXT NOT NULL, credential_id TEXT NOT NULL, model TEXT NOT NULL, voice TEXT,
  PRIMARY KEY (organization_id, capability),
  FOREIGN KEY (organization_id, credential_id) REFERENCES ai_credentials(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ai_media_settings_credential ON ai_media_settings(organization_id, credential_id);
CREATE TABLE ai_speech_voices (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  language TEXT NOT NULL, voice TEXT NOT NULL, speed REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (organization_id, language)
) STRICT, WITHOUT ROWID;
CREATE TABLE ai_settings (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  default_profile TEXT,
  daily_tokens INTEGER NOT NULL CHECK (daily_tokens >= 0),
  system_prompt TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (organization_id, default_profile) REFERENCES ai_profiles(organization_id, id)
) STRICT;
CREATE TABLE ai_group_assignments (
  organization_id TEXT NOT NULL, group_id TEXT NOT NULL, profile_id TEXT NOT NULL,
  priority INTEGER NOT NULL, daily_tokens INTEGER NOT NULL CHECK (daily_tokens >= 0),
  PRIMARY KEY (organization_id, group_id),
  FOREIGN KEY (organization_id, group_id) REFERENCES groups(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, profile_id) REFERENCES ai_profiles(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX ai_group_assignments_order ON ai_group_assignments(organization_id, priority, group_id);
CREATE INDEX ai_group_assignments_profile ON ai_group_assignments(organization_id, profile_id);
CREATE TABLE ai_member_allowances (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, daily_tokens INTEGER NOT NULL CHECK (daily_tokens >= 0),
  PRIMARY KEY (organization_id, member_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE TABLE ai_daily_usage (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, day INTEGER NOT NULL, tokens INTEGER NOT NULL CHECK (tokens >= 0),
  PRIMARY KEY (organization_id, member_id, day),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE TABLE platform_ai_usage (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, day INTEGER NOT NULL, tokens INTEGER NOT NULL CHECK (tokens >= 0),
  PRIMARY KEY (organization_id, day)
) STRICT, WITHOUT ROWID;
CREATE TABLE tutor_skills (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, id TEXT NOT NULL,
  name TEXT NOT NULL, markdown TEXT NOT NULL, enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  revision INTEGER NOT NULL CHECK (revision >= 0), updated_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, id), UNIQUE (organization_id, name)
) STRICT, WITHOUT ROWID;

-- ───────────────────────────── Files ─────────────────────────────

-- The claim on a file in R2, stored under `<organization_id>/<key>`.
CREATE TABLE stored_files (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key TEXT NOT NULL, kind TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes > 0), created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, key)
) STRICT, WITHOUT ROWID;
CREATE INDEX stored_files_created ON stored_files(created_at);
-- `holder_id` is the collection or the member the file belongs to. R2 aborts by itself an upload whose record went with them.
CREATE TABLE stored_file_uploads (
  organization_id TEXT NOT NULL, key TEXT NOT NULL, upload_id TEXT NOT NULL, tag TEXT NOT NULL, holder_id TEXT NOT NULL,
  name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes > 0), created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, key),
  FOREIGN KEY (organization_id, holder_id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX stored_file_uploads_holder ON stored_file_uploads(organization_id, holder_id);
CREATE INDEX stored_file_uploads_created ON stored_file_uploads(created_at);
-- An address an agent may send one file to, once (`request_upload`).
CREATE TABLE upload_grants (
  token_digest TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL, agent_id TEXT NOT NULL,
  key TEXT NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0), sha256 TEXT NOT NULL, expires_at INTEGER NOT NULL,
  FOREIGN KEY (organization_id, agent_id) REFERENCES agent_connections(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, target_id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX upload_grants_expiry ON upload_grants(expires_at);
CREATE INDEX upload_grants_agent ON upload_grants(organization_id, agent_id);
CREATE INDEX upload_grants_target ON upload_grants(organization_id, target_id);

-- ───────────────────────────── Content ─────────────────────────────

-- A course, as people see it. `subject_id` names one of the subjects in the organization's settings; one no longer there is none.
CREATE TABLE collections (
  organization_id TEXT NOT NULL, id TEXT NOT NULL,
  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', subject_id TEXT, access_note TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 0, published_at INTEGER, archived_at INTEGER,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX collections_title ON collections(organization_id, title COLLATE NOCASE, id);
-- What a member chose about their Home, and when. Without a row, their roles decide.
CREATE TABLE home_courses (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, collection_id TEXT NOT NULL,
  shown INTEGER NOT NULL CHECK (shown IN (0, 1)), chosen_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, member_id, collection_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX home_courses_collection ON home_courses(organization_id, collection_id);

CREATE TABLE practice_sets (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, collection_id TEXT NOT NULL,
  title TEXT NOT NULL, exam_only INTEGER NOT NULL DEFAULT 0 CHECK (exam_only IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 0, published_revision INTEGER, write_token TEXT,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX practice_sets_collection ON practice_sets(organization_id, collection_id);
CREATE TABLE question_images (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, collection_id TEXT NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, id) REFERENCES stored_files(organization_id, key) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX question_images_collection ON question_images(organization_id, collection_id);
CREATE TABLE practice_set_questions (
  organization_id TEXT NOT NULL, practice_set_id TEXT NOT NULL, id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  item TEXT NOT NULL CHECK (json_valid(item)), view TEXT NOT NULL CHECK (json_valid(view)), terms TEXT NOT NULL,
  image_id TEXT, image_description TEXT,
  CHECK ((image_id IS NULL) = (image_description IS NULL)),
  PRIMARY KEY (organization_id, practice_set_id, id),
  FOREIGN KEY (organization_id, practice_set_id) REFERENCES practice_sets(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX practice_set_questions_order ON practice_set_questions(organization_id, practice_set_id, position, id);
CREATE INDEX practice_set_questions_image ON practice_set_questions(organization_id, image_id) WHERE image_id IS NOT NULL;
CREATE TABLE catalog_releases (
  organization_id TEXT NOT NULL, practice_set_id TEXT NOT NULL, version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL, exam_only INTEGER NOT NULL DEFAULT 0 CHECK (exam_only IN (0, 1)), publication_id TEXT NOT NULL,
  -- What lists show of its questions, which never change: how many, and whether one takes a written answer the tutor grades.
  question_count INTEGER NOT NULL CHECK (question_count > 0), judged INTEGER NOT NULL CHECK (judged IN (0, 1)),
  PRIMARY KEY (organization_id, practice_set_id, version), UNIQUE (organization_id, publication_id),
  FOREIGN KEY (organization_id, practice_set_id) REFERENCES practice_sets(organization_id, id)
) STRICT, WITHOUT ROWID;
-- Keeps a rowid, which its search index refers to.
CREATE TABLE catalog_questions (
  organization_id TEXT NOT NULL, practice_set_id TEXT NOT NULL, version INTEGER NOT NULL, id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  item TEXT NOT NULL CHECK (json_valid(item)), image_id TEXT, image_description TEXT,
  -- Words to search, beginning with the organization's own search term.
  terms TEXT NOT NULL,
  CHECK ((image_id IS NULL) = (image_description IS NULL)),
  PRIMARY KEY (organization_id, practice_set_id, version, id), UNIQUE (organization_id, practice_set_id, version, position),
  FOREIGN KEY (organization_id, practice_set_id, version) REFERENCES catalog_releases(organization_id, practice_set_id, version)
) STRICT;
CREATE INDEX catalog_questions_image ON catalog_questions(organization_id, image_id) WHERE image_id IS NOT NULL;
CREATE TABLE catalog_answer_keys (
  organization_id TEXT NOT NULL, practice_set_id TEXT NOT NULL, version INTEGER NOT NULL, question_id TEXT NOT NULL,
  item TEXT NOT NULL CHECK (json_valid(item)),
  PRIMARY KEY (organization_id, practice_set_id, version, question_id),
  FOREIGN KEY (organization_id, practice_set_id, version, question_id) REFERENCES catalog_questions(organization_id, practice_set_id, version, id)
) STRICT, WITHOUT ROWID;
CREATE VIRTUAL TABLE catalog_question_search USING fts5(terms, content = 'catalog_questions');
CREATE TRIGGER catalog_questions_indexed AFTER INSERT ON catalog_questions BEGIN INSERT INTO catalog_question_search (rowid, terms) VALUES (new.rowid, new.terms); END;
CREATE TRIGGER catalog_questions_unindexed AFTER DELETE ON catalog_questions BEGIN INSERT INTO catalog_question_search (catalog_question_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); END;
CREATE TRIGGER catalog_questions_reindexed AFTER UPDATE ON catalog_questions BEGIN INSERT INTO catalog_question_search (catalog_question_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); INSERT INTO catalog_question_search (rowid, terms) VALUES (new.rowid, new.terms); END;

CREATE TABLE collection_exams (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, collection_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER, publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  PRIMARY KEY (organization_id, id),
  CHECK ((published_revision IS NULL) = (publication IS NULL)), CHECK (published_revision IS NULL OR published_revision <= revision),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX collection_exams_collection ON collection_exams(organization_id, collection_id);

-- A collection's learning, or a member's own (`owner_id`, a resource in their space).
CREATE TABLE learnings (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, collection_id TEXT NOT NULL, owner_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0, draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER, publication TEXT CHECK (publication IS NULL OR json_valid(publication)), write_token TEXT,
  PRIMARY KEY (organization_id, id),
  CHECK ((published_revision IS NULL) = (publication IS NULL)), CHECK (published_revision IS NULL OR published_revision <= revision),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id),
  FOREIGN KEY (organization_id, owner_id) REFERENCES memberships(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX learnings_collection ON learnings(organization_id, collection_id);
CREATE INDEX learnings_owner ON learnings(organization_id, owner_id);
CREATE TABLE learning_guides (
  organization_id TEXT NOT NULL, learning_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, instructions TEXT NOT NULL, published_revision INTEGER, publication TEXT,
  PRIMARY KEY (organization_id, learning_id),
  CHECK ((published_revision IS NULL) = (publication IS NULL)), CHECK (published_revision IS NULL OR published_revision <= revision),
  FOREIGN KEY (organization_id, learning_id) REFERENCES learnings(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE TABLE learning_modules (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, learning_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, draft TEXT NOT NULL CHECK (json_valid(draft)),
  published_revision INTEGER, publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  PRIMARY KEY (organization_id, id), UNIQUE (organization_id, id, learning_id),
  CHECK ((published_revision IS NULL) = (publication IS NULL)), CHECK (published_revision IS NULL OR published_revision <= revision),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, learning_id) REFERENCES learnings(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX learning_modules_learning ON learning_modules(organization_id, learning_id);

CREATE TABLE learning_lectures (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, learning_id TEXT NOT NULL, module_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, draft TEXT NOT NULL CHECK (json_valid(draft)),
  -- The revision its author submitted for review; null while it is not submitted. A later save clears it.
  submitted_revision INTEGER,
  published_revision INTEGER, publication TEXT CHECK (publication IS NULL OR json_valid(publication)), published_module_id TEXT, write_token TEXT,
  -- The practice set its published checkpoint asks.
  checkpoint_set_id TEXT GENERATED ALWAYS AS (json_extract(publication, '$.practice.setId')) VIRTUAL,
  PRIMARY KEY (organization_id, id),
  CHECK ((published_revision IS NULL) = (publication IS NULL)), CHECK ((published_revision IS NULL) = (published_module_id IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision), CHECK (submitted_revision IS NULL OR submitted_revision = revision),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, module_id, learning_id) REFERENCES learning_modules(organization_id, id, learning_id),
  FOREIGN KEY (organization_id, published_module_id) REFERENCES learning_modules(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX learning_lectures_learning ON learning_lectures(organization_id, learning_id);
CREATE INDEX learning_lectures_module ON learning_lectures(organization_id, module_id, learning_id);
CREATE INDEX learning_lectures_published_module ON learning_lectures(organization_id, published_module_id);
CREATE INDEX learning_lectures_checkpoint ON learning_lectures(organization_id, checkpoint_set_id) WHERE checkpoint_set_id IS NOT NULL;
CREATE INDEX learning_lectures_submitted ON learning_lectures(organization_id, learning_id) WHERE submitted_revision IS NOT NULL;
-- Readers find a lecture beneath the module it is published in; until then it sits beneath its learning.
CREATE TRIGGER learning_lectures_placed AFTER UPDATE OF published_module_id ON learning_lectures WHEN new.published_module_id IS NOT old.published_module_id BEGIN
  UPDATE resources SET parent_id = COALESCE(new.published_module_id, new.learning_id) WHERE organization_id = new.organization_id AND id = new.id;
END;
-- Each time a lecture was submitted for review, and what became of it.
CREATE TABLE lecture_reviews (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, lecture_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision >= 0),
  -- Names as they were, which outlive the members.
  submitted_by TEXT NOT NULL, submitted_by_name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', submitted_at INTEGER NOT NULL,
  -- 'published', 'returned', or 'superseded' when the draft was saved again or published another way.
  outcome TEXT, reviewed_by TEXT, reviewed_by_name TEXT, comment TEXT, reviewed_at INTEGER,
  PRIMARY KEY (organization_id, id),
  CHECK ((outcome IS NULL) = (reviewed_at IS NULL)),
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX lecture_reviews_lecture ON lecture_reviews(organization_id, lecture_id, id);
CREATE UNIQUE INDEX lecture_reviews_waiting ON lecture_reviews(organization_id, lecture_id) WHERE outcome IS NULL;
CREATE TRIGGER lecture_reviews_superseded AFTER UPDATE OF submitted_revision ON learning_lectures WHEN old.submitted_revision IS NOT NULL AND new.submitted_revision IS NULL BEGIN
  UPDATE lecture_reviews SET outcome = 'superseded', reviewed_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
    WHERE organization_id = new.organization_id AND lecture_id = new.id AND outcome IS NULL;
END;
CREATE TABLE lecture_pages (
  organization_id TEXT NOT NULL, lecture_id TEXT NOT NULL, copy TEXT NOT NULL CHECK (copy IN ('draft', 'publication')), id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  page TEXT NOT NULL CHECK (json_valid(page) AND json_extract(page, '$.id') = id),
  bytes INTEGER GENERATED ALWAYS AS (length(CAST(page AS BLOB))) VIRTUAL,
  PRIMARY KEY (organization_id, lecture_id, copy, id),
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX lecture_pages_order ON lecture_pages(organization_id, lecture_id, copy, position);
CREATE INDEX lecture_pages_bytes ON lecture_pages(organization_id, lecture_id, copy, bytes);
CREATE TRIGGER lecture_pages_published AFTER UPDATE OF published_revision ON learning_lectures WHEN new.published_revision IS NOT old.published_revision BEGIN
  DELETE FROM lecture_pages WHERE organization_id = new.organization_id AND lecture_id = new.id AND copy = 'publication';
  INSERT INTO lecture_pages (organization_id, lecture_id, copy, id, position, page)
    SELECT organization_id, lecture_id, 'publication', id, position, page FROM lecture_pages
    WHERE organization_id = new.organization_id AND lecture_id = new.id AND copy = 'draft' AND new.published_revision IS NOT NULL;
END;
CREATE TABLE lecture_media (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, lecture_id TEXT NOT NULL, kind TEXT NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, id) REFERENCES stored_files(organization_id, key) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX lecture_media_lecture ON lecture_media(organization_id, lecture_id);
CREATE TABLE lecture_narration (
  organization_id TEXT NOT NULL, lecture_id TEXT NOT NULL, clip TEXT NOT NULL, said TEXT NOT NULL,
  PRIMARY KEY (organization_id, lecture_id, clip),
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, clip) REFERENCES stored_files(organization_id, key) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX lecture_narration_clip ON lecture_narration(organization_id, clip);
-- When each word of a clip is said, copied from the stored audio's own metadata.
CREATE TABLE narration_times (
  organization_id TEXT NOT NULL, clip TEXT NOT NULL, words TEXT NOT NULL,
  PRIMARY KEY (organization_id, clip),
  FOREIGN KEY (organization_id, clip) REFERENCES stored_files(organization_id, key) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

-- A collection's material, or a member's own in a learning.
CREATE TABLE materials (
  organization_id TEXT NOT NULL, id TEXT NOT NULL,
  collection_id TEXT, owner_id TEXT, learning_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0, draft TEXT CHECK (draft IS NULL OR json_valid(draft)),
  published_revision INTEGER, publication TEXT CHECK (publication IS NULL OR json_valid(publication)),
  pending TEXT CHECK (pending IS NULL OR json_valid(pending)), pending_revision INTEGER, pending_save TEXT, pending_at INTEGER,
  PRIMARY KEY (organization_id, id),
  CHECK ((collection_id IS NULL) = (owner_id IS NOT NULL)), CHECK ((owner_id IS NULL) = (learning_id IS NULL)),
  CHECK (collection_id IS NOT NULL OR (draft IS NULL AND revision = 0 AND COALESCE(published_revision, 0) = 0)), CHECK ((published_revision IS NULL) = (publication IS NULL)),
  CHECK (published_revision IS NULL OR published_revision <= revision),
  CHECK ((pending IS NULL) = (pending_save IS NULL) AND (pending IS NULL) = (pending_revision IS NULL) AND (pending IS NULL) = (pending_at IS NULL)),
  CHECK (pending IS NOT NULL OR draft IS NOT NULL OR publication IS NOT NULL),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id),
  FOREIGN KEY (organization_id, owner_id) REFERENCES memberships(organization_id, id),
  FOREIGN KEY (organization_id, learning_id) REFERENCES learnings(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX materials_collection ON materials(organization_id, collection_id);
CREATE INDEX materials_owner ON materials(organization_id, owner_id, learning_id);
CREATE INDEX materials_learning ON materials(organization_id, learning_id);
CREATE INDEX materials_pending ON materials(pending_at) WHERE pending_at IS NOT NULL;
CREATE TABLE material_files (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, collection_id TEXT, owner_id TEXT, learning_id TEXT, name TEXT NOT NULL, type TEXT NOT NULL,
  PRIMARY KEY (organization_id, id),
  CHECK ((collection_id IS NULL) = (owner_id IS NOT NULL)), CHECK ((owner_id IS NULL) = (learning_id IS NULL)),
  FOREIGN KEY (organization_id, id) REFERENCES stored_files(organization_id, key) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, owner_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, learning_id) REFERENCES learnings(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX material_files_collection ON material_files(organization_id, collection_id);
CREATE INDEX material_files_owner ON material_files(organization_id, owner_id, learning_id);
CREATE INDEX material_files_learning ON material_files(organization_id, learning_id);
CREATE TABLE material_sections (
  organization_id TEXT NOT NULL, material_id TEXT NOT NULL, revision INTEGER NOT NULL, position INTEGER NOT NULL CHECK (position >= 0),
  id TEXT NOT NULL, locator TEXT NOT NULL, text TEXT NOT NULL, format TEXT NOT NULL,
  page INTEGER CHECK (page IS NULL OR page >= 1), start INTEGER CHECK (start IS NULL OR start >= 0), batch_size INTEGER CHECK (batch_size > 0),
  bytes INTEGER GENERATED ALWAYS AS (length(CAST(text AS BLOB))) VIRTUAL,
  PRIMARY KEY (organization_id, material_id, revision, position), UNIQUE (organization_id, material_id, revision, id),
  FOREIGN KEY (organization_id, material_id) REFERENCES materials(organization_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX material_sections_bytes ON material_sections(organization_id, material_id, bytes);
CREATE TABLE material_passages (
  organization_id TEXT NOT NULL, material_id TEXT NOT NULL, revision INTEGER NOT NULL, position INTEGER NOT NULL CHECK (position >= 0),
  section_id TEXT NOT NULL, locator TEXT NOT NULL, body TEXT NOT NULL,
  -- Search finds a passage by its organization's own term, its material's title and edition (`heading`) and its own words.
  heading TEXT NOT NULL, words TEXT NOT NULL, terms TEXT GENERATED ALWAYS AS (heading || ' ' || words) VIRTUAL,
  PRIMARY KEY (organization_id, material_id, revision, position),
  FOREIGN KEY (organization_id, material_id) REFERENCES materials(organization_id, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX material_passages_section ON material_passages(organization_id, material_id, revision, section_id, position);
CREATE VIRTUAL TABLE material_search USING fts5(terms, content = 'material_passages');
CREATE TRIGGER material_passages_indexed AFTER INSERT ON material_passages BEGIN INSERT INTO material_search (rowid, terms) VALUES (new.rowid, new.terms); END;
CREATE TRIGGER material_passages_unindexed AFTER DELETE ON material_passages BEGIN INSERT INTO material_search (material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); END;
CREATE TRIGGER material_passages_reindexed AFTER UPDATE ON material_passages BEGIN INSERT INTO material_search (material_search, rowid, terms) VALUES ('delete', old.rowid, old.terms); INSERT INTO material_search (rowid, terms) VALUES (new.rowid, new.terms); END;

-- ───────────────────────────── Learners' records ─────────────────────────────

CREATE TABLE lecture_progress (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, lecture_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0), step INTEGER NOT NULL CHECK (step >= 0), completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, member_id, lecture_id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX lecture_progress_latest ON lecture_progress(organization_id, member_id, updated_at DESC);
CREATE INDEX lecture_progress_lecture ON lecture_progress(organization_id, lecture_id);
CREATE TABLE lecture_feedback (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, member_id TEXT NOT NULL, lecture_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0), page INTEGER NOT NULL CHECK (page >= 1), step INTEGER NOT NULL CHECK (step >= 0),
  kind TEXT NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX lecture_feedback_newest ON lecture_feedback(organization_id, created_at, id);
CREATE INDEX lecture_feedback_member ON lecture_feedback(organization_id, member_id, created_at);
CREATE INDEX lecture_feedback_lecture ON lecture_feedback(organization_id, lecture_id);

-- An attempt asks questions from one source, which `kind` names: a practice set (in a `mode`), a lecture's checkpoint, the
-- mistakes of a learning, an exam, or a lesson as it is studied. Each kind has its own columns and no other's.
CREATE TABLE attempts (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, id TEXT NOT NULL, collection_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('set', 'checkpoint', 'mistakes', 'exam', 'lesson')),
  mode TEXT CHECK (mode IN ('sequential', 'random', 'mistakes')),
  practice_set_id TEXT, version INTEGER, exam_id TEXT, learning_id TEXT, lesson_lecture_id TEXT, lesson_revision INTEGER CHECK (lesson_revision >= 0),
  -- Cleared when that lecture goes.
  checkpoint_lecture_id TEXT,
  -- The title of its source when it started. A lesson's attempt grows as its questions are answered, so it has no count.
  title TEXT NOT NULL, question_count INTEGER CHECK (question_count >= 0),
  pass_percent INTEGER, started_at INTEGER, deadline_at INTEGER CHECK (deadline_at > started_at),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed')), position INTEGER NOT NULL CHECK (position >= 0), revision INTEGER NOT NULL CHECK (revision >= 0),
  write_token TEXT, start_digest TEXT, updated_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, member_id, id), UNIQUE (organization_id, member_id, lesson_lecture_id, lesson_revision),
  CHECK ((kind = 'set') = (mode IS NOT NULL)), CHECK ((kind IN ('set', 'checkpoint')) = (practice_set_id IS NOT NULL)), CHECK ((practice_set_id IS NULL) = (version IS NULL)),
  CHECK (kind = 'checkpoint' OR checkpoint_lecture_id IS NULL), CHECK ((kind = 'mistakes') = (learning_id IS NOT NULL)),
  CHECK ((kind = 'exam') = (exam_id IS NOT NULL)), CHECK ((exam_id IS NULL) = (pass_percent IS NULL)), CHECK ((exam_id IS NULL) = (started_at IS NULL)), CHECK ((exam_id IS NULL) = (deadline_at IS NULL)),
  CHECK ((kind = 'lesson') = (lesson_lecture_id IS NOT NULL)), CHECK ((lesson_lecture_id IS NULL) = (lesson_revision IS NULL)), CHECK ((kind = 'lesson') = (question_count IS NULL)),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, collection_id) REFERENCES collections(organization_id, id),
  FOREIGN KEY (organization_id, practice_set_id, version) REFERENCES catalog_releases(organization_id, practice_set_id, version),
  FOREIGN KEY (organization_id, exam_id) REFERENCES collection_exams(organization_id, id),
  FOREIGN KEY (organization_id, learning_id) REFERENCES learnings(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, lesson_lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX attempts_history ON attempts(organization_id, member_id, updated_at DESC, id DESC);
CREATE INDEX attempts_running_exam ON attempts(organization_id, member_id, deadline_at) WHERE kind = 'exam' AND status = 'in_progress';
CREATE INDEX attempts_collection ON attempts(organization_id, collection_id);
-- When a member last practised in a course.
CREATE INDEX attempts_course ON attempts(organization_id, member_id, collection_id, updated_at);
CREATE INDEX attempts_release ON attempts(organization_id, practice_set_id, version);
CREATE INDEX attempts_running_set ON attempts(organization_id, member_id, practice_set_id, updated_at) WHERE kind = 'set' AND status = 'in_progress';
CREATE INDEX attempts_exam ON attempts(organization_id, exam_id, member_id, started_at);
CREATE INDEX attempts_learning ON attempts(organization_id, learning_id);
CREATE INDEX attempts_lesson ON attempts(organization_id, lesson_lecture_id);
CREATE INDEX attempts_checkpoint ON attempts(organization_id, checkpoint_lecture_id);
CREATE TABLE attempt_items (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, attempt_id TEXT NOT NULL, position INTEGER NOT NULL CHECK (position >= 0),
  practice_set_id TEXT, version INTEGER, lecture_id TEXT, lecture_revision INTEGER CHECK (lecture_revision >= 0), question_id TEXT NOT NULL,
  PRIMARY KEY (organization_id, member_id, attempt_id, position),
  UNIQUE (organization_id, member_id, attempt_id, practice_set_id, version, question_id), UNIQUE (organization_id, member_id, attempt_id, lecture_id, question_id),
  CHECK ((practice_set_id IS NULL) = (lecture_id IS NOT NULL)), CHECK ((practice_set_id IS NULL) = (version IS NULL)), CHECK ((lecture_id IS NULL) = (lecture_revision IS NULL)),
  FOREIGN KEY (organization_id, member_id, attempt_id) REFERENCES attempts(organization_id, member_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, practice_set_id, version, question_id) REFERENCES catalog_questions(organization_id, practice_set_id, version, id),
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX attempt_items_question ON attempt_items(organization_id, member_id, question_id, practice_set_id, lecture_id);
CREATE INDEX attempt_items_release ON attempt_items(organization_id, practice_set_id, version, question_id);
CREATE INDEX attempt_items_lecture ON attempt_items(organization_id, lecture_id);
CREATE TABLE attempt_answers (
  submission_order INTEGER PRIMARY KEY,
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, attempt_id TEXT NOT NULL, position INTEGER NOT NULL,
  response TEXT NOT NULL CHECK (json_valid(response)), correct INTEGER NOT NULL CHECK (correct IN (0, 1)), ai_feedback TEXT, answered_at INTEGER NOT NULL,
  UNIQUE (organization_id, member_id, attempt_id, position, response),
  FOREIGN KEY (organization_id, member_id, attempt_id, position) REFERENCES attempt_items(organization_id, member_id, attempt_id, position) ON DELETE CASCADE
) STRICT;
-- A member's mistakes are found from their wrong answers.
CREATE INDEX attempt_answers_wrong ON attempt_answers(organization_id, member_id, submission_order) WHERE correct = 0;
CREATE TABLE attempt_mutations (
  organization_id TEXT NOT NULL, member_id TEXT NOT NULL, attempt_id TEXT NOT NULL, mutation_id TEXT NOT NULL,
  action_digest TEXT NOT NULL, revision INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, member_id, attempt_id, mutation_id),
  FOREIGN KEY (organization_id, member_id, attempt_id) REFERENCES attempts(organization_id, member_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX attempt_mutations_age ON attempt_mutations(created_at);

-- ───────────────────────────── Boards and the tutor ─────────────────────────────

-- A board's place and size. What is on it lives in its room, a Durable Object named by the organization and the board.
CREATE TABLE boards (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, member_id TEXT NOT NULL, learning_id TEXT NOT NULL, lecture_id TEXT,
  title TEXT, goal TEXT NOT NULL DEFAULT '', details_revision INTEGER NOT NULL DEFAULT 0,
  mistakes INTEGER NOT NULL DEFAULT 0 CHECK (mistakes IN (0, 1)),
  -- What the room last reported.
  seq INTEGER NOT NULL DEFAULT 0 CHECK (seq >= 0), item_bytes INTEGER NOT NULL DEFAULT 0 CHECK (item_bytes >= 0), updated_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, id), UNIQUE (organization_id, member_id, lecture_id),
  CHECK ((lecture_id IS NULL) = (title IS NOT NULL)), CHECK (lecture_id IS NULL OR (goal = '' AND mistakes = 0)),
  FOREIGN KEY (organization_id, id) REFERENCES resources(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id),
  FOREIGN KEY (organization_id, learning_id) REFERENCES learnings(organization_id, id),
  FOREIGN KEY (organization_id, lecture_id) REFERENCES learning_lectures(organization_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX boards_member ON boards(organization_id, member_id, learning_id, id);
CREATE INDEX boards_learning ON boards(organization_id, learning_id);
CREATE INDEX boards_lecture ON boards(organization_id, lecture_id);
CREATE TABLE board_images (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, board_id TEXT NOT NULL, member_id TEXT NOT NULL, origin TEXT NOT NULL,
  evidence TEXT CHECK (evidence IS NULL OR (json_valid(evidence) AND json_type(evidence) = 'array')),
  -- Set before the room accepts a change that shows the image; cleared after nothing in the room refers to it.
  in_use INTEGER NOT NULL DEFAULT 0 CHECK (in_use IN (0, 1)),
  PRIMARY KEY (organization_id, id), CHECK (origin = 'tutor' OR evidence IS NULL),
  FOREIGN KEY (organization_id, id) REFERENCES stored_files(organization_id, key) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, board_id) REFERENCES boards(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX board_images_board ON board_images(organization_id, board_id);
CREATE INDEX board_images_member ON board_images(organization_id, member_id);
-- Rooms, or a conversation's suggestions in one, still to be emptied. Outlives the organization's rows.
CREATE TABLE room_cleanup (
  organization_id TEXT NOT NULL, board_id TEXT NOT NULL, conversation_id TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id, board_id, conversation_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE tutor_conversations (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, member_id TEXT NOT NULL, kind TEXT NOT NULL,
  session_digest TEXT REFERENCES sessions(token_digest) ON DELETE CASCADE,
  attempt_id TEXT, question_id TEXT, learning_id TEXT, lecture_id TEXT, board_id TEXT,
  title TEXT NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER,
  PRIMARY KEY (organization_id, id),
  CHECK (CASE kind
    WHEN 'search' THEN session_digest IS NOT NULL AND expires_at IS NOT NULL AND attempt_id IS NULL AND question_id IS NULL AND learning_id IS NULL AND lecture_id IS NULL AND board_id IS NULL
    WHEN 'practice' THEN attempt_id IS NOT NULL AND question_id IS NOT NULL AND session_digest IS NULL AND expires_at IS NULL AND learning_id IS NULL AND lecture_id IS NULL AND board_id IS NULL
    ELSE learning_id IS NOT NULL AND session_digest IS NULL AND expires_at IS NULL AND attempt_id IS NULL AND question_id IS NULL
      AND (lecture_id IS NULL OR board_id IS NULL) END),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, member_id, attempt_id) REFERENCES attempts(organization_id, member_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, learning_id) REFERENCES learnings(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX tutor_conversations_place ON tutor_conversations(organization_id, member_id, kind, updated_at DESC, id DESC);
CREATE INDEX tutor_conversations_practice ON tutor_conversations(organization_id, member_id, attempt_id, question_id);
CREATE INDEX tutor_conversations_learning ON tutor_conversations(organization_id, learning_id);
CREATE INDEX tutor_conversations_lecture ON tutor_conversations(organization_id, lecture_id);
CREATE INDEX tutor_conversations_board ON tutor_conversations(organization_id, board_id);
CREATE INDEX tutor_conversations_session ON tutor_conversations(session_digest);
CREATE INDEX tutor_conversations_expiry ON tutor_conversations(expires_at) WHERE expires_at IS NOT NULL;
CREATE TABLE tutor_turns (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, conversation_id TEXT NOT NULL, turn_index INTEGER NOT NULL CHECK (turn_index >= 1),
  submission_id TEXT NOT NULL, request_digest TEXT NOT NULL, locale TEXT NOT NULL, question TEXT,
  -- A turn that suggested something on a board says so; the suggestions stay in the room, under this turn's id.
  reply TEXT NOT NULL CHECK (json_valid(reply)),
  steers TEXT CHECK (steers IS NULL OR (json_valid(steers) AND json_type(steers) = 'array')),
  evidence TEXT NOT NULL CHECK (json_valid(evidence) AND json_type(evidence) = 'array'),
  catalog TEXT NOT NULL CHECK (json_valid(catalog) AND json_type(catalog) = 'array'),
  revisions TEXT NOT NULL CHECK (json_valid(revisions) AND json_type(revisions) = 'object'), reported_at INTEGER,
  PRIMARY KEY (organization_id, id), UNIQUE (organization_id, conversation_id, turn_index), UNIQUE (organization_id, conversation_id, submission_id),
  FOREIGN KEY (organization_id, conversation_id) REFERENCES tutor_conversations(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX tutor_turns_reports ON tutor_turns(organization_id, reported_at DESC, id DESC) WHERE reported_at IS NOT NULL;
CREATE TABLE tutor_runs (
  organization_id TEXT NOT NULL, id TEXT NOT NULL, member_id TEXT NOT NULL, kind TEXT NOT NULL, locale TEXT NOT NULL,
  -- The conversation it answers in, which its first turn may still have to create, and the request it answers.
  conversation_id TEXT NOT NULL, submission_id TEXT NOT NULL,
  -- `status` is null while it runs.
  started_at INTEGER NOT NULL, status INTEGER, trace TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(trace)), content TEXT CHECK (content IS NULL OR json_valid(content)),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, member_id) REFERENCES memberships(organization_id, id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX tutor_runs_started ON tutor_runs(organization_id, started_at);
CREATE INDEX tutor_runs_member ON tutor_runs(organization_id, member_id);
CREATE UNIQUE INDEX tutor_runs_one_at_a_time ON tutor_runs(organization_id, conversation_id) WHERE status IS NULL;
CREATE UNIQUE INDEX tutor_runs_submission ON tutor_runs(organization_id, conversation_id, submission_id) WHERE status IS NULL OR status = 200;

-- ───────────────────────────── A record and its resource ─────────────────────────────

-- Access follows the resource's parent, so each record must sit where it says it belongs.
CREATE TRIGGER memberships_placed_right AFTER INSERT ON memberships BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'space' AND parent_id IS NULL); END;
CREATE TRIGGER groups_placed_right AFTER INSERT ON groups BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'group' AND parent_id IS new.organization_id); END;
CREATE TRIGGER agent_connections_placed_right AFTER INSERT ON agent_connections BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'agent' AND parent_id IS new.member_id); END;
CREATE TRIGGER collections_placed_right AFTER INSERT ON collections BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'collection' AND parent_id IS new.organization_id); END;
CREATE TRIGGER practice_sets_placed_right AFTER INSERT ON practice_sets BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'set' AND parent_id IS new.collection_id); END;
CREATE TRIGGER collection_exams_placed_right AFTER INSERT ON collection_exams BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'exam' AND parent_id IS new.collection_id); END;
CREATE TRIGGER learnings_placed_right AFTER INSERT ON learnings BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'learning' AND parent_id IS COALESCE(new.owner_id, new.collection_id)); END;
CREATE TRIGGER learning_modules_placed_right AFTER INSERT ON learning_modules BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'module' AND parent_id IS new.learning_id); END;
CREATE TRIGGER learning_lectures_placed_right AFTER INSERT ON learning_lectures BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'lecture' AND parent_id IS COALESCE(new.published_module_id, new.learning_id)); END;
CREATE TRIGGER materials_placed_right AFTER INSERT ON materials BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'material' AND parent_id IS COALESCE(new.owner_id, new.collection_id)); END;
CREATE TRIGGER boards_placed_right AFTER INSERT ON boards BEGIN SELECT RAISE(ABORT, 'resource_mismatch') WHERE NOT EXISTS (SELECT 1 FROM resources WHERE organization_id = new.organization_id AND id = new.id AND kind = 'board' AND parent_id IS new.member_id); END;

CREATE TRIGGER practice_sets_stay BEFORE UPDATE OF collection_id ON practice_sets WHEN new.collection_id IS NOT old.collection_id BEGIN SELECT RAISE(ABORT, 'record_is_fixed'); END;
CREATE TRIGGER collection_exams_stay BEFORE UPDATE OF collection_id ON collection_exams WHEN new.collection_id IS NOT old.collection_id BEGIN SELECT RAISE(ABORT, 'record_is_fixed'); END;
CREATE TRIGGER learnings_stay BEFORE UPDATE OF collection_id, owner_id ON learnings WHEN new.collection_id IS NOT old.collection_id OR new.owner_id IS NOT old.owner_id BEGIN SELECT RAISE(ABORT, 'record_is_fixed'); END;
CREATE TRIGGER learning_modules_stay BEFORE UPDATE OF learning_id ON learning_modules WHEN new.learning_id IS NOT old.learning_id BEGIN SELECT RAISE(ABORT, 'record_is_fixed'); END;
CREATE TRIGGER learning_lectures_stay BEFORE UPDATE OF learning_id ON learning_lectures WHEN new.learning_id IS NOT old.learning_id BEGIN SELECT RAISE(ABORT, 'record_is_fixed'); END;
CREATE TRIGGER boards_stay BEFORE UPDATE OF member_id ON boards WHEN new.member_id IS NOT old.member_id BEGIN SELECT RAISE(ABORT, 'record_is_fixed'); END;
-- ───────────────────────────── What goes with what ─────────────────────────────

CREATE TRIGGER lectures_deleted AFTER DELETE ON learning_lectures BEGIN
  UPDATE attempts SET checkpoint_lecture_id = NULL WHERE organization_id = old.organization_id AND checkpoint_lecture_id = old.id;
  UPDATE tutor_conversations SET lecture_id = NULL WHERE organization_id = old.organization_id AND lecture_id = old.id;
END;
CREATE TRIGGER boards_deleted AFTER DELETE ON boards BEGIN
  INSERT OR IGNORE INTO room_cleanup (organization_id, board_id, created_at) VALUES (old.organization_id, old.id, CAST(unixepoch('subsec') * 1000 AS INTEGER));
  UPDATE tutor_conversations SET board_id = NULL WHERE organization_id = old.organization_id AND board_id = old.id;
END;
-- A conversation's suggestions are in the room of its board, or of the member's board on its lecture.
CREATE TRIGGER conversations_deleted AFTER DELETE ON tutor_conversations WHEN old.board_id IS NOT NULL OR old.lecture_id IS NOT NULL BEGIN
  INSERT OR IGNORE INTO room_cleanup (organization_id, board_id, conversation_id, created_at)
    SELECT organization_id, id, old.id, CAST(unixepoch('subsec') * 1000 AS INTEGER) FROM boards
    WHERE organization_id = old.organization_id AND (id = old.board_id OR (member_id = old.member_id AND lecture_id = old.lecture_id));
END;
