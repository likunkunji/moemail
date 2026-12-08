import { NextResponse } from "next/server"
import { and, desc, eq, gt, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm"
import { createDb } from "@/lib/db"
import { emails } from "@/lib/schema"
import { getUserId } from "@/lib/apiKey"
import { decodeCursor, encodeCursor } from "@/lib/cursor"
import { getTrashDates, TRASH_RETENTION_MS } from "@/lib/mailbox-lifecycle"

export const runtime = "edge"
const PAGE_SIZE = 20

export async function GET(request: Request) {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: "未授权" }, { status: 401 })

  try {
    const now = new Date()
    const db = createDb()
    const deletedTime = sql<number>`coalesce(${emails.deletedAt}, ${emails.expiresAt})`
    const deadline = sql<number>`CASE WHEN ${emails.deletedAt} IS NULL
      THEN ${emails.expiresAt} + ${TRASH_RETENTION_MS} ELSE ${emails.purgeAfter} END`
    const base = and(
      eq(emails.userId, userId),
      or(isNotNull(emails.deletedAt), lte(emails.expiresAt, now)),
      or(isNull(deadline), gt(deadline, now.getTime())),
    )
    const conditions = [base]
    const cursor = new URL(request.url).searchParams.get("cursor")
    if (cursor) {
      const { timestamp, id } = decodeCursor(cursor)
      conditions.push(or(lt(deletedTime, timestamp), and(eq(deletedTime, timestamp), lt(emails.id, id))))
    }
    const [count] = await db.select({ count: sql<number>`count(*)` }).from(emails).where(base)
    const rows = await db.query.emails.findMany({
      where: and(...conditions),
      orderBy: [desc(deletedTime), desc(emails.id)],
      limit: PAGE_SIZE + 1,
    })
    const page = rows.slice(0, PAGE_SIZE).map(email => ({ ...email, ...getTrashDates(email) }))
    const last = page[page.length - 1]
    return NextResponse.json({
      emails: page,
      total: Number(count.count),
      nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.deletedAt.getTime(), last.id) : null,
    }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("Failed to list trashed mailboxes:", error)
    return NextResponse.json({ error: "获取回收站失败" }, { status: 500 })
  }
}
