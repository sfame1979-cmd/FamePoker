import Database from "better-sqlite3";
import { randomInt } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const databasePath = resolve(
  process.env.DATABASE_PATH ?? fileURLToPath(new URL("../data/fame-holdem.sqlite", import.meta.url)),
);
mkdirSync(dirname(databasePath), { recursive: true });

export const db = new Database(databasePath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    account_number TEXT,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    chips INTEGER NOT NULL DEFAULT 0 CHECK (chips >= 0),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS tournaments (
    id TEXT PRIMARY KEY,
    scheduled_at INTEGER NOT NULL UNIQUE,
    status TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tournaments_schedule ON tournaments(scheduled_at);
`);

const userColumns = new Set(db.prepare("PRAGMA table_info(users)").all().map((column) => column.name));
if (!userColumns.has("account_number")) {
  db.exec("ALTER TABLE users ADD COLUMN account_number TEXT");
}
for (const [name, type] of [
  ["online_hands_played", "INTEGER NOT NULL DEFAULT 0"],
  ["online_hands_won", "INTEGER NOT NULL DEFAULT 0"],
  ["online_tournaments_played", "INTEGER NOT NULL DEFAULT 0"],
  ["online_tournaments_won", "INTEGER NOT NULL DEFAULT 0"],
  ["online_prize_chips", "INTEGER NOT NULL DEFAULT 0"],
]) {
  if (!userColumns.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
}

const accountNumberExists = db.prepare("SELECT 1 FROM users WHERE account_number = ?");
const assignAccountNumber = db.prepare("UPDATE users SET account_number = ? WHERE id = ?");
export function generateAccountNumber() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const number = String(randomInt(1_000_000_000, 10_000_000_000));
    if (!accountNumberExists.get(number)) return number;
  }
  throw new Error("Unable to allocate a unique account number.");
}

for (const user of db.prepare("SELECT id FROM users WHERE account_number IS NULL").all()) {
  assignAccountNumber.run(generateAccountNumber(), user.id);
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_account_number ON users(account_number)");

export const statements = {
  getUserById: db.prepare(`
    SELECT id, email, username, account_number, chips, online_hands_played, online_hands_won,
      online_tournaments_played, online_tournaments_won, online_prize_chips
    FROM users WHERE id = ?
  `),
  getUserForLogin: db.prepare(
    `SELECT id, email, username, account_number, chips, password_salt, password_hash,
      online_hands_played, online_hands_won, online_tournaments_played,
      online_tournaments_won, online_prize_chips
    FROM users WHERE email = ?`,
  ),
  insertUser: db.prepare(
    "INSERT INTO users (email, username, account_number, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ),
  insertSession: db.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  ),
  getSession: db.prepare(`
    SELECT users.id, users.email, users.username, users.account_number, users.chips,
      users.online_hands_played, users.online_hands_won,
      users.online_tournaments_played, users.online_tournaments_won,
      users.online_prize_chips, sessions.expires_at
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `),
  deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
  deleteExpiredSessions: db.prepare("DELETE FROM sessions WHERE expires_at <= ?"),
  insertTournament: db.prepare(
    "INSERT OR IGNORE INTO tournaments (id, scheduled_at, status, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
  ),
  getTournament: db.prepare("SELECT id, scheduled_at, status, state FROM tournaments WHERE id = ?"),
  getTournamentByTime: db.prepare("SELECT id, scheduled_at, status, state FROM tournaments WHERE scheduled_at = ?"),
  getUpcomingTournament: db.prepare(
    "SELECT id, scheduled_at, status, state FROM tournaments WHERE status = 'registration' AND scheduled_at >= ? ORDER BY scheduled_at LIMIT 1",
  ),
  getRunningTournaments: db.prepare(
    "SELECT id, scheduled_at, status, state FROM tournaments WHERE status IN ('registration', 'in_progress') ORDER BY scheduled_at",
  ),
  getRecentTournaments: db.prepare(
    "SELECT id, scheduled_at, status, state FROM tournaments ORDER BY scheduled_at DESC LIMIT 12",
  ),
  saveTournament: db.prepare(
    "UPDATE tournaments SET status = ?, state = ?, updated_at = ? WHERE id = ?",
  ),
  addPrize: db.prepare(`
    UPDATE users SET chips = chips + ?, online_prize_chips = online_prize_chips + ?
    WHERE id = ?
  `),
  recordOnlineHand: db.prepare(
    "UPDATE users SET online_hands_played = online_hands_played + 1 WHERE id = ?",
  ),
  recordOnlineHandWin: db.prepare(
    "UPDATE users SET online_hands_won = online_hands_won + 1 WHERE id = ?",
  ),
  recordOnlineTournament: db.prepare(
    "UPDATE users SET online_tournaments_played = online_tournaments_played + 1 WHERE id = ?",
  ),
  recordOnlineTournamentWin: db.prepare(
    "UPDATE users SET online_tournaments_won = online_tournaments_won + 1 WHERE id = ?",
  ),
  getUserRank: db.prepare(`
    SELECT rank FROM (
      SELECT id, ROW_NUMBER() OVER (
        ORDER BY online_prize_chips DESC, online_tournaments_won DESC,
          online_hands_won DESC, created_at ASC, id ASC
      ) AS rank
      FROM users
      WHERE online_tournaments_played > 0
    ) WHERE id = ?
  `),
  leaderboard: db.prepare(`
    SELECT username, online_prize_chips AS prizeChips,
      online_tournaments_played AS tournamentsPlayed,
      online_tournaments_won AS tournamentsWon,
      online_hands_played AS handsPlayed, online_hands_won AS handsWon,
      CASE WHEN online_hands_played = 0 THEN 0
        ELSE ROUND(100.0 * online_hands_won / online_hands_played, 1)
      END AS handsWinRate,
      ROW_NUMBER() OVER (
        ORDER BY online_prize_chips DESC, online_tournaments_won DESC,
          online_hands_won DESC, created_at ASC, id ASC
      ) AS rank
    FROM users
    WHERE online_tournaments_played > 0
    ORDER BY online_prize_chips DESC, online_tournaments_won DESC,
      online_hands_won DESC, created_at ASC, id ASC
    LIMIT 50
  `),
};

export function readTournament(row) {
  const state = JSON.parse(row.state);
  return {
    id: row.id,
    scheduledAt: row.scheduled_at,
    status: row.status,
    ...state,
    statsEvents: state.statsEvents ?? [],
  };
}

export function saveTournament(tournament, now = Date.now()) {
  const state = { ...tournament };
  delete state.id;
  delete state.scheduledAt;
  delete state.status;
  statements.saveTournament.run(tournament.status, JSON.stringify(state), now, tournament.id);
}
