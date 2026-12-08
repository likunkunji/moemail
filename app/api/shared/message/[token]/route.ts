import { createDb } from "@/lib/db"
import { messageShares, messages, emails } from "@/lib/schema"
import { eq, and, isNull } from "drizzle-orm"
import { isMailboxActive } from "@/lib/mailbox-lifecycle"
import { NextResponse } from "next/server"

export const runtime = "edge"

// 通过分享token获取消息详情
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const db = createDb()

  try {
    // 验证分享token
    const share = await db.query.messageShares.findFirst({
      where: and(eq(messageShares.token, token), isNull(messageShares.revokedAt))
    })

    if (!share) {
      return NextResponse.json(
        { error: "Share link not found or disabled" },
        { status: 404 }
      )
    }

    // 检查分享是否过期
    if (share.expiresAt && share.expiresAt < new Date()) {
      return NextResponse.json(
        { error: "Share link has expired" },
        { status: 410 }
      )
    }

    // 获取消息详情
    const message = await db.query.messages.findFirst({
      where: eq(messages.id, share.messageId)
    })

    if (!message) {
      return NextResponse.json(
        { error: "Message not found" },
        { status: 404 }
      )
    }

    const email = await db.query.emails.findFirst({ where: eq(emails.id, message.emailId) })
    if (!isMailboxActive(email)) {
      return NextResponse.json({ error: "Email has expired or is unavailable" }, { status: 410, headers: { "Cache-Control": "no-store" } })
    }

    return NextResponse.json({
      message: {
        id: message.id,
        from_address: message.fromAddress,
        to_address: message.toAddress,
        subject: message.subject,
        content: message.content,
        html: message.html,
        received_at: message.receivedAt,
        sent_at: message.sentAt
      }
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Failed to fetch shared message:", error)
    return NextResponse.json(
      { error: "Failed to fetch message" },
      { status: 500 }
    )
  }
}

