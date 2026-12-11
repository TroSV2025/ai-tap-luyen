// Một lượt tập của một người: mục tiêu, thời gian, nhật ký từng lần, sự kiện bất thường, lời nhắc.
import { HoldEngine, RepEngine, makeEngine, type Criteria, type RepRecord, type StepOut } from './engine'
import type { Pose } from './measures'

export type Goal = { type: 'reps' | 'time'; value: number }
export type Cue = { text: string; kind: 'fault' | 'praise' | 'info' | 'done' }
export type SessionEvent = { type: 'multi_person' | 'left_frame' | 'low_confidence'; t: number; dur?: number }

const ACTIVE_GAP = 4 // giây: có động tác trong khoảng này thì tính là đang tập

export class WorkoutSession {
  engine: RepEngine | HoldEngine
  reps: RepRecord[] = []
  events: SessionEvent[] = []
  elapsed = 0
  activeT = 0
  done = false
  last: StepOut | null = null
  private lastRepEnd = 0
  private cueAt = -99
  private clean = 0
  private warned3 = false
  private warned10 = false
  private goneSince: number | null = null
  private multiSince: number | null = null
  private lowSince: number | null = null

  constructor(public cfg: Criteria, public goal: Goal) {
    this.engine = makeEngine(cfg)
  }

  get isHold() { return this.cfg.type === 'hold' }
  get held() { return this.engine instanceof HoldEngine ? this.engine.heldOk(this.elapsed) : 0 }
  get completion() {
    if (this.isHold) return Math.min(1, this.held / this.goal.value)
    return Math.min(1, this.goal.type === 'reps' ? this.reps.length / this.goal.value : this.activeT / this.goal.value)
  }
  get quality() {
    if (this.isHold) {
      const total = (this.engine as HoldEngine).segments.reduce((a, s) => a + s.dur, 0)
      return total ? (100 * this.held) / Math.max(total, this.held) : 0
    }
    const pen = Object.fromEntries(this.cfg.faults.map((f) => [f.key, f.penalty]))
    const s = this.reps.map((r) => Math.max(0, 100 - r.faults.reduce((a, k) => a + (pen[k] ?? 0), 0)))
    return s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0
  }
  /** Cùng công thức với máy chủ: 60% mức hoàn thành + 40% chất lượng. Máy chủ tính lại khi nộp. */
  get score() { return Math.round(10 * (60 * this.completion + 0.4 * this.quality)) / 10 }

  private say(text: string, kind: Cue['kind'], force = false): Cue | undefined {
    if (!force && this.elapsed - this.cueAt < 2.5) return undefined
    this.cueAt = this.elapsed
    return { text, kind }
  }

  /** P = khung xương người tập (null nếu không thấy ai), people = số người phát hiện trong khung. */
  update(P: Pose | null, dt: number, people = 1): Cue | undefined {
    if (this.done) return
    this.elapsed += dt
    const t = this.elapsed
    let cue: Cue | undefined

    // Sự kiện bất thường
    if (people > 1) this.multiSince ??= t
    else if (this.multiSince !== null) {
      if (t - this.multiSince > 1) this.events.push({ type: 'multi_person', t: this.multiSince, dur: +(t - this.multiSince).toFixed(1) })
      this.multiSince = null
    }
    if (!P) {
      this.goneSince ??= t
      if (this.engine instanceof HoldEngine) this.engine.close(t)
      return this.finishIfTime()
    }
    if (this.goneSince !== null) {
      const dur = t - this.goneSince
      if (dur > 1) this.events.push({ type: 'left_frame', t: +this.goneSince.toFixed(1), dur: +dur.toFixed(1) })
      this.goneSince = null
    }

    const out = this.engine.step(P, t)
    this.last = out
    if (out.state === 'not_visible') this.lowSince ??= t
    else if (this.lowSince !== null) {
      if (t - this.lowSince > 5) this.events.push({ type: 'low_confidence', t: +this.lowSince.toFixed(1), dur: +(t - this.lowSince).toFixed(1) })
      this.lowSince = null
    }

    if (this.isHold) {
      if (out.cue) cue = this.say(out.cue, 'fault', true)
      if (this.held >= this.goal.value) {
        this.done = true
        return { text: `đã giữ đủ ${this.goal.value} giây!`, kind: 'done' }
      }
      return cue ?? this.finishIfTime()
    }

    if (out.rep) {
      this.reps.push(out.rep)
      this.lastRepEnd = t
      const f = this.cfg.faults.find((x) => out.rep!.faults.includes(x.key))
      const left = this.goal.type === 'reps' ? this.goal.value - this.reps.length : Infinity
      if (left <= 0) {
        this.done = true
        return { text: `đã hoàn thành ${this.goal.value} lần!`, kind: 'done' }
      }
      if (f) { this.clean = 0; cue = this.say(f.cue, 'fault') }
      else {
        this.clean++
        if (left === 3 && !this.warned3) { this.warned3 = true; cue = this.say('còn 3 lần nữa thôi, cố lên!', 'praise', true) }
        else if (this.clean % 5 === 0) cue = this.say(`tốt lắm, ${this.reps.length} lần rồi!`, 'praise', true)
      }
    }
    if (this.goal.type === 'time' && t - this.lastRepEnd < ACTIVE_GAP) this.activeT += dt
    return cue ?? this.finishIfTime()
  }

  private finishIfTime(): Cue | undefined {
    if (this.goal.type !== 'time' || this.isHold) return
    const left = this.goal.value - this.elapsed
    if (!this.warned10 && this.goal.value >= 20 && left <= 10) { this.warned10 = true; return this.say('còn 10 giây nữa, cố lên!', 'info', true) }
    if (left <= 0) { this.done = true; return { text: 'hết giờ!', kind: 'done' } }
  }

  /** Dữ liệu nộp lên máy chủ. */
  payload() {
    if (this.engine instanceof HoldEngine) this.engine.close(this.elapsed)
    if (this.goneSince !== null) this.events.push({ type: 'left_frame', t: +this.goneSince.toFixed(1), dur: +(this.elapsed - this.goneSince).toFixed(1) })
    return {
      duration_sec: +this.elapsed.toFixed(1),
      active_sec: +(this.isHold ? this.held : this.activeT).toFixed(1),
      rep_log: this.isHold ? (this.engine as HoldEngine).segments : this.reps,
      events: this.events,
    }
  }
}
