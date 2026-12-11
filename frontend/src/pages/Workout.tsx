import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { PoseLandmarker } from '@mediapipe/tasks-vision'
import { useUser } from '../App'
import type { Criteria } from '../engine/engine'
import { neededJoints, visibleEnough, type Pose } from '../engine/measures'
import { WorkoutSession, type Goal } from '../engine/session'
import { bbox, type Det } from '../engine/tracker'
import { api, EXERCISE_NAMES, fmtTime, submitOrQueue } from '../lib/api'
import { isOffline } from '../lib/offline'
import { brightness, detect, drawPose, faces, loadFace, loadPose, openCamera, setVoice, speak, stopCamera, voiceOn } from '../lib/vision'
import { goalText, statusChip, type Assignment, type Attempt } from './StudentHome'

type CritMap = Record<string, { version: number; config: Criteria }>
type Phase = 'setup' | 'verify' | 'countdown' | 'live' | 'sending' | 'done'
const CHALLENGES = { blink: 'Chớp mắt hai lần', left: 'Quay mặt sang trái', right: 'Quay mặt sang phải' } as const
type Challenge = keyof typeof CHALLENGES

const firstName = (full: string) => full.trim().split(/\s+/).at(-1) ?? full
const mirror = (P: Pose, W: number): Pose => P.map((q) => ({ ...q, x: W - q.x }))
const area = (P: Pose) => { const [x0, y0, x1, y1] = bbox(P); return Math.max(0, x1 - x0) * Math.max(0, y1 - y0) }

export default function Workout() {
  const { user } = useUser()
  const { assignmentId } = useParams()
  const [crit, setCrit] = useState<CritMap | null>(null)
  const [assign, setAssign] = useState<Assignment | null>(null)
  const [exercise, setExercise] = useState('squat')
  const [goal, setGoal] = useState<Goal>({ type: 'reps', value: 10 })
  const [phase, setPhase] = useState<Phase>('setup')
  const [err, setErr] = useState('')
  const [checks, setChecks] = useState({ camera: false, light: false, body: false, single: false })
  const [hud, setHud] = useState({ reps: 0, time: 0, score: 0, status: '', cue: '', completion: 0 })
  const [verifyMsg, setVerifyMsg] = useState('')
  const [count, setCount] = useState(3)
  const [result, setResult] = useState<Attempt | null>(null)
  const [voice, setVoiceState] = useState(voiceOn)

  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const lm = useRef<PoseLandmarker | null>(null)
  const session = useRef<WorkoutSession | null>(null)
  const phaseRef = useRef<Phase>('setup')
  const tokens = useRef<string[]>([])
  const raf = useRef(0)
  const bubble = useRef<{ text: string; until: number } | null>(null)

  const isTest = assign?.kind === 'test'
  const cfg = crit?.[exercise]?.config
  phaseRef.current = phase

  useEffect(() => {
    api<CritMap>('/api/criteria').then(setCrit).catch((e) => setErr(e.message))
    if (assignmentId) api<Assignment>(`/api/assignments/${assignmentId}`).then((a) => {
      setAssign(a); setExercise(a.exercise); setGoal({ type: a.goal_type, value: a.goal_value })
    }).catch((e) => setErr(e.message))
    return () => { cancelAnimationFrame(raf.current); stopCamera(stream.current) }
  }, [assignmentId])

  useEffect(() => { if (exercise === 'plank' && !assign) setGoal({ type: 'time', value: 30 }) }, [exercise, assign])

  // Vòng lặp chính: chạy mô hình mỗi khung hình, kiểm tra điều kiện, cập nhật lượt tập
  const loop = () => {
    const v = video.current!, c = canvas.current!, g = c.getContext('2d')!
    let last = performance.now(), lastVT = -1, lightAt = 0, verifyAt = 0, need: number[] = []
    const tick = () => {
      raf.current = requestAnimationFrame(tick)
      if (v.readyState < 2 || !lm.current) return
      const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000)
      last = now
      if (c.width !== v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight }
      const W = c.width
      g.save(); g.translate(W, 0); g.scale(-1, 1); g.drawImage(v, 0, 0, W, c.height); g.restore()
      if (v.currentTime === lastVT) return
      lastVT = v.currentTime
      let dets: Det[] = []
      try { dets = detect(lm.current, v, now) } catch { return }
      const people = dets.filter((d) => d.P.filter((q) => (q.v ?? 1) > 0.5).length > 12)
      const main = people.sort((a, b) => area(b.P) - area(a.P))[0]?.P ?? null
      const s = session.current
      const ph = phaseRef.current
      if (s && !need.length) need = neededJoints(s.cfg as never)

      if (ph === 'setup' || ph === 'verify' || ph === 'countdown') {
        if (now - lightAt > 1000) { lightAt = now; const b = brightness(v); setChecks((x) => ({ ...x, light: b > 60 })) }
        const ok = !!main && visibleEnough(main, need.length ? need : neededJoints(cfgRef.current as never))
        setChecks((x) => (x.body === ok && x.single === (people.length === 1) && x.camera ? x : { ...x, camera: true, body: ok, single: people.length === 1 }))
        if (main) drawPose(g, mirror(main, W), ok ? '#2fbf71' : '#cfd3d8')
      }
      if (ph === 'live' && s) {
        const cue = s.update(main, dt, people.length)
        if (cue) {
          const name = firstName(user.full_name)
          const text = cue.kind === 'praise' || cue.kind === 'done' ? `${name}, ${cue.text}` : `${name} ơi, ${cue.text}`
          speak(text)
          bubble.current = { text, until: now + 2600 }
        }
        if (main) drawPose(g, mirror(main, W), '#e4572e', `${firstName(user.full_name)} · ${s.isHold ? fmtTime(s.held) : s.reps.length + ' lần'}`, bubble.current && bubble.current.until > now ? bubble.current.text : undefined)
        setHud({ reps: s.reps.length, time: s.elapsed, score: s.score, status: s.last?.text ?? '', cue: bubble.current?.text ?? '', completion: s.completion })
        // Bài kiểm tra: so khớp lại khuôn mặt khoảng mỗi 10 giây
        if (isTestRef.current && now - verifyAt > 10000) { verifyAt = now; void reverify() }
        if (s.done) void finish()
      }
    }
    tick()
  }
  const cfgRef = useRef(cfg); cfgRef.current = cfg
  const isTestRef = useRef(isTest); isTestRef.current = isTest

  const start = async () => {
    setErr('')
    try {
      if (!cfg) throw new Error('Chưa tải được tiêu chí chấm')
      speak('') // mở khoá giọng nói bằng thao tác của người dùng
      stream.current = await openCamera(video.current!)
      setChecks((x) => ({ ...x, camera: true }))
      lm.current = await loadPose()
      session.current = new WorkoutSession(cfg, goal)
      loop()
    } catch (e) { setErr((e as Error).name === 'NotAllowedError' ? 'Bạn chưa cho phép dùng camera.' : (e as Error).message) }
  }

  const reverify = async () => {
    try {
      const fa = await loadFace()
      const hits = await faces(fa, video.current!)
      if (hits.length !== 1) return
      const r = await api<{ token: string }>('/api/faces/verify', { body: { vector: Array.from(hits[0].descriptor), liveness: false } })
      tokens.current.push(r.token)
    } catch { /* bỏ qua, máy chủ sẽ gắn cờ nếu thiếu */ }
  }

  const verify = async () => {
    setPhase('verify'); setVerifyMsg('Đang tải mô hình khuôn mặt…')
    try {
      const fa = await loadFace()
      const keys = Object.keys(CHALLENGES) as Challenge[]
      const ch = keys[Math.floor(Math.random() * keys.length)]
      setVerifyMsg(`Nhìn thẳng vào camera, rồi: ${CHALLENGES[ch]}`)
      let blinks = 0, closed = false, passed = false
      const t0 = performance.now()
      while (performance.now() - t0 < 20000 && !passed) {
        const hits = await faces(fa, video.current!)
        if (hits.length !== 1) { setVerifyMsg(hits.length ? 'Chỉ một người được ở trong khung' : `Không thấy khuôn mặt. ${CHALLENGES[ch]}`); continue }
        const h = hits[0]
        if (ch === 'blink') {
          if (h.ear < 0.21) closed = true
          else if (closed && h.ear > 0.26) { closed = false; blinks++ }
          passed = blinks >= 2
        } else passed = ch === 'left' ? h.yaw < -0.18 : h.yaw > 0.18
        await new Promise((r) => setTimeout(r, 60))
      }
      if (!passed) throw new Error('Chưa qua bước kiểm tra người thật, hãy thử lại nơi đủ sáng')
      setVerifyMsg('Giữ nguyên, đang so khớp khuôn mặt…')
      let hit = null
      for (let i = 0; i < 20 && !hit; i++) { const hs = await faces(fa, video.current!); if (hs.length === 1 && Math.abs(hs[0].yaw) < 0.12) hit = hs[0] }
      if (!hit) throw new Error('Hãy nhìn thẳng vào camera rồi thử lại')
      const r = await api<{ match: boolean; token: string; approved: boolean }>('/api/faces/verify', { body: { vector: Array.from(hit.descriptor), liveness: true, challenge: ch } })
      if (!r.match) throw new Error('Khuôn mặt không khớp với hồ sơ đã đăng ký')
      tokens.current.push(r.token)
      countdown()
    } catch (e) { setPhase('setup'); setErr((e as Error).message) }
  }

  const countdown = () => {
    setPhase('countdown')
    let n = 3
    setCount(n); speak('Chuẩn bị')
    const id = setInterval(() => {
      n--
      setCount(n)
      if (n <= 0) {
        clearInterval(id)
        session.current = new WorkoutSession(cfg!, goal)
        setPhase('live')
        speak(`Bắt đầu! ${goal.type === 'reps' ? goalText({ goal_type: goal.type, goal_value: goal.value }) : 'trong ' + fmtTime(goal.value)}`)
      }
    }, 1000)
  }

  const finishing = useRef(false)
  const finish = async () => {
    const s = session.current
    if (!s || finishing.current) return
    finishing.current = true
    setPhase('sending')
    try {
      const pl = s.payload()
      const body = { assignment_id: assign?.id ?? null, exercise, criteria_version: crit![exercise].version, goal_type: goal.type, goal_value: goal.value, face_tokens: tokens.current, source: 'live', ...pl }
      const faults: Record<string, number> = {}
      for (const r of s.reps) for (const f of r.faults) faults[f] = (faults[f] ?? 0) + 1
      // Tài khoản không phải sinh viên chỉ chạy thử: hiện kết quả tính trên máy, không lưu
      const local = {
        id: 0, assignment_id: null, student_id: user.id, student_name: user.full_name, exercise, criteria_version: body.criteria_version,
        id_mode: 'auto', goal_type: goal.type, goal_value: goal.value, duration_sec: pl.duration_sec, active_sec: pl.active_sec, reps: s.reps.length,
        quality: Math.round(s.quality * 10) / 10, completion: s.completion, score: s.score, faults, flags: [], status: 'submitted', review_note: '', created_at: new Date().toISOString(), face_checks: 0,
      }
      let r: Attempt = local
      if (user.role === 'student') {
        // Bài luyện tập: không có mạng thì lưu trên máy, gửi sau. Bài kiểm tra cần mạng để xác thực khuôn mặt.
        const sent = await submitOrQueue<Attempt>('/api/attempts', body, `${assign ? assign.title : 'Luyện tập tự do'} · ${EXERCISE_NAMES[exercise]}`)
        r = sent ?? { ...local, status: 'queued' }
      }
      setResult(r)
      speak(`${firstName(user.full_name)}, kết quả: ${r.score} điểm.`)
    } catch (e) { setErr((e as Error).message) }
    setPhase('done')
    cancelAnimationFrame(raf.current)
    stopCamera(stream.current)
  }

  const ready = checks.camera && checks.light && checks.body && checks.single
  const offlineTest = isTest && isOffline()
  const canStart = (user.role === 'student' || !assign) && !offlineTest
  const faceNeeded = isTest && !user.face

  return (
    <main>
      <div className="row" style={{ marginBottom: 6 }}>
        <h1 style={{ margin: 0 }}>{assign ? assign.title : 'Luyện tập tự do'}</h1>
        {isTest && <span className="chip warn">Bài kiểm tra</span>}
      </div>
      <p className="lead">
        {EXERCISE_NAMES[exercise]} · mục tiêu {goalText({ goal_type: goal.type, goal_value: goal.value })}
        {cfg ? ` · tiêu chí phiên bản ${crit![exercise].version}` : ''}
        {user.role !== 'student' ? ' · chế độ thử, kết quả không được lưu' : ''}
      </p>
      {offlineTest && <p className="card err">Bài kiểm tra cần có mạng để xác thực khuôn mặt. Bạn vẫn luyện tập được khi không có mạng.</p>}
      {faceNeeded && <p className="card err">Bài kiểm tra cần xác thực khuôn mặt. Hãy <Link to="/khuon-mat">đăng ký khuôn mặt</Link> trước, hoặc báo giảng viên để kiểm tra trực tiếp.</p>}
      {err && <p className="err" role="alert">{err}</p>}

      <div className="two">
        <section>
          <div className="stage">
            <video ref={video} style={{ display: 'none' }} />
            <canvas ref={canvas} width={1280} height={720} style={{ position: 'static', transform: 'none' }} aria-label="Hình từ camera kèm khung xương" />
            {phase === 'countdown' && <div className="big">{count > 0 ? count : 'Bắt đầu!'}</div>}
            {phase === 'verify' && <div className="big" style={{ fontSize: 26 }}>{verifyMsg}</div>}
            {phase === 'live' && <div className="hud"><span>{hud.status}</span></div>}
            {!checks.camera && phase === 'setup' && <div className="big" style={{ fontSize: 22 }}>Bấm "Mở camera" để bắt đầu</div>}
          </div>
        </section>

        <aside className="card" style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
          {phase === 'setup' && (
            <>
              {!assign && (
                <div className="form inline">
                  <label>Bài
                    <select value={exercise} onChange={(e) => setExercise(e.target.value)} disabled={checks.camera}>
                      {Object.keys(EXERCISE_NAMES).map((k) => <option key={k} value={k}>{EXERCISE_NAMES[k]}</option>)}
                    </select>
                  </label>
                  <label>Mục tiêu
                    <select value={goal.type} onChange={(e) => setGoal({ type: e.target.value as Goal['type'], value: e.target.value === 'reps' ? 10 : 60 })} disabled={exercise === 'plank' || checks.camera}>
                      <option value="reps">Số lần</option><option value="time">Thời gian (giây)</option>
                    </select>
                  </label>
                  <label>{goal.type === 'reps' ? 'Số lần' : 'Số giây'}
                    <input type="number" min={1} max={3600} value={goal.value} onChange={(e) => setGoal({ ...goal, value: Math.max(1, +e.target.value) })} disabled={checks.camera} />
                  </label>
                </div>
              )}
              <div>
                <h3>Chuẩn bị</h3>
                <p className="note" style={{ margin: '0 0 8px' }}>{cfg?.setup} Góc quay: {cfg?.view}.</p>
                <ul className="checklist">
                  <li className={checks.camera ? 'ok' : ''}>Camera đã bật</li>
                  <li className={checks.light ? 'ok' : ''}>Đủ ánh sáng</li>
                  <li className={checks.body ? 'ok' : ''}>Thấy rõ các khớp cần đo</li>
                  <li className={checks.single ? 'ok' : ''}>Chỉ một người trong khung</li>
                </ul>
              </div>
              <p className="note" style={{ margin: 0 }}>Hình ảnh được xử lý ngay trên máy này; chỉ kết quả và toạ độ khớp được gửi lên máy chủ. Dừng lại nếu thấy đau hoặc chóng mặt.</p>
              {!checks.camera
                ? <button className="pri" onClick={start} disabled={!cfg || faceNeeded}>Mở camera</button>
                : <button className="pri" disabled={!ready || !canStart} onClick={() => (isTest ? verify() : countdown())}>{isTest ? 'Xác thực khuôn mặt và bắt đầu' : 'Bắt đầu'}</button>}
            </>
          )}

          {(phase === 'live' || phase === 'countdown' || phase === 'verify') && (
            <>
              <div className="stats">
                <div className="stat"><b>{cfg?.type === 'hold' ? fmtTime(session.current?.held ?? 0) : hud.reps}</b><span>{cfg?.type === 'hold' ? 'giữ đúng' : 'lần'}</span></div>
                <div className="stat"><b>{fmtTime(goal.type === 'time' && cfg?.type !== 'hold' ? goal.value - hud.time : hud.time)}</b><span>{goal.type === 'time' && cfg?.type !== 'hold' ? 'còn lại' : 'đã tập'}</span></div>
                <div className="stat"><b>{Math.round(hud.score)}</b><span>điểm tạm</span></div>
              </div>
              <div className="bar" aria-label="Mức hoàn thành"><i style={{ width: `${Math.round(hud.completion * 100)}%` }} /></div>
              {hud.cue && <p className="card" style={{ margin: 0, padding: 10 }}>{hud.cue}</p>}
              <div className="row">
                <button onClick={() => { setVoice(!voice); setVoiceState(!voice) }}>{voice ? 'Tắt giọng nói' : 'Bật giọng nói'}</button>
                {phase === 'live' && <button className="pri" onClick={finish}>{isTest ? 'Nộp bài' : 'Kết thúc và nộp'}</button>}
              </div>
              {isTest && <p className="note">Bài kiểm tra không tạm dừng được. Khuôn mặt được so khớp lại khoảng mỗi 10 giây.</p>}
            </>
          )}

          {phase === 'sending' && <p>Đang gửi kết quả…</p>}
          {phase === 'done' && result && (
            <>
              <h2>Kết quả</h2>
              <div className="stats">
                <div className="stat"><b>{result.score}</b><span>điểm</span></div>
                <div className="stat"><b>{result.exercise === 'plank' ? fmtTime(result.active_sec) : result.reps}</b><span>{result.exercise === 'plank' ? 'giữ đúng' : 'lần'}</span></div>
                <div className="stat"><b>{Math.round(result.completion * 100)}%</b><span>hoàn thành</span></div>
              </div>
              <div className="note">Chất lượng động tác {result.quality}/100 · {statusChip(result.status)}</div>
              {Object.keys(result.faults).length > 0 && (
                <div className="row">{Object.entries(result.faults).map(([k, n]) => <span key={k} className="chip">{cfg?.faults.find((f) => f.key === k)?.label ?? k}: {n}</span>)}</div>
              )}
              {result.flags.length > 0 && (
                <div><b>Giảng viên sẽ xem lại vì:</b><ul>{result.flags.map((f) => <li key={f.code}>{f.text}{f.detail ? ` (${f.detail})` : ''}</li>)}</ul></div>
              )}
              <div className="row"><Link className="btn" to="/">Về trang chính</Link><button onClick={() => location.reload()}>Tập lượt mới</button></div>
            </>
          )}
          {phase === 'done' && !result && <button onClick={() => location.reload()}>Thử lại</button>}
        </aside>
      </div>
    </main>
  )
}
