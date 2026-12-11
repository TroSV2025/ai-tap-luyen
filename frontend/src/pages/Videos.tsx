import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUser } from '../App'
import type { Criteria, RepRecord } from '../engine/engine'
import { api, EXERCISE_NAMES, fmtDate, fmtTime, upload } from '../lib/api'

type Compare = { phone_reps: number; server_reps: number; phone_score: number; server_score: number; phone_active_sec: number; server_active_sec: number; mismatch: boolean }
type Job = {
  id: number; exercise: string; attempt_id: number | null; class_id: number | null; student_id: number | null; student_name: string
  purpose: 'recheck' | 'label'; note: string; filename: string; size: number; status: string; error: string; model: string
  criteria_version: number | null; video_deleted: boolean; created_at: string; finished_at: string | null
  summary: { reps?: number; score?: number; compare?: Compare; warning?: string } | null
}
type Seg = { t: number; dur: number; ok: boolean; fault: string | null }
type Result = {
  frames: number; frames_with_person: number; duration_sec: number; active_sec: number; reps: number; quality: number; score: number
  faults: Record<string, number>; flags: { code: string; text: string; detail: string }[]; rep_log: (RepRecord | Seg)[]
  compare?: Compare; warning?: string; goal_type: string; goal_value: number
}
type Label = { rep_index: number; counted_ok: boolean; faults: Record<string, boolean> }
type JobFull = Job & { result: Result; labels: Label[]; video_url?: string }
type Klass = { id: number; code: string; name: string }
type Student = { id: number; full_name: string }
type CritMap = Record<string, { version: number; config: Criteria }>

const STATUS: Record<string, [string, string]> = {
  queued: ['Đang chờ', 'warn'], processing: ['Đang xử lý', 'warn'], done: ['Xong', 'ok'], failed: ['Lỗi', 'bad'], uploading: ['Đang tải lên', 'warn'],
}
const chip = (s: string) => <span className={`chip ${STATUS[s]?.[1] ?? ''}`}>{STATUS[s]?.[0] ?? s}</span>
const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`

export default function Videos() {
  const { jobId } = useParams()
  return jobId ? <JobDetail id={Number(jobId)} /> : <JobList />
}

function JobList() {
  const { user } = useUser()
  const [q] = useSearchParams()
  const nav = useNavigate()
  const attempt = q.get('attempt')
  const [jobs, setJobs] = useState<Job[]>([])
  const [classes, setClasses] = useState<Klass[]>([])
  const [roster, setRoster] = useState<Student[]>([])
  const [form, setForm] = useState({ exercise: q.get('exercise') ?? 'squat', purpose: user.role === 'expert' ? 'label' : 'recheck', class_id: q.get('class') ?? '', student_id: '', note: '' })
  const [file, setFile] = useState<File | null>(null)
  const [prog, setProg] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const isStudent = user.role === 'student'

  const load = () => api<Job[]>('/api/videos').then(setJobs).catch((e) => setErr(e.message))
  useEffect(() => {
    void load()
    if (!isStudent) api<Klass[]>('/api/classes').then(setClasses).catch(() => {})
  }, [])
  // Tự làm mới khi còn video đang chờ hoặc đang xử lý
  useEffect(() => {
    if (!jobs.some((j) => j.status === 'queued' || j.status === 'processing')) return
    const id = setTimeout(load, 5000)
    return () => clearTimeout(id)
  }, [jobs])
  useEffect(() => {
    if (form.class_id) api<{ roster: Student[] }>(`/api/classes/${form.class_id}`).then((k) => setRoster(k.roster)).catch(() => setRoster([]))
    else setRoster([])
  }, [form.class_id])

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('')
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    fd.append('exercise', form.exercise)
    fd.append('purpose', attempt ? 'recheck' : form.purpose)
    fd.append('note', form.note)
    if (attempt) fd.append('attempt_id', attempt)
    else {
      if (form.class_id) fd.append('class_id', form.class_id)
      if (form.student_id) fd.append('student_id', form.student_id)
    }
    try {
      setProg(0)
      const j = await upload<Job>('/api/videos', fd, setProg)
      nav(`/video/${j.id}`)
    } catch (e) { setErr((e as Error).message) } finally { setProg(null) }
  }

  return (
    <main>
      <h1>{isStudent ? 'Khiếu nại bằng video' : 'Video chấm lại và gán nhãn'}</h1>
      <p className="lead">
        Máy chủ chạy mô hình nhận dạng tư thế chính xác hơn mô hình trên điện thoại, chấm lại theo cùng tiêu chí, và so với kết quả trên điện thoại.
        {!isStudent && ' Video gán nhãn giúp chuyên gia hiệu chỉnh ngưỡng chấm.'} Video được tự xoá sau một thời gian; máy chủ chỉ giữ khung xương và kết quả.
      </p>
      {err && <p className="err" role="alert">{err}</p>}
      {(!isStudent || attempt) && (
        <form className="card form" onSubmit={submit} style={{ marginBottom: 16 }}>
          <h2>Gửi video</h2>
          {attempt && <p className="note">Video cho lượt tập số {attempt}. Quay một người, thấy rõ toàn thân, đúng góc như hướng dẫn của bài.</p>}
          <div className="form inline">
            <label>Bài<select value={form.exercise} onChange={(e) => setForm({ ...form, exercise: e.target.value })} disabled={!!attempt}>
              {Object.entries(EXERCISE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            {!attempt && (
              <>
                <label>Mục đích<select value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })}>
                  <option value="recheck">Chấm lại</option><option value="label">Gán nhãn để hiệu chỉnh tiêu chí</option></select></label>
                <label>Lớp<select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value, student_id: '' })}>
                  <option value="">{user.role === 'teacher' && form.purpose === 'recheck' ? 'Chọn lớp' : 'Không gắn lớp'}</option>
                  {classes.map((k) => <option key={k.id} value={k.id}>{k.code} · {k.name}</option>)}</select></label>
                <label>Sinh viên<select value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })} disabled={!roster.length}>
                  <option value="">Không ghi tên</option>{roster.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></label>
              </>
            )}
          </div>
          <label>Tệp video (mp4, mov, webm)<input type="file" accept="video/*" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required /></label>
          <label>Ghi chú<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={attempt ? 'Vì sao bạn cho rằng kết quả chưa đúng' : 'Không bắt buộc'} /></label>
          <div className="row">
            <button className="pri" disabled={!file || prog !== null}>{prog !== null ? `Đang tải lên ${Math.round(prog * 100)}%` : 'Gửi lên máy chủ'}</button>
            {file && <span className="note">{file.name} · {mb(file.size)}</span>}
          </div>
        </form>
      )}
      <section className="card">
        <h2>Đã gửi</h2>
        {!jobs.length ? <p className="empty">Chưa có video nào.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>#</th><th>Bài</th><th>Sinh viên</th><th>Mục đích</th><th>Trạng thái</th><th className="num">Máy chủ</th><th>So với điện thoại</th><th>Gửi lúc</th></tr></thead>
            <tbody>{jobs.map((j) => (
              <tr key={j.id}>
                <td><Link to={`/video/${j.id}`}>{j.id}</Link></td>
                <td>{EXERCISE_NAMES[j.exercise]}</td>
                <td>{j.student_name || '—'}</td>
                <td>{j.purpose === 'label' ? 'Gán nhãn' : 'Chấm lại'}</td>
                <td>{chip(j.status)}{j.error && <div className="note">{j.error}</div>}</td>
                <td className="num">{j.summary?.score !== undefined ? <><b>{j.summary.score}</b> điểm · {j.summary.reps} lần</> : ''}</td>
                <td>{j.summary?.compare ? (j.summary.compare.mismatch ? <span className="chip bad">Lệch</span> : <span className="chip ok">Khớp</span>) : ''}</td>
                <td>{fmtDate(j.created_at)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </main>
  )
}

function JobDetail({ id }: { id: number }) {
  const { user } = useUser()
  const [job, setJob] = useState<JobFull | null>(null)
  const [cfg, setCfg] = useState<Criteria | null>(null)
  const [labels, setLabels] = useState<Record<number, Label>>({})
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const vid = useRef<HTMLVideoElement>(null)
  const canLabel = user.role === 'expert' || user.role === 'admin' || user.role === 'teacher'

  const load = async () => {
    try {
      const j = await api<JobFull>(`/api/videos/${id}`)
      setJob(j)
      setLabels(Object.fromEntries(j.labels.map((l) => [l.rep_index, l])))
    } catch (e) { setErr((e as Error).message) }
  }
  useEffect(() => { void load() }, [id])
  // Tên lỗi lấy theo đúng phiên bản tiêu chí đã dùng để chấm video
  useEffect(() => {
    if (!job || cfg) return
    const v = job.criteria_version
    const pick = (list: { version: number; config: Criteria }[]) => (list.find((c) => c.version === v) ?? list[0])?.config ?? null
    if (user.role === 'student') api<CritMap>('/api/criteria').then((c) => setCfg(c[job.exercise]?.config ?? null)).catch(() => {})
    else api<{ version: number; config: Criteria }[]>(`/api/criteria/${job.exercise}/versions`).then((l) => setCfg(pick(l))).catch(() => {})
  }, [job])
  useEffect(() => {
    if (!job || (job.status !== 'queued' && job.status !== 'processing')) return
    const t = setTimeout(load, 4000)
    return () => clearTimeout(t)
  }, [job])

  if (err) return <main><p className="err">{err}</p><Link to="/video">Quay lại</Link></main>
  if (!job) return <main><p className="note">Đang tải…</p></main>
  const r = job.result
  const isHold = cfg?.type === 'hold'
  const faultName = (k: string) => cfg?.faults.find((f) => f.key === k)?.label ?? k
  const seek = (t: number) => { if (vid.current) { vid.current.currentTime = Math.max(0, t - 0.3); void vid.current.play() } }
  const setL = (i: number, patch: Partial<Label>) => setLabels((L) => {
    const rep = r.rep_log[i] as RepRecord
    const base: Label = L[i] ?? { rep_index: i, counted_ok: true, faults: Object.fromEntries((cfg?.faults ?? []).map((f) => [f.key, rep.faults.includes(f.key)])) }
    return { ...L, [i]: { ...base, ...patch, faults: { ...base.faults, ...(patch.faults ?? {}) } } }
  })
  const labelAll = () => { r.rep_log.forEach((_, i) => { if (!labels[i]) setL(i, {}) }) }
  const save = async () => {
    setErr(''); setMsg('')
    try {
      await api(`/api/videos/${id}/labels`, { method: 'PUT', body: { labels: Object.values(labels) } })
      setMsg(`Đã lưu nhãn cho ${Object.keys(labels).length} lần. Xem đề xuất ngưỡng trong trang Tiêu chí.`)
      await load()
    } catch (e) { setErr((e as Error).message) }
  }
  const retry = async () => { await api(`/api/videos/${id}/retry`, { method: 'POST' }); await load() }

  return (
    <main>
      <p><Link to="/video">← Tất cả video</Link></p>
      <div className="row"><h1 style={{ margin: 0 }}>Video #{job.id} · {EXERCISE_NAMES[job.exercise]}</h1>{chip(job.status)}</div>
      <p className="lead">{job.student_name && `${job.student_name} · `}{job.purpose === 'label' ? 'Gán nhãn' : 'Chấm lại'}{job.attempt_id ? ` · lượt tập số ${job.attempt_id}` : ''}{job.model ? ` · mô hình ${job.model}, tiêu chí v${job.criteria_version}` : ''}</p>
      {job.note && <p className="note">Ghi chú: {job.note}</p>}
      {job.status === 'queued' && <p className="card">Video đang chờ trong hàng đợi. Trang tự cập nhật.</p>}
      {job.status === 'processing' && <p className="card">Máy chủ đang xử lý video. Thường mất khoảng bằng độ dài video.</p>}
      {job.status === 'failed' && <p className="card err">Không xử lý được: {job.error} {user.role !== 'student' && !job.video_deleted && <button className="small" onClick={retry}>Xử lý lại</button>}</p>}
      {msg && <p className="card" role="status">{msg}</p>}
      <div className="two">
        <section className="card">
          {job.video_url ? <video ref={vid} src={job.video_url} controls playsInline style={{ width: '100%', borderRadius: 10, background: '#000' }} />
            : <p className="note">Video đã được xoá theo thời hạn lưu. Kết quả và khung xương vẫn còn.</p>}
        </section>
        {job.status === 'done' && r && (
          <section className="card">
            <h2>Máy chủ chấm</h2>
            <p><b style={{ fontSize: 28 }}>{r.score}</b> điểm · {isHold ? `giữ đúng ${fmtTime(r.active_sec)}` : `${r.reps} lần`} · chất lượng {r.quality}</p>
            <p className="note">Video {fmtTime(r.duration_sec)} · thấy người tập ở {Math.round((100 * r.frames_with_person) / Math.max(1, r.frames))}% khung hình</p>
            {r.warning && <p className="err">{r.warning}</p>}
            {r.compare && (
              <table><tbody>
                <tr><th /><th className="num">Điện thoại</th><th className="num">Máy chủ</th></tr>
                <tr><td>{isHold ? 'Giữ đúng (giây)' : 'Số lần'}</td><td className="num">{isHold ? Math.round(r.compare.phone_active_sec) : r.compare.phone_reps}</td><td className="num">{isHold ? Math.round(r.compare.server_active_sec) : r.compare.server_reps}</td></tr>
                <tr><td>Điểm</td><td className="num">{r.compare.phone_score}</td><td className="num">{r.compare.server_score}</td></tr>
                <tr><td colSpan={3}>{r.compare.mismatch ? <span className="chip bad">Lệch đáng kể: lượt tập đã được gắn cờ để giảng viên xem lại</span> : <span className="chip ok">Khớp với điện thoại</span>}</td></tr>
              </tbody></table>
            )}
            {r.flags.length > 0 && <ul>{r.flags.map((f) => <li key={f.code}>{f.text}{f.detail ? ` (${f.detail})` : ''}</li>)}</ul>}
          </section>
        )}
      </div>

      {job.status === 'done' && r && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="row"><h2 style={{ margin: 0 }}>{isHold ? 'Các đoạn giữ' : 'Từng lần'}</h2><span className="sp" />
            {canLabel && !isHold && r.rep_log.length > 0 && <><button className="small" onClick={labelAll}>Gán nhãn theo máy cho mọi lần</button><button className="pri small" onClick={save} disabled={!Object.keys(labels).length}>Lưu nhãn</button></>}
          </div>
          {canLabel && !isHold && <p className="note">Bấm thời điểm để xem lại lần đó. Đánh dấu lỗi mà bạn thấy thật sự có (không phải theo máy), và bỏ chọn "Là một lần hợp lệ" nếu máy đếm nhầm. Nhãn dùng để đề xuất ngưỡng mới cho tiêu chí.</p>}
          <div className="scroll"><table>
            <thead><tr><th>#</th><th>Thời điểm</th><th className="num">Thời lượng</th><th>Máy chấm</th>{canLabel && !isHold && <><th>Là một lần hợp lệ</th>{cfg?.faults.map((f) => <th key={f.key}>{f.label}</th>)}</>}</tr></thead>
            <tbody>{r.rep_log.map((x, i) => {
              const rep = x as RepRecord, seg = x as Seg
              const L = labels[i]
              return (
                <tr key={i} className={L ? 'labelled' : ''}>
                  <td>{i + 1}</td>
                  <td><button className="small ghost" onClick={() => seek(x.t)} disabled={!job.video_url}>{fmtTime(x.t)}</button></td>
                  <td className="num">{x.dur.toFixed(1)}s</td>
                  <td>{isHold ? (seg.ok ? <span className="chip ok">Đúng</span> : <span className="chip bad">{faultName(seg.fault ?? '')}</span>)
                    : rep.faults.length ? rep.faults.map((k) => <span key={k} className="chip bad">{faultName(k)}</span>) : <span className="chip ok">Đúng</span>}</td>
                  {canLabel && !isHold && (
                    <>
                      <td><input type="checkbox" aria-label={`Lần ${i + 1} hợp lệ`} checked={L ? L.counted_ok : true} onChange={(e) => setL(i, { counted_ok: e.target.checked })} /></td>
                      {cfg?.faults.map((f) => (
                        <td key={f.key}>
                          <input type="checkbox" aria-label={`Lần ${i + 1}: ${f.label}`} checked={L ? !!L.faults[f.key] : rep.faults.includes(f.key)} onChange={(e) => setL(i, { faults: { [f.key]: e.target.checked } })} />
                          {rep.m?.[f.key] !== undefined && <div className="note">{rep.m[f.key]}</div>}
                        </td>
                      ))}
                    </>
                  )}
                </tr>
              )
            })}</tbody>
          </table></div>
        </section>
      )}
    </main>
  )
}
