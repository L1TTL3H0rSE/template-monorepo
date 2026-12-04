CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('open', 'in-progress', 'resolved')),
  context TEXT NOT NULL CHECK (json_valid(context)),
  revision TEXT GENERATED ALWAYS AS (json_extract(context, '$.showcaseRevision')) STORED NOT NULL,
  frame TEXT GENERATED ALWAYS AS (json_extract(context, '$.frame')) STORED NOT NULL,
  state TEXT GENERATED ALWAYS AS (json_extract(context, '$.state')) STORED,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX threads_revision ON threads (revision, frame, state);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_id TEXT UNIQUE,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX comments_thread ON comments (thread_id, created_at, id);

CREATE TABLE requests (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  digest BLOB NOT NULL,
  comment_id TEXT NOT NULL REFERENCES comments(id),
  response TEXT NOT NULL CHECK (json_valid(response)),
  PRIMARY KEY (scope, key)
) STRICT;
