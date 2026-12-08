"use client"

import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/components/ui/use-toast"
import { EXPIRY_OPTIONS } from "@/types/email"

interface TrashEmail {
  id: string
  address: string
  createdAt: string | number
  expiresAt: string | number
  deletedAt: string | number
  purgeAfter: string | number | null
}

interface TrashResponse {
  emails: TrashEmail[]
  total: number
  nextCursor: string | null
}

export function TrashDialog({ onRestored }: { onRestored: () => void }) {
  const t = useTranslations("emails.trash")
  const tList = useTranslations("emails.list")
  const tCommon = useTranslations("common.actions")
  const locale = useLocale()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [emails, setEmails] = useState<TrashEmail[]>([])
  const [total, setTotal] = useState(0)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<{ id: string; action: "restore" | "purge" } | null>(null)
  const [emailToPurge, setEmailToPurge] = useState<TrashEmail | null>(null)
  const [expiryTimes, setExpiryTimes] = useState<Record<string, string>>({})
  const [now, setNow] = useState(Date.now())
  const mutationBusy = useRef(false)
  const listBusy = useRef(false)
  const requestId = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const retryCursor = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [open])

  useEffect(() => () => controller.current?.abort(), [])

  const loadTrash = async (cursor?: string) => {
    if (listBusy.current || mutationBusy.current) return
    listBusy.current = true
    const currentRequest = ++requestId.current
    const abortController = new AbortController()
    controller.current = abortController
    setLoading(true)
    setError(null)
    try {
      const url = new URL("/api/emails/trash", window.location.origin)
      if (cursor) url.searchParams.set("cursor", cursor)
      const response = await fetch(url, { signal: abortController.signal, cache: "no-store" })
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(data?.error || t("loadFailed"))
      }
      const data = await response.json() as TrashResponse
      if (currentRequest !== requestId.current) return
      setEmails(previous => cursor
        ? [...previous, ...data.emails.filter(email => !previous.some(item => item.id === email.id))]
        : data.emails)
      setTotal(data.total)
      setNextCursor(data.nextCursor)
      setNow(Date.now())
    } catch (cause) {
      if (currentRequest !== requestId.current || abortController.signal.aborted) return
      retryCursor.current = cursor
      setError(cause instanceof Error ? cause.message : t("loadFailed"))
    } finally {
      if (currentRequest === requestId.current) {
        listBusy.current = false
        setLoading(false)
      }
    }
  }

  const changeOpen = (value: boolean) => {
    if (mutationBusy.current) return
    setOpen(value)
    if (value) {
      setEmails([])
      setTotal(0)
      setNextCursor(null)
      setExpiryTimes({})
      setEmailToPurge(null)
      void loadTrash()
    } else {
      controller.current?.abort()
      requestId.current += 1
      listBusy.current = false
      setLoading(false)
      setError(null)
      setEmailToPurge(null)
    }
  }

  const mutate = async (email: TrashEmail, action: "restore" | "purge") => {
    if (mutationBusy.current || listBusy.current) return
    const expired = new Date(email.expiresAt).getTime() <= Date.now()
    const expiryTime = expiryTimes[email.id]
    if (action === "restore" && expired && !expiryTime) {
      setNow(Date.now())
      toast({ title: tList("error"), description: t("expiryRequired"), variant: "destructive" })
      return
    }
    mutationBusy.current = true
    setBusy({ id: email.id, action })
    try {
      const response = await fetch(`/api/emails/${encodeURIComponent(email.id)}/${action}`, action === "restore" ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(expired ? { expiryTime: Number(expiryTime) } : {}),
      } : { method: "DELETE" })
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null
        const message = data?.error || t(action === "restore" ? "restoreFailed" : "purgeFailed")
        if (action === "restore" && response.status === 410) throw new Error(`${message} ${t("restoreGone")}`)
        throw new Error(action === "restore" && response.status === 403 ? `${message} ${t("quotaHint")}` : message)
      }
      setEmails(previous => previous.filter(item => item.id !== email.id))
      setTotal(previous => Math.max(0, previous - 1))
      setEmailToPurge(null)
      toast({ title: tList("success"), description: t(action === "restore" ? "restoreSuccess" : "purgeSuccess") })
      if (action === "restore") onRestored()
      else window.dispatchEvent(new CustomEvent("emails-changed", { detail: { removedId: email.id } }))
    } catch (cause) {
      toast({
        title: tList("error"),
        description: cause instanceof Error ? cause.message : t(action === "restore" ? "restoreFailed" : "purgeFailed"),
        variant: "destructive",
      })
    } finally {
      mutationBusy.current = false
      setBusy(null)
    }
  }

  const disabled = loading || busy !== null
  const expiryLabels = [t("oneHour"), t("oneDay"), t("threeDays"), t("permanent")]

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="shrink-0 gap-1.5">
          <Trash2 className="h-4 w-4 shrink-0" />
          {t("title")}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl min-w-0 flex-col overflow-hidden p-4 sm:p-6">
        <DialogHeader className="min-w-0 shrink-0 pr-6">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("shareNotice")}</p>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <p className="text-sm" aria-live="polite">{t("count", { count: total })}</p>
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => void loadTrash()}>{t("refresh")}</Button>
        </div>
        <div className="min-h-0 min-w-0 space-y-3 overflow-y-auto overscroll-contain" aria-busy={loading}>
          {emails.map(email => {
            const expiresAt = new Date(email.expiresAt)
            const expired = expiresAt.getTime() <= now
            const purgeAfter = email.purgeAfter === null ? null : new Date(email.purgeAfter)
            const remainingDays = purgeAfter ? Math.max(0, Math.ceil((purgeAfter.getTime() - now) / 86_400_000)) : 0
            return (
              <div key={email.id} className="min-w-0 space-y-3 rounded-md border p-3">
                <div className="min-w-0 space-y-1">
                  <p className="break-all text-sm font-medium">{email.address}</p>
                  <p className="break-words text-xs text-muted-foreground">
                    {expiresAt.getFullYear() === 9999 ? t("permanent") : expired ? t("expired") : t("expiresAt", { date: expiresAt.toLocaleString(locale) })}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">
                    {t("deletedAt", { date: new Date(email.deletedAt).toLocaleString(locale) })}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">
                    {purgeAfter
                      ? `${t("retentionDays", { days: remainingDays })} · ${t("purgeAfter", { date: purgeAfter.toLocaleString(locale) })}`
                      : `${t("purgeAfter", { date: t("permanent") })}`}
                  </p>
                </div>
                {expired && (
                  <div className="min-w-0 space-y-1">
                    <label id={`trash-expiry-${email.id}`} className="text-xs text-muted-foreground">{t("expiryRequired")}</label>
                    <Select value={expiryTimes[email.id] || ""} onValueChange={value => setExpiryTimes(previous => ({ ...previous, [email.id]: value }))} disabled={disabled}>
                      <SelectTrigger aria-labelledby={`trash-expiry-${email.id}`} className="w-full min-w-0 sm:w-48">
                        <SelectValue placeholder={t("selectExpiry")} />
                      </SelectTrigger>
                      <SelectContent>
                        {EXPIRY_OPTIONS.map((option, index) => <SelectItem key={option.value} value={String(option.value)}>{expiryLabels[index]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={disabled || (expired && !expiryTimes[email.id])} onClick={() => void mutate(email, "restore")}>
                    {busy?.id === email.id && busy.action === "restore" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1.5 h-4 w-4" />}
                    {t("restore")}
                  </Button>
                  <Button size="sm" variant="destructive" disabled={disabled} onClick={() => setEmailToPurge(email)}>
                    <Trash2 className="mr-1.5 h-4 w-4" />{t("purge")}
                  </Button>
                </div>
              </div>
            )
          })}
          {loading && <p role="status" className="py-4 text-center text-sm text-muted-foreground">{t("loading")}</p>}
          {error && (
            <div role="alert" className="space-y-2 py-2 text-center">
              <p className="break-words text-sm text-destructive">{error}</p>
              <Button variant="outline" size="sm" disabled={disabled} onClick={() => void loadTrash(retryCursor.current)}>{t("retry")}</Button>
            </div>
          )}
          {!loading && !error && emails.length === 0 && !nextCursor && <p className="py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>}
          {nextCursor && !error && <Button variant="outline" className="w-full" disabled={disabled} onClick={() => void loadTrash(nextCursor)}>{t("loadMore")}</Button>}
        </div>
        <AlertDialog open={emailToPurge !== null} onOpenChange={value => { if (!value && !mutationBusy.current) setEmailToPurge(null) }}>
          <AlertDialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto">
            <AlertDialogHeader>
              <AlertDialogTitle>{t("purgeConfirm")}</AlertDialogTitle>
              <AlertDialogDescription className="break-all">{t("purgeDescription", { email: emailToPurge?.address || "" })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy !== null}>{tCommon("cancel")}</AlertDialogCancel>
              <AlertDialogAction className="bg-destructive hover:bg-destructive/90" disabled={disabled} onClick={event => {
                event.preventDefault()
                if (emailToPurge) void mutate(emailToPurge, "purge")
              }}>
                {busy?.action === "purge" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                {t("purge")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}
