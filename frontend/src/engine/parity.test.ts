// Tạo và kiểm tra dữ liệu đối chiếu giữa bộ đếm TypeScript và bản Python ở máy chủ (backend/app/engine.py).
// Chạy UPDATE_FIXTURE=1 npx vitest run parity để tạo lại tệp sau khi sửa bộ đếm.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import defaults from '../../../criteria/defaults.json'
import { HoldEngine, makeEngine, type Criteria } from './engine'
import type { Pose } from './measures'
import { plank, pushup, situp, squat, wave } from './sim'

const C = defaults as unknown as Record<string, Criteria>
const FILE = new URL('../../../backend/tests/fixtures/engine_parity.json', import.meta.url)
const FPS = 15
const r2 = (x: number) => Math.round(x * 100) / 100

const scenarios: { name: string; ex: string; sec: number; pose: (t: number) => Pose }[] = [
  { name: 'squat_ok', ex: 'squat', sec: 8, pose: (t) => squat(wave(t, 2.5)) },
  { name: 'squat_shallow_lean', ex: 'squat', sec: 8, pose: (t) => squat(wave(t, 2.2), { depth: 0.55, lean: 55 }) },
  { name: 'pushup_sag', ex: 'pushup', sec: 8, pose: (t) => pushup(wave(t, 2), { sag: 40 * wave(t, 2) }) },
  { name: 'situp_hands', ex: 'situp', sec: 8, pose: (t) => situp(wave(t, 2.4), { handsOff: t > 4 }) },
  { name: 'plank_sag', ex: 'plank', sec: 10, pose: (t) => plank(t > 4 && t < 7 ? 45 : 0) },
]

function build() {
  return scenarios.map((s) => {
    const eng = makeEngine(C[s.ex])
    const frames: [number, number[][]][] = []
    const reps: unknown[] = []
    for (let i = 0; i < s.sec * FPS; i++) {
      const t = r2(i / FPS)
      const P = s.pose(t).map((p) => ({ x: r2(p.x), y: r2(p.y), v: p.v }))
      frames.push([t, P.map((p) => [p.x, p.y, p.v])])
      const out = eng.step(P, t)
      if (out.rep) reps.push(out.rep)
    }
    if (eng instanceof HoldEngine) eng.close(frames.at(-1)![0])
    return { name: s.name, exercise: s.ex, frames, expected: eng instanceof HoldEngine ? eng.segments : reps }
  })
}

describe('dữ liệu đối chiếu với máy chủ', () => {
  it('khớp tệp engine_parity.json', () => {
    const data = build()
    if (process.env.UPDATE_FIXTURE || !existsSync(FILE)) writeFileSync(FILE, JSON.stringify(data))
    const saved = JSON.parse(readFileSync(FILE, 'utf8'))
    expect(saved.map((d: { expected: unknown }) => d.expected)).toEqual(data.map((d) => d.expected))
    // mỗi tình huống phải có kết quả, nếu không phép đối chiếu vô nghĩa
    for (const d of data) expect((d.expected as unknown[]).length).toBeGreaterThan(0)
  })
})
