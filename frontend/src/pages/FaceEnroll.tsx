import { useEffect, useRef, useState } from 'react'
import { useUser } from '../App'
import { api } from '../lib/api'
import { faces, loadFace, openCamera, stopCamera } from '../lib/vision'

const STEPS = [
  { text: 'Nhìn thẳng vào camera', ok: (y: number) => Math.abs(y) < 0.1 },
  { text: 'Quay mặt hơi sang trái', ok: (y: number) => y < -0.1 && y > -0.35 },
  { text: 'Quay mặt hơi sang phải', ok: (y: number) => y > 0.1 && y < 0.35 },
  { text: 'Nhìn thẳng, hơi ngẩng lên', ok: (y: number) => Math.abs(y) < 0.12 },
  { text: 'Nhìn thẳng lần nữa', ok: (y: number) => Math.abs(y) < 0.1 },
]

export default function FaceEnroll() {
  const { user, refresh } = useUser()
  const [consent, setConsent] = useState(user.consent_face)
  const [guardian, setGuardian] = useState(user.guardian_consent)
  const [step, setStep] = useState(-1)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const stop = useRef(false)
  useEffect(() => () => { stop.current = true; stopCamera(stream.current) }, [])

  if (user.role !== 'student') return <main><p className="empty">Chỉ tài khoản sinh viên đăng ký khuôn mặt.</p></main>

  const saveConsent = async (c: boolean) => {
    setErr('')
    try {
      await api('/api/faces/consent', { body: { consent: c, guardian } })
      setConsent(c)
      await refresh()
    } catch (e) { setErr((e as Error).message) }
  }

  const run = async () => {
    setErr(''); setStep(0); setMsg('Đang mở camera và tải mô hình…')
    try {
      stream.current = await openCamera(video.current!)
      const fa = await loadFace()
      const vectors: number[][] = []
      for (let i = 0; i < STEPS.length && !stop.current; i++) {
        setStep(i); setMsg(STEPS[i].text)
        let got = false
        const t0 = performance.now()
        while (!got && !stop.current) {
          if (performance.now() - t0 > 25000) throw new Error('Quá thời gian, hãy thử lại nơi đủ sáng')
          const hs = await faces(fa, video.current!)
          if (hs.length !== 1) { setMsg(hs.length ? 'Chỉ một người trong khung' : `Không thấy khuôn mặt. ${STEPS[i].text}`); continue }
          if (hs[0].box.w < 90) { setMsg('Lại gần camera hơn một chút'); continue }
          if (!STEPS[i].ok(hs[0].yaw)) { setMsg(STEPS[i].text); continue }
          vectors.push(Array.from(hs[0].descriptor))
          got = true
          await new Promise((r) => setTimeout(r, 500))
        }
      }
      setMsg('Đang lưu…')
      await api('/api/faces/enroll', { body: { vectors } })
      await refresh()
      setMsg('Đã đăng ký. Giảng viên sẽ đối chiếu với ảnh thẻ trước khi dùng cho bài kiểm tra.')
    } catch (e) { setErr((e as Error).name === 'NotAllowedError' ? 'Bạn chưa cho phép dùng camera.' : (e as Error).message) }
    setStep(-1)
    stopCamera(stream.current)
  }

  const remove = async () => { await api('/api/faces/me', { method: 'DELETE' }); await refresh(); setMsg('Đã xoá dữ liệu khuôn mặt.') }

  return (
    <main>
      <h1>Đăng ký khuôn mặt</h1>
      <p className="lead">Dùng để xác thực đúng người khi làm bài kiểm tra. Hệ thống chỉ lưu dãy số đặc trưng đã mã hoá, không lưu ảnh. Bạn có thể rút lại đồng ý bất cứ lúc nào; khi đó dữ liệu bị xoá và bạn kiểm tra trực tiếp với giảng viên.</p>
      <div className="two">
        <section className="stage nomirror">
          <video ref={video} muted playsInline style={{ transform: 'scaleX(-1)' }} />
          {step >= 0 && <div className="hud"><span>Bước {step + 1}/{STEPS.length}: {msg}</span></div>}
        </section>
        <aside className="card form" style={{ alignContent: 'start' }}>
          <p style={{ margin: 0 }}>Trạng thái: {user.face ? (user.face.approved ? <span className="chip ok">Đã đăng ký, đã duyệt</span> : <span className="chip warn">Đã đăng ký, chờ giảng viên duyệt</span>) : <span className="chip">Chưa đăng ký</span>}</p>
          <label style={{ display: 'flex', gap: 8, alignItems: 'start', color: 'var(--ink)' }}>
            <input type="checkbox" checked={consent} style={{ width: 22, minHeight: 22 }} onChange={(e) => saveConsent(e.target.checked)} />
            Tôi đồng ý cho nhà trường dùng đặc trưng khuôn mặt của tôi để xác thực khi làm bài kiểm tra thể chất.
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'start', color: 'var(--ink)' }}>
            <input type="checkbox" checked={guardian} style={{ width: 22, minHeight: 22 }} onChange={(e) => setGuardian(e.target.checked)} />
            Nếu tôi chưa đủ 18 tuổi: cha mẹ hoặc người giám hộ của tôi đã đồng ý.
          </label>
          {guardian !== user.guardian_consent && consent && <button onClick={() => saveConsent(true)}>Lưu xác nhận giám hộ</button>}
          {err && <p className="err" role="alert">{err}</p>}
          {msg && step < 0 && <p>{msg}</p>}
          <button className="pri" disabled={!consent || step >= 0} onClick={run}>{user.face ? 'Đăng ký lại' : 'Bắt đầu chụp (5 góc)'}</button>
          {user.face && <button onClick={remove}>Xoá dữ liệu khuôn mặt</button>}
        </aside>
      </div>
    </main>
  )
}
