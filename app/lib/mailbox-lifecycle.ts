export const TRASH_RETENTION_DAYS = 30
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000

interface MailboxState {
  deletedAt?: Date | null
  expiresAt: Date
}

export function isMailboxActive(email: MailboxState | null | undefined, now = new Date()): boolean {
  return !!email && email.deletedAt == null && email.expiresAt.getTime() > now.getTime()
}

export function getTrashDates(email: MailboxState & { purgeAfter?: Date | null }) {
  const deletedAt = email.deletedAt ?? email.expiresAt
  const purgeAfter = email.deletedAt == null
    ? new Date(deletedAt.getTime() + TRASH_RETENTION_MS)
    : email.purgeAfter ?? null
  return { deletedAt, purgeAfter }
}

export async function createMailbox(
  db: D1Database,
  mailbox: { id: string; address: string; userId: string; expiresAt: number },
  now: number,
  maxEmails: number,
) {
  return db.prepare(`INSERT INTO email (id, address, userId, created_at, expires_at)
    SELECT ?, ?, ?, ?, ? WHERE ? = 0 OR
      (SELECT count(*) FROM email WHERE userId = ? AND deleted_at IS NULL AND expires_at > ?) < ?
    RETURNING id, address`)
    .bind(mailbox.id, mailbox.address, mailbox.userId, now, mailbox.expiresAt,
      maxEmails, mailbox.userId, now, maxEmails).first<{ id: string; address: string }>()
}

export async function saveIncomingMessage(
  db: D1Database,
  mailboxId: string,
  message: { id: string; from: string; subject: string; content: string; html: string },
  now: number,
) {
  return db.prepare(`INSERT INTO message
    (id, emailId, from_address, subject, content, html, type, received_at, sent_at)
    SELECT ?, id, ?, ?, ?, ?, 'received', ?, ? FROM email
    WHERE id = ? AND deleted_at IS NULL AND expires_at > ?
    RETURNING id, emailId, from_address AS fromAddress, subject, content, html,
      received_at AS receivedAt, sent_at AS sentAt`)
    .bind(message.id, message.from, message.subject, message.content, message.html, now, now, mailboxId, now)
    .first<{ id: string; emailId: string; fromAddress: string; subject: string; content: string; html: string; receivedAt: number; sentAt: number }>()
}

export async function trashMailbox(db: D1Database, id: string, userId: string, now: number) {
  return db.batch([
    db.prepare(`UPDATE email
      SET deleted_at = CASE WHEN expires_at <= ? THEN expires_at ELSE ? END,
          purge_after = CASE WHEN expires_at <= ? THEN expires_at ELSE ? END + ?
      WHERE id = ? AND userId = ? AND deleted_at IS NULL`)
      .bind(now, now, now, now, TRASH_RETENTION_MS, id, userId),
    db.prepare(`UPDATE email_share SET revoked_at = ?
      WHERE revoked_at IS NULL AND email_id IN
        (SELECT id FROM email WHERE id = ? AND userId = ? AND deleted_at IS NOT NULL)`)
      .bind(now, id, userId),
    db.prepare(`UPDATE message_share SET revoked_at = ?
      WHERE revoked_at IS NULL AND message_id IN
        (SELECT message.id FROM message JOIN email ON email.id = message.emailId
         WHERE email.id = ? AND email.userId = ? AND email.deleted_at IS NOT NULL)`)
      .bind(now, id, userId),
  ])
}

export async function restoreMailbox(
  db: D1Database, id: string, userId: string, now: number, expiresAt: number, maxEmails: number,
) {
  // Evaluate the same eligibility and quota inside every statement of the transaction.
  const eligible = `id = ? AND userId = ?
    AND (deleted_at IS NOT NULL OR expires_at <= ?)
    AND ((deleted_at IS NOT NULL AND (purge_after IS NULL OR purge_after > ?))
      OR (deleted_at IS NULL AND expires_at + ? > ?))
    AND (? = 0 OR (SELECT count(*) FROM email
      WHERE userId = ? AND deleted_at IS NULL AND expires_at > ?) < ?)`
  const bindings = [id, userId, now, now, TRASH_RETENTION_MS, now, maxEmails, userId, now, maxEmails]

  const results = await db.batch([
    db.prepare(`UPDATE email_share SET revoked_at = ? WHERE revoked_at IS NULL
      AND email_id IN (SELECT id FROM email WHERE ${eligible})`)
      .bind(now, ...bindings),
    db.prepare(`UPDATE message_share SET revoked_at = ? WHERE revoked_at IS NULL
      AND message_id IN (SELECT id FROM message WHERE emailId IN
        (SELECT id FROM email WHERE ${eligible}))`)
      .bind(now, ...bindings),
    db.prepare(`UPDATE email SET deleted_at = NULL, purge_after = NULL, expires_at = ?
      WHERE ${eligible} RETURNING id, address`)
      .bind(expiresAt, ...bindings),
  ])
  return results[2].results[0] as { id: string; address: string } | undefined
}

export async function purgeMailbox(db: D1Database, id: string, userId: string, now: number) {
  return db.prepare(`DELETE FROM email WHERE id = ? AND userId = ?
    AND (deleted_at IS NOT NULL OR expires_at <= ?) RETURNING id`)
    .bind(id, userId, now).first<{ id: string }>()
}

export async function cleanupMailboxes(db: D1Database, now: number, batchSize = 100) {
  return db.batch([
    db.prepare(`UPDATE email SET deleted_at = expires_at, purge_after = expires_at + ?
      WHERE id IN (SELECT id FROM email WHERE deleted_at IS NULL AND expires_at <= ?
        ORDER BY expires_at, id LIMIT ?)`)
      .bind(TRASH_RETENTION_MS, now, batchSize),
    db.prepare(`UPDATE email_share SET revoked_at = ? WHERE revoked_at IS NULL
      AND email_id IN (SELECT id FROM email WHERE deleted_at IS NOT NULL)`)
      .bind(now),
    db.prepare(`UPDATE message_share SET revoked_at = ? WHERE revoked_at IS NULL
      AND message_id IN (SELECT id FROM message WHERE emailId IN
        (SELECT id FROM email WHERE deleted_at IS NOT NULL))`)
      .bind(now),
    db.prepare(`DELETE FROM email WHERE id IN
      (SELECT id FROM email WHERE deleted_at IS NOT NULL
       AND purge_after IS NOT NULL AND purge_after <= ? ORDER BY purge_after, id LIMIT ?)`)
      .bind(now, batchSize),
  ])
}
