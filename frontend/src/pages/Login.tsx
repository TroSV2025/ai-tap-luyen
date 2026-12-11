import { useState, type FormEvent } from 'react'
import { api, setToken, type User } from '../lib/api'

export default function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [username, setU] = useState('')
  const [password, setP] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      const r = await api<{ token: string; user: User }>('/api/auth/login', { body: { username, password } })
      setToken(r.token)
      onLogin(r.user)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <main>
      <form className="card form login" onSubmit={submit}>
        <h1>AI <span style={{ color: 'var(--acc)' }}>tập luyện</span></h1>
        <p className="note" style={{ margin: 0 }}>Đăng nhập bằng tài khoản nhà trường cấp.</p>
        <label>Tên đăng nhập (mã sinh viên hoặc mã giảng viên)
          <input value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" required autoFocus />
        </label>
        <label>Mật khẩu
          <input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />
        </label>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="pri" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
      </form>
    </main>
  )
}
