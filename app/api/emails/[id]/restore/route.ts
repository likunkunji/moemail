import { getRequestContext } from "@cloudflare/next-on-pages"
import { NextResponse } from "next/server"
import { and, eq, gt, isNull, sql } from "drizzle-orm"
import { createDb } from "@/lib/db"
import { emails } from "@/lib/schema"
import { getUserId } from "@/lib/apiKey"
import { getMailboxLimit } from "@/lib/mailbox-limit"
import { getTrashDates, isMailboxActive, restoreMailbox } from "@/lib/mailbox-lifecycle"
import { EXPIRY_OPTIONS } from "@/types/email"

export const runtime = "edge"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: "未授权" }, { status: 401 })

  let body: { expiryTime?: number }
  try {
    const text = await request.text()
    body = text ? JSON.parse(text) : {}
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid body")
  } catch {
    return NextResponse.json({ error: "无效的请求内容" }, { status: 400 })
  }
  if (body.expiryTime !== undefined && !EXPIRY_OPTIONS.some(option => option.value === body.expiryTime)) {
    return NextResponse.json({ error: "无效的有效期" }, { status: 400 })
  }

  try {
    const { id } = await params
    const db = createDb()
    const email = await db.query.emails.findFirst({ where: and(eq(emails.id, id), eq(emails.userId, userId)) })
    if (!email) return NextResponse.json({ error: "邮箱不存在" }, { status: 404 })
    const now = Date.now()
    if (isMailboxActive(email, new Date(now))) {
      return NextResponse.json({ error: "邮箱不在回收站中" }, { status: 409 })
    }
    const { purgeAfter } = getTrashDates(email)
    if (purgeAfter && purgeAfter.getTime() <= now) {
      return NextResponse.json({ error: "邮箱保留期已结束，无法恢复" }, { status: 410 })
    }
    if (email.expiresAt.getTime() <= now && body.expiryTime === undefined) {
      return NextResponse.json({ error: "邮箱已过期，请选择新的有效期" }, { status: 400 })
    }
    const expiresAt = body.expiryTime === undefined ? email.expiresAt.getTime()
      : body.expiryTime === 0 ? new Date("9999-01-01T00:00:00.000Z").getTime() : now + body.expiryTime
    const limit = await getMailboxLimit(userId)
    const restored = await restoreMailbox(getRequestContext().env.DB, id, userId, now, expiresAt, limit)
    if (!restored) {
      if (limit > 0) {
        const [active] = await db.select({ count: sql<number>`count(*)` }).from(emails)
          .where(and(eq(emails.userId, userId), isNull(emails.deletedAt), gt(emails.expiresAt, new Date())))
        if (active.count >= limit) {
          return NextResponse.json({ error: "有效邮箱数量已达上限" }, { status: 403 })
        }
      }
      return NextResponse.json({ error: "邮箱状态已改变，请刷新后重试" }, { status: 409 })
    }
    return NextResponse.json({ success: true, email: restored }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Failed to restore mailbox:", error)
    return NextResponse.json({ error: "恢复邮箱失败" }, { status: 500 })
  }
}
