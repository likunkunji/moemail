import { createDb } from "@/lib/db"
import { emailShares } from "@/lib/schema"
import { eq, and, isNull } from "drizzle-orm"
import { isMailboxActive } from "@/lib/mailbox-lifecycle"
import { NextResponse } from "next/server"

export const runtime = "edge"

// 通过分享token获取邮箱信息
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const db = createDb()

  try {
    // 查找分享记录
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
      return NextResponse.json(
        { error: "Email has expired or is unavailable" },
        { status: 410, headers: { "Cache-Control": "no-store" } }
      )
    }

    return NextResponse.json({
      email: {
        id: share.email.id,
        address: share.email.address,
        createdAt: share.email.createdAt,
        expiresAt: share.email.expiresAt
      }
    }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Failed to fetch shared email:", error)
    return NextResponse.json(
      { error: "Failed to fetch shared email" },
      { status: 500 }
    )
  }
}

