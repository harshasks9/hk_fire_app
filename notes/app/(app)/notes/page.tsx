import { Page } from '@/components/shell/AppShell'
import { PageHeader, EmptyState, LinkTabs } from '@/components/ui'
import { getActiveScope } from '@/lib/context'
import { countNotes, listNotes } from '@/lib/queries'
import { NoteRow } from '@/components/entities'
import { NewNoteButton } from '@/components/notes/NewNoteButton'
import { NewFromTemplateButton } from '@/components/notes/TemplatePicker'
import { UploadDocumentsButton } from '@/components/notes/UploadDocuments'
import { NotesFilter } from '@/components/notes/NotesFilter'
import { TagChips } from '@/components/notes/TagChips'
import { listTags } from '@/lib/tags'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

const PAGE = 100

export default async function NotesPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; tag?: string; before?: string }> }) {
  const { view = 'all', q, tag, before } = await searchParams
  const scope = await getActiveScope()
  const ctx = { id: scope.ids, name: scope.label }
  const filter = { favorite: view === 'favorites', kind: view === 'meetings' ? 'meeting' : view === 'voice' ? 'voice' : view === 'documents' ? 'document' : undefined, q, tag }
  const [beforeAt, beforeId] = (before ?? '').split('~')
  const beforeDate = beforeAt && beforeId && !Number.isNaN(Date.parse(beforeAt)) ? new Date(beforeAt) : undefined
  const [notes, total, topTags] = await Promise.all([listNotes(ctx.id, { ...filter, limit: PAGE, before: beforeDate && beforeId ? { at: beforeDate, id: beforeId } : undefined }), countNotes(ctx.id, filter), listTags(scope.ids, { limit: 18 })])
  const groups = groupByDay(notes)
  const pageHref = (b?: string) => {
    const p = new URLSearchParams()
    if (view !== 'all') p.set('view', view)
    if (q) p.set('q', q)
    if (tag) p.set('tag', tag)
    if (b) p.set('before', b)
    const s = p.toString()
    return s ? `/notes?${s}` : '/notes'
  }
  const last = notes[notes.length - 1]
  return (
    <Page>
      <PageHeader title="Notes" subtitle={`${total} in ${ctx.name}${beforeDate ? ` · older than ${beforeDate.toLocaleDateString()}` : ''}`} actions={<div className="flex flex-wrap gap-2"><UploadDocumentsButton /><NewFromTemplateButton /><NewNoteButton /></div>}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <LinkTabs active={view} tabs={[{ id: 'all', label: 'All', href: '/notes' }, { id: 'favorites', label: 'Favorites', href: '/notes?view=favorites' }, { id: 'meetings', label: 'Meetings', href: '/notes?view=meetings' }, { id: 'voice', label: 'Voice', href: '/notes?view=voice' }, { id: 'documents', label: 'Documents', href: '/notes?view=documents' }]} className="flex-1" />
          <NotesFilter initial={q ?? ''} view={view} tag={tag} />
        </div>
        {topTags.length ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {tag ? <Link href="/notes" className="inline-flex items-center rounded-md border border-border px-1.5 py-0.5 text-[11.5px] text-fg-2 hover:bg-surface-2">All notes ×</Link> : null}
            <TagChips tags={[...(tag && !topTags.some((t) => t.tag === tag) ? [tag] : []), ...topTags.map((t) => t.tag)]} max={19} active={tag ?? null} />
            <Link href="/tags" className="text-[11.5px] text-fg-3 hover:text-accent">all tags →</Link>
          </div>
        ) : null}
      </PageHeader>
      {notes.length === 0 ? (
        <EmptyState title={q ? `No notes match “${q}”` : tag ? `Nothing tagged #${tag}` : 'No notes yet'} description={q ? 'Try semantic search from the command bar (⌘K) — it understands meaning, not just words.' : 'Press ⌘N to start. Titles, tags and filing happen on their own.'} />
      ) : (
        groups.map((g) => (
          <section key={g.label} className="mb-6">
            <h2 className="mb-1 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-fg-3">{g.label}</h2>
            <div>{g.notes.map((n) => <NoteRow key={n.id} note={n} contextName={scope.all ? scope.nameOf(n.contextId) : undefined} />)}</div>
          </section>
        ))
      )}
      {beforeDate || (notes.length === PAGE && last) ? (
        <nav className="mb-8 flex items-center justify-between text-[13px]" aria-label="Pages">
          {beforeDate ? <Link href={pageHref()} className="text-fg-2 hover:text-accent">← Newest</Link> : <span />}
          {notes.length === PAGE && last ? <Link href={pageHref(`${new Date(last.updatedAt).toISOString()}~${last.id}`)} data-testid="notes-older" className="text-fg-2 hover:text-accent">Older notes →</Link> : null}
        </nav>
      ) : null}
    </Page>
  )
}

function groupByDay<T extends { updatedAt: Date }>(notes: T[]) {
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
  const week = new Date(today); week.setDate(today.getDate() - 7)
  const month = new Date(today); month.setDate(today.getDate() - 30)
  const buckets: { label: string; notes: T[] }[] = [{ label: 'Today', notes: [] }, { label: 'Yesterday', notes: [] }, { label: 'Earlier this week', notes: [] }, { label: 'Earlier this month', notes: [] }, { label: 'Older', notes: [] }]
  for (const n of notes) {
    const d = new Date(n.updatedAt)
    const i = d >= today ? 0 : d >= yesterday ? 1 : d >= week ? 2 : d >= month ? 3 : 4
    buckets[i]!.notes.push(n)
  }
  return buckets.filter((b) => b.notes.length)
}
