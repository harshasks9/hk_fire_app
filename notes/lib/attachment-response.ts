/*
  Serving stored attachments safely. Uploads carry whatever Content-Type the
  client claimed, so only well-known passive media are shown inline; anything
  else (HTML, SVG, XML, scripts...) is sent as a download. Every response also
  forbids MIME sniffing and runs under a sandboxing CSP, so a hostile file can
  never execute script on this origin.
*/
import { NextResponse } from 'next/server'

const INLINE = /^(image\/(png|jpe?g|gif|webp|avif|bmp|heic|heif)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf|text\/plain)$/i

export function isInlineSafe(mime: string): boolean {
  return INLINE.test((mime || '').split(';')[0]!.trim())
}

/** RFC 6266 filename: an ASCII fallback plus the UTF-8 original. Strips quotes, slashes and control characters. */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const clean = (name || 'file').replace(/[\u0000-\u001f\u007f"\\/]/g, '').slice(0, 180) || 'file'
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`
}

export function attachmentHeaders(mime: string, name: string): Record<string, string> {
  const base = (mime || 'application/octet-stream').split(';')[0]!.trim().toLowerCase()
  const inline = isInlineSafe(base)
  const headers: Record<string, string> = {
    'Content-Type': inline ? base : 'application/octet-stream',
    'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', name),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=3600',
  }
  // The browser PDF viewer refuses to run inside a sandboxed document, and PDF scripts run in the viewer, not this origin.
  headers['Content-Security-Policy'] = base === 'application/pdf' ? "default-src 'none'; object-src 'self'; plugin-types application/pdf" : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"
  return headers
}

export function attachmentResponse(a: { data: string; mime: string; name: string }): NextResponse {
  return new NextResponse(Buffer.from(a.data, 'base64'), { headers: attachmentHeaders(a.mime, a.name) })
}
