import { useState, type FormEvent } from 'react'
import { useUser } from '../App'
import { api, ROLE_NAMES } from '../lib/api'

export default function Account() {
  const { user } = useUser()
  const [oldPw, setOld] = useState('')
  const [newPw, setNew] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setMsg('')
    try {
      await api('/api/auth/password', { body: { old_password: oldPw, new_password: newPw } })
      setMsg('Đã đổi mật khẩu.'); setOld(''); setNew('')
    } catch (e) { setErr((e as Error).message) }
  }
  return (
    <main>
      <h1>Tài khoản của tôi</h1>
      <p className="lead">{user.full_name} · {user.username} · {ROLE_NAMES[user.role]}</p>
      <form className="card form" style={{ maxWidth: 460 }} onSubmit={submit}>
        <h2>Đổi mật khẩu</h2>
        <label>Mật khẩu hiện tại<input type="password" value={oldPw} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" required /></label>
        <label>Mật khẩu mới (ít nhất 8 ký tự)<input type="password" value={newPw} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" minLength={8} required /></label>
        {err && <p className="err">{err}</p>}
        {msg && <p role="status">{msg}</p>}
        <button className="pri">Đổi mật khẩu</button>
      </form>
    </main>
  )
}
