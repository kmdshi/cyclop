-- All *_at, first_seen, last_seen, bucket_start: INTEGER unix ms.

CREATE TABLE projects (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id              TEXT,                         -- reserved for multi-user mode
  name                  TEXT    NOT NULL,
  platform              TEXT    NOT NULL DEFAULT 'other',
  public_key            TEXT    NOT NULL UNIQUE,
  critical_flows        TEXT    NOT NULL DEFAULT '["auth","payment","onboarding"]', -- JSON array
  silence_hours         INTEGER NOT NULL DEFAULT 6,
  silence_alert_enabled INTEGER NOT NULL DEFAULT 1,
  last_seen_at          INTEGER,
  silence_alerted       INTEGER NOT NULL DEFAULT 0,
  created_at            INTEGER NOT NULL
);
CREATE INDEX idx_projects_owner ON projects(owner_id);

CREATE TABLE issues (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id          INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fingerprint         TEXT    NOT NULL,
  title               TEXT    NOT NULL,
  culprit             TEXT,
  exception_type      TEXT,
  level               TEXT,
  severity            TEXT    NOT NULL,                -- critical|high|medium|low, max over events
  status              TEXT    NOT NULL DEFAULT 'new',  -- new|ongoing|resolved
  regression          INTEGER NOT NULL DEFAULT 0,
  count               INTEGER NOT NULL DEFAULT 0,
  users_count         INTEGER NOT NULL DEFAULT 0,
  first_seen          INTEGER NOT NULL,
  last_seen           INTEGER NOT NULL,
  first_release       TEXT,
  last_release        TEXT,
  environment         TEXT,
  resolved_at         INTEGER,
  resolved_in_release TEXT,
  regressed_at        INTEGER,
  latest_event_json   TEXT,                            -- survives retention cleanup
  created_at          INTEGER NOT NULL,
  UNIQUE (project_id, fingerprint)
);
CREATE INDEX idx_issues_project_status ON issues(project_id, status, last_seen);
CREATE INDEX idx_issues_last_seen ON issues(last_seen, id);

-- Backs users_count. Not cleaned up by age.
CREATE TABLE issue_users (
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  did      TEXT    NOT NULL,
  PRIMARY KEY (issue_id, did)
) WITHOUT ROWID;

CREATE TABLE events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id    INTEGER REFERENCES issues(id) ON DELETE CASCADE,
  event_id    TEXT    NOT NULL,
  received_at INTEGER NOT NULL,
  level       TEXT,
  severity    TEXT    NOT NULL,
  release     TEXT,
  environment TEXT,
  did         TEXT,
  data        TEXT    NOT NULL,                        -- truncated event JSON
  UNIQUE (project_id, event_id)
);
CREATE INDEX idx_events_issue ON events(issue_id, received_at);
CREATE INDEX idx_events_received ON events(received_at);

-- Client app sessions (item `session`).
CREATE TABLE sessions (
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sid         TEXT    NOT NULL,
  did         TEXT,
  release     TEXT,
  environment TEXT,
  status      TEXT    NOT NULL,                        -- ok|exited|crashed|abnormal
  errors      INTEGER NOT NULL DEFAULT 0,
  started_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (project_id, sid)
);
CREATE INDEX idx_sessions_project_updated ON sessions(project_id, updated_at);
CREATE INDEX idx_sessions_updated ON sessions(updated_at);

-- Server SDK session aggregates (item `sessions`).
CREATE TABLE session_aggregates (
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  bucket_start INTEGER NOT NULL,
  release      TEXT    NOT NULL DEFAULT '',
  environment  TEXT    NOT NULL DEFAULT '',
  exited       INTEGER NOT NULL DEFAULT 0,
  errored      INTEGER NOT NULL DEFAULT 0,
  crashed      INTEGER NOT NULL DEFAULT 0,
  abnormal     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, bucket_start, release, environment)
);
CREATE INDEX idx_session_aggregates_bucket ON session_aggregates(bucket_start);

CREATE TABLE monitors (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id                INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  slug                      TEXT    NOT NULL,
  status                    TEXT    NOT NULL DEFAULT 'ok',  -- ok|error|missed
  expected_interval_minutes INTEGER,                        -- NULL = never missed
  grace_minutes             INTEGER NOT NULL DEFAULT 5,
  last_checkin_at           INTEGER,
  last_status               TEXT,                           -- in_progress|ok|error
  last_duration             REAL,                           -- seconds
  alerted_state             TEXT,                           -- NULL|missed|error: state already alerted
  created_at                INTEGER NOT NULL,
  UNIQUE (project_id, slug)
);

CREATE TABLE checkins (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  monitor_id  INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  check_in_id TEXT,
  status      TEXT    NOT NULL,
  duration    REAL,
  source      TEXT    NOT NULL,                         -- sdk|hb
  received_at INTEGER NOT NULL
);
CREATE INDEX idx_checkins_monitor ON checkins(monitor_id, received_at);
CREATE INDEX idx_checkins_received ON checkins(received_at);

CREATE TABLE alerts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL,
  message    TEXT    NOT NULL,
  delivered  INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_alerts_created ON alerts(created_at);

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
