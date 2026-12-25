import type { Template } from './types';

export const sqlTemplate: Template = {
  id: 'sql',
  language: 'sql',
  extensions: ['sql'],
  displayName: 'SQL Migration / Query',
  description: 'Relational table schema definition with primary keys, indexes, and queries',
  content: `-- Table schema definition
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username VARCHAR(64) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_username ON users (username);

-- Example query
SELECT id, username, email, created_at
FROM users
ORDER BY created_at DESC
LIMIT 10;
`,
  cursor: { line: 15, column: 1 },
};
