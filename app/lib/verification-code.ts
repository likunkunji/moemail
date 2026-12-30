interface VerificationMessage {
  subject?: string
  content?: string
  html?: string
}

const CONTEXT_PATTERN = /验证码|驗證碼|校验码|校驗碼|动态码|動態碼|一次性密码|一次性密碼|認証コード|確認コード|인증\s*(?:코드|번호)|확인\s*코드|\b(?:(?:verification|security|authentication|confirmation|login|sign[ -]?in|one[ -]?time|access)\s+(?:code|password)|otp|passcode|your\s+code)\b/gi
const CODE_PATTERN = /(?<![A-Za-z0-9_])(?:(?<![‐‑‒–—−-])([A-Z0-9]{3}[-‐‑‒–—−][A-Z0-9]{3})(?![‐‑‒–—−-])|\d{3}[ -]\d{3}|[A-Za-z0-9]{4,8})(?![A-Za-z0-9_])/g
const ORDINAL_PATTERN = /^\d+(?:st|nd|rd|th)$/i

function htmlToText(html: string): string {
  const entities: Record<string, string> = {
    nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":",
  }

  // Strip markup before decoding entities so escaped text stays text.
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/?(?:br|p|div|table|tr|td|th|li|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, value: string) => {
      const point = value.toLowerCase().startsWith("x")
        ? parseInt(value.slice(1), 16)
        : parseInt(value, 10)
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " "
    })
    .replace(/&(nbsp|amp|lt|gt|quot|apos|colon);/gi, (_, name: string) => entities[name.toLowerCase()])
}

function findCodes(text: string) {
  return Array.from(text.matchAll(CODE_PATTERN))
    .filter(match => match[1] || (/\d/.test(match[0]) && !ORDINAL_PATTERN.test(match[0])))
    .filter(match => {
      const before = text.slice(0, match.index)
      const after = text.slice(match.index! + match[0].length)
      return !/\d[-/.]$/.test(before) && !/^[-/.]\d/.test(after)
    })
    .map(match => ({
      code: match[1]
        ? /[A-Z]/i.test(match[1]) ? match[1].replace(/[‐‑‒–—−]/, "-") : match[1].replace(/[‐‑‒–—−-]/, "")
        : match[0].replace(/[ -]/g, ""),
      start: match.index!,
      end: match.index! + match[0].length,
    }))
}

export function extractVerificationCode(message: VerificationMessage): string | null {
  const sources = [message.subject || "", message.content || "", htmlToText(message.html || "")]
    .map(text => text.normalize("NFKC")
      .replace(/https?:\/\/\S+|\b[^\s@]+@[^\s@]+\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim())
  const contextualCodes = new Set<string>()
  let hasContext = false

  for (const text of sources) {
    const codes = findCodes(text)
    for (const context of text.matchAll(CONTEXT_PATTERN)) {
      hasContext = true
      const contextEnd = context.index! + context[0].length
      const after = codes.find(code => code.start >= contextEnd && code.start - contextEnd <= 40)
      const before = codes.filter(code => code.end <= context.index! && context.index! - code.end <= 20).pop()
      const candidate = after && (!before || after.start - contextEnd <= context.index! - before.end)
        ? after
        : before
      if (candidate) contextualCodes.add(candidate.code)
    }
  }

  if (contextualCodes.size === 1) return [...contextualCodes][0]
  if (contextualCodes.size > 1 || !hasContext) return null

  // Some templates put the label in the subject and only the code in the body.
  const candidates = new Set(sources.flatMap(text => findCodes(text)
    .filter(({ code, start, end }) => /^\d{6}$/.test(code) || /[a-z]/i.test(code) || (start === 0 && end === text.length)))
    .map(({ code }) => code))
  return candidates.size === 1 ? [...candidates][0] : null
}
