import { NextResponse } from "next/server"
import { nanoid } from "nanoid"
import { createDb } from "@/lib/db"
import { emails } from "@/lib/schema"
import { eq, sql } from "drizzle-orm"
import { EXPIRY_OPTIONS } from "@/types/email"
import { getRequestContext } from "@cloudflare/next-on-pages"
import { getUserId } from "@/lib/apiKey"
import { createMailbox } from "@/lib/mailbox-lifecycle"
import { getMailboxLimit } from "@/lib/mailbox-limit"

export const runtime = "edge"

export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: "未授权" }, { status: 401 })

  try {
    const { name, expiryTime, domain } = await request.json() as {
      name: string
      expiryTime: number
      domain: string
    }

    if (!EXPIRY_OPTIONS.some(option => option.value === expiryTime)) {
      return NextResponse.json({ error: "无效的过期时间" }, { status: 400 })
    }

    const env = getRequestContext().env
    const domainString = await env.SITE_CONFIG.get("EMAIL_DOMAINS")
    const domains = domainString ? domainString.split(",") : ["moemail.app"]
    if (!domains.includes(domain)) {
      return NextResponse.json({ error: "无效的域名" }, { status: 400 })
    }

    const address = `${name || nanoid(8)}@${domain}`
    const db = createDb()
    const existingEmail = await db.query.emails.findFirst({
      where: eq(sql`LOWER(${emails.address})`, address.toLowerCase()),
    })
    if (existingEmail) {
      return NextResponse.json({ error: "该邮箱地址已被使用" }, { status: 409 })
    }

    const now = Date.now()
    const expiresAt = expiryTime === 0
      ? new Date("9999-01-01T00:00:00.000Z").getTime()
      : now + expiryTime
    const result = await createMailbox(getRequestContext().env.DB, {
      id: crypto.randomUUID(), address, userId, expiresAt,
    }, now, await getMailboxLimit(userId))

    if (!result) {
      return NextResponse.json({ error: "已达到最大邮箱数量限制" }, { status: 403 })
    }
    return NextResponse.json({ id: result.id, email: result.address })
  } catch (error) {
    console.error("Failed to generate email:", error)
    return NextResponse.json({ error: "创建邮箱失败" }, { status: 500 })
  }
}
