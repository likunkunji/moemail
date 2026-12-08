import { Env } from '../types'
import { drizzle } from 'drizzle-orm/d1'
import { emails, webhooks } from '../app/lib/schema'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import PostalMime from 'postal-mime'
import { WEBHOOK_CONFIG } from '../app/config/webhook'
import { EmailMessage } from '../app/lib/webhook'
import { saveIncomingMessage } from '../app/lib/mailbox-lifecycle'

const handleEmail = async (message: ForwardableEmailMessage, env: Env) => {
  const db = drizzle(env.DB, { schema: { emails, webhooks } })
  const parsedMessage = await PostalMime.parse(message.raw)

  try {
    const targetEmail = await db.query.emails.findFirst({
      where: and(
        eq(sql`LOWER(${emails.address})`, message.to.toLowerCase()),
        isNull(emails.deletedAt),
        gt(emails.expiresAt, new Date()),
      ),
    })

    if (!targetEmail) {
      console.error(`Email not found or inactive: ${message.to}`)
      return
    }

    const now = Date.now()
    const savedMessage = await saveIncomingMessage(env.DB, targetEmail.id, {
      id: crypto.randomUUID(),
      from: message.from,
      subject: parsedMessage.subject || '(无主题)',
      content: parsedMessage.text || '',
      html: parsedMessage.html || '',
    }, now)

    if (!savedMessage) {
      console.error(`Email became inactive before message was stored: ${message.to}`)
      return
    }

    const webhook = await db.query.webhooks.findFirst({
      where: eq(webhooks.userId, targetEmail.userId!),
    })

    if (webhook?.enabled) {
      try {
        await fetch(webhook.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Webhook-Event': WEBHOOK_CONFIG.EVENTS.NEW_MESSAGE,
          },
          body: JSON.stringify({
            emailId: targetEmail.id,
            messageId: savedMessage.id,
            fromAddress: savedMessage.fromAddress,
            subject: savedMessage.subject,
            content: savedMessage.content,
            html: savedMessage.html,
            receivedAt: new Date(savedMessage.receivedAt).toISOString(),
            toAddress: targetEmail.address,
          } as EmailMessage),
        })
      } catch (error) {
        console.error('Failed to send webhook:', error)
      }
    }

    console.log(`Email processed: ${parsedMessage.subject}`)
  } catch (error) {
    console.error('Failed to process email:', error)
  }
}

const worker = {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    await handleEmail(message, env)
  },
}

export default worker
