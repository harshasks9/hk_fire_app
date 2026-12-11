import { describe, expect, it } from 'vitest'
import { appendDoc } from '@/lib/notes'

describe('appendDoc (meeting capture merged into prep notes)', () => {
  it('keeps the prep blocks as they are and appends the capture', () => {
    const prep = { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Agenda' }] }, { type: 'image', attrs: { src: '/api/attachments/a1' } }, { type: 'paragraph' }] }
    const cap = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Decided to ship' }] }] }
    const out = appendDoc(prep, cap)
    expect(out.content).toHaveLength(3)
    expect(out.content[0]).toEqual(prep.content[0])
    expect(out.content[1]).toEqual(prep.content[1])
    expect(JSON.stringify(out.content[2])).toContain('Decided to ship')
  })
  it('never returns an empty document', () => {
    expect(appendDoc(null, { type: 'doc', content: [] }).content).toEqual([{ type: 'paragraph' }])
  })
})
