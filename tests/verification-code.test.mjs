import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { extractVerificationCode } from "../app/lib/verification-code.ts"

const cases = [
  ["Chinese numeric code", { content: "您的验证码是 123456，5 分钟内有效。" }, "123456"],
  ["leading zeros", { content: "验证码：001234" }, "001234"],
  ["four-digit code", { content: "登录验证码：0042" }, "0042"],
  ["eight-digit code", { content: "Your security code is 12345678." }, "12345678"],
  ["code in subject", { subject: "123456 is your verification code" }, "123456"],
  ["nearest code before label", { content: "123456 is your verification code. Reference: 987654" }, "123456"],
  ["nearby order number is not preferred", { content: "Order 999999. Your verification code: 123456" }, "123456"],
  ["standalone four-digit body", { subject: "验证码", content: "0042" }, "0042"],
  ["standalone eight-digit body", { subject: "Verification code", content: "12345678" }, "12345678"],
  ["mixed-case alphanumeric code", { content: "Your verification code is aB12Cd" }, "aB12Cd"],
  ["grouped alphabetic code keeps its hyphen", { subject: "Databricks - Your verification code is ABC-XYZ" }, "ABC-XYZ"],
  ["grouped mixed code is recognized", { subject: "Databricks - Your verification code is 3AS-YU5" }, "3AS-YU5"],
  ["grouped code in subject and HTML is not overridden by an ordinal", {
    subject: "Databricks - Your verification code is ABC-XYZ",
    html: "<h1>Account Verification Code</h1><p>Continue to your account by entering the verification code below. The code will expire soon.</p><p><strong>ABC–XYZ</strong></p><footer>Updated December 13th.</footer>",
    content: "Account verification code\n13th edition\nEnter the code below:\nABC-XYZ",
  }, "ABC-XYZ"],
  ["grouped alphabetic code in HTML without a subject", { html: "<p>Verification code:</p><p><strong>ABC&#8209;XYZ</strong></p>" }, "ABC-XYZ"],
  ["ordinary phrases are not alphabetic codes", { content: "Your verification code was sent to you. Please sign-in." }, null],
  ["ordinary spaced uppercase words are not codes", { content: "Your verification code: SEE FAQ" }, null],
  ["ordinal is not a contextual code", { content: "Your verification code was sent on the 13th." }, null],
  ["ordinal is not a fallback code", { subject: "Your verification code", content: "December 13th" }, null],
  ["long hyphenated identifier is not truncated", { content: "Your verification code: ABC-XYZ-DEF" }, null],
  ["ambiguous alphabetic codes are rejected", { content: "Your verification code is ABC-XYZ. Backup verification code: DEF-GHI." }, null],
  ["English OTP", { content: "OTP: 654321. Do not share it." }, "654321"],
  ["English short label", { content: "Your code is 234567." }, "234567"],
  ["one-time password", { content: "Your one-time password is 876543." }, "876543"],
  ["traditional Chinese", { content: "您的驗證碼為 234567" }, "234567"],
  ["Japanese", { content: "認証コードは 345678 です。" }, "345678"],
  ["Korean", { content: "인증 번호: 456789" }, "456789"],
  ["full-width digits", { content: "验证码：１２３４５６" }, "123456"],
  ["space-separated code", { content: "Verification code: 123 456" }, "123456"],
  ["hyphen-separated code", { content: "Verification code: 123-456" }, "123456"],
  ["HTML-only body", { html: "<div>Verification code</div><p><strong>765432</strong></p>" }, "765432"],
  ["HTML inline digits", { html: "<p>验证码：<span>123</span><span>456</span></p>" }, "123456"],
  ["HTML entities", { html: "<p>验证码&colon;&nbsp;&#48;&#x30;1234</p>" }, "001234"],
  ["HTML attributes are ignored", { html: '<p data-code="999999">验证码：<b>123456</b></p>' }, "123456"],
  ["HTML scripts and styles are ignored", { html: "<style>.code { color: #999999 }</style><script>const text = '验证码 222222'</script><p>验证码 123456</p>" }, "123456"],
  ["HTML comments are ignored", { html: "<!-- Verification code: 999999 --><p>验证码：123456</p>" }, "123456"],
  ["invalid HTML entity is harmless", { html: "<p>&#999999999;验证码：123456</p>" }, "123456"],
  ["subject label with standalone body code", { subject: "Your verification code", content: "Welcome back! Please enter the following number to continue signing in.\n654321" }, "654321"],
  ["duplicate plain and HTML code", { content: "验证码：123456", html: "<p>验证码：123456</p>" }, "123456"],
  ["multiple distinct labeled codes are ambiguous", { content: "验证码：123456。备用验证码：654321。" }, null],
  ["conflicting subject and body codes are ambiguous", { subject: "Verification code: 123456", content: "Verification code: 654321" }, null],
  ["ordinary order number", { subject: "Order confirmed", content: "Order number: 123456" }, null],
  ["ordinary number without context", { content: "123456" }, null],
  ["phone number", { content: "验证码服务客服电话：13812345678" }, null],
  ["long numeric identifiers are not truncated", { content: "验证码：123456789012" }, null],
  ["long alphanumeric identifiers are not truncated", { content: "Verification code: ABC123456XYZ" }, null],
  ["words are not codes", { content: "Your verification code will arrive shortly." }, null],
  ["date is not a code", { content: "Verification code requested on 2026-12-07." }, null],
  ["URL tokens are ignored", { content: "Your verification code: https://example.com/123456" }, null],
  ["email addresses are ignored", { content: "Your verification code was sent to user1234@example.com" }, null],
  ["empty message", {}, null],
]

for (const [name, message, expected] of cases) {
  test(name, () => assert.equal(extractVerificationCode(message), expected))
}

test("all locales provide verification-code translations", () => {
  for (const locale of ["en", "zh-CN", "zh-TW", "ja", "ko"]) {
    const path = new URL(`../app/i18n/messages/${locale}/emails.json`, import.meta.url)
    const { verificationCode } = JSON.parse(readFileSync(path, "utf8"))
    for (const key of ["copy", "copyLabel", "copied", "copyFailed"]) {
      assert.equal(typeof verificationCode[key], "string", `${locale}: ${key}`)
      assert.ok(verificationCode[key].length > 0)
    }
    assert.ok(verificationCode.copyLabel.includes("{code}"), locale)
  }
})
