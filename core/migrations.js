// The Core's database schema, one SQL string per version. Entry 0 makes schema v1.
// A migration that has shipped is never edited: a change is a new entry at the end.
// Column names are snake_case; core/schemas/ holds the JSON shapes they are read into.

/** @type {string[]} */
export const MIGRATIONS = [
  // v1: identities, their grants, and sessions. Enums match core/schemas/identity.schema.json.
  `
  CREATE TABLE identities (
    id            TEXT PRIMARY KEY CHECK (id GLOB 'local:?*' AND length(id) <= 69),
    kind          TEXT NOT NULL CHECK (kind IN ('operator', 'ai-agent', 'sub-agent', 'service-account', 'mcp-server')),
    display_name  TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
    owner         TEXT REFERENCES identities(id),
    parent        TEXT REFERENCES identities(id),
    purpose       TEXT CHECK (purpose IS NULL OR length(purpose) <= 300),
    backend       TEXT,
    status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'suspended', 'retired')),
    containment   TEXT NOT NULL CHECK (containment IN ('container', 'restricted-token', 'unconfined')),
    created_at    TEXT NOT NULL,
    last_used_at  TEXT,
    expires_at    TEXT,
    retired_at    TEXT,
    tags          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
    CHECK (kind = 'operator' OR owner IS NOT NULL)
  ) STRICT;

  -- An id is never reused, so a row is retired, not deleted, and 'retired' is final.
  CREATE TRIGGER identities_no_delete BEFORE DELETE ON identities
  BEGIN SELECT RAISE(ABORT, 'an identity is retired, never deleted'); END;

  CREATE TRIGGER identities_retired_is_final BEFORE UPDATE OF status ON identities
  WHEN OLD.status = 'retired' AND NEW.status <> 'retired'
  BEGIN SELECT RAISE(ABORT, 'a retired identity stays retired'); END;

  CREATE TABLE grants (
    id            TEXT PRIMARY KEY,
    identity_id   TEXT NOT NULL REFERENCES identities(id),
    resource      TEXT NOT NULL CHECK (
                    resource GLOB 'file:?*' OR resource GLOB 'net:?*' OR resource GLOB 'tool:?*' OR
                    resource GLOB 'command:?*' OR resource GLOB 'secret:?*' OR resource GLOB 'session:?*'),
    permission    TEXT NOT NULL CHECK (permission IN ('read', 'write', 'list', 'connect', 'call', 'run', 'use', 'spawn')),
    effect        TEXT NOT NULL CHECK (effect IN ('allow', 'ask')),
    granted_at    TEXT NOT NULL,
    granted_by    TEXT NOT NULL,
    expires_at    TEXT,
    last_used_at  TEXT
  ) STRICT;

  CREATE TABLE sessions (
    id                 TEXT PRIMARY KEY,
    identity_id        TEXT NOT NULL REFERENCES identities(id),
    parent_session_id  TEXT REFERENCES sessions(id),
    workspace          TEXT NOT NULL,
    containment        TEXT NOT NULL CHECK (containment IN ('container', 'restricted-token', 'unconfined')),
    attended           INTEGER NOT NULL CHECK (attended IN (0, 1)),
    policy_version     TEXT NOT NULL,
    started_at         TEXT NOT NULL,
    ended_at           TEXT,
    end_reason         TEXT
  ) STRICT;
  `,

  // v2: a grant can be an explicit deny (precedence: global deny, explicit deny, narrowest
  // allow). SQLite can't change a CHECK in place, so the table is rebuilt.
  `
  CREATE TABLE grants_v2 (
    id            TEXT PRIMARY KEY,
    identity_id   TEXT NOT NULL REFERENCES identities(id),
    resource      TEXT NOT NULL CHECK (
                    resource GLOB 'file:?*' OR resource GLOB 'net:?*' OR resource GLOB 'tool:?*' OR
                    resource GLOB 'command:?*' OR resource GLOB 'secret:?*' OR resource GLOB 'session:?*'),
    permission    TEXT NOT NULL CHECK (permission IN ('read', 'write', 'list', 'connect', 'call', 'run', 'use', 'spawn')),
    effect        TEXT NOT NULL CHECK (effect IN ('allow', 'ask', 'deny')),
    granted_at    TEXT NOT NULL,
    granted_by    TEXT NOT NULL,
    expires_at    TEXT,
    last_used_at  TEXT
  ) STRICT;
  INSERT INTO grants_v2 SELECT * FROM grants;
  DROP TABLE grants;
  ALTER TABLE grants_v2 RENAME TO grants;
  CREATE INDEX grants_by_identity ON grants (identity_id);
  `,

  // v3: one operator per database (one operator, one machine).
  `
  CREATE UNIQUE INDEX one_operator ON identities (kind) WHERE kind = 'operator';
  `,

  // v4 (H3): the vault and the gateway's MCP server registrations.
  // A secret's blob is DPAPI with the Core's entropy (vault.js); its value is in no other column.
  // A server runs as its own mcp-server identity, whose grants are the container's policy.
  // env maps a variable to text or to 'secret:<name>'. tools and tools_hash are the list as
  // last read from the server; a pinned server whose list changes goes to needs_review.
  `
  CREATE TABLE secrets (
    name          TEXT PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 63),
    blob          BLOB NOT NULL,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    last_used_at  TEXT
  ) STRICT;

  CREATE TABLE mcp_servers (
    name         TEXT PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 40),
    identity_id  TEXT NOT NULL UNIQUE REFERENCES identities(id),
    command      TEXT NOT NULL,
    env          TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(env)),
    path_dirs    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(path_dirs)),
    state        TEXT NOT NULL CHECK (state IN ('discovered', 'installed', 'pinned', 'needs_review', 'disabled')),
    tools        TEXT CHECK (tools IS NULL OR json_valid(tools)),
    tools_hash   TEXT,
    pinned_hash  TEXT,
    added_at     TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  ) STRICT;
  `,

  // v5 (H3): how the gateway reaches a server. 'container' starts its stdio command in a
  // container of its own; 'host' starts it on the host, unconfined, for a server that needs
  // what a container refuses (Cronsole's calls its own API on loopback); 'http' is a server
  // already listening on loopback (Houston's own), and command holds its URL.
  `
  ALTER TABLE mcp_servers ADD COLUMN transport TEXT NOT NULL DEFAULT 'container' CHECK (transport IN ('container', 'host', 'http'));
  `,

  // v6 (H4): standing grants, the operator's leave for an identity to run one command in one
  // folder with nobody watching (standing.js). grants_hash is the identity's grants when the
  // operator approved it: a run is refused once they differ. A session started under one
  // names it, so its audit trail says which leave it ran on.
  `
  CREATE TABLE standing_grants (
    id           TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 40),
    identity_id  TEXT NOT NULL REFERENCES identities(id),
    workspace    TEXT NOT NULL,
    command      TEXT NOT NULL,
    path_dirs    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(path_dirs)),
    grants_hash  TEXT NOT NULL,
    max_minutes  INTEGER NOT NULL CHECK (max_minutes BETWEEN 1 AND 1440),
    expires_at   TEXT NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('active', 'paused', 'revoked')),
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    last_run_at  TEXT
  ) STRICT;
  ALTER TABLE sessions ADD COLUMN standing_grant_id TEXT REFERENCES standing_grants(id);
  `,

  // v7 (H4): a standing grant for a backend identity (Claude Code) names a prompt, which the
  // manifest's headless start runs; its command is then ''.
  `
  ALTER TABLE standing_grants ADD COLUMN prompt TEXT CHECK (prompt IS NULL OR length(prompt) BETWEEN 1 AND 8000);
  `,

  // v8 (H5): review dates. The operator marks an identity reviewed (identity.review); review_by
  // is when it's due again. Null until its first review.
  `
  ALTER TABLE identities ADD COLUMN reviewed_at TEXT;
  ALTER TABLE identities ADD COLUMN review_by TEXT;
  `,

  // v9 (H5): profiles. Every identity and secret belongs to one; an MCP server belongs to its
  // identity's. Existing rows go to 'default', which always exists. No foreign key on the new
  // columns (SQLite adds a REFERENCES column only with a NULL default): profiles.js checks.
  `
  CREATE TABLE profiles (
    id            TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 40 AND id NOT GLOB '*[^a-z0-9_-]*'),
    display_name  TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
    created_at    TEXT NOT NULL
  ) STRICT;
  INSERT INTO profiles (id, display_name, created_at) VALUES ('default', 'Default', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  ALTER TABLE identities ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE secrets ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'default';
  `,

  // v10 (H6): skills installed in a profile (skills.js); the files are in houston-skills\<profile>\<name>.
  // hash is their content hash at install: a skill whose files changed isn't mounted. Grants now
  // take skill: (and memory:, for profile memory) resources, so the grants table is rebuilt as in v2.
  `
  CREATE TABLE skills (
    profile_id    TEXT NOT NULL REFERENCES profiles(id),
    name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64 AND name NOT GLOB '*[^a-z0-9_-]*'),
    source        TEXT,
    hash          TEXT NOT NULL,
    files         INTEGER NOT NULL,
    bytes         INTEGER NOT NULL,
    installed_at  TEXT NOT NULL,
    installed_by  TEXT NOT NULL,
    PRIMARY KEY (profile_id, name)
  ) STRICT;
  CREATE TABLE grants_v10 (
    id            TEXT PRIMARY KEY,
    identity_id   TEXT NOT NULL REFERENCES identities(id),
    resource      TEXT NOT NULL CHECK (
                    resource GLOB 'file:?*' OR resource GLOB 'net:?*' OR resource GLOB 'tool:?*' OR
                    resource GLOB 'command:?*' OR resource GLOB 'secret:?*' OR resource GLOB 'session:?*' OR
                    resource GLOB 'skill:?*' OR resource GLOB 'memory:?*'),
    permission    TEXT NOT NULL CHECK (permission IN ('read', 'write', 'list', 'connect', 'call', 'run', 'use', 'spawn')),
    effect        TEXT NOT NULL CHECK (effect IN ('allow', 'ask', 'deny')),
    granted_at    TEXT NOT NULL,
    granted_by    TEXT NOT NULL,
    expires_at    TEXT,
    last_used_at  TEXT
  ) STRICT;
  INSERT INTO grants_v10 SELECT * FROM grants;
  DROP TABLE grants;
  ALTER TABLE grants_v10 RENAME TO grants;
  CREATE INDEX grants_by_identity ON grants (identity_id);
  `,

  // v11 (H6): profile memory (memory.js). An agent's item is pending until the operator reviews
  // it; only approved items are served. source_* say who wrote it, from which session.
  `
  CREATE TABLE memories (
    id               TEXT PRIMARY KEY,
    profile_id       TEXT NOT NULL REFERENCES profiles(id),
    text             TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
    state            TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'rejected')),
    source_identity  TEXT NOT NULL,
    source_session   TEXT,
    created_at       TEXT NOT NULL,
    reviewed_at      TEXT,
    reviewed_by      TEXT,
    review_note      TEXT
  ) STRICT;
  CREATE INDEX memories_by_profile ON memories (profile_id, state);
  `,

  // v12 (H5): a broad-access (unconfined) identity holds a standing grant only once the operator
  // switches that on for it (identity.allowStanding). Meaningless for a contained one.
  `
  ALTER TABLE identities ADD COLUMN standing_allowed INTEGER NOT NULL DEFAULT 0 CHECK (standing_allowed IN (0, 1));
  `,

  // v13 (H5): a profile's preset (quarantine.js): 'quarantine' holds everything in it to a tighter set of rules.
  `
  ALTER TABLE profiles ADD COLUMN preset TEXT CHECK (preset IS NULL OR preset IN ('quarantine'));
  `,

  // v14 (audit 2026-12-09, HOU-AIMCP-002): the tool list the operator pinned, kept when a changed
  // list replaces tools, so a review can show what changed. A server pinned now has the two equal.
  `
  ALTER TABLE mcp_servers ADD COLUMN pinned_tools TEXT;
  UPDATE mcp_servers SET pinned_tools = tools WHERE pinned_hash IS NOT NULL AND pinned_hash = tools_hash;
  `,

  // v15 (audit 2026-12-09, HOU-SEC-012): the audit log's head as the Core last saw it, so a log cut
  // short, rolled back, replaced or emptied is caught at the next start (audit.js anchorBreak).
  `
  CREATE TABLE audit_anchor (
    id    INTEGER PRIMARY KEY CHECK (id = 1),
    seq   INTEGER NOT NULL,
    hash  TEXT NOT NULL,
    at    TEXT NOT NULL
  ) STRICT;
  `,

  // v16 (audit 2026-12-09, HOU-SEC-004): the paired window's key, by its SHA-256 only (control.js).
  `
  CREATE TABLE window_pairing (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    key_hash   TEXT NOT NULL CHECK (length(key_hash) = 64),
    paired_at  TEXT NOT NULL
  ) STRICT;
  `,

  // v17 (audit 2026-12-09, HOU-AIMCP-012): what a server declared in its initialize answer, as the
  // capability names (tools, resources, prompts, …), so Integrations can say what Houston doesn't pass on.
  `
  ALTER TABLE mcp_servers ADD COLUMN capabilities TEXT CHECK (capabilities IS NULL OR json_valid(capabilities));
  `,
];
