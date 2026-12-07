"use client"

import { useCallback } from "react"
import { useToast } from "@/components/ui/use-toast"

interface UseCopyOptions {
  successMessage?: string
  errorMessage?: string
  successTitle?: string
  errorTitle?: string
}

export function useCopy(options: UseCopyOptions = {}) {
  const { toast } = useToast()
  const {
    successMessage = "已复制到剪贴板",
    errorMessage = "复制失败",
    successTitle = "成功",
    errorTitle = "错误"
  } = options

  const copyToClipboard = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast({
        title: successTitle,
        description: successMessage
      })
      return true
    } catch {
      toast({
        title: errorTitle,
        description: errorMessage,
        variant: "destructive"
      })
      return false
    }
  }, [successMessage, errorMessage, successTitle, errorTitle, toast])

  return {
    copyToClipboard
  }
}