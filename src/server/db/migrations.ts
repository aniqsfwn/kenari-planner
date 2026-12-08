// The schema, one numbered step at a time. A step never changes after it has shipped; a change is a new step.

export const MIGRATIONS: { id: number, name: string, sql: string }[] = [
  {
    id: 1,
    name: 'accounts and audit',
    sql: `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'planner', 'admin')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  password_changed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  old_value TEXT,
  new_value TEXT,
  reason TEXT,
  request_id TEXT
);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;`,
  },
  {
    id: 2,
    name: 'runs, messages, facts, plans',
    sql: `
-- One run = one pass of the factory calendar (a reset of the simulator starts a new run).
CREATE TABLE runs (
  id INTEGER PRIMARY KEY,
  scenario TEXT NOT NULL,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_day INTEGER NOT NULL,
  day_seen INTEGER NOT NULL
);
-- Every inbox message, kept: the simulator shows a message only on the day it arrives.
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  msg_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  sender TEXT NOT NULL,
  channel TEXT NOT NULL,
  text TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_by TEXT,
  uncertain INTEGER NOT NULL DEFAULT 0,
  gives_instructions INTEGER NOT NULL DEFAULT 0,
  summary TEXT,
  problems TEXT NOT NULL DEFAULT '[]',
  UNIQUE (run_id, msg_id)
);
-- A fact read from a message. status: active (used), review (used, a person should check), held (not used until
-- a person confirms: the message tried to instruct the system), confirmed, rejected, replaced.
CREATE TABLE facts (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  message_id INTEGER NOT NULL REFERENCES messages(id),
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('ai', 'rules')),
  status TEXT NOT NULL,
  problems TEXT NOT NULL DEFAULT '[]',
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX facts_run ON facts (run_id, status);
-- Every plan version: what triggered it, the plan, the prediction and view shown to planners, and its fate.
CREATE TABLE plans (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  day INTEGER NOT NULL,
  version INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'superseded', 'failed')),
  plan TEXT NOT NULL,
  view TEXT NOT NULL,
  explanation TEXT NOT NULL,
  flags TEXT NOT NULL,
  validation TEXT NOT NULL,
  replan_ms INTEGER NOT NULL,
  submitted_plan TEXT,
  submitted_by INTEGER REFERENCES users(id),
  submitted_at TEXT,
  result TEXT,
  UNIQUE (run_id, day, version)
);
-- A person's decision on a flagged item (an expedite, a large purchase, overtime, a fact), for one day of one run.
CREATE TABLE approvals (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  day INTEGER NOT NULL,
  item TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  value REAL,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (run_id, day, item)
);
-- One row per model call: prompt version, tokens, cost, time, outcome (the trace).
CREATE TABLE ai_calls (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  purpose TEXT NOT NULL,
  ref TEXT,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  seconds REAL NOT NULL,
  cost_usd TEXT,
  valid INTEGER NOT NULL,
  written_by TEXT NOT NULL,
  problems TEXT NOT NULL,
  input TEXT NOT NULL,
  output TEXT,
  cache_key TEXT
);
CREATE INDEX ai_calls_cache ON ai_calls (cache_key, valid);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  },
]
