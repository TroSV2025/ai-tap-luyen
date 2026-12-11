import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useUser } from '../App'
import { api } from '../lib/api'

export type Klass = { id: number; code: string; name: string; teacher: string; teacher_id: number; students: number }

export default function Classes() {
  const { user } = useUser()
  const [list, setList] = useState<Klass[] | null>(null)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [teacher, setTeacher] = useState('')
  const [err, setErr] = useState('')
  const load = () => api<Klass[]>('/api/classes').then(setList).catch((e) => setErr(e.message))
  useEffect(() => { void load() }, [])

  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    try {
      await api('/api/classes', { body: { code, name, teacher_username: teacher || null } })
      setCode(''); setName(''); setTeacher('')
      await load()
    } catch (e) { setErr((e as Error).message) }
  }

  return (
    <main>
      <h1>{user.role === 'admin' ? 'Tất cả lớp' : 'Lớp của tôi'}</h1>
      <p className="lead">Chọn một lớp để thêm sinh viên, giao bài, xem kết quả hoặc mở buổi tập trên lớp.</p>
      {err && <p className="err">{err}</p>}
      {list && !list.length && <p className="empty">Chưa có lớp nào. Tạo lớp đầu tiên ở dưới.</p>}
      <div className="grid">
        {list?.map((k) => (
          <Link key={k.id} to={`/lop/${k.id}`} className="card" style={{ textDecoration: 'none', color: 'inherit' }}>
            <span className="chip">{k.code}</span>
            <h3 style={{ marginTop: 8 }}>{k.name}</h3>
            <div className="note">{k.students} sinh viên · {k.teacher}</div>
          </Link>
        ))}
      </div>
      <form className="card form inline" style={{ marginTop: 24 }} onSubmit={create}>
        <label>Mã lớp<input value={code} onChange={(e) => setCode(e.target.value)} required placeholder="GDTC-02" /></label>
        <label>Tên lớp<input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Giáo dục thể chất 02" /></label>
        {user.role === 'admin' && <label>Tên đăng nhập giảng viên<input value={teacher} onChange={(e) => setTeacher(e.target.value)} placeholder="gv01" /></label>}
        <button className="pri">Tạo lớp</button>
      </form>
    </main>
  )
}
