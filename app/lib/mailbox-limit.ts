import { getRequestContext } from "@cloudflare/next-on-pages"
import { getUserRole } from "@/lib/auth"
import { ROLES } from "@/lib/permissions"
import { EMAIL_CONFIG } from "@/config"

export async function getMailboxLimit(userId: string): Promise<number> {
  if (await getUserRole(userId) === ROLES.EMPEROR) return 0
  const configured = Number(await getRequestContext().env.SITE_CONFIG.get("MAX_EMAILS"))
  return Number.isSafeInteger(configured) && configured > 0 ? configured : EMAIL_CONFIG.MAX_ACTIVE_EMAILS
}
