import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useUser } from '../App'
import { api } from '../lib/api'
import { isOffline } from '../lib/offline'
import { cacheModels, persist, prefetchData } from '../lib/prefetch'

export type Klass = { id: number; code: string; name: string; teacher: string; teacher_id: number; students: number }

export default function Classes() {
  const { user } = useUser()
  const [list, setList] = useState<Klass[] | null>(null)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [teacher, setTeacher] = useState('')
  const [err, setErr] = useState('')
  const [dl, setDl] = useState('')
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

  const download = async () => {
    setErr(''); setDl('Đang lưu dữ liệu lớp…')
    try {
      await persist()
      const n = await prefetchData()
      setDl(`Đã lưu ${n} lớp. Đang tải mô hình nhận dạng…`)
      await cacheModels((d, t) => setDl(`Đã lưu ${n} lớp. Đang tải mô hình nhận dạng ${d}/${t}…`))
      setDl(`Xong. Điện thoại này đã sẵn sàng mở buổi tập cho ${n} lớp khi không có mạng. Nên tải lại mỗi khi danh sách lớp hoặc tiêu chí thay đổi.`)
    } catch (e) { setDl(''); setErr((e as Error).message) }
  }

  return (
    <main>
      <h1>{user.role === 'admin' ? 'Tất cả lớp' : 'Lớp của tôi'}</h1>
      <p className="lead">Chọn một lớp để thêm sinh viên, giao bài, xem kết quả hoặc mở buổi tập trên lớp.</p>
      <section className="card row" style={{ marginBottom: 16 }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <b>Dùng ở sân tập không có mạng</b>
          <div className="note">Trước khi ra sân, bấm nút này khi còn mạng. Điện thoại lưu danh sách lớp, tiêu chí và mô hình nhận dạng (khoảng 30 MB). Ở sân, kết quả được lưu trên máy và tự gửi khi có mạng lại. Trên điện thoại, chọn "Thêm vào màn hình chính" để mở như một ứng dụng.</div>
          {dl && <div className="note" role="status" style={{ marginTop: 6 }}>{dl}</div>}
        </div>
        <button onClick={download} disabled={isOffline() || (!!dl && !dl.startsWith('Xong'))}>Tải về để dùng không có mạng</button>
      </section>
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
