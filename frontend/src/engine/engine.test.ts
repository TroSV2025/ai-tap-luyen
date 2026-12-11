import { describe, expect, it } from 'vitest'
import defaults from '../../../criteria/defaults.json'
import type { Criteria } from './engine'
import type { Pose } from './measures'
import { WorkoutSession } from './session'
import { plank, pushup, situp, squat, wave } from './sim'

const C = defaults as unknown as Record<string, Criteria>
const FPS = 30

function run(cfg: Criteria, goal: { type: 'reps' | 'time'; value: number }, pose: (t: number) => Pose | null, seconds: number, people = () => 1) {
  const s = new WorkoutSession(cfg, goal)
  const cues: string[] = []
  for (let i = 0; i < seconds * FPS && !s.done; i++) {
    const c = s.update(pose(i / FPS), 1 / FPS, people())
    if (c) cues.push(c.text)
  }
  return { s, cues, out: s.payload() }
}

describe('đếm và chấm theo tiêu chí v1', () => {
  it('squat đúng kỹ thuật: đếm đủ, không lỗi, dừng khi đạt mục tiêu', () => {
    const { s, cues } = run(C.squat, { type: 'reps', value: 8 }, (t) => squat(wave(t, 2.5)), 60)
    expect(s.reps.length).toBe(8)
    expect(s.done).toBe(true)
    expect(s.reps.every((r) => r.faults.length === 0)).toBe(true)
    expect(cues).toContain('còn 3 lần nữa thôi, cố lên!')
    expect(cues.at(-1)).toBe('đã hoàn thành 8 lần!')
    expect(s.score).toBe(100)
  })

  it('squat nông và gập lưng bị bắt lỗi đúng', () => {
    const shallow = run(C.squat, { type: 'reps', value: 4 }, (t) => squat(wave(t, 2.5), { depth: 0.55 }), 30)
    expect(shallow.s.reps.map((r) => r.faults)).toEqual([['depth'], ['depth'], ['depth'], ['depth']])
    expect(shallow.cues[0]).toBe('hạ hông thấp hơn')
    const lean = run(C.squat, { type: 'reps', value: 3 }, (t) => squat(wave(t, 2.5), { lean: 60 }), 30)
    expect(lean.s.reps.every((r) => r.faults.includes('lean'))).toBe(true)
  })

  it('chống đẩy: võng hông và xuống chưa sâu', () => {
    const good = run(C.pushup, { type: 'reps', value: 5 }, (t) => pushup(wave(t, 2)), 30)
    expect(good.s.reps.length).toBe(5)
    expect(good.s.reps.flatMap((r) => r.faults)).toEqual([])
    const bad = run(C.pushup, { type: 'reps', value: 3 }, (t) => pushup(wave(t, 2), { depth: 0.6, sag: 60 }), 30)
    expect(bad.s.reps.every((r) => r.faults.includes('depth') && r.faults.includes('sag'))).toBe(true)
  })

  it('gập bụng: nâng chưa đủ và tay rời đầu', () => {
    const good = run(C.situp, { type: 'reps', value: 5 }, (t) => situp(wave(t, 2.2)), 30)
    expect(good.s.reps.length).toBe(5)
    expect(good.s.reps.flatMap((r) => r.faults)).toEqual([])
    const low = run(C.situp, { type: 'reps', value: 3 }, (t) => situp(wave(t, 2.2), { rise: 62 }), 30)
    expect(low.s.reps.every((r) => r.faults.includes('rise'))).toBe(true)
    const hands = run(C.situp, { type: 'reps', value: 3 }, (t) => situp(wave(t, 2.2), { handsOff: true }), 30)
    expect(hands.s.reps.every((r) => r.faults.includes('hands'))).toBe(true)
  })

  it('plank: chỉ tính thời gian giữ đúng, lỗi kéo dài mới bị trừ', () => {
    // 0–20s đúng, 20–30s võng hông, 30–45s đúng lại
    const { s, out, cues } = run(C.plank, { type: 'time', value: 30 }, (t) => plank(t >= 20 && t < 30 ? 50 : 0), 60)
    expect(s.done).toBe(true)
    expect(Math.round(s.held)).toBe(30)
    expect(cues[0]).toBe('siết bụng, nâng hông lên một chút')
    expect(out.rep_log.some((x) => 'ok' in x && !x.ok)).toBe(true)
  })

  it('mục tiêu theo thời gian: chỉ tính lúc có động tác, ghi sự kiện rời khung và nhiều người', () => {
    const pose = (t: number) => (t > 10 && t < 15 ? null : squat(wave(t, 2.5)))
    const { s, out } = run(C.squat, { type: 'time', value: 30 }, pose, 40, () => 1)
    expect(s.done).toBe(true)
    expect(s.activeT).toBeGreaterThan(18)
    expect(s.activeT).toBeLessThan(27)
    expect(out.events.some((e) => e.type === 'left_frame' && (e.dur ?? 0) > 4)).toBe(true)

    let i = 0
    const multi = run(C.squat, { type: 'reps', value: 3 }, (t) => squat(wave(t, 2.5)), 20, () => (i++ > 30 && i < 120 ? 2 : 1))
    expect(multi.out.events.map((e) => e.type)).toContain('multi_person')
  })

  it('không thấy rõ khung xương thì không đếm', () => {
    const hidden = (t: number) => squat(wave(t, 2.5)).map((q, k) => (k >= 25 ? { ...q, v: 0.1 } : q))
    const { s } = run(C.squat, { type: 'reps', value: 3 }, hidden, 15)
    expect(s.reps.length).toBe(0)
    expect(s.last?.state).toBe('not_visible')
  })
})
