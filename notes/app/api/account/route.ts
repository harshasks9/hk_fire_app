import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { getDb, schema } from '@/lib/db'
import { requireSession } from '@/lib/session'
import { hashPassword, verifyPassword } from '@/lib/crypto'
import { checkPassword } from '@/lib/auth'
import { findUserByEmail, normalizeEmail } from '@/lib/notebooks'
import { SESSION_COOKIE, SESSION_DAYS, createSessionToken } from '@/lib/auth'
import { sessionCookieOptions } from '@/lib/api'
import { sendEmail } from '@/lib/email'
import { sql } from 'drizzle-orm'

/** The signed-in user's own account: name, email, password. */
export async function PATCH(req: NextRequest) {
  const s = await requireSession().catch(() => null)
  if (!s) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const b = (await req.json().catch(() => ({}))) as { name?: string; email?: string; currentPassword?: string; newPassword?: string }
  const db = await getDb()
  const set: Record<string, unknown> = {}
  // The sign-in credentials (email, password) only change with the current password.
  const currentOk = () => {
    const current = b.currentPassword ?? ''
    return s.user.passwordHash ? verifyPassword(current, s.user.passwordHash) : checkPassword(current) || !process.env.APP_PASSWORD
  }
  if (typeof b.name === 'string' && b.name.trim()) set.name = b.name.trim()
  let oldEmail: string | null = null
  if (typeof b.email === 'string') {
    const email = normalizeEmail(b.email)
    const before = (s.user.email ?? '').toLowerCase()
    if (email !== before) {
      if (!currentOk()) return NextResponse.json({ error: 'Enter your current password to change your sign-in email' }, { status: 400 })
      if (email) {
        const other = await findUserByEmail(email)
        if (other && other.id !== s.userId) return NextResponse.json({ error: 'That email is already in use' }, { status: 400 })
      }
      set.email = email
      set.emailVerifiedAt = null
      oldEmail = before || null
    }
  }
  if (b.newPassword) {
    if (b.newPassword.length < 8) return NextResponse.json({ error: 'New password must be at least 8 characters' }, { status: 400 })
    if (!currentOk()) return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 })
    set.passwordHash = hashPassword(b.newPassword)
  }
  const credentialsChanged = 'passwordHash' in set || 'email' in set
  // Changing credentials signs out every other session; this one gets a fresh cookie below.
  if (credentialsChanged) set.tokenVersion = sql`${schema.users.tokenVersion} + 1`
  const updated = Object.keys(set).length ? (await db.update(schema.users).set(set).where(eq(schema.users.id, s.userId)).returning())[0] : undefined
  if (oldEmail) {
    await sendEmail({ to: oldEmail, subject: 'Your sign-in email was changed', text: `Hi ${s.user.name},\n\nThe sign-in email for your notes account was just changed to ${String(set.email ?? '(none)')}.\n\nIf this was not you, reset your password right away and contact the administrator.` }).catch(() => undefined)
  }
  const res = NextResponse.json({ ok: true, signedOutOthers: credentialsChanged })
  if (credentialsChanged && updated) {
    res.cookies.set(SESSION_COOKIE, await createSessionToken({ u: s.userId, n: s.notebookId, r: s.role, ...(s.homeNotebookId ? { h: s.homeNotebookId } : {}), v: updated.tokenVersion ?? 0 }), { ...sessionCookieOptions(), maxAge: SESSION_DAYS * 86400 })
  }
  return res
}
