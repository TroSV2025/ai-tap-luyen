import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useUser } from '../App'
import type { Criteria, Fault } from '../engine/engine'
import { api, EXERCISE_NAMES, fmtDate } from '../lib/api'

type Suggest = { key: string; label: string; op: string; current: number; suggested: number | null; n_pos: number; n_neg: number; acc_current: number | null; acc_suggested: number | null }
type Calib = { version: number; faults: Suggest[]; labelled_reps: number; miscounted: number; min_each: number }
const pct = (x: number | null) => (x === null ? '' : `${Math.round(x * 100)}%`)
type Version = { exercise: string; version: number; status: string; config: Criteria; note: string; created_at: string; published_at: string | null }
const MEASURE_NAMES: Record<string, string> = {
  metric: 'Góc chính của bài', torso_lean: 'Độ nghiêng thân (độ)', hip_offset: 'Hông lệch khỏi đường vai–gót (tỉ lệ, + là võng)',
  knee_ankle_ratio: 'Khoảng cách hai gối / hai cổ chân', wrist_ear: 'Khoảng cách cổ tay–tai / chiều dài thân',
}

export default function CriteriaPage() {
  const { user } = useUser()
  const canEdit = user.role === 'expert' || user.role === 'admin'
  const [ex, setEx] = useState('squat')
  const [versions, setVersions] = useState<Version[]>([])
  const [draft, setDraft] = useState<Criteria | null>(null)
  const [note, setNote] = useState('')
  const [raw, setRaw] = useState(false)
  const [rawText, setRawText] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [cal, setCal] = useState<Calib | null>(null)

  const load = async () => {
    setErr('')
    try {
      const v = await api<Version[]>(`/api/criteria/${ex}/versions`)
      setVersions(v)
      const base = v.find((x) => x.status === 'published') ?? v[0]
      setDraft(base ? structuredClone(base.config) : null)
      setRawText(base ? JSON.stringify(base.config, null, 2) : '')
    } catch (e) { setErr((e as Error).message) }
  }
  useEffect(() => {
    void load(); setMsg(''); setCal(null)
    if (canEdit) api<Calib>(`/api/criteria/${ex}/calibrate`).then(setCal).catch(() => {})
  }, [ex])
  const apply = (sg: Suggest) => {
    if (!draft || sg.suggested === null) return
    const i = draft.faults.findIndex((f) => f.key === sg.key)
    if (i >= 0) { setRaw(false); setF(i, { value: sg.suggested }); setNote((n) => n || `Hiệu chỉnh theo ${cal?.labelled_reps} lần đã gán nhãn`) }
  }

  const setF = (i: number, patch: Partial<Fault>) => setDraft((d) => d && { ...d, faults: d.faults.map((f, j) => (j === i ? { ...f, ...patch } : f)) })
  const save = async () => {
    setErr(''); setMsg('')
    try {
      const config = raw ? JSON.parse(rawText) : draft
      const r = await api<Version>(`/api/criteria/${ex}`, { body: { config, note } })
      setMsg(`Đã lưu bản nháp phiên bản ${r.version}. Bấm "Phát hành" để thiết bị bắt đầu dùng.`)
      setNote('')
      await load()
    } catch (e) { setErr(e instanceof SyntaxError ? 'JSON chưa hợp lệ: ' + e.message : (e as Error).message) }
  }
  const publish = async (v: number) => {
    await api(`/api/criteria/${ex}/${v}/publish`, { method: 'POST' })
    setMsg(`Đã phát hành phiên bản ${v}. Các lượt tập mới sẽ ghi kèm số phiên bản này.`)
    await load()
  }

  return (
    <main>
      <h1>Tiêu chí chấm điểm</h1>
      <p className="lead">Chuyên gia sở hữu tiêu chí; máy chỉ áp dụng nhất quán. Mỗi lần sửa tạo một phiên bản mới, chỉ phiên bản đã phát hành được dùng để chấm, và mọi kết quả ghi kèm số phiên bản. Dùng <Link to="/luyen-tap">Thử bài tập</Link> để kiểm tra ngưỡng trước khi phát hành.</p>
      <div className="tabs" role="tablist">
        {Object.entries(EXERCISE_NAMES).map(([k, l]) => <button key={k} role="tab" aria-selected={ex === k} className={ex === k ? 'on' : ''} onClick={() => setEx(k)}>{l}</button>)}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {msg && <p className="card" role="status">{msg}</p>}

      <div className="two">
        <section className="card form">
          <div className="row"><h2 style={{ margin: 0 }}>Soạn phiên bản mới</h2><span className="sp" />
            <button className="small" onClick={() => { setRaw(!raw); setRawText(JSON.stringify(draft, null, 2)) }}>{raw ? 'Dạng biểu mẫu' : 'Sửa JSON'}</button></div>
          {raw ? <textarea value={rawText} onChange={(e) => setRawText(e.target.value)} style={{ minHeight: 420 }} disabled={!canEdit} /> : draft && (
            <>
              <label>Hướng dẫn chuẩn bị (hiện cho sinh viên)<input value={draft.setup ?? ''} onChange={(e) => setDraft({ ...draft, setup: e.target.value })} disabled={!canEdit} /></label>
              {draft.type === 'reps' && (
                <div className="form inline">
                  <label>Đứng/nằm nghỉ khi góc trên (°)<input type="number" value={draft.rest_above} onChange={(e) => setDraft({ ...draft, rest_above: +e.target.value })} disabled={!canEdit} /></label>
                  <label>Bắt đầu một lần khi góc dưới (°)<input type="number" value={draft.active_below} onChange={(e) => setDraft({ ...draft, active_below: +e.target.value })} disabled={!canEdit} /></label>
                  <label>Một lần nhanh nhất (giây)<input type="number" step="0.1" value={draft.min_rep_sec} onChange={(e) => setDraft({ ...draft, min_rep_sec: +e.target.value })} disabled={!canEdit} /></label>
                </div>
              )}
              {draft.type === 'hold' && <label>Lỗi kéo dài quá (giây) mới bị tính<input type="number" step="0.5" value={draft.grace_sec} onChange={(e) => setDraft({ ...draft, grace_sec: +e.target.value })} disabled={!canEdit} /></label>}
              <h3>Lỗi kỹ thuật</h3>
              {draft.faults.map((f, i) => (
                <fieldset key={f.key} className="form" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12 }}>
                  <legend><b>{f.label}</b> <span className="note">({f.key})</span></legend>
                  <div className="note">Đo: {MEASURE_NAMES[f.measure] ?? f.measure}{f.agg ? `, lấy giá trị ${f.agg === 'min' ? 'nhỏ nhất' : 'lớn nhất'} trong mỗi lần` : ''}</div>
                  <div className="form inline">
                    <label>Báo lỗi khi giá trị {f.op === '>' ? 'lớn hơn' : 'nhỏ hơn'}<input type="number" step="any" value={f.value} onChange={(e) => setF(i, { value: +e.target.value })} disabled={!canEdit} /></label>
                    <label>Trừ điểm<input type="number" min={0} max={100} value={f.penalty} onChange={(e) => setF(i, { penalty: +e.target.value })} disabled={!canEdit} /></label>
                    <label>Mức độ<select value={f.severity ?? 'nhẹ'} onChange={(e) => setF(i, { severity: e.target.value })} disabled={!canEdit}><option>nhẹ</option><option>nặng</option></select></label>
                  </div>
                  <label>Lời nhắc (sau "Tên ơi, …")<input value={f.cue} onChange={(e) => setF(i, { cue: e.target.value })} disabled={!canEdit} /></label>
                </fieldset>
              ))}
            </>
          )}
          {canEdit && (
            <>
              <label>Ghi chú thay đổi<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: hạ ngưỡng squat nông theo 2 chuyên gia gán nhãn tuần 3" /></label>
              <button className="pri" onClick={save}>Lưu thành bản nháp mới</button>
            </>
          )}
        </section>
        <aside className="card">
          {canEdit && cal && (
            <div style={{ marginBottom: 20 }}>
              <h2>Đề xuất từ dữ liệu gán nhãn</h2>
              <p className="note">{cal.labelled_reps} lần đã được gán nhãn{cal.miscounted ? `, trong đó ${cal.miscounted} lần máy đếm nhầm` : ''}. Mỗi lỗi cần ít nhất {cal.min_each} lần có lỗi và {cal.min_each} lần không lỗi. Gán nhãn trong trang <Link to="/video">Video</Link>.</p>
              <table><tbody>{cal.faults.map((sg) => (
                <tr key={sg.key}>
                  <td><b>{sg.label}</b><div className="note">{sg.n_pos} có lỗi · {sg.n_neg} không lỗi</div></td>
                  <td>{sg.suggested === null ? <span className="note">Chưa đủ dữ liệu</span> : (
                    <>ngưỡng {sg.op} {sg.current} → <b>{sg.suggested}</b><div className="note">khớp nhãn {pct(sg.acc_current)} → {pct(sg.acc_suggested)}</div></>
                  )}</td>
                  <td>{sg.suggested !== null && sg.suggested !== sg.current && <button className="small" onClick={() => apply(sg)}>Áp vào bản nháp</button>}</td>
                </tr>
              ))}</tbody></table>
            </div>
          )}
          <h2>Các phiên bản</h2>
          <table><tbody>{versions.map((v) => (
            <tr key={v.version}>
              <td><b>v{v.version}</b></td>
              <td><span className={`chip ${v.status === 'published' ? 'ok' : v.status === 'draft' ? 'warn' : ''}`}>{v.status === 'published' ? 'Đang dùng' : v.status === 'draft' ? 'Bản nháp' : 'Đã thay'}</span>
                <div className="note">{v.note || 'Không ghi chú'}</div><div className="note">{fmtDate(v.published_at ?? v.created_at)}</div></td>
              <td>{canEdit && v.status === 'draft' && <button className="small pri" onClick={() => publish(v.version)}>Phát hành</button>}</td>
            </tr>
          ))}</tbody></table>
        </aside>
      </div>
    </main>
  )
}
