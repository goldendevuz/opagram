import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformWithOxc } from 'vite'

// the server's Node cannot run TypeScript itself; vite is already here to strip the types
const source = readFileSync(new URL('../src/lib/seen.ts', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'seen.ts')
const { afterRead, markSeen, needsRecount, recount, recountQueue, saveMark, marks, seenUpTo, setGhost, withSeen } = await import(`data:text/javascript,${encodeURIComponent(code)}`)

const mem = new Map()
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) }
const chat = (o = {}) => ({ id: 'a', kind: 'user', unread: 4, previewId: 100, previewOut: false, readInboxMaxId: 50, ...o })

test('my last message means everything before it was seen', () => {
  const c = withSeen(chat({ previewOut: true }))
  assert.deepEqual([c.unread, seenUpTo(c), c.readInboxMaxId], [0, 100, 50])
  assert.equal(withSeen(chat()).unread, 4)
})

test('a local mark hides the chat until something newer arrives', () => {
  assert.equal(withSeen(chat(), 100).unread, 0)
  const newer = withSeen(chat({ unread: 6, previewId: 120 }), 100)
  assert.equal(needsRecount(newer), true)
  assert.equal(recount(newer, [{ id: 120, out: false }, { id: 110, out: false }], 100).unread, 2)
})

test('only messages after an earlier reply are counted', () => {
  const page = [{ id: 100, out: false }, { id: 90, out: true }, { id: 80, out: false }]
  assert.equal(recount(chat(), page, 100).unread, 1)
  assert.equal(recount(chat({ unread: 500 }), [{ id: 100, out: false }], 1).unread, 500)
  assert.equal(needsRecount(chat({ kind: 'channel' })), false)
})

test('ghost mode sends no receipt and keeps the server position', async () => {
  const sent = []
  const backend = { readUpTo: async (...a) => sent.push(a) }
  setGhost(true)
  await markSeen(backend, 'a', 100)
  assert.deepEqual([sent.length, marks().a, afterRead(chat(), 100, 0).readInboxMaxId], [0, 100, 50])
  setGhost(false)
  await markSeen(backend, 'a', 100)
  assert.deepEqual([sent.length, afterRead(chat(), 100, 0).readInboxMaxId], [1, 100])
  saveMark('a', 10)
  assert.equal(marks().a, 100)
})

test('a chat marked up to its newest message stays read after a reload, whatever the server counts', () => {
  assert.equal(withSeen(chat({ unread: 3, readInboxMaxId: 100 }), 100).unread, 0)
  assert.equal(withSeen(chat({ unread: 3, readInboxMaxId: 120 }), 100).unread, 0)
})

test('chats marked here are always recounted, however many other unread chats come first', () => {
  const others = Array.from({ length: 60 }, (_, i) => chat({ id: `o${i}` }))
  const marked = Array.from({ length: 50 }, (_, i) => withSeen(chat({ id: `m${i}`, previewId: 120 }), 100))
  const queue = recountQueue([...others, ...marked])
  assert.equal(queue.filter((c) => c.id.startsWith('m')).length, 50)
  assert.equal(recountQueue(others).length, 40)
})
