import { afterEach, describe, expect, it } from 'vitest'
import { attachmentHeaders, contentDisposition, isInlineSafe } from '@/lib/attachment-response'
import { revealLinksToCaller } from '@/lib/email'
import { DEFAULT_PLATFORM_SETTINGS } from '@/lib/platform'

describe('attachment serving', () => {
  it('shows only passive media inline', () => {
    for (const m of ['image/png', 'image/jpeg', 'audio/webm', 'video/mp4', 'application/pdf', 'text/plain']) expect(isInlineSafe(m)).toBe(true)
    for (const m of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/javascript', '']) expect(isInlineSafe(m)).toBe(false)
  })
  it('downloads HTML and SVG as opaque files under a sandbox', () => {
    for (const m of ['text/html', 'image/svg+xml', 'text/html; charset=utf-8']) {
      const h = attachmentHeaders(m, 'evil.html')
      expect(h['Content-Type']).toBe('application/octet-stream')
      expect(h['Content-Disposition']).toMatch(/^attachment;/)
      expect(h['X-Content-Type-Options']).toBe('nosniff')
      expect(h['Content-Security-Policy']).toMatch(/^sandbox/)
    }
  })
  it('keeps images inline but sandboxed', () => {
    const h = attachmentHeaders('image/png', 'a.png')
    expect(h['Content-Type']).toBe('image/png')
    expect(h['Content-Disposition']).toMatch(/^inline;/)
    expect(h['Content-Security-Policy']).toMatch(/^sandbox/)
  })
  it('strips header-breaking characters from filenames', () => {
    const d = contentDisposition('attachment', 'a"b\r\nSet-Cookie: x=1/../ünï.txt')
    expect(d).not.toMatch(/[\r\n]/)
    expect(d.split('filename="')[1]!.split('"')[0]).not.toContain('"')
    expect(d).toContain("filename*=UTF-8''")
  })
})

describe('reset and verification links', () => {
  const env = { ...process.env }
  afterEach(() => { process.env = { ...env } })
  it('are never handed back on a hosted deployment', () => {
    process.env.VERCEL = '1'
    expect(revealLinksToCaller()).toBe(false)
    delete process.env.VERCEL
    ;(process.env as Record<string, string>).NODE_ENV = 'production'
    expect(revealLinksToCaller()).toBe(false)
  })
  it('are shown on a local development server', () => {
    delete process.env.VERCEL
    ;(process.env as Record<string, string>).NODE_ENV = 'development'
    expect(revealLinksToCaller()).toBe(true)
  })
})

describe('platform defaults', () => {
  it('do not let strangers sign up by default', () => {
    expect(DEFAULT_PLATFORM_SETTINGS.signupMode).not.toBe('open')
  })
})
