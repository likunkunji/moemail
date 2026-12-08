import { createDb } from "@/lib/db"
import { emailShares, messages } from "@/lib/schema"
import { eq, and, isNull } from "drizzle-orm"
import { isMailboxActive } from "@/lib/mailbox-lifecycle"
import { NextResponse } from "next/server"

export const runtime = "edge"

// 通过分享token获取消息详情
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string; messageId: string }> }
) {
  const { token, messageId } = await params
  const db = createDb()

  try {
    // 验证分享token
    const share = await db.query.emailShares.findFirst({
      where: and(eq(emailShares.token, token), isNull(emailShares.revokedAt)),
      with: {
        email: true
      }
    })

    if (!share) {
      return NextResponse.json(
        { error: "Share link not found or expired" },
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

    if (!isMailboxActive(share.email)) {
      return NextResponse.json({ error: "Email has expired or is unavailable" }, { status: 410, headers: { "Cache-Control": "no-store" } })
    }

    // 获取消息详情
    const message = await db.query.messages.findFirst({
      where: and(
        eq(messages.id, messageId),
        eq(messages.emailId, share.email.id)
      )
    })

    if (!message) {
      return NextResponse.json(
        { error: "Message not found" },
        { status: 404 }
      )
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

