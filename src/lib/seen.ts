// What this device considers seen, on top of what the Telegram server knows.
// The server only learns about reading when some app sends a receipt; apps with
// a "ghost mode" never do, so their reading is invisible here. Two things can
// still be told locally: a reply proves the chat was read, and the user can say so.
import type { Backend, Chat } from '../types'

const MARKS = 'opagram.seen'
const GHOST = 'opagram.ghost'

export const seenUpTo = (c: Chat) => Math.max(c.readInboxMaxId, c.seenId ?? 0)

/** Seen up to id on this device only; the server position is left alone. */
export function see(c: Chat, id: number): Chat {
  if (id <= seenUpTo(c)) return c
  return { ...c, seenId: id, unread: id >= c.previewId ? 0 : c.unread }
}

/** A freshly loaded chat: apply this device's mark, and count my own last message as read. */
export function withSeen(c: Chat, mark = 0): Chat {
  const upTo = Math.max(mark, c.previewOut ? c.previewId : 0)
  const seen = see(c, upTo)
  // marked up to the newest message: nothing is unread, even if the server position is there already and it still counts
  return c.previewId > 0 && upTo >= c.previewId && seen.unread > 0 ? { ...seen, unread: 0 } : seen
}

/** Clears the badge on this device only, and remembers it. */
export function markHere(c: Chat): Chat {
  saveMark(c.id, c.previewId)
  return { ...see(c, c.previewId), unread: 0 }
}

/** Recounts unread from the (newest `limit`) messages that follow seenUpTo(c). */
export function recount(c: Chat, page: { id: number; out: boolean }[], limit: number): Chat {
  const replied = Math.max(0, ...page.filter((m) => m.out).map((m) => m.id))
  // a full page without a reply in it: older unseen ones exist, the server count stands
  if (page.length >= limit && !replied) return c
  const floor = Math.max(seenUpTo(c), replied)
  const unread = Math.min(c.unread, page.filter((m) => !m.out && m.id > floor).length)
  return { ...c, unread, seenId: floor > c.readInboxMaxId ? floor : c.seenId }
}

/** Chats worth asking the server about: unread, and either marked here or replyable. */
export const needsRecount = (c: Chat) => c.unread > 0 && c.previewId > seenUpTo(c) && (c.kind !== 'channel' || (c.seenId ?? 0) > c.readInboxMaxId)

/** Chats marked here are never skipped; the others are limited to keep the requests few. */
export function recountQueue(list: Chat[], limit = 40): Chat[] {
  const need = list.filter(needsRecount)
  const marked = need.filter((c) => (c.seenId ?? 0) > c.readInboxMaxId)
  return [...marked, ...need.filter((c) => !marked.includes(c)).slice(0, Math.max(0, limit - marked.length))]
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* private mode: marks last until reload */
  }
}

export function marks(): Record<string, number> {
  try {
    return JSON.parse(stored(MARKS) ?? '{}')
  } catch {
    return {}
  }
}

export function saveMark(chatId: string, id: number) {
  const all = marks()
  if (id > (all[chatId] ?? 0)) store(MARKS, JSON.stringify({ ...all, [chatId]: id }))
}

export const ghostOn = () => stored(GHOST) === '1'
export const setGhost = (on: boolean) => store(GHOST, on ? '1' : null)
export const forgetSeen = () => {
  store(MARKS, null)
  store(GHOST, null)
}

/** The only door to "read": in ghost mode nothing leaves the device. */
export async function markSeen(backend: Backend, chatId: string, id: number): Promise<void> {
  saveMark(chatId, id)
  if (!ghostOn()) await backend.readUpTo(chatId, id).catch(() => undefined)
}

/** The chat row after this device read up to id. */
export function afterRead(c: Chat, id: number, unread: number): Chat {
  return ghostOn() ? { ...c, unread, seenId: Math.max(c.seenId ?? 0, id) } : { ...c, unread, readInboxMaxId: Math.max(c.readInboxMaxId, id) }
}
