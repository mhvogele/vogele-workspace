/**
 * Kern-Tabellen. Neue Änderungen immer als NEUE Migration anhängen,
 * bestehende nie verändern (sie sind auf laufenden Systemen schon ausgeführt).
 */
import type { Migration } from '@vw/sdk/server';

/** Datenbank-Migrationen des Kerns. Nur anhängen, nie ausgelieferte ändern. */
export const coreMigrations: Migration[] = [
  {
    id: '001-start',
    sql: `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','member')),
  password_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  setup_token_hash TEXT,
  setup_expires_at TEXT,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                -- SHA-256 des Cookie-Werts
  kind TEXT NOT NULL CHECK (kind IN ('user','guest')),
  subject_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT, user_agent TEXT
);
CREATE INDEX sessions_subject ON sessions(kind, subject_id);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  client TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#2d3f54',
  description TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  ai_enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE project_modules (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  module_id TEXT NOT NULL,
  PRIMARY KEY (project_id, module_id)
);

CREATE TABLE guests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  permissions TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  last_used_at TEXT
);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  module_id TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX files_project ON files(project_id, module_id);

CREATE TABLE audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT,
  at TEXT NOT NULL,
  actor_kind TEXT,
  actor_id TEXT,
  actor_name TEXT,
  module_id TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  ip TEXT
);
CREATE INDEX audit_project ON audit(project_id, id);

CREATE TABLE settings (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);
`
  },
  {
    id: '002-history',
    sql: `
CREATE TABLE revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  module_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  data TEXT NOT NULL,
  by_name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX revisions_entity ON revisions(module_id, project_id, kind, entity_id, created_at);
`
  },
  {
    id: '003-notifications',
    sql: `
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  group_key TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX notifications_user ON notifications(user_id, created_at);

CREATE TABLE notification_prefs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  in_app INTEGER NOT NULL,
  email INTEGER NOT NULL,
  PRIMARY KEY (user_id, type)
);
`
  },
  {
    id: '004-portal',
    sql: `
CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  setup_token_hash TEXT,
  setup_expires_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  email_updates INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT,
  last_login_at TEXT
);

CREATE TABLE client_sessions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT, user_agent TEXT
);

CREATE TABLE client_visits (
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (client_id, project_id)
);

ALTER TABLE guests ADD COLUMN client_id TEXT REFERENCES clients(id) ON DELETE SET NULL;
CREATE INDEX guests_client ON guests(client_id);
`
  }
];
