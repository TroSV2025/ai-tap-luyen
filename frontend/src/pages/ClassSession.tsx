import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { PoseLandmarker } from '@mediapipe/tasks-vision'
import type { Criteria } from '../engine/engine'
import type { Pose } from '../engine/measures'
import { WorkoutSession, type Goal } from '../engine/session'
import { Tracker, type Person } from '../engine/tracker'
import { api, EXERCISE_NAMES, fmtTime, submitOrQueue } from '../lib/api'
import { detect, drawPose, faces, loadFace, loadPose, openCamera, setVoice, speak, stopCamera, voiceOn } from '../lib/vision'
import type { Assignment } from './StudentHome'

type Student = { id: number; username: string; full_name: string }
type CritMap = Record<string, { version: number; config: Criteria }>
type Row = { p: Person; s: WorkoutSession | null }

const shortName = (full: string) => full.trim().split(/\s+/).at(-1) ?? full

export default function ClassSession() {
  const { classId } = useParams()
  const [roster, setRoster] = useState<Student[]>([])
  const [className, setClassName] = useState('')
  const [assigns, setAssigns] = useState<Assignment[]>([])
  const [crit, setCrit] = useState<CritMap | null>(null)
  const [exercise, setExercise] = useState('squat')
  const [goal, setGoal] = useState<Goal>({ type: 'reps', value: 10 })
  const [assignId, setAssignId] = useState<number | null>(null)
  const [source, setSource] = useState<'none' | 'camera' | 'video'>('none')
  const [running, setRunning] = useState(false)
  const [ended, setEnded] = useState(false)
  const [rows, setRows] = useState<Row[]>([])
  const [log, setLog] = useState<string[]>([])
  const [naming, setNaming] = useState<Person | null>(null)
  const [useFace, setUseFace] = useState(false)
  const [voice, setVoiceState] = useState(voiceOn)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState('')
  const [elapsed, setElapsed] = useState(0)

  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const lm = useRef<PoseLandmarker | null>(null)
  const tracker = useRef(new Tracker())
  const sessions = useRef(new Map<number, WorkoutSession>())
  const bubbles = useRef(new Map<number, { text: string; until: number }>())
  const runningRef = useRef(false)
  const raf = useRef(0)
  const t0 = useRef(0)

  useEffect(() => {
    api<{ name: string; roster: Student[] }>(`/api/classes/${classId}`).then((k) => { setRoster(k.roster); setClassName(k.name) }).catch((e) => setErr(e.message))
    api<Assignment[]>(`/api/classes/${classId}/assignments`).then((a) => setAssigns(a.filter((x) => x.kind === 'practice'))).catch(() => {})
    api<CritMap>('/api/criteria').then(setCrit).catch((e) => setErr(e.message))
    return () => { cancelAnimationFrame(raf.current); stopCamera(stream.current) }
  }, [classId])

  const cfg = crit?.[exercise]?.config
  const nameOf = (p: Person) => (p.studentId ? shortName(roster.find((s) => s.id === p.studentId)?.full_name ?? p.label) : p.label)

  const loop = (mirrored: boolean) => {
    const v = video.current!, c = canvas.current!, g = c.getContext('2d')!
    let last = performance.now(), lastVT = -1, faceAt = 0, faceBusy = false, uiAt = 0
    const tick = () => {
      raf.current = requestAnimationFrame(tick)
      if (v.readyState < 2 || !lm.current || v.paused) return
      const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000)
      last = now
      if (c.width !== v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight }
      const W = c.width
      g.save(); if (mirrored) { g.translate(W, 0); g.scale(-1, 1) } g.drawImage(v, 0, 0, W, c.height); g.restore()
      if (v.currentTime === lastVT) return
      lastVT = v.currentTime
      let dets
      try { dets = detect(lm.current, v, now) } catch { return }
      const tr = tracker.current
      tr.update(dets, now)
      if (tr.log.length) { const l = tr.log.splice(0); setLog((x) => [...l, ...x].slice(0, 40)) }
      for (const t of tr.tracks) {
        if (!t.person || t.seen !== now) continue
        const p = t.person
        let s = sessions.current.get(p.id)
        if (!s && cfg) { s = new WorkoutSession(cfg, goal); sessions.current.set(p.id, s) }
        if (s && runningRef.current) {
          const cue = s.update(t.P, dt, 1)
          if (cue) {
            const n = nameOf(p)
            const text = cue.kind === 'praise' || cue.kind === 'done' ? `${n}, ${cue.text}` : `${n} ơi, ${cue.text}`
            speak(text)
            bubbles.current.set(p.id, { text, until: now + 2600 })
            setLog((x) => [text, ...x].slice(0, 40))
          }
        }
        const P: Pose = mirrored ? t.P.map((q) => ({ ...q, x: W - q.x })) : t.P
        const b = bubbles.current.get(p.id)
        drawPose(g, P, p.color, `${nameOf(p)} · ${s ? (s.isHold ? fmtTime(s.held) : s.reps.length + ' lần') : ''}`, b && b.until > now ? b.text : undefined)
      }
      // Gắn khuôn mặt cho từng người khoảng mỗi giây (nếu bật), giúp nhận lại chính xác hơn
      if (useFaceRef.current && !faceBusy && now - faceAt > 1000) {
        faceBusy = true; faceAt = now
        loadFace().then((fa) => faces(fa, v)).then((hs) => { for (const h of hs) tr.attachFace(h.box, h.descriptor) }).catch(() => {}).finally(() => { faceBusy = false })
      }
      if (now - uiAt > 300) {
        uiAt = now
        if (runningRef.current) setElapsed((now - t0.current) / 1000)
        setRows(tr.persons.map((p) => ({ p, s: sessions.current.get(p.id) ?? null })))
      }
    }
    tick()
  }
  const useFaceRef = useRef(useFace); useFaceRef.current = useFace

  const begin = async (kind: 'camera' | 'video', file?: File) => {
    setErr('')
    try {
      if (!cfg) throw new Error('Chưa tải được tiêu chí')
      speak('')
      const v = video.current!
      if (kind === 'camera') stream.current = await openCamera(v)
      else { v.srcObject = null; v.src = URL.createObjectURL(file!); v.loop = true; v.muted = true; await v.play() }
      lm.current = await loadPose()
      tracker.current.faceOn = useFace
      setSource(kind)
      loop(kind === 'camera')
    } catch (e) { setErr((e as Error).name === 'NotAllowedError' ? 'Chưa cho phép dùng camera.' : (e as Error).message) }
  }

  const startSession = () => {
    sessions.current.clear()
    for (const p of tracker.current.persons) sessions.current.set(p.id, new WorkoutSession(cfg!, goal))
    t0.current = performance.now()
    runningRef.current = true
    setRunning(true); setEnded(false); setSaved('')
    speak(`Bắt đầu! ${goal.type === 'reps' ? `Mỗi bạn ${goal.value} lần` : `Tập trong ${fmtTime(goal.value)}`}`)
  }
  const endSession = () => { runningRef.current = false; setRunning(false); setEnded(true); speak('Kết thúc buổi tập.') }

  const save = async () => {
    setErr('')
    const entries = rows.filter((r) => r.p.studentId && r.s).map((r) => ({ student_id: r.p.studentId, ...r.s!.payload() }))
    if (!entries.length) { setErr('Chưa gán tên sinh viên cho ai, nên chưa có kết quả để lưu.'); return }
    try {
      const body = { class_id: Number(classId), assignment_id: assignId, exercise, criteria_version: crit![exercise].version, goal_type: goal.type, goal_value: goal.value, entries }
      const r = await submitOrQueue('/api/attempts/semi', body, `${EXERCISE_NAMES[exercise]} · ${entries.length} sinh viên · ${className}`)
      setSaved(r
        ? `Đã lưu ${entries.length} kết quả. Kết quả ở trạng thái chờ xác nhận trong tab Kết quả của lớp.`
        : `Chưa có mạng: đã lưu ${entries.length} kết quả trên máy này, sẽ tự gửi khi có mạng. Đừng đăng xuất trước khi gửi xong.`)
    } catch (e) { setErr((e as Error).message) }
  }

  const clickStage = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = canvas.current!, r = c.getBoundingClientRect()
    let x = ((e.clientX - r.left) / r.width) * c.width
    const y = ((e.clientY - r.top) / r.height) * c.height
    if (source === 'camera') x = c.width - x
    const t = tracker.current.trackAt(x, y)
    if (t?.person) setNaming(t.person)
  }

  const assign = (p: Person, sid: number | null) => {
    const prev = tracker.current.persons.find((q) => q !== p && q.studentId === sid && sid)
    if (prev) prev.studentId = null // một sinh viên chỉ gắn với một người trong khung
    p.studentId = sid
    setNaming(null)
    setRows(tracker.current.persons.map((q) => ({ p: q, s: sessions.current.get(q.id) ?? null })))
  }

  const pickAssignment = (id: string) => {
    const a = assigns.find((x) => x.id === Number(id))
    setAssignId(a ? a.id : null)
    if (a) { setExercise(a.exercise); setGoal({ type: a.goal_type, value: a.goal_value }) }
  }

  const used = new Set(rows.map((r) => r.p.studentId).filter(Boolean))
  return (
    <main>
      <p className="note" style={{ margin: 0 }}><Link to={`/lop/${classId}`}>← {className}</Link></p>
      <h1>Buổi tập trên lớp</h1>
      <p className="lead">Chế độ bán tự động: hệ thống phát hiện từng người và đặt mã tạm; chạm vào một người trên khung hình để gán tên sinh viên. Kết quả được lưu ở trạng thái chờ bạn xác nhận.</p>
      {err && <p className="err" role="alert">{err}</p>}
      {saved && <p className="card" role="status">{saved}</p>}

      <div className="two">
        <section>
          <div className="stage">
            <video ref={video} style={{ display: 'none' }} playsInline muted />
            <canvas ref={canvas} width={1280} height={720} onClick={clickStage} style={{ position: 'static', transform: 'none', cursor: 'pointer' }} aria-label="Khung hình buổi tập, chạm vào người để gán tên" />
            {source === 'none' && <div className="big" style={{ fontSize: 22 }}>Chọn bài rồi mở camera hoặc tải video</div>}
            {running && <div className="hud"><span>{goal.type === 'time' ? `Còn ${fmtTime(goal.value - elapsed)}` : `Đã tập ${fmtTime(elapsed)}`}</span></div>}
          </div>
          <h3 style={{ marginTop: 16 }}>Nhật ký</h3>
          <ul className="note" style={{ maxHeight: 220, overflow: 'auto', paddingLeft: 18 }}>{log.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </section>

        <aside className="card" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
          <div className="form">
            <label>Gắn với bài đã giao (không bắt buộc)
              <select value={assignId ?? ''} onChange={(e) => pickAssignment(e.target.value)} disabled={running}>
                <option value="">Không gắn</option>
                {assigns.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
              </select>
            </label>
            <div className="form inline">
              <label>Bài<select value={exercise} disabled={running || !!assignId || source !== 'none'} onChange={(e) => { setExercise(e.target.value); if (e.target.value === 'plank') setGoal({ type: 'time', value: 30 }) }}>
                {Object.entries(EXERCISE_NAMES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label>Mục tiêu<select value={goal.type} disabled={running || !!assignId || exercise === 'plank'} onChange={(e) => setGoal({ type: e.target.value as Goal['type'], value: e.target.value === 'reps' ? 10 : 60 })}>
                <option value="reps">Số lần</option><option value="time">Giây</option></select></label>
              <label>Giá trị<input type="number" min={1} value={goal.value} disabled={running || !!assignId} onChange={(e) => setGoal({ ...goal, value: Math.max(1, +e.target.value) })} /></label>
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ink)' }}>
              <input type="checkbox" checked={useFace} style={{ width: 22, minHeight: 22 }} onChange={(e) => { setUseFace(e.target.checked); tracker.current.faceOn = e.target.checked }} />
              Dùng khuôn mặt để nhận lại người ra vào khung (chỉ khi cả lớp đã đồng ý)
            </label>
          </div>
          {source === 'none' && (
            <div className="row">
              <button className="pri" onClick={() => begin('camera')} disabled={!cfg}>Mở camera</button>
              <label className="btn">Tải video lên<input type="file" accept="video/*" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && begin('video', e.target.files[0])} /></label>
            </div>
          )}
          {source !== 'none' && (
            <div className="row">
              {!running ? <button className="pri" onClick={startSession}>{ended ? 'Bắt đầu lại' : 'Bắt đầu tính'}</button> : <button className="pri" onClick={endSession}>Kết thúc</button>}
              <button onClick={() => { setVoice(!voice); setVoiceState(!voice) }}>{voice ? 'Tắt giọng nói' : 'Bật giọng nói'}</button>
              {ended && <button className="pri" onClick={save}>Lưu kết quả</button>}
            </div>
          )}

          {rows.length === 0 ? <p className="empty">Chưa phát hiện ai trong khung.</p> : rows.map(({ p, s }) => (
            <div key={p.id} className="person" style={{ ['--c' as string]: p.color }}>
              <div className="row">
                <b>{p.studentId ? roster.find((x) => x.id === p.studentId)?.full_name : p.label}</b>
                <span className="note">{p.active ? 'trong khung' : 'đã rời khung'}</span>
                <span className="sp" />
                <button className="small" onClick={() => setNaming(p)}>{p.studentId ? 'Đổi tên' : 'Gán tên'}</button>
              </div>
              {s && <div className="note">{s.isHold ? `Giữ đúng ${fmtTime(s.held)}` : `${s.reps.length} lần`} · hoàn thành {Math.round(s.completion * 100)}% · điểm tạm {Math.round(s.score)}{s.done ? ' · xong' : ''}</div>}
              {s && <div className="bar"><i style={{ width: `${Math.round(s.completion * 100)}%`, background: p.color }} /></div>}
            </div>
          ))}
          {ended && rows.some((r) => !r.p.studentId) && <p className="note">Người chưa gán tên sẽ không được lưu.</p>}
        </aside>
      </div>

      {naming && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Gán tên" onClick={(e) => e.target === e.currentTarget && setNaming(null)}>
          <div className="card form">
            <h2>Gán tên cho {naming.label}</h2>
            <select autoFocus defaultValue={naming.studentId ?? ''} onChange={(e) => assign(naming, e.target.value ? Number(e.target.value) : null)}>
              <option value="">Giữ mã tạm ({naming.label})</option>
              {roster.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.username}){used.has(s.id) && naming.studentId !== s.id ? ' · đang gán cho người khác' : ''}</option>)}
            </select>
            <button onClick={() => setNaming(null)}>Đóng</button>
          </div>
        </div>
      )}
    </main>
  )
}
