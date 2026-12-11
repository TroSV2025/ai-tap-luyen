import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useUser } from '../App'
import { api, EXERCISE_NAMES, fmtDate, STATUS_NAMES } from '../lib/api'

export type Assignment = {
  id: number; class_id: number; class_name?: string; title: string; exercise: string; kind: 'practice' | 'test'
  goal_type: 'reps' | 'time'; goal_value: number; max_attempts: number; due_at: string | null
  my_attempts?: number; my_best?: { score: number; reps: number; status: string } | null
}
export type Attempt = {
  id: number; assignment_id: number | null; student_id: number; student_name: string; exercise: string; criteria_version: number
  id_mode: string; goal_type: string; goal_value: number; duration_sec: number; active_sec: number; reps: number
  quality: number; completion: number; score: number; faults: Record<string, number>; flags: { code: string; text: string; detail: string }[]
  status: string; review_note: string; created_at: string; face_checks: number
}
export const goalText = (a: { goal_type: string; goal_value: number }) => (a.goal_type === 'reps' ? `${a.goal_value} lần` : `${a.goal_value} giây`)
export const statusChip = (s: string) => <span className={`chip ${s === 'confirmed' || s === 'submitted' ? 'ok' : s === 'rejected' ? 'bad' : 'warn'}`}>{STATUS_NAMES[s] ?? s}</span>

export default function StudentHome() {
  const { user } = useUser()
  const [items, setItems] = useState<Assignment[] | null>(null)
  const [hist, setHist] = useState<Attempt[]>([])
  const [err, setErr] = useState('')
  useEffect(() => {
    api<Assignment[]>('/api/assignments/mine').then(setItems).catch((e) => setErr(e.message))
    api<Attempt[]>('/api/attempts/mine').then(setHist).catch(() => {})
  }, [])

  const now = Date.now()
  return (
    <main>
      <h1>Chào {user.full_name}</h1>
      <p className="lead">Bài được giao từ các lớp của bạn. Bài kiểm tra cần xác thực khuôn mặt và làm liền một lượt, không tạm dừng.</p>
      {!user.face && (
        <p className="card note" style={{ marginBottom: 16 }}>
          Bạn chưa đăng ký khuôn mặt. Bài kiểm tra cần bước này. <Link to="/khuon-mat">Đăng ký khuôn mặt</Link>.
          Nếu không đồng ý dùng khuôn mặt, hãy báo giảng viên để kiểm tra trực tiếp.
        </p>
      )}
      {err && <p className="err">{err}</p>}
      {items && !items.length && <p className="empty">Chưa có bài nào được giao. Bạn có thể <Link to="/luyen-tap">luyện tập tự do</Link>.</p>}
      <div className="grid">
        {items?.map((a) => {
          const late = a.due_at && new Date(a.due_at).getTime() < now
          const used = a.max_attempts && (a.my_attempts ?? 0) >= a.max_attempts
          return (
            <article className="card" key={a.id} style={{ display: 'grid', gap: 8 }}>
              <div className="row">
                <span className={`chip ${a.kind === 'test' ? 'warn' : ''}`}>{a.kind === 'test' ? 'Bài kiểm tra' : 'Bài tập'}</span>
                <span className="note">{a.class_name}</span>
              </div>
              <h3>{a.title}</h3>
              <div className="note">{EXERCISE_NAMES[a.exercise]} · mục tiêu {goalText(a)}{a.due_at ? ` · hạn ${fmtDate(a.due_at)}` : ''}</div>
              <div className="note">
                {a.my_best ? <>Tốt nhất: <b>{a.my_best.score}</b> điểm, {a.my_best.reps} lần · {statusChip(a.my_best.status)}</> : 'Chưa làm'}
                {a.max_attempts ? ` · đã dùng ${a.my_attempts}/${a.max_attempts} lượt` : ''}
              </div>
              {late ? <span className="chip bad">Đã quá hạn</span> : used ? <span className="chip">Hết lượt</span>
                : <Link className="btn pri" to={`/tap/${a.id}`}>{a.my_attempts ? 'Làm lại' : 'Bắt đầu'}</Link>}
            </article>
          )
        })}
      </div>

      <h2 style={{ marginTop: 32 }}>Lịch sử tập</h2>
      {!hist.length ? <p className="empty">Chưa có lượt tập nào.</p> : (
        <div className="card scroll">
          <table>
            <thead><tr><th>Thời điểm</th><th>Bài</th><th className="num">Số lần</th><th className="num">Chất lượng</th><th className="num">Điểm</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>
              {hist.map((h) => (
                <tr key={h.id}>
                  <td>{fmtDate(h.created_at)}</td>
                  <td>{EXERCISE_NAMES[h.exercise]}</td>
                  <td className="num">{h.exercise === 'plank' ? `${Math.round(h.active_sec)}s` : h.reps}</td>
                  <td className="num">{h.quality}</td>
                  <td className="num"><b>{h.score}</b></td>
                  <td>{statusChip(h.status)}</td>
                  <td>{(h.status === 'flagged' || h.status === 'rejected') && <Link className="btn small" to={`/video?attempt=${h.id}&exercise=${h.exercise}`}>Khiếu nại bằng video</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  )
}
