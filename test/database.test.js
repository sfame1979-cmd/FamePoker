import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import test from "node:test";

test("migrates existing users to unique ten-digit account numbers", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "fame-poker-db-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, "legacy.sqlite");
  const legacyDb = new Database(databasePath);
  legacyDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      chips INTEGER NOT NULL DEFAULT 0 CHECK (chips >= 0),
      created_at INTEGER NOT NULL
    )
  `);
  const insertLegacyUser = legacyDb.prepare(
    "INSERT INTO users (email, username, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  insertLegacyUser.run("one@example.invalid", "One", "salt", "hash", Date.now());
  insertLegacyUser.run("two@example.invalid", "Two", "salt", "hash", Date.now());
  legacyDb.close();

  const dbModuleUrl = new URL("../server/db.js", import.meta.url).href;
  const script = `
    import assert from "node:assert/strict";
    import { db, generateAccountNumber, statements } from ${JSON.stringify(dbModuleUrl)};
    const numbers = db.prepare("SELECT account_number FROM users ORDER BY id").all().map(row => row.account_number);
    assert.equal(numbers.length, 2);
    assert.ok(numbers.every(number => typeof number === "string" && number.length === 10 && Number.isInteger(Number(number))));
    assert.equal(new Set(numbers).size, numbers.length);
    const nextNumber = generateAccountNumber();
    assert.ok(!numbers.includes(nextNumber));
    statements.insertUser.run("three@example.invalid", "Three", nextNumber, "salt", "hash", Date.now());
    db.close();
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, DATABASE_PATH: databasePath },
    stdio: "pipe",
  });
});
