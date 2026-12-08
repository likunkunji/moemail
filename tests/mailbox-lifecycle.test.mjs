import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import {
  cleanupMailboxes,
  createMailbox,
  isMailboxActive,
  purgeMailbox,
  restoreMailbox,
  saveIncomingMessage,
  TRASH_RETENTION_MS,
  trashMailbox,
} from "../app/lib/mailbox-lifecycle.ts"

function createD1Mock() {
  const sqlite = new DatabaseSync(":memory:")
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE email (
      id TEXT PRIMARY KEY, address TEXT NOT NULL UNIQUE, userId TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      deleted_at INTEGER, purge_after INTEGER
    );
    CREATE TABLE message (
      id TEXT PRIMARY KEY, emailId TEXT NOT NULL REFERENCES email(id) ON DELETE CASCADE,
      from_address TEXT, subject TEXT NOT NULL, content TEXT NOT NULL, html TEXT,
      type TEXT, received_at INTEGER NOT NULL, sent_at INTEGER NOT NULL
    );
    CREATE TABLE email_share (
      id TEXT PRIMARY KEY, email_id TEXT NOT NULL REFERENCES email(id) ON DELETE CASCADE,
      revoked_at INTEGER
    );
    CREATE TABLE message_share (
      id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
      revoked_at INTEGER
    );
  `)

  const connection = {
    prepare(query) {
      let values = []
      return {
        bind(...params) { values = params; return this },
        first() { return sqlite.prepare(query).get(...values) ?? null },
        run() {
          const statement = sqlite.prepare(query)
          const results = /\bRETURNING\b/i.test(query)
            ? statement.all(...values)
            : (statement.run(...values), [])
          return { success: true, results, meta: { changes: results.length } }
        },
      }
    },
    async batch(statements) {
      sqlite.exec("BEGIN")
      try {
        const results = statements.map(statement => statement.run())
        sqlite.exec("COMMIT")
        return results
      } catch (error) {
        sqlite.exec("ROLLBACK")
        throw error
      }
    },
  }

  return { sqlite, connection }
}

function insertMessage(sqlite, emailId, id = `message-${emailId}`) {
  sqlite.prepare(`INSERT INTO message
    (id, emailId, subject, content, received_at, sent_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, emailId, "Verification code", "Your code is 123456", Date.now(), Date.now())
}

test("mailbox deletion retains messages, revokes shares, then restores history without restoring links", async () => {
  const { sqlite, connection } = createD1Mock()
  const now = Date.now()
  const mailbox = await createMailbox(connection, {
    id: "mailbox-1", address: "one@example.test", userId: "user-1", expiresAt: now + 86_400_000,
  }, now, 2)
  assert.equal(mailbox.id, "mailbox-1")
  insertMessage(sqlite, mailbox.id)
  sqlite.prepare("INSERT INTO email_share VALUES ('email-share', ?, NULL)").run(mailbox.id)
  sqlite.prepare("INSERT INTO message_share VALUES ('message-share', 'message-mailbox-1', NULL)").run()

  await trashMailbox(connection, mailbox.id, "user-1", now + 1000)
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM message WHERE emailId = ?").get(mailbox.id).count, 1)
  assert.ok(sqlite.prepare("SELECT deleted_at FROM email WHERE id = ?").get(mailbox.id).deleted_at)
  assert.ok(sqlite.prepare("SELECT revoked_at FROM email_share WHERE id = 'email-share'").get().revoked_at)
  assert.ok(sqlite.prepare("SELECT revoked_at FROM message_share WHERE id = 'message-share'").get().revoked_at)
  assert.equal(isMailboxActive({ deletedAt: new Date(now + 1000), expiresAt: new Date(now + 86_400_000) }), false)
  assert.equal(await saveIncomingMessage(connection, mailbox.id, {
    id: "late", from: "sender@example.test", subject: "Late", content: "ignored", html: "",
  }, now + 2000), null)

  const restored = await restoreMailbox(connection, mailbox.id, "user-1", now + 3000, now + 86_400_000, 2)
  assert.equal(restored.id, mailbox.id)
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM message WHERE emailId = ?").get(mailbox.id).count, 1)
  assert.equal(sqlite.prepare("SELECT revoked_at FROM email_share WHERE id = 'email-share'").get().revoked_at, now + 1000)
  assert.equal(await saveIncomingMessage(connection, mailbox.id, {
    id: "back", from: "sender@example.test", subject: "Back", content: "accepted", html: "",
  }, now + 4000).then(row => row.id), "back")
  sqlite.close()
})

test("mailbox quota excludes deleted and expired mailboxes and is enforced on insertion", async () => {
  const { sqlite, connection } = createD1Mock()
  const now = Date.now()
  sqlite.prepare("INSERT INTO email (id,address,userId,created_at,expires_at,deleted_at) VALUES ('trash','trash@test','u',?,?,?)")
    .run(now, now + 86_400_000, now)
  sqlite.prepare("INSERT INTO email (id,address,userId,created_at,expires_at) VALUES ('expired','expired@test','u',?,?)")
    .run(now, now - 1000)
  const first = await createMailbox(connection, { id: "active", address: "active@test", userId: "u", expiresAt: now + 86_400_000 }, now, 1)
  const blocked = await createMailbox(connection, { id: "overflow", address: "overflow@test", userId: "u", expiresAt: now + 86_400_000 }, now, 1)
  assert.equal(first.id, "active")
  assert.equal(blocked, null)
  sqlite.close()
})

test("expired mailboxes enter the 30-day trash window and purge cascades related records", async () => {
  const { sqlite, connection } = createD1Mock()
  const now = Date.now()
  const expiredAt = now - 1000
  sqlite.prepare("INSERT INTO email (id,address,userId,created_at,expires_at) VALUES ('expired','expired@test','u',?,?)")
    .run(expiredAt - 10_000, expiredAt)
  insertMessage(sqlite, "expired")
  sqlite.prepare("INSERT INTO email_share VALUES ('expired-share','expired',NULL)").run()
  sqlite.prepare("INSERT INTO message_share VALUES ('expired-message-share','message-expired',NULL)").run()

  await cleanupMailboxes(connection, now, 100)
  const trashed = sqlite.prepare("SELECT deleted_at,purge_after FROM email WHERE id='expired'").get()
  assert.equal(trashed.deleted_at, expiredAt)
  assert.equal(trashed.purge_after, expiredAt + TRASH_RETENTION_MS)
  assert.ok(sqlite.prepare("SELECT revoked_at FROM email_share WHERE id='expired-share'").get().revoked_at)
  const restored = await restoreMailbox(connection, "expired", "u", now, now + 60_000, 5)
  assert.equal(restored.id, "expired")
  await trashMailbox(connection, "expired", "u", now + 1000)
  const hardDeleteTime = now + 1000 + TRASH_RETENTION_MS
  await cleanupMailboxes(connection, hardDeleteTime, 100)
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM email WHERE id='expired'").get().count, 0)
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM message WHERE emailId='expired'").get().count, 0)
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM email_share WHERE id='expired-share'").get().count, 0)
  sqlite.close()
})

test("owner can permanently purge a mailbox in trash", async () => {
  const { sqlite, connection } = createD1Mock()
  const now = Date.now()
  sqlite.prepare("INSERT INTO email (id,address,userId,created_at,expires_at,deleted_at,purge_after) VALUES ('trash','trash@test','u',?,?,?,?)")
    .run(now, now + 86_400_000, now, now + TRASH_RETENTION_MS)
  insertMessage(sqlite, "trash")
  assert.equal((await purgeMailbox(connection, "trash", "u", now)).id, "trash")
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM message WHERE emailId='trash'").get().count, 0)
  sqlite.close()
})

test("restore enforces ownership, quota and retention; purge refuses active mailboxes", async () => {
  const { sqlite, connection } = createD1Mock()
  const now = Date.now()
  const insert = sqlite.prepare("INSERT INTO email VALUES (?, ?, ?, ?, ?, ?, ?)")
  insert.run("trash", "trash@test", "owner", now, now + 60_000, now, now + 1_000)
  insert.run("active", "active@test", "owner", now, now + 60_000, null, null)
  assert.equal(await purgeMailbox(connection, "active", "owner", now), null)
  assert.equal(await purgeMailbox(connection, "trash", "other", now), null)
  assert.equal(await restoreMailbox(connection, "trash", "other", now, now + 60_000, 0), undefined)
  assert.equal(await restoreMailbox(connection, "trash", "owner", now, now + 60_000, 1), undefined)
  assert.equal(await restoreMailbox(connection, "trash", "owner", now + 1000, now + 60_000, 0), undefined)
  assert.equal((await restoreMailbox(connection, "trash", "owner", now, now + 60_000, 2)).id, "trash")
  sqlite.close()
})

test("migration preserves legacy mail and grants already-expired mailboxes a recovery window", () => {
  const sqlite = new DatabaseSync(":memory:")
  sqlite.exec(`
    CREATE TABLE email (id TEXT PRIMARY KEY, userId TEXT, expires_at INTEGER NOT NULL);
    CREATE TABLE message (id TEXT PRIMARY KEY, emailId TEXT NOT NULL, content TEXT NOT NULL);
    CREATE TABLE email_share (id TEXT PRIMARY KEY, email_id TEXT NOT NULL);
    CREATE TABLE message_share (id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    INSERT INTO email VALUES ('expired','owner',1), ('active','owner',253370764800000);
    INSERT INTO message VALUES ('m','expired','original content');
    INSERT INTO email_share VALUES ('e','expired');
    INSERT INTO message_share VALUES ('s','m');
  `)
  sqlite.exec(readFileSync(new URL("../drizzle/0019_mailbox_trash.sql", import.meta.url), "utf8"))
  const expired = sqlite.prepare("SELECT deleted_at, purge_after FROM email WHERE id = 'expired'").get()
  assert.ok(expired.deleted_at > 1)
  assert.equal(expired.purge_after - expired.deleted_at, TRASH_RETENTION_MS)
  assert.equal(sqlite.prepare("SELECT deleted_at FROM email WHERE id = 'active'").get().deleted_at, null)
  assert.equal(sqlite.prepare("SELECT content FROM message WHERE id = 'm'").get().content, "original content")
  assert.ok(sqlite.prepare("SELECT revoked_at FROM email_share WHERE id = 'e'").get().revoked_at)
  assert.ok(sqlite.prepare("SELECT revoked_at FROM message_share WHERE id = 's'").get().revoked_at)
  sqlite.close()
})
