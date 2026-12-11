'use client'
import * as React from 'react'
import { useRouter } from 'next/navigation'
import { useEditor, EditorContent, BubbleMenu, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Link from '@tiptap/extension-link'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Table from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'
import Mention from '@tiptap/extension-mention'
import { Bold, Italic, Code, Link2, Sparkles, Wand2, Scissors, Lightbulb, ListChecks, GitBranch, MessageCircleQuestion, X, Check, ArrowDownToLine, Heading2, List, ListTodo, Quote, Undo2, Redo2, ImagePlus, SlashSquare, WifiOff } from 'lucide-react'
import { Callout, HighlightRange, ListTaskShortcut, Sheet } from './extensions'
import { SlashCommand, slashItems, mentionSuggestion } from './SlashMenu'
import { NoteLink } from './NoteLink'
import { api } from '@/lib/client'
import { canonicalJson, cx, relativeTime } from '@/lib/util'
import { useToast, Spinner, AiMark } from '@/components/ui'
import type { RewriteMode } from '@/lib/ai/types'
import { isNetworkError, pendingPatchFor, removeOutboxItem, savePatchOffline, useOffline } from '@/lib/offline/sync'
import { TemplatePicker } from '@/components/notes/TemplatePicker'

export interface NoteEditorProps {
  noteId: string
  /** What the editor saves into: a note (default) or a task's details. */
  target?: 'note' | 'task'
  initialTitle: string
  /** The note's revision when it was loaded; saves are rejected if the server has moved on. */
  initialRevision?: number
  initialContent: unknown
  highlight?: string
  readOnly?: boolean
  onSaved?: (at: Date) => void
  onProcessed?: () => void
  placeholder?: string
  meta?: React.ReactNode
  summary?: React.ReactNode
}

type AiResult = { mode: RewriteMode; text: string; provider: string; from: number; to: number; top: number; left: number }

export function NoteEditor({ noteId, target = 'note', initialTitle, initialRevision = 0, initialContent, highlight, readOnly, onSaved, placeholder, meta, summary }: NoteEditorProps) {
  const isTask = target === 'task'
  const router = useRouter()
  const toast = useToast()
  const [title, setTitle] = React.useState(initialTitle)
  const [saveState, setSaveState] = React.useState<'idle' | 'saving' | 'saved' | 'offline'>('idle')
  const { online } = useOffline()
  const [savedAt, setSavedAt] = React.useState<Date | null>(null)
  const [aiBusy, setAiBusy] = React.useState<string | null>(null)
  const [aiResult, setAiResult] = React.useState<AiResult | null>(null)
  const [askOpen, setAskOpen] = React.useState(false)
  const [askQ, setAskQ] = React.useState('')
  const [templatePicker, setTemplatePicker] = React.useState(false)
  const saveTimer = React.useRef<number | undefined>(undefined)
  const processTimer = React.useRef<number | undefined>(undefined)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const uploadKind = React.useRef<'image' | 'file'>('image')
  const titleRef = React.useRef<HTMLTextAreaElement>(null)
  const titleValue = React.useRef(initialTitle)

  /*
    Save engine. Edits are sent one request at a time with the revision they
    were based on; a newer request waits for the previous one, and only the
    latest content is sent. If the server has a newer copy (another tab, device,
    or a server-side change) nothing is overwritten: a conflict banner lets the
    user load the latest copy or keep theirs (the other copy goes to history).
  */
  const revisionRef = React.useRef(initialRevision)
  const titleDirty = React.useRef(false)
  const pendingJob = React.useRef<{ process: boolean } | null>(null)
  const running = React.useRef(false)
  const dirty = React.useRef(false)
  const forceNext = React.useRef(false)
  const [conflict, setConflict] = React.useState<{ revision: number; title: string; contentJson: unknown } | null>(null)
  const conflictRef = React.useRef(false)
  conflictRef.current = !!conflict
  const channel = React.useRef<BroadcastChannel | null>(null)

  const body = React.useCallback((process: boolean) => {
    const contentJson = editorRef.current?.getJSON()
    if (isTask) return { ...(titleDirty.current ? { title: titleValue.current } : {}), ...(contentJson ? { details: contentJson } : {}) }
    return { ...(titleDirty.current ? { title: titleValue.current } : {}), contentJson, process, baseRevision: revisionRef.current, ...(forceNext.current ? { force: true } : {}) }
  }, [isTask])

  const keepLocally = React.useCallback(async () => {
    // No network: keep the latest content on this device; it is replayed when the connection returns.
    const contentJson = editorRef.current?.getJSON()
    if (!contentJson) return
    await savePatchOffline({ noteId, title: titleDirty.current ? titleValue.current : undefined, contentJson, baseRevision: revisionRef.current })
    setSavedAt(new Date())
    setSaveState('offline')
  }, [noteId])

  const sendOnce = React.useCallback(async (process: boolean) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine && !isTask) { await keepLocally(); return }
    try {
      if (isTask) {
        await api(`/api/tasks/${noteId}`, { method: 'PATCH', json: body(false) })
      } else {
        const res = await fetch(`/api/notes/${noteId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body(process)) })
        if (res.status === 503 && res.headers.get('x-hkn-offline')) throw Object.assign(new Error('You are offline'), { offline: true })
        if (res.status === 409) {
          const j = (await res.json()) as { current: { revision: number; title: string; contentJson: unknown } }
          conflictRef.current = true
          setConflict(j.current)
          setSaveState('idle')
          return
        }
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`)
        const j = (await res.json()) as { revision?: number }
        if (typeof j.revision === 'number') revisionRef.current = j.revision
        forceNext.current = false
        // Saved online: an older copy waiting on this device is now stale.
        pendingPatchFor(noteId).then((p) => (p ? removeOutboxItem(p.id) : undefined)).catch(() => undefined)
        channel.current?.postMessage({ noteId, revision: revisionRef.current, title: titleValue.current, contentJson: editorRef.current?.getJSON() })
      }
      const at = new Date()
      setSavedAt(at)
      setSaveState('saved')
      onSaved?.(at)
      if (process) setTimeout(() => router.refresh(), 2500)
    } catch (e) {
      if (isNetworkError(e) && !isTask) { await keepLocally(); return }
      setSaveState('idle')
      toast.push({ text: `Save failed: ${String(e)}`, tone: 'danger' })
    }
  }, [noteId, isTask, body, keepLocally, onSaved, router, toast])

  const drain = React.useCallback(async () => {
    if (running.current) return
    running.current = true
    try {
      while (pendingJob.current && !conflictRef.current) {
        const job = pendingJob.current
        pendingJob.current = null
        setSaveState('saving')
        await sendOnce(job.process)
      }
    } finally {
      running.current = false
      if (!pendingJob.current) dirty.current = false
    }
  }, [sendOnce])

  const persist = React.useCallback((process = false) => {
    pendingJob.current = { process: process || !!pendingJob.current?.process }
    void drain()
  }, [drain])

  const flushNow = React.useCallback(() => {
    if (!dirty.current) return
    window.clearTimeout(saveTimer.current)
    if (!pendingJob.current) pendingJob.current = { process: false }
    void drain()
  }, [drain])

  const markDirty = React.useCallback(() => {
    dirty.current = true
    window.clearTimeout(saveTimer.current)
    window.clearTimeout(processTimer.current)
    saveTimer.current = window.setTimeout(() => persist(false), 700)
    if (!isTask) processTimer.current = window.setTimeout(() => persist(true), 4000)
  }, [persist, isTask])

  const scheduleSave = React.useCallback((_editor: Editor) => markDirty(), [markDirty])

  const runInlineAi = React.useCallback(async (mode: RewriteMode, editor: Editor, opts: { question?: string; whole?: boolean } = {}) => {
    const { from, to } = editor.state.selection
    const text = opts.whole ? editor.getText() : editor.state.doc.textBetween(from, to, '\n')
    if (!text.trim()) { toast.push({ text: 'Select some text first' }); return }
    setAiBusy(mode)
    try {
      const r = await api<{ text: string; provider: string }>('/api/ai/rewrite', { method: 'POST', json: { mode, text, question: opts.question, noteTitle: title, context: editor.getText().slice(0, 6000) } })
      const coords = editor.view.coordsAtPos(opts.whole ? editor.state.doc.content.size : to)
      const box = editor.view.dom.getBoundingClientRect()
      setAiResult({ mode, text: r.text, provider: r.provider, from: opts.whole ? 0 : from, to: opts.whole ? editor.state.doc.content.size : to, top: coords.bottom - box.top + 8, left: 0 })
    } catch (e) {
      toast.push({ text: String(e), tone: 'danger' })
    } finally {
      setAiBusy(null)
    }
  }, [title, toast])

  const editor = useEditor({
    immediatelyRender: false,
    editable: !readOnly,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: {}, dropcursor: { color: 'var(--accent)', width: 2 } }),
      Placeholder.configure({ placeholder: placeholder ?? "Write, or type '/' for commands. Everything else is automatic." }),
      Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }),
      Image.configure({ allowBase64: true, inline: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      ListTaskShortcut,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      Mention.configure({ HTMLAttributes: { class: 'mention' }, suggestion: { ...mentionSuggestion, command: ({ editor, range, props }) => { const p = props as { id: string; name: string }; editor.chain().focus().insertContentAt(range, [{ type: 'mention', attrs: { id: p.id, label: p.name } }, { type: 'text', text: ' ' }]).run() } }, renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.id}`, renderHTML: ({ options, node }) => ['span', { ...options.HTMLAttributes, 'data-id': node.attrs.id }, `@${node.attrs.label ?? node.attrs.id}`] }),
      NoteLink.configure({
        currentNoteId: isTask ? null : noteId,
        createNote: async (title) => { try { const r = await api<{ id: string }>('/api/links', { method: 'POST', json: { title } }); return r.id } catch { return null } },
        onClick: async ({ id, label, editor: ed }) => {
          if (id) { router.push(`/notes/${id}`); return }
          try {
            const r = await api<{ id: string; created: boolean }>('/api/links', { method: 'POST', json: { title: label } })
            ed.commands.resolveNoteLink(label, r.id)
            dirty.current = true
            persist(false)
            toast.push({ text: r.created ? `Created “${label}”` : `Opening “${label}”`, tone: 'success' })
            router.push(`/notes/${r.id}`)
          } catch (e) {
            toast.push({ text: String(e), tone: 'danger' })
          }
        },
      }),
      Callout,
      Sheet,
      HighlightRange,
      SlashCommand(() => slashItems({
        upload: (kind) => { uploadKind.current = kind; fileInput.current?.click() },
        ai: (kind) => {
          if (!editorRef.current) return
          if (kind === 'summary') runInlineAi('summarize', editorRef.current, { whole: true })
          if (kind === 'rewrite') runInlineAi('rewrite', editorRef.current, { whole: true })
          if (kind === 'actions') runInlineAi('extract_tasks', editorRef.current, { whole: true })
        },
        template: () => setTemplatePicker(true),
      })),
    ],
    content: (initialContent as object) ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: {
      attributes: { class: 'editor-prose', spellcheck: 'true' },
      handleDrop: (view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (!files.length) return false
        event.preventDefault()
        files.forEach((f) => uploadFile(f))
        return true
      },
      handlePaste: (view, event) => {
        const files = Array.from(event.clipboardData?.files ?? [])
        if (!files.length) return false
        event.preventDefault()
        files.forEach((f) => uploadFile(f))
        return true
      },
    },
    onUpdate: ({ editor }) => scheduleSave(editor),
  })
  const editorRef = React.useRef<Editor | null>(null)
  editorRef.current = editor

  // An edit made offline that has not synced yet is newer than what the server rendered: show it.
  React.useEffect(() => {
    if (!editor || readOnly || isTask) return
    let alive = true
    pendingPatchFor(noteId).then((p) => {
      if (!alive || !p) return
      if (canonicalJson(p.contentJson) === canonicalJson(initialContent) && (p.title === undefined || p.title === initialTitle)) { void removeOutboxItem(p.id); return }
      editor.commands.setContent(p.contentJson as object, false)
      if (p.title !== undefined) { setTitle(p.title); titleValue.current = p.title; titleDirty.current = true }
      setSavedAt(new Date(p.updatedAt))
      if (p.baseRevision === undefined || p.baseRevision === initialRevision) {
        // Nothing changed on the server since: this editor takes the edit over and saves it now.
        dirty.current = true
        void removeOutboxItem(p.id).then(() => persist(true))
      } else {
        // The server moved on while this device was offline: let the user choose.
        conflictRef.current = true
        setConflict({ revision: initialRevision, title: initialTitle, contentJson: initialContent })
      }
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, noteId])

  // Other tabs: follow their saves while this one has nothing unsaved.
  React.useEffect(() => {
    if (isTask || readOnly || typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel('hkn-note-saves')
    channel.current = ch
    ch.onmessage = (ev: MessageEvent<{ noteId: string; revision: number; title: string; contentJson: unknown }>) => {
      const m = ev.data
      if (!m || m.noteId !== noteId || m.revision <= revisionRef.current) return
      if (dirty.current || running.current || pendingJob.current) return // our next save will surface the conflict
      editorRef.current?.commands.setContent(m.contentJson as object, false)
      setTitle(m.title)
      titleValue.current = m.title
      revisionRef.current = m.revision
    }
    return () => { ch.close(); channel.current = null }
  }, [noteId, isTask, readOnly])

  // The offline outbox replayed this note's edit: continue from the revision it produced.
  React.useEffect(() => {
    const onItem = (e: Event) => {
      const d = (e as CustomEvent<{ kind: string; noteId?: string; revision?: number }>).detail
      if (d?.kind === 'note-patch' && d.noteId === noteId && typeof d.revision === 'number' && d.revision > revisionRef.current) revisionRef.current = d.revision
    }
    window.addEventListener('hkn:synced-item', onItem)
    return () => window.removeEventListener('hkn:synced-item', onItem)
  }, [noteId])

  // Leaving the page: save now. A closing tab gets a keepalive request (or the offline outbox if it is too big).
  const leaveRef = React.useRef({ body, flushNow, keepLocally })
  leaveRef.current = { body, flushNow, keepLocally }
  React.useEffect(() => {
    if (readOnly) return
    const { body, flushNow, keepLocally } = { body: (p: boolean) => leaveRef.current.body(p), flushNow: () => leaveRef.current.flushNow(), keepLocally: () => leaveRef.current.keepLocally() }
    const onHide = () => { if (document.visibilityState === 'hidden') flushNow() }
    const onPageHide = () => {
      if (!dirty.current || conflictRef.current) return
      window.clearTimeout(saveTimer.current)
      const payload = JSON.stringify(body(true))
      if (!isTask && payload.length < 60_000) {
        try { void fetch(`/api/notes/${noteId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }) } catch { void keepLocally() }
      } else if (isTask && payload.length < 60_000) {
        try { void fetch(`/api/tasks/${noteId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }) } catch { /* nothing else to try */ }
      } else if (!isTask) void keepLocally()
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) { flushNow(); e.preventDefault() }
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onBeforeUnload)
      // Navigating within the app unmounts the editor: send what is unsaved.
      if (dirty.current && !conflictRef.current) { window.clearTimeout(saveTimer.current); flushNow() }
    }
  }, [noteId, isTask, readOnly])

  async function uploadFile(file: File) {
    if (!editorRef.current) return
    const fd = new FormData()
    fd.set(isTask ? 'taskId' : 'noteId', noteId)
    fd.set('file', file)
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: fd })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Upload failed')
      const j = (await res.json()) as { url: string; name: string; mime: string }
      if (j.mime.startsWith('image/')) editorRef.current.chain().focus().setImage({ src: j.url, alt: j.name }).run()
      else if (isTask && (j.mime.startsWith('audio/') || j.mime.startsWith('video/'))) { /* players render in the attachments list below the details */ }
      else editorRef.current.chain().focus().insertContent(`<p><a href="${j.url}" target="_blank">📎 ${j.name}</a></p>`).run()
      router.refresh()
    } catch (e) {
      toast.push({ text: String(e), tone: 'danger' })
    }
  }

  // Highlight a source passage when arriving from "View source".
  React.useEffect(() => {
    if (!editor || !highlight) return
    const t = setTimeout(() => {
      const ok = editor.commands.highlightText(highlight)
      if (!ok) toast.push({ text: 'Source passage has changed since it was extracted' })
      setTimeout(() => editor.commands.clearHighlight(), 6000)
    }, 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, highlight])

  // Cmd+Enter → AI action on selection (or summarize note)
  React.useEffect(() => {
    if (!editor) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault()
        const { from, to } = editor.state.selection
        if (from !== to) runInlineAi('rewrite', editor)
        else runInlineAi('summarize', editor, { whole: true })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editor, runInlineAi])

  React.useEffect(() => {
    const el = titleRef.current
    if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' }
  }, [title])
  // A brand-new note starts with the cursor in the title.
  React.useEffect(() => {
    if (!initialTitle && !readOnly) titleRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onTitle = (v: string) => {
    setTitle(v)
    titleValue.current = v
    titleDirty.current = true
    markDirty()
  }

  // The AI names untitled notes after processing: adopt that title unless the user has typed one.
  React.useEffect(() => {
    if (titleDirty.current || initialTitle === titleValue.current) return
    setTitle(initialTitle)
    titleValue.current = initialTitle
  }, [initialTitle])

  const resolveConflict = async (how: 'load' | 'keep') => {
    if (!conflict || !editor) return
    if (how === 'load') {
      editor.commands.setContent(conflict.contentJson as object, false)
      setTitle(conflict.title)
      titleValue.current = conflict.title
      titleDirty.current = false
      revisionRef.current = conflict.revision
      pendingJob.current = null
      dirty.current = false
      pendingPatchFor(noteId).then((p) => (p ? removeOutboxItem(p.id) : undefined)).catch(() => undefined)
      conflictRef.current = false
      setConflict(null)
      setSaveState('idle')
      return
    }
    // Keep mine: overwrite; the server keeps the other copy in version history. The stale base
    // revision is sent on purpose so the server knows there is another copy to keep.
    forceNext.current = true
    titleDirty.current = true
    dirty.current = true
    conflictRef.current = false
    setConflict(null)
    persist(true)
  }

  const applyAi = (how: 'replace' | 'insert') => {
    if (!editor || !aiResult) return
    if (how === 'replace') {
      editor.chain().focus().deleteRange({ from: aiResult.from, to: aiResult.to }).insertContentAt(aiResult.from, textToContent(aiResult.text)).run()
    } else {
      editor.chain().focus().setTextSelection(aiResult.to).insertCallout('ai', aiResult.text).run()
    }
    setAiResult(null)
  }

  const modeLabel: Record<RewriteMode, string> = { rewrite: 'Rewrite', shorten: 'Shorten', clearer: 'Make clearer', summarize: 'Summary', extract_tasks: 'Tasks', extract_decisions: 'Decisions', ask: 'Answer' }

  return (
    <div className="relative">
      <input ref={fileInput} type="file" className="hidden" accept={uploadKind.current === 'image' ? 'image/*' : undefined} onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadFile(f); e.target.value = '' }} />
      <textarea
        ref={titleRef}
        value={title}
        onChange={(e) => onTitle(e.target.value.replace(/\n/g, ''))}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); editor?.commands.focus('start') } }}
        placeholder="Untitled"
        rows={1}
        readOnly={readOnly}
        data-large
        className="w-full resize-none bg-transparent text-[26px] font-semibold leading-tight tracking-[-0.02em] outline-none placeholder:text-fg-3 sm:text-[30px]"
      />
      <div className="mb-5 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-fg-3">
        {meta}
        <span className={cx('transition', saveState === 'saving' && 'text-fg-2', saveState === 'offline' && 'text-warning')}>{saveState === 'saving' ? '· Saving…' : saveState === 'offline' ? <span className="inline-flex items-center gap-1"><WifiOff className="h-3 w-3" /> Saved on this device{online ? ' · syncing shortly' : ' · syncs when online'}</span> : savedAt ? `· Saved ${relativeTime(savedAt)}` : ''}</span>
        {aiBusy ? <span className="inline-flex items-center gap-1 text-accent"><Spinner className="h-3 w-3" /> AI working…</span> : null}
      </div>
      {/* Always-present wrapper: the bubble menu below moves its DOM node, so siblings must not be inserted next to it. */}
      <div>{conflict ? (
        <div role="alert" data-testid="note-conflict" className="mb-5 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-[13.5px]">
          <p className="font-medium">This note changed somewhere else while you were editing.</p>
          <p className="mt-0.5 text-fg-2">Your edits are still on screen and nothing has been overwritten. Load the latest copy, or keep yours (the other copy stays in Version history).</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" data-testid="conflict-load" onClick={() => resolveConflict('load')} className="rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] font-medium hover:bg-surface-2">Load latest</button>
            <button type="button" data-testid="conflict-keep" onClick={() => resolveConflict('keep')} className="rounded-lg bg-fg px-3 py-1.5 text-[13px] font-medium text-bg hover:opacity-90">Keep mine</button>
          </div>
        </div>
      ) : null}</div>
      {summary ? <div className="mb-6">{summary}</div> : null}

      {editor ? (
        <BubbleMenu editor={editor} tippyOptions={{ duration: 120, placement: 'top', maxWidth: 'none' }} shouldShow={({ editor, from, to }) => from !== to && !editor.isActive('image') && !readOnly}>
          <div className="no-scrollbar flex max-w-[calc(100vw-24px)] items-center gap-0.5 overflow-x-auto rounded-xl border border-border bg-surface p-1 shadow-pop">
            <Tb active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()} title="Bold"><Bold className="h-3.5 w-3.5" /></Tb>
            <Tb active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()} title="Italic"><Italic className="h-3.5 w-3.5" /></Tb>
            <Tb active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()} title="Code"><Code className="h-3.5 w-3.5" /></Tb>
            <Tb active={editor.isActive('link')} onClick={() => { const url = window.prompt('Link URL', editor.getAttributes('link').href ?? 'https://'); if (url === null) return; if (!url) editor.chain().focus().unsetLink().run(); else editor.chain().focus().setLink({ href: url }).run() }} title="Link"><Link2 className="h-3.5 w-3.5" /></Tb>
            <span className="mx-1 h-4 w-px bg-border" />
            <Tb ai onClick={() => runInlineAi('rewrite', editor)} title="Rewrite"><Wand2 className="h-3.5 w-3.5" /><span>Rewrite</span></Tb>
            <Tb ai onClick={() => runInlineAi('shorten', editor)} title="Shorten"><Scissors className="h-3.5 w-3.5" /><span>Shorten</span></Tb>
            <Tb ai onClick={() => runInlineAi('clearer', editor)} title="Make clearer"><Lightbulb className="h-3.5 w-3.5" /><span>Clearer</span></Tb>
            <Tb ai onClick={() => runInlineAi('summarize', editor)} title="Summarize"><Sparkles className="h-3.5 w-3.5" /><span>Summarize</span></Tb>
            <Tb ai onClick={() => runInlineAi('extract_tasks', editor)} title="Extract tasks"><ListChecks className="h-3.5 w-3.5" /><span>Tasks</span></Tb>
            <Tb ai onClick={() => runInlineAi('extract_decisions', editor)} title="Extract decisions"><GitBranch className="h-3.5 w-3.5" /><span>Decisions</span></Tb>
            <Tb ai onClick={() => { setAskOpen(true); setAskQ('') }} title="Ask AI about the selection"><MessageCircleQuestion className="h-3.5 w-3.5" /><span>Ask</span></Tb>
          </div>
        </BubbleMenu>
      ) : null}

      {askOpen && editor ? (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-accent-soft-2 bg-accent-soft/50 px-3 py-2">
          <Sparkles className="h-4 w-4 shrink-0 text-accent" />
          <input autoFocus value={askQ} onChange={(e) => setAskQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && askQ.trim()) { runInlineAi('ask', editor, { question: askQ }); setAskOpen(false) } if (e.key === 'Escape') setAskOpen(false) }} placeholder="Ask about the selected text…" className="flex-1 bg-transparent text-[14px] outline-none placeholder:text-fg-3" />
          <button onClick={() => setAskOpen(false)} className="text-fg-3 hover:text-fg" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
      ) : null}

      {editor && !readOnly ? <MobileToolbar editor={editor} onUpload={() => { uploadKind.current = 'image'; fileInput.current?.click() }} /> : null}
      <TemplatePicker open={templatePicker} mode="insert" onClose={() => setTemplatePicker(false)} onInsert={(doc, t) => { const content = (doc as { content?: object[] }).content ?? []; editor?.chain().focus().insertContent(content).run(); if (t && !titleValue.current) onTitle(t) }} />
      <EditorContent editor={editor} />

      {aiResult ? (
        <div className="animate-up sticky bottom-4 z-20 mt-4 rounded-xl border border-accent-soft-2 bg-surface p-4 shadow-pop">
          <div className="mb-2 flex items-center justify-between">
            <AiMark label={`${modeLabel[aiResult.mode]} · ${aiResult.provider === 'local' ? 'heuristic' : aiResult.provider}`} />
            <div className="flex items-center gap-1">
              {aiResult.mode === 'rewrite' || aiResult.mode === 'shorten' || aiResult.mode === 'clearer' ? (
                <button className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[12.5px] font-medium text-accent-fg" onClick={() => applyAi('replace')}><Check className="h-3.5 w-3.5" /> Replace selection</button>
              ) : null}
              <button className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[12.5px] font-medium hover:bg-surface-2" onClick={() => applyAi('insert')}><ArrowDownToLine className="h-3.5 w-3.5" /> Insert as AI block</button>
              <button className="rounded-lg p-1 text-fg-3 hover:text-fg" onClick={() => setAiResult(null)} aria-label="Discard"><X className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-[14px] leading-relaxed">{aiResult.text}</div>
          <p className="mt-2 text-[11.5px] text-fg-3">Nothing changes in your note until you choose an action.</p>
        </div>
      ) : null}
    </div>
  )
}

/**
  Formatting bar for phones and tablets, where there are no keyboard shortcuts.
  Sticks to the top of the scroll area while the note is being edited; buttons
  keep the editor focused so the on-screen keyboard stays open.
*/
function MobileToolbar({ editor, onUpload }: { editor: Editor; onUpload: () => void }) {
  const [, force] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    editor.on('transaction', force)
    return () => { editor.off('transaction', force) }
  }, [editor])
  const keep = (e: React.MouseEvent) => e.preventDefault()
  const B = ({ active, label, onClick, children }: { active?: boolean; label: string; onClick: () => void; children: React.ReactNode }) => (
    <button type="button" onMouseDown={keep} onClick={onClick} aria-label={label} title={label} className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition', active ? 'bg-surface-3 text-fg' : 'text-fg-2 active:bg-surface-2')}>
      {children}
    </button>
  )
  return (
    <div className="no-scrollbar sticky top-0 z-20 -mx-5 mb-2 flex items-center gap-0.5 overflow-x-auto border-b border-border bg-bg/95 px-3 py-1 backdrop-blur md:hidden">
      <B label="Bold" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="h-[18px] w-[18px]" /></B>
      <B label="Italic" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="h-[18px] w-[18px]" /></B>
      <B label="Heading" active={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 className="h-[18px] w-[18px]" /></B>
      <B label="Bullet list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List className="h-[18px] w-[18px]" /></B>
      <B label="Task list" active={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()}><ListTodo className="h-[18px] w-[18px]" /></B>
      <B label="Quote" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote className="h-[18px] w-[18px]" /></B>
      <B label="Link" active={editor.isActive('link')} onClick={() => { const url = window.prompt('Link URL', editor.getAttributes('link').href ?? 'https://'); if (url === null) return; if (!url) editor.chain().focus().unsetLink().run(); else editor.chain().focus().setLink({ href: url }).run() }}><Link2 className="h-[18px] w-[18px]" /></B>
      <B label="Add image" onClick={onUpload}><ImagePlus className="h-[18px] w-[18px]" /></B>
      <B label="Commands" onClick={() => editor.chain().focus().insertContent('/').run()}><SlashSquare className="h-[18px] w-[18px]" /></B>
      <span className="mx-1 h-5 w-px shrink-0 bg-border" />
      <B label="Undo" onClick={() => editor.chain().focus().undo().run()}><Undo2 className="h-[18px] w-[18px]" /></B>
      <B label="Redo" onClick={() => editor.chain().focus().redo().run()}><Redo2 className="h-[18px] w-[18px]" /></B>
    </div>
  )
}

function Tb({ children, active, ai, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; ai?: boolean }) {
  return (
    <button {...p} className={cx('inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[12px] font-medium transition', active ? 'bg-surface-3 text-fg' : ai ? 'text-accent hover:bg-accent-soft' : 'text-fg-2 hover:bg-surface-2 hover:text-fg')}>
      {children}
    </button>
  )
}

/** Convert plain/markdown-ish text from the AI into editor content. */
function textToContent(text: string): object[] {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim())
  const out: object[] = []
  let list: { type: string; items: object[] } | null = null
  const flush = () => { if (list) { out.push({ type: list.type, content: list.items }); list = null } }
  for (const l of lines) {
    const task = l.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/)
    const bullet = l.match(/^\s*[-*•]\s+(.*)$/)
    if (task) {
      if (!list || list.type !== 'taskList') { flush(); list = { type: 'taskList', items: [] } }
      list.items.push({ type: 'taskItem', attrs: { checked: task[1] !== ' ' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: task[2] }] }] })
    } else if (bullet) {
      if (!list || list.type !== 'bulletList') { flush(); list = { type: 'bulletList', items: [] } }
      list.items.push({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: bullet[1] }] }] })
    } else {
      flush()
      out.push({ type: 'paragraph', content: [{ type: 'text', text: l.trim() }] })
    }
  }
  flush()
  return out
}
