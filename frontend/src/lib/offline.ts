// Dùng không cần mạng: lưu bản sao dữ liệu đã tải (lớp, danh sách, tiêu chí) và hàng chờ kết quả chưa gửi.
// Dữ liệu nằm trong IndexedDB của trình duyệt trên điện thoại, theo từng tài khoản.

const DB = 'tl_offline'
const STORES = ['cache', 'outbox'] as const
type Store = (typeof STORES)[number]

let dbP: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  dbP ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s) }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  return dbP
}

async function tx<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(store, mode).objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const idbGet = <T>(store: Store, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>)
export const idbSet = (store: Store, key: string, val: unknown) => tx(store, 'readwrite', (s) => s.put(val, key))
export const idbDel = (store: Store, key: string) => tx(store, 'readwrite', (s) => s.delete(key))
export const idbAll = <T>(store: Store) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>)
export const idbClear = (store: Store) => tx(store, 'readwrite', (s) => s.clear())

// ---------- trạng thái mạng ----------
type Listener = () => void
const listeners = new Set<Listener>()
export const onNetChange = (f: Listener) => { listeners.add(f); return () => { listeners.delete(f) } }
const emit = () => listeners.forEach((f) => f())
let offlineFlag = typeof navigator !== 'undefined' ? !navigator.onLine : false
export const isOffline = () => offlineFlag
export function setOffline(v: boolean) {
  if (v !== offlineFlag) { offlineFlag = v; emit() }
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { setOffline(false); void syncOutbox() })
  window.addEventListener('offline', () => setOffline(true))
}

// ---------- hàng chờ ----------
export type OutboxItem = {
  id: string // cũng là client_id gửi lên máy chủ, để gửi lại không bị lưu trùng
  path: string
  body: Record<string, unknown>
  title: string // mô tả cho người dùng, ví dụ "Squat · 12 sinh viên · lớp GDTC-01"
  created: string
  owner: string // tài khoản đã tạo kết quả; chỉ gửi khi đúng tài khoản đó đăng nhập
  tries: number
  error?: string
}

export const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`)

export async function enqueue(path: string, body: Record<string, unknown>, title: string, owner: string): Promise<OutboxItem> {
  const id = (body.client_id as string) ?? newId()
  const item: OutboxItem = { id, path, body: { ...body, client_id: id }, title, owner, created: new Date().toISOString(), tries: 0 }
  await idbSet('outbox', id, item)
  emit()
  return item
}

// Gửi hàm qua biến để tránh phụ thuộc vòng với api.ts
let sender: ((path: string, body: unknown) => Promise<unknown>) | null = null
let ownerOf: () => string = () => ''
export const setSender = (f: (path: string, body: unknown) => Promise<unknown>, owner: () => string) => { sender = f; ownerOf = owner }

/** Kết quả đang chờ gửi của tài khoản đang đăng nhập. */
export const pending = async () => (await idbAll<OutboxItem>('outbox')).filter((i) => i.owner === ownerOf())

let syncing: Promise<{ sent: number; failed: number }> | null = null
/** Gửi lần lượt các kết quả đang chờ. Lỗi mạng thì dừng, lỗi dữ liệu thì giữ lại kèm lý do. */
export function syncOutbox(): Promise<{ sent: number; failed: number }> {
  syncing ??= (async () => {
    let sent = 0, failed = 0
    if (!sender || !ownerOf()) return { sent, failed }
    for (const item of await pending()) {
      try {
        await sender(item.path, item.body)
        await idbDel('outbox', item.id)
        sent++
      } catch (e) {
        if (isNetworkError(e)) break
        const status = (e as { status?: number }).status ?? 0
        if (status === 401) break // hết phiên đăng nhập: giữ nguyên, gửi sau khi đăng nhập lại
        await idbSet('outbox', item.id, { ...item, tries: item.tries + 1, error: (e as Error).message })
        failed++
      }
    }
    emit()
    return { sent, failed }
  })().finally(() => { syncing = null })
  return syncing
}

export const isNetworkError = (e: unknown) => e instanceof TypeError || (e as { network?: boolean })?.network === true
