import { cleanupMailboxes } from '../app/lib/mailbox-lifecycle'

interface Env {
  DB: D1Database
}

const CLEANUP_CONFIG = {
  BATCH_SIZE: 100,
} as const

const worker = {
  async scheduled(_: ScheduledEvent, env: Env) {
    try {
      const results = await cleanupMailboxes(env.DB, Date.now(), CLEANUP_CONFIG.BATCH_SIZE)
      console.log(`Moved ${results[0].meta.changes} expired mailboxes to trash; purged ${results[3].meta.changes} mailboxes past retention`)
    } catch (error) {
      console.error('Failed to clean up mailboxes:', error)
      throw error
    }
  }
}

export default worker
