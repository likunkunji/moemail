"use client"

import { useMemo } from "react"
import { Copy } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { useCopy } from "@/hooks/use-copy"
import { extractVerificationCode } from "@/lib/verification-code"

interface VerificationCodeButtonProps {
  subject: string
  content?: string
  html?: string
  compact?: boolean
}

export function VerificationCodeButton({ subject, content, html, compact = false }: VerificationCodeButtonProps) {
  const t = useTranslations("emails.verificationCode")
  const tList = useTranslations("emails.list")
  const code = useMemo(() => extractVerificationCode({ subject, content, html }), [subject, content, html])
  const { copyToClipboard } = useCopy({
    successTitle: tList("success"),
    errorTitle: tList("error"),
    successMessage: t("copied"),
    errorMessage: t("copyFailed"),
  })

  if (!code) return null

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={compact
        ? "h-7 max-w-full shrink-0 gap-1 px-2 text-xs text-primary"
        : "h-auto min-h-8 max-w-full flex-wrap gap-2 py-1.5 text-primary"}
      aria-label={t("copyLabel", { code })}
      onClick={() => void copyToClipboard(code)}
    >
      <Copy className={compact ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} aria-hidden="true" />
      {!compact && <span>{t("copy")}</span>}
      <code className="font-mono font-semibold tracking-wider">{code}</code>
    </Button>
  )
}
