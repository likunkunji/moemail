"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { CreateDialog } from "./create-dialog"
import { ShareDialog } from "./share-dialog"
import { TrashDialog } from "./trash-dialog"
import { Mail, RefreshCw, Trash2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { useThrottle } from "@/hooks/use-throttle"
import { EMAIL_CONFIG } from "@/config"
import { useToast } from "@/components/ui/use-toast"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { ROLES } from "@/lib/permissions"
import { useUserRole } from "@/hooks/use-user-role"
import { useConfig } from "@/hooks/use-config"

interface Email {
  id: string
  address: string
  createdAt: number
  expiresAt: number
}

interface EmailListProps {
  onEmailSelect: (email: Email | null) => void
  selectedEmailId?: string
}

interface EmailResponse {
  emails: Email[]
  nextCursor: string | null
  total: number
}

export function EmailList({ onEmailSelect, selectedEmailId }: EmailListProps) {
  const { data: session } = useSession()
  const { config } = useConfig()
  const { role } = useUserRole()
  const t = useTranslations("emails.list")
  const tCommon = useTranslations("common.actions")
  const [emails, setEmails] = useState<Email[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [total, setTotal] = useState(0)
  const [emailToDelete, setEmailToDelete] = useState<Email | null>(null)
  const [deleting, setDeleting] = useState(false)
  const deleteBusy = useRef(false)
  const fetchBusy = useRef(false)
  const fetchId = useRef(0)
  const fetchController = useRef<AbortController | null>(null)
  const selection = useRef({ selectedEmailId, onEmailSelect, emails })
  selection.current = { selectedEmailId, onEmailSelect, emails }
  const { toast } = useToast()

  const fetchEmails = useCallback(async (cursor?: string) => {
    if (cursor && fetchBusy.current) return
    fetchController.current?.abort()
    const controller = new AbortController()
    fetchController.current = controller
    const currentFetch = ++fetchId.current
    fetchBusy.current = true
    try {
      const url = new URL("/api/emails", window.location.origin)
      if (cursor) url.searchParams.set("cursor", cursor)
      const response = await fetch(url, { signal: controller.signal, cache: "no-store" })
      if (!response.ok) throw new Error("Failed to fetch emails")
      const data = await response.json() as EmailResponse
      if (currentFetch !== fetchId.current) return

      if (!cursor) {
        // A refreshed first page replaces stale rows and resets pagination.
        setEmails(data.emails)
        const { selectedEmailId: selectedId, onEmailSelect: select, emails: previousEmails } = selection.current
        const previousSelection = previousEmails.find(email => email.id === selectedId)
        if (selectedId && !data.emails.some(email => email.id === selectedId) && (
          (previousSelection && new Date(previousSelection.expiresAt).getTime() <= Date.now()) ||
          !data.nextCursor
        )) select(null)
      } else {
        setEmails(previous => [...previous, ...data.emails.filter(email => !previous.some(item => item.id === email.id))])
      }
      setNextCursor(data.nextCursor)
      setTotal(data.total)
    } catch (error) {
      if (!controller.signal.aborted) console.error("Failed to fetch emails:", error)
    } finally {
      if (currentFetch === fetchId.current) {
        fetchBusy.current = false
        setLoading(false)
        setRefreshing(false)
        setLoadingMore(false)
      }
    }
  }, [])

  const handleRefresh = async () => {
    setRefreshing(true)
    await fetchEmails()
  }

  const handleScroll = useThrottle((e: React.UIEvent<HTMLDivElement>) => {
    if (loadingMore || fetchBusy.current) return

    const { scrollHeight, scrollTop, clientHeight } = e.currentTarget
    const threshold = clientHeight * 1.5
    const remainingScroll = scrollHeight - scrollTop

    if (remainingScroll <= threshold && nextCursor) {
      setLoadingMore(true)
      fetchEmails(nextCursor)
    }
  }, 200)

  useEffect(() => {
    if (!session) return
    void fetchEmails()
    const handleChanged = (event: Event) => {
      const removedId = (event as CustomEvent<{ removedId?: string }>).detail?.removedId
      if (removedId) {
        setEmails(previous => previous.filter(email => email.id !== removedId))
        if (selection.current.selectedEmailId === removedId) selection.current.onEmailSelect(null)
      }
      setRefreshing(true)
      void fetchEmails()
    }
    window.addEventListener("emails-changed", handleChanged)
    return () => {
      window.removeEventListener("emails-changed", handleChanged)
      fetchController.current?.abort()
      fetchId.current += 1
      fetchBusy.current = false
    }
  }, [session, fetchEmails])

  const handleDelete = async (email: Email) => {
    if (deleteBusy.current) return
    deleteBusy.current = true
    setDeleting(true)
    try {
      const response = await fetch(`/api/emails/${email.id}`, {
        method: "DELETE"
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null
        toast({
          title: t("error"),
          description: data?.error || t("deleteFailed"),
          variant: "destructive"
        })
        return
      }

      setEmails(prev => prev.filter(e => e.id !== email.id))
      setTotal(prev => Math.max(0, prev - 1))
      setEmailToDelete(null)
      window.dispatchEvent(new CustomEvent("emails-changed", { detail: { removedId: email.id } }))

      toast({
        title: t("success"),
        description: t("deleteSuccess")
      })

    } catch {
      toast({
        title: t("error"),
        description: t("deleteFailed"),
        variant: "destructive"
      })
    } finally {
      deleteBusy.current = false
      setDeleting(false)
    }
  }

  if (!session) return null

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-col h-full">
        <div className="p-2 flex flex-wrap justify-between items-center gap-2 border-b border-primary/20">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={handleRefresh}
              disabled={refreshing}
              className={cn("h-8 w-8", refreshing && "animate-spin")}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
            <span className="text-xs text-gray-500">
              {role === ROLES.EMPEROR ? (
                t("emailCountUnlimited", { count: total })
              ) : (
                t("emailCount", { count: total, max: config?.maxEmails || EMAIL_CONFIG.MAX_ACTIVE_EMAILS })
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <TrashDialog onRestored={() => window.dispatchEvent(new Event("emails-changed"))} />
            <CreateDialog onEmailCreated={handleRefresh} />
          </div>
        </div>
        
        <div className="flex-1 overflow-auto p-2" onScroll={handleScroll}>
          {loading ? (
            <div className="text-center text-sm text-gray-500">{t("loading")}</div>
          ) : emails.length > 0 ? (
            <div className="space-y-1">
              {emails.map(email => (
                <div
                  key={email.id}
                  className={cn("flex items-center gap-2 p-2 rounded cursor-pointer text-sm group",
                    "hover:bg-primary/5",
                    selectedEmailId === email.id && "bg-primary/10"
                  )}
                  onClick={() => onEmailSelect(email)}
                >
                  <Mail className="h-4 w-4 shrink-0 text-primary/60" />
                  <div className="min-w-0 truncate flex-1">
                    <div className="font-medium truncate">{email.address}</div>
                    <div className="text-xs text-gray-500">
                      {new Date(email.expiresAt).getFullYear() === 9999 ? (
                        t("permanent")
                      ) : (
                        `${t("expiresAt")}: ${new Date(email.expiresAt).toLocaleString()}`
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" onClick={(e) => e.stopPropagation()}>
                    <ShareDialog emailId={email.id} emailAddress={email.address} />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={t("moveToTrash")}
                      disabled={deleting}
                      onClick={(e) => {
                        e.stopPropagation()
                        setEmailToDelete(email)
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
              {loadingMore && (
                <div className="text-center text-sm text-gray-500 py-2">
                  {t("loadingMore")}
                </div>
              )}
            </div>
          ) : (
            <div className="text-center text-sm text-gray-500">
              {t("noEmails")}
            </div>
          )}
        </div>
      </div>

      <AlertDialog open={!!emailToDelete} onOpenChange={value => { if (!value && !deleteBusy.current) setEmailToDelete(null) }}>
        <AlertDialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteConfirm")}</AlertDialogTitle>
            <AlertDialogDescription className="break-all">
              {t("deleteDescription", { email: emailToDelete?.address || "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              disabled={deleting}
              onClick={event => {
                event.preventDefault()
                if (emailToDelete) void handleDelete(emailToDelete)
              }}
            >
              {t("moveToTrash")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
} 