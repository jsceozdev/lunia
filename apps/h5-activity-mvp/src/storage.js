import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dataDir = path.join(__dirname, "../data");
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, "mvp.db");
const db = new Database(dbPath);

db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prompt TEXT NOT NULL,
    title TEXT,
    theme TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    generated_html TEXT,
    requirement_spec TEXT,
    page_blueprint TEXT,
    llm_raw TEXT,
    error_message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

function ensureColumn(name, type) {
  const hasColumn = db
    .prepare("PRAGMA table_info(activities)")
    .all()
    .some((column) => column.name === name);

  if (!hasColumn) {
    db.exec(`ALTER TABLE activities ADD COLUMN ${name} ${type}`);
  }
}

ensureColumn("error_message", "TEXT");
ensureColumn("requirement_spec", "TEXT");
ensureColumn("page_blueprint", "TEXT");

const insertActivityStmt = db.prepare(`
  INSERT INTO activities (prompt, status)
  VALUES (@prompt, 'generating')
`);

const updateActivityStmt = db.prepare(`
  UPDATE activities
  SET title = @title,
      theme = @theme,
      status = @status,
      generated_html = @generatedHtml,
      requirement_spec = @requirementSpec,
      page_blueprint = @pageBlueprint,
      llm_raw = @llmRaw,
      error_message = NULL,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = @id
`);

const failActivityStmt = db.prepare(`
  UPDATE activities
  SET status = 'failed',
      llm_raw = @llmRaw,
      error_message = @errorMessage,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = @id
`);

const getActivityStmt = db.prepare(`SELECT * FROM activities WHERE id = ?`);
const listActivityStmt = db.prepare(`
  SELECT id, prompt, title, theme, status, error_message, created_at, updated_at
  FROM activities
  ORDER BY id DESC
  LIMIT ?
`);

export function createActivity(prompt) {
  const result = insertActivityStmt.run({ prompt });
  return Number(result.lastInsertRowid);
}

export function completeActivity(payload) {
  updateActivityStmt.run(payload);
}

export function failActivity(id, llmRaw, errorMessage) {
  failActivityStmt.run({ id, llmRaw, errorMessage });
}

export function getActivity(id) {
  return getActivityStmt.get(id);
}

export function listActivities(limit = 20) {
  return listActivityStmt.all(limit);
}
