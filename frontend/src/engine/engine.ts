// Bộ đếm và chấm theo tiêu chí do chuyên gia phát hành (criteria/defaults.json là bản v1).
import { bodyTilt, isFrontal, jointAngle, measure, neededJoints, visibleEnough, type Joint, type Pose } from './measures'

export type Fault = {
  key: string; label: string; cue: string; severity?: string; penalty: number
  measure: string; agg?: 'min' | 'max'; op: '>' | '<'; value: number; frontal_only?: boolean
}
export type Criteria = {
  name: string; type: 'reps' | 'hold'; view?: string; setup?: string
  metric?: { measure: 'angle'; joints: Joint[]; side: 'best' | 'min' }
  rest_above?: number; active_below?: number; min_rep_sec?: number
  require_horizontal?: boolean; grace_sec?: number
  faults: Fault[]
}
/** m = giá trị đo tổng hợp của từng lỗi trong lần đó (dùng để hiệu chỉnh ngưỡng từ dữ liệu gán nhãn). */
export type RepRecord = { t: number; dur: number; faults: string[]; min: number; m?: Record<string, number> }
export type HoldSegment = { t: number; dur: number; ok: boolean; fault: string | null }
export type StepOut = {
  state: 'not_visible' | 'wrong_position' | 'rest' | 'active' | 'hold_ok' | 'hold_fault'
  text: string
  rep?: RepRecord
  cue?: string // lỗi cần nhắc ngay (bài giữ)
}

const cmp = (v: number, op: '>' | '<', x: number) => (op === '>' ? v > x : v < x)
const round3 = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 1000) / 1000]))

export class RepEngine {
  private phase: 'rest' | 'active' = 'rest'
  private lastRest = 0
  private start = 0
  private agg: Record<string, number> = {}
  private frontalVotes = 0
  private frames = 0
  private minM = 180
  private need: number[]
  constructor(public cfg: Criteria) {
    this.need = neededJoints(cfg as never)
  }

  reset() { this.phase = 'rest' }

  step(P: Pose, t: number): StepOut {
    const c = this.cfg
    if (!visibleEnough(P, this.need)) return { state: 'not_visible', text: 'Chưa thấy rõ các khớp cần đo' }
    if (c.require_horizontal && bodyTilt(P) > 50) return { state: 'wrong_position', text: 'Chưa vào tư thế' }
    const m = jointAngle(P, c.metric!.joints, c.metric!.side)
    if (this.phase === 'rest') {
      if (m > (c.rest_above ?? 160)) this.lastRest = t
      if (m < c.active_below!) {
        this.phase = 'active'
        this.start = this.lastRest || t
        this.agg = {}
        this.frontalVotes = 0
        this.frames = 0
        this.minM = m
      } else return { state: 'rest', text: `Góc ${Math.round(m)}°` }
    }
    // đang trong một lần
    this.frames++
    this.minM = Math.min(this.minM, m)
    if (isFrontal(P)) this.frontalVotes++
    for (const f of c.faults) {
      const v = measure(f.measure, P, m)
      if (!Number.isFinite(v)) continue
      const k = f.key
      const prev = this.agg[k]
      this.agg[k] = prev === undefined ? v : f.agg === 'min' ? Math.min(prev, v) : Math.max(prev, v)
    }
    if (m > c.rest_above!) {
      this.phase = 'rest'
      this.lastRest = t
      const frontal = this.frontalVotes > this.frames / 2
      const faults = c.faults
        .filter((f) => this.agg[f.key] !== undefined && (!f.frontal_only || frontal) && cmp(this.agg[f.key], f.op, f.value))
        .map((f) => f.key)
      return { state: 'rest', text: `Góc ${Math.round(m)}°`, rep: { t: this.start, dur: +(t - this.start).toFixed(2), faults, min: Math.round(this.minM), m: round3(this.agg) } }
    }
    return { state: 'active', text: `Góc ${Math.round(m)}°` }
  }
}

/** Bài giữ (plank): tính thời gian giữ đúng; lỗi phải kéo dài quá grace_sec mới bị tính. */
export class HoldEngine {
  segments: HoldSegment[] = []
  private cur: HoldSegment | null = null
  private faultSince: number | null = null
  private faultKey: string | null = null
  private need: number[]
  constructor(public cfg: Criteria) {
    this.need = neededJoints(cfg as never)
  }

  private push(t: number, ok: boolean, fault: string | null) {
    if (this.cur && this.cur.ok === ok && this.cur.fault === fault) return
    this.close(t)
    this.cur = { t, dur: 0, ok, fault }
  }

  close(t: number) {
    if (this.cur) {
      this.cur.dur = +(t - this.cur.t).toFixed(2)
      if (this.cur.dur > 0.05) this.segments.push(this.cur)
      this.cur = null
    }
  }

  heldOk(t: number): number {
    return this.segments.filter((s) => s.ok).reduce((a, s) => a + s.dur, 0) + (this.cur?.ok ? t - this.cur.t : 0)
  }

  step(P: Pose, t: number): StepOut {
    const c = this.cfg
    if (!visibleEnough(P, this.need) || (c.require_horizontal && bodyTilt(P) > 50)) {
      this.close(t)
      this.faultSince = null
      return { state: 'not_visible', text: 'Chưa vào tư thế hoặc chưa thấy rõ' }
    }
    const bad = c.faults.find((f) => cmp(measure(f.measure, P, NaN), f.op, f.value))
    if (!bad) {
      this.faultSince = null
      this.faultKey = null
      this.push(t, true, null)
      return { state: 'hold_ok', text: 'Giữ đúng' }
    }
    if (this.faultKey !== bad.key) { this.faultKey = bad.key; this.faultSince = t }
    if (t - (this.faultSince ?? t) < (c.grace_sec ?? 1)) {
      this.push(t, true, null)
      return { state: 'hold_ok', text: 'Giữ đúng' }
    }
    const fresh = !this.cur || this.cur.ok
    this.push(t, false, bad.key)
    return { state: 'hold_fault', text: bad.label, cue: fresh ? bad.cue : undefined }
  }
}

export const makeEngine = (cfg: Criteria) => (cfg.type === 'hold' ? new HoldEngine(cfg) : new RepEngine(cfg))
