// Gọi API máy chủ, kèm mã đăng nhập. Khi mất mạng, yêu cầu đọc (GET) trả về bản đã lưu lần trước.
import { enqueue, idbGet, idbSet, isNetworkError, newId, setOffline, setSender } from './offline'
export type Role = 'admin' | 'teacher' | 'expert' | 'student'
export type User = {
  id: number; username: string; full_name: string; role: Role; active: boolean
  consent_face: boolean; guardian_consent: boolean; face?: { samples: number; approved: boolean } | null
}

const KEY = 'tl_token'
export const getToken = () => localStorage.getItem(KEY)
export const setToken = (t: string | null) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY))

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** Tên tài khoản đang đăng nhập, để bản lưu không lẫn giữa hai người dùng chung một máy. */
let owner = ''
export const setOwner = (u: string) => { owner = u }
export const getOwner = () => owner
const cacheKey = (path: string) => `${owner}|${path}`

/** Lấy bản đã lưu của một yêu cầu GET (dùng khi không có mạng). */
export const cached = <T>(path: string) => idbGet<{ at: string; data: T }>('cache', cacheKey(path))

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; noRedirect?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {}
  const tok = getToken()
  if (tok) headers.Authorization = `Bearer ${tok}`
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET')
  let res: Response
  try {
    res = await fetch(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined })
  } catch (e) {
    if (!isNetworkError(e)) throw e
    setOffline(true)
    if (method === 'GET') {
      const c = await cached<T>(path).catch(() => undefined)
      if (c) return c.data
      throw Object.assign(new ApiError(0, 'Không có mạng và chưa có bản lưu trên máy cho mục này'), { network: true })
    }
    throw Object.assign(new ApiError(0, 'Không có mạng'), { network: true })
  }
  setOffline(false)
  if (res.status === 401 && tok && !opts.noRedirect) { setToken(null); location.href = '/dang-nhap' }
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) {
    const d = data?.detail
    throw new ApiError(res.status, typeof d === 'string' ? d : Array.isArray(d) ? 'Dữ liệu chưa hợp lệ: ' + d.map((x: { loc: string[] }) => x.loc.at(-1)).join(', ') : 'Có lỗi xảy ra')
  }
  if (method === 'GET' && owner) void idbSet('cache', cacheKey(path), { at: new Date().toISOString(), data }).catch(() => {})
  return data as T
}

setSender((path, body) => api(path, { body, noRedirect: true }), () => owner)

/** Gửi kết quả; nếu không có mạng thì xếp vào hàng chờ trên máy và trả về null. */
export async function submitOrQueue<T>(path: string, body: Record<string, unknown>, title: string): Promise<T | null> {
  const withId = { client_id: newId(), finished_at: new Date().toISOString(), ...body }
  try {
    return await api<T>(path, { body: withId })
  } catch (e) {
    if (!isNetworkError(e)) throw e
    await enqueue(path, withId, title, owner)
    return null
  }
}

export async function download(path: string, filename: string) {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${getToken()}` } })
  if (!res.ok) throw new ApiError(res.status, 'Không tải được tệp')
  const url = URL.createObjectURL(await res.blob())
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  a.click()
  URL.revokeObjectURL(url)
}

export const EXERCISE_NAMES: Record<string, string> = {
  situp: 'Nằm ngửa gập bụng', pushup: 'Chống đẩy', squat: 'Squat', lunge: 'Lunge', plank: 'Plank',
}
export const STATUS_NAMES: Record<string, string> = {
  submitted: 'Đã nộp', flagged: 'Cần xem lại', pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', rejected: 'Không công nhận', queued: 'Chờ gửi (chưa có mạng)' }
export const ROLE_NAMES: Record<Role, string> = { admin: 'Quản trị', teacher: 'Giảng viên', expert: 'Chuyên gia', student: 'Sinh viên' }

export const fmtTime = (sec: number) => { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '')

/** Gửi tệp (multipart) kèm tiến độ tải lên, 0..1. */
export function upload<T>(path: string, form: FormData, onProgress?: (p: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', path)
    const tok = getToken()
    if (tok) xhr.setRequestHeader('Authorization', `Bearer ${tok}`)
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total) }
    xhr.onerror = () => reject(Object.assign(new ApiError(0, 'Không có mạng, chưa gửi được video'), { network: true }))
    xhr.onload = () => {
      let data: { detail?: unknown } | null = null
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null } catch { /* không phải JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T)
      else reject(new ApiError(xhr.status, typeof data?.detail === 'string' ? data.detail : xhr.status === 413 ? 'Video quá lớn' : 'Không gửi được video'))
    }
    xhr.send(form)
  })
}
