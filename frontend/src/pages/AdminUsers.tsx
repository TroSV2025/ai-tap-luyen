import { useEffect, useState, type FormEvent } from 'react'
import { api, ROLE_NAMES, type Role, type User } from '../lib/api'

const SAMPLE = 'username,full_name,role,password,class_code\nsv101,Nguyễn Văn A,student,MatKhauTam123,GDTC-01\ngv02,Trần Thị B,teacher,MatKhauTam123,'

export default function AdminUsers() {
  const [list, setList] = useState<User[]>([])
  const [role, setRole] = useState('')
  const [csv, setCsv] = useState('')
  const [form, setForm] = useState({ username: '', full_name: '', role: 'student' as Role, password: '' })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const load = () => api<User[]>(`/api/users${role ? `?role=${role}` : ''}`).then(setList).catch((e) => setErr(e.message))
  useEffect(() => { void load() }, [role])

  const run = async (fn: () => Promise<void>) => { setErr(''); setMsg(''); try { await fn(); await load() } catch (e) { setErr((e as Error).message) } }
  const create = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api('/api/users', { body: form }); setMsg(`Đã tạo ${form.username}.`); setForm({ ...form, username: '', full_name: '', password: '' }) }) }
  const doImport = () => run(async () => {
    const r = await api<{ created: number; updated: number; errors: string[] }>('/api/users/import', { body: { csv } })
    setMsg(`Đã tạo ${r.created}, cập nhật ${r.updated}.${r.errors.length ? ' Lỗi: ' + r.errors.join('; ') : ''}`)
  })
  const toggle = (u: User) => run(async () => { await api(`/api/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }) })
  const reset = (u: User) => run(async () => {
    const pw = Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6).toUpperCase()
    await api(`/api/users/${u.id}`, { method: 'PATCH', body: { password: pw } })
    setMsg(`Mật khẩu mới của ${u.username}: ${pw} (hãy chuyển cho người dùng và nhắc họ đổi).`)
  })

  return (
    <main>
      <h1>Tài khoản</h1>
      <p className="lead">Tạo tài khoản cho sinh viên, giảng viên và chuyên gia, hoặc nhập cả danh sách từ tệp CSV (mở Excel, lưu dạng CSV UTF-8, rồi dán vào đây).</p>
      {err && <p className="err" role="alert">{err}</p>}
      {msg && <p className="card" role="status">{msg}</p>}
      <div className="two">
        <section className="card form">
          <h2>Nhập danh sách</h2>
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={SAMPLE} />
          <div className="row"><button className="pri" onClick={doImport} disabled={!csv.trim()}>Nhập</button><button onClick={() => setCsv(SAMPLE)}>Điền mẫu</button></div>
          <p className="note">Cột class_code không bắt buộc; nếu có, sinh viên được thêm vào lớp đó. Tài khoản đã tồn tại được cập nhật họ tên và vai trò, không đổi mật khẩu.</p>
        </section>
        <form className="card form" onSubmit={create}>
          <h2>Tạo một tài khoản</h2>
          <label>Tên đăng nhập<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required /></label>
          <label>Họ tên<input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required /></label>
          <label>Vai trò<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>{Object.entries(ROLE_NAMES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Mật khẩu (ít nhất 8 ký tự)<input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} /></label>
          <button className="pri">Tạo</button>
        </form>
      </div>
      <section className="card" style={{ marginTop: 16 }}>
        <div className="row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Danh sách ({list.length})</h2><span className="sp" />
          <select value={role} onChange={(e) => setRole(e.target.value)} style={{ width: 'auto' }}><option value="">Mọi vai trò</option>{Object.entries(ROLE_NAMES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
        <div className="scroll"><table>
          <thead><tr><th>Tên đăng nhập</th><th>Họ tên</th><th>Vai trò</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{list.map((u) => (
            <tr key={u.id}><td>{u.username}</td><td>{u.full_name}</td><td>{ROLE_NAMES[u.role]}</td>
              <td>{u.active ? <span className="chip ok">Hoạt động</span> : <span className="chip bad">Đã khoá</span>}</td>
              <td className="row"><button className="small" onClick={() => toggle(u)}>{u.active ? 'Khoá' : 'Mở khoá'}</button><button className="small" onClick={() => reset(u)}>Đặt lại mật khẩu</button></td></tr>
          ))}</tbody>
        </table></div>
      </section>
    </main>
  )
}
