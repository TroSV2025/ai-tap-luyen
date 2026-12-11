// Gọi API máy chủ, kèm mã đăng nhập.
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

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {}
  const tok = getToken()
  if (tok) headers.Authorization = `Bearer ${tok}`
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(path, { method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined })
  if (res.status === 401 && tok) { setToken(null); location.href = '/dang-nhap' }
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) {
    const d = data?.detail
    throw new ApiError(res.status, typeof d === 'string' ? d : Array.isArray(d) ? 'Dữ liệu chưa hợp lệ: ' + d.map((x: { loc: string[] }) => x.loc.at(-1)).join(', ') : 'Có lỗi xảy ra')
  }
  return data as T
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
  submitted: 'Đã nộp', flagged: 'Cần xem lại', pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', rejected: 'Không công nhận',
}
export const ROLE_NAMES: Record<Role, string> = { admin: 'Quản trị', teacher: 'Giảng viên', expert: 'Chuyên gia', student: 'Sinh viên' }

export const fmtTime = (sec: number) => { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '')
