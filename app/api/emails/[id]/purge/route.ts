import { getRequestContext } from "@cloudflare/next-on-pages"
import { NextResponse } from "next/server"
import { getUserId } from "@/lib/apiKey"
import { purgeMailbox } from "@/lib/mailbox-lifecycle"

export const runtime = "edge"

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: "未授权" }, { status: 401 })
  try {
    const { id } = await params
    const result = await purgeMailbox(getRequestContext().env.DB, id, userId, Date.now())
    if (!result) {
      return NextResponse.json({ error: "邮箱不存在或不在回收站中" }, { status: 404 })
    }
    return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Failed to purge mailbox:", error)
    return NextResponse.json({ error: "彻底删除邮箱失败" }, { status: 500 })
  }
}
