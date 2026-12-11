import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, download, EXERCISE_NAMES, fmtDate, fmtTime, STATUS_NAMES } from '../lib/api'
import { goalText, statusChip, type Assignment, type Attempt } from './StudentHome'

type Student = { id: number; username: string; full_name: string; consent_face: boolean; face: { samples: number; approved: boolean } | null }
type Detail = { id: number; code: string; name: string; teacher: string; students: number; roster: Student[] }
type Pending = { student_id: number; username: string; full_name: string; class: string; samples: number; created_at: string }

export default function ClassDetail() {
  const { classId } = useParams()
  const [tab, setTab] = useState<'roster' | 'assign' | 'results' | 'faces'>('results')
  const [k, setK] = useState<Detail | null>(null)
  const [assigns, setAssigns] = useState<Assignment[]>([])
  const [atts, setAtts] = useState<Attempt[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [filterA, setFilterA] = useState('')
  const [filterS, setFilterS] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  const load = async () => {
    try {
      setK(await api<Detail>(`/api/classes/${classId}`))
      setAssigns(await api<Assignment[]>(`/api/classes/${classId}/assignments`))
      const q = new URLSearchParams()
      if (filterA) q.set('assignment_id', filterA)
      if (filterS) q.set('status', filterS)
      setAtts(await api<Attempt[]>(`/api/classes/${classId}/attempts?${q}`))
      setPending(await api<Pending[]>('/api/faces/pending'))
    } catch (e) { setErr((e as Error).message) }
  }
  useEffect(() => { void load() }, [classId, filterA, filterS])

  // ---- sinh viên
  const [names, setNames] = useState('')
  const addStudents = async (e: FormEvent) => {
    e.preventDefault()
    const r = await api<{ added: number; missing: string[] }>(`/api/classes/${classId}/students`, { body: { usernames: names.split(/[\s,;]+/) } })
    setMsg(`Đã thêm ${r.added} sinh viên.${r.missing.length ? ` Không tìm thấy: ${r.missing.join(', ')}` : ''}`)
    setNames('')
    await load()
  }
  const removeStudent = async (s: Student) => {
    await api(`/api/classes/${classId}/students/${s.id}`, { method: 'DELETE' })
    await load()
  }

  // ---- giao bài
  const [form, setForm] = useState({ title: '', exercise: 'squat', kind: 'practice', goal_type: 'reps', goal_value: 15, max_attempts: 0, due_at: '' })
  const createAssign = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    try {
      await api(`/api/classes/${classId}/assignments`, { body: { ...form, due_at: form.due_at ? new Date(form.due_at).toISOString() : null } })
      setForm({ ...form, title: '' })
      setMsg('Đã giao bài.')
      await load()
    } catch (e) { setErr((e as Error).message) }
  }

  // ---- duyệt kết quả
  const review = async (a: Attempt, status: 'confirmed' | 'rejected') => {
    await api(`/api/attempts/${a.id}/review`, { body: { status, note: notes[a.id] ?? '' } })
    await load()
  }
  const [notes, setNotes] = useState<Record<number, string>>({})

  const approveFace = async (p: Pending) => { await api(`/api/faces/${p.student_id}/approve`, { method: 'POST' }); await load() }

  if (!k) return <main>{err ? <p className="err">{err}</p> : <p className="note">Đang tải…</p>}</main>
  const roster = new Set(k.roster.map((s) => s.id))
  const myPending = pending.filter((p) => k.roster.some((s) => s.username === p.username))
  const flagged = atts.filter((a) => a.status === 'flagged' || a.status === 'pending').length

  return (
    <main>
      <div className="row">
        <div>
          <span className="chip">{k.code}</span>
          <h1 style={{ marginTop: 6 }}>{k.name}</h1>
        </div>
        <span className="sp" />
        <Link className="btn pri" to={`/lop/${k.id}/buoi-tap`}>Mở buổi tập trên lớp</Link>
      </div>
      <p className="lead">{k.students} sinh viên · giảng viên {k.teacher}</p>
      {err && <p className="err">{err}</p>}
      {msg && <p className="note" role="status">{msg}</p>}

      <div className="tabs" role="tablist">
        {([['results', `Kết quả${flagged ? ` (${flagged} cần xem)` : ''}`], ['assign', 'Bài giao'], ['roster', 'Sinh viên'], ['faces', `Duyệt khuôn mặt${myPending.length ? ` (${myPending.length})` : ''}`]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'results' && (
        <section className="card">
          <div className="form inline" style={{ marginBottom: 12 }}>
            <label>Bài<select value={filterA} onChange={(e) => setFilterA(e.target.value)}><option value="">Tất cả</option>{assigns.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
            <label>Trạng thái<select value={filterS} onChange={(e) => setFilterS(e.target.value)}><option value="">Tất cả</option>{Object.entries(STATUS_NAMES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <button onClick={() => download(`/api/classes/${k.id}/results.csv${filterA ? `?assignment_id=${filterA}` : ''}`, `ket-qua-${k.code}.csv`)}>Tải CSV (mở bằng Excel)</button>
          </div>
          {!atts.length ? <p className="empty">Chưa có lượt tập nào.</p> : (
            <div className="scroll">
              <table>
                <thead><tr><th>Sinh viên</th><th>Bài</th><th className="num">Số lần</th><th className="num">Hoàn thành</th><th className="num">Chất lượng</th><th className="num">Điểm</th><th>Trạng thái</th><th>Định danh</th><th>Thời điểm</th><th /></tr></thead>
                <tbody>
                  {atts.map((a) => (
                    <Fragment key={a.id}>
                      <tr>
                        <td>{a.student_name}{!roster.has(a.student_id) && <span className="note"> (đã rời lớp)</span>}</td>
                        <td>{EXERCISE_NAMES[a.exercise]}<div className="note">{goalText(a)} · v{a.criteria_version}</div></td>
                        <td className="num">{a.exercise === 'plank' ? fmtTime(a.active_sec) : a.reps}</td>
                        <td className="num">{Math.round(a.completion * 100)}%</td>
                        <td className="num">{a.quality}</td>
                        <td className="num"><b>{a.score}</b></td>
                        <td>{statusChip(a.status)}{a.flags.length > 0 && <div className="note">{a.flags.length} cờ</div>}</td>
                        <td>{a.id_mode === 'auto' ? 'Tự động' : 'Bán tự động'}</td>
                        <td>{fmtDate(a.created_at)}</td>
                        <td><button className="small" onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? 'Đóng' : 'Xem'}</button></td>
                      </tr>
                      {open === a.id && (
                        <tr><td colSpan={10}>
                          <div style={{ display: 'grid', gap: 8 }}>
                            {a.flags.length > 0 && <div><b>Cờ cần xem:</b><ul style={{ margin: 4 }}>{a.flags.map((f) => <li key={f.code}>{f.text}{f.detail ? ` (${f.detail})` : ''}</li>)}</ul></div>}
                            <div className="note">Thời lượng {fmtTime(a.duration_sec)} · thời gian tập {fmtTime(a.active_sec)} · {a.face_checks} lần so khớp khuôn mặt</div>
                            {Object.keys(a.faults).length > 0 && <div className="row">{Object.entries(a.faults).map(([f, n]) => <span key={f} className="chip">{f}: {n}</span>)}</div>}
                            {a.review_note && <div className="note">Ghi chú: {a.review_note}</div>}
                            <div className="row">
                              <input placeholder="Ghi chú (không bắt buộc)" value={notes[a.id] ?? ''} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} style={{ maxWidth: 360 }} />
                              <button className="pri small" onClick={() => review(a, 'confirmed')}>Xác nhận</button>
                              <button className="small" onClick={() => review(a, 'rejected')}>Không công nhận</button>
                              <Link className="btn small" to={`/video?attempt=${a.id}&exercise=${a.exercise}&class=${classId}`}>Gửi video để máy chủ chấm lại</Link>
                            </div>
                          </div>
                        </td></tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'assign' && (
        <section style={{ display: 'grid', gap: 16 }}>
          <form className="card form inline" onSubmit={createAssign}>
            <label style={{ gridColumn: '1/-1' }}>Tên bài<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required placeholder="Squat 20 lần, tuần 3" /></label>
            <label>Bài tập<select value={form.exercise} onChange={(e) => setForm({ ...form, exercise: e.target.value, goal_type: e.target.value === 'plank' ? 'time' : form.goal_type })}>{Object.entries(EXERCISE_NAMES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label>Loại<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="practice">Bài tập (luyện tập)</option><option value="test">Bài kiểm tra (xác thực khuôn mặt)</option></select></label>
            <label>Mục tiêu<select value={form.goal_type} disabled={form.exercise === 'plank'} onChange={(e) => setForm({ ...form, goal_type: e.target.value })}><option value="reps">Số lần</option><option value="time">Thời gian (giây)</option></select></label>
            <label>{form.goal_type === 'reps' ? 'Số lần' : 'Số giây'}<input type="number" min={1} max={3600} value={form.goal_value} onChange={(e) => setForm({ ...form, goal_value: +e.target.value })} /></label>
            <label>Số lượt tối đa (0 = không giới hạn)<input type="number" min={0} max={20} value={form.max_attempts} onChange={(e) => setForm({ ...form, max_attempts: +e.target.value })} /></label>
            <label>Hạn nộp<input type="datetime-local" value={form.due_at} onChange={(e) => setForm({ ...form, due_at: e.target.value })} /></label>
            <button className="pri">Giao bài</button>
          </form>
          {!assigns.length ? <p className="empty">Chưa giao bài nào.</p> : (
            <div className="card scroll"><table>
              <thead><tr><th>Tên bài</th><th>Bài tập</th><th>Loại</th><th>Mục tiêu</th><th>Hạn nộp</th><th className="num">Lượt nộp</th></tr></thead>
              <tbody>{assigns.map((a) => (
                <tr key={a.id}><td>{a.title}</td><td>{EXERCISE_NAMES[a.exercise]}</td><td>{a.kind === 'test' ? 'Kiểm tra' : 'Bài tập'}</td><td>{goalText(a)}</td><td>{fmtDate(a.due_at) || 'Không'}</td>
                  <td className="num">{atts.filter((x) => x.assignment_id === a.id).length}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      )}

      {tab === 'roster' && (
        <section style={{ display: 'grid', gap: 16 }}>
          <form className="card form" onSubmit={addStudents}>
            <label>Thêm sinh viên theo tên đăng nhập (cách nhau bằng dấu phẩy hoặc xuống dòng)
              <textarea value={names} onChange={(e) => setNames(e.target.value)} style={{ minHeight: 80 }} placeholder="sv01, sv02" />
            </label>
            <button className="pri" disabled={!names.trim()}>Thêm vào lớp</button>
          </form>
          <div className="card scroll"><table>
            <thead><tr><th>Mã</th><th>Họ tên</th><th>Khuôn mặt</th><th /></tr></thead>
            <tbody>{k.roster.map((s) => (
              <tr key={s.id}><td>{s.username}</td><td>{s.full_name}</td>
                <td>{s.face ? (s.face.approved ? <span className="chip ok">Đã duyệt</span> : <span className="chip warn">Chờ duyệt</span>) : s.consent_face ? <span className="chip">Đồng ý, chưa chụp</span> : <span className="chip">Chưa đăng ký</span>}</td>
                <td><button className="small ghost" onClick={() => removeStudent(s)}>Xoá khỏi lớp</button></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {tab === 'faces' && (
        <section className="card">
          <p className="note">Đối chiếu sinh viên với ảnh thẻ (trực tiếp trên lớp hoặc qua phòng đào tạo) rồi bấm duyệt. Hệ thống không lưu ảnh khuôn mặt nên không hiển thị ảnh ở đây.</p>
          {!myPending.length ? <p className="empty">Không có hồ sơ nào chờ duyệt.</p> : (
            <table><thead><tr><th>Mã</th><th>Họ tên</th><th className="num">Số mẫu</th><th>Đăng ký lúc</th><th /></tr></thead>
              <tbody>{myPending.map((p) => (
                <tr key={p.student_id}><td>{p.username}</td><td>{p.full_name}</td><td className="num">{p.samples}</td><td>{fmtDate(p.created_at)}</td>
                  <td><button className="pri small" onClick={() => approveFace(p)}>Đã đối chiếu, duyệt</button></td></tr>
              ))}</tbody></table>
          )}
        </section>
      )}
    </main>
  )
}
