import { createDb } from "@/lib/db"
import { emailShares, emails } from "@/lib/schema"
import { eq, and, isNull, gt } from "drizzle-orm"
import { isMailboxActive } from "@/lib/mailbox-lifecycle"
import { NextResponse } from "next/server"
import { getUserId } from "@/lib/apiKey"


export const runtime = "edge"

// 删除分享链接
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; shareId: string }> }
) {
  const userId = await getUserId()
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { id: emailId, shareId } = await params
  const db = createDb()

  try {
    // 验证邮箱所有权
    const email = await db.query.emails.findFirst({
      where: and(eq(emails.id, emailId), eq(emails.userId, userId), isNull(emails.deletedAt), gt(emails.expiresAt, new Date()))
    })

    if (!email || !isMailboxActive(email)) {
      return NextResponse.json({ error: "Email not found" }, { status: 404 })
    }

    // Revoke the share while retaining its audit record.
    const [share] = await db.update(emailShares).set({ revokedAt: new Date() }).where(
      and(eq(emailShares.id, shareId), eq(emailShares.emailId, emailId), isNull(emailShares.revokedAt))
    ).returning({ id: emailShares.id })
    if (!share) return NextResponse.json({ error: "Share not found" }, { status: 404, headers: { "Cache-Control": "no-store" } })

    return NextResponse.json({ success: true }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("Failed to delete email share:", error)
    return NextResponse.json(
      { error: "Failed to delete share" },
      { status: 500 }
    )
  }
}

