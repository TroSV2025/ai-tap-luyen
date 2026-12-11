// Theo dõi nhiều người trong khung (chế độ bán tự động): giữ mã theo dõi qua từng khung hình,
// nhận lại người đã rời khung bằng khuôn mặt (nếu có) rồi đến vóc dáng (độ dài xương 3D).
import type { Pose } from './measures'

export type World = { x: number; y: number; z: number }[]
export type Det = { P: Pose; W?: World }
export type Person = {
  id: number; label: string; studentId: number | null; color: string; active: boolean
  faces: Float32Array[]; face: Float32Array | null; bodies: number[][]; body: number[] | null
}
export type Track = {
  id: number; P: Pose; W?: World; box: [number, number, number, number]; seen: number; frames: number
  person: Person | null; faces: Float32Array[]; bodies: number[][]
}

const COLORS = ['#e4572e', '#2a9fd8', '#e2b300', '#b05be0', '#2fbf71', '#ff6fa8', '#5b7cfa', '#f08a24']
const BONES = [[11, 13, 12, 14], [13, 15, 14, 16], [23, 25, 24, 26], [25, 27, 26, 28]]

export function bbox(P: Pose): [number, number, number, number] {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (const q of P) {
    if ((q.v ?? 1) < 0.3) continue
    x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y)
  }
  return [x0, y0, x1, y1]
}
function iou(a: number[], b: number[]) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const I = ix * iy, U = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - I
  return U > 0 ? I / U : 0
}
export function bodyVec(W: World | undefined, P: Pose): number[] | null {
  if (!W || [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].some((i) => (P[i].v ?? 1) < 0.6)) return null
  const d = (a: number, b: number) => Math.hypot(W[a].x - W[b].x, W[a].y - W[b].y, (W[a].z || 0) - (W[b].z || 0))
  const mid = (a: number, b: number) => [(W[a].x + W[b].x) / 2, (W[a].y + W[b].y) / 2, ((W[a].z || 0) + (W[b].z || 0)) / 2]
  const ms = mid(11, 12), mh = mid(23, 24)
  return [...BONES.map(([a, b, c, e]) => (d(a, b) + d(c, e)) / 2), Math.hypot(ms[0] - mh[0], ms[1] - mh[1], ms[2] - mh[2]), d(11, 12), d(23, 24)]
}
const median = (arr: number[][]) => arr[0].map((_, i) => { const v = arr.map((a) => a[i]).sort((a, b) => a - b); return v[v.length >> 1] })
export const bodyDist = (a: number[], b: number[]) => a.reduce((s, x, i) => s + Math.abs(x - b[i]) / ((x + b[i]) / 2 || 1), 0) / a.length
export const faceDist = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s) }
const meanVec = (arr: Float32Array[]) => { const m = new Float32Array(arr[0].length); for (const a of arr) for (let i = 0; i < m.length; i++) m[i] += a[i] / arr.length; return m }

export class Tracker {
  persons: Person[] = []
  tracks: Track[] = []
  log: string[] = []
  faceOn = false
  private nextP = 1
  private nextT = 1

  private addFace(p: Person, f: Float32Array) { p.faces.push(f); if (p.faces.length > 30) p.faces.shift(); p.face = meanVec(p.faces) }
  private addBody(p: Person, b: number[]) { p.bodies.push(b); if (p.bodies.length > 150) p.bodies.shift(); if (p.bodies.length % 5 === 1 || !p.body) p.body = median(p.bodies) }

  newPerson(): Person {
    const id = this.nextP++
    const p: Person = { id, label: `Người ${id}`, studentId: null, color: COLORS[(id - 1) % COLORS.length], active: true, faces: [], face: null, bodies: [], body: null }
    this.persons.push(p)
    return p
  }

  private identify(t: Track) {
    const cands = this.persons.filter((p) => !p.active)
    let best: Person | null = null, how = ''
    if (t.faces.length) {
      const f = meanVec(t.faces)
      let bd = 9
      for (const p of cands) if (p.face) { const d = faceDist(p.face, f); if (d < bd) { bd = d; best = p } }
      if (best && bd < 0.5) how = 'khuôn mặt'
      else best = null
    }
    if (!best && t.bodies.length >= 8) {
      const b = median(t.bodies)
      const sc = cands.filter((p) => p.body && !(p.face && t.faces.length)).map((p) => [bodyDist(p.body!, b), p] as const).sort((x, y) => x[0] - y[0])
      if (sc.length && sc[0][0] < 0.07 && (sc.length < 2 || sc[1][0] - sc[0][0] > 0.03)) { best = sc[0][1]; how = 'vóc dáng' }
    }
    let p = best
    if (p) { p.active = true; this.log.unshift(`Nhận lại ${p.label} (theo ${how})`) }
    else { p = this.newPerson(); this.log.unshift(`Phát hiện ${p.label}, chạm vào để gán tên`) }
    for (const f of t.faces) this.addFace(p, f)
    for (const b of t.bodies) this.addBody(p, b)
    t.person = p; t.faces = []; t.bodies = []
  }

  /** Trả về các track vừa được cập nhật ở khung này. */
  update(dets: Det[], now: number): Track[] {
    const boxes = dets.map((d) => bbox(d.P)), pairs: [number, number, number][] = []
    this.tracks.forEach((t, ti) => boxes.forEach((b, di) => { const v = iou(t.box, b); if (v > 0.15) pairs.push([v, ti, di]) }))
    pairs.sort((a, b) => b[0] - a[0])
    const usedT = new Set<number>(), usedD = new Set<number>()
    for (const [, ti, di] of pairs) {
      if (usedT.has(ti) || usedD.has(di)) continue
      usedT.add(ti); usedD.add(di)
      const t = this.tracks[ti], d = dets[di]
      t.P = t.P.map((q, i) => ({ x: q.x * 0.4 + d.P[i].x * 0.6, y: q.y * 0.4 + d.P[i].y * 0.6, v: d.P[i].v }))
      t.W = d.W; t.box = boxes[di]; t.seen = now; t.frames++
    }
    dets.forEach((d, di) => { if (!usedD.has(di)) this.tracks.push({ id: this.nextT++, P: d.P, W: d.W, box: boxes[di], seen: now, frames: 1, person: null, faces: [], bodies: [] }) })
    for (const t of this.tracks) if (now - t.seen > 900 && t.person) t.person.active = false
    this.tracks = this.tracks.filter((t) => now - t.seen <= 900)
    const fresh = this.tracks.filter((t) => t.seen === now)
    for (const t of fresh) {
      if (t.frames % 2 === 0) { const b = bodyVec(t.W, t.P); if (b) { if (t.person) this.addBody(t.person, b); else t.bodies.push(b) } }
      if (!t.person && (t.faces.length >= 2 || (t.frames >= 30 && !(this.faceOn && t.frames < 75)))) this.identify(t)
    }
    return fresh
  }

  /** Gắn một vector khuôn mặt vào track có mũi nằm trong khung mặt. */
  attachFace(box: { x: number; y: number; w: number; h: number }, desc: Float32Array) {
    const pad = box.w * 0.25
    const t = this.tracks.find((t) => { const n = t.P[0]; return (n.v ?? 1) > 0.5 && n.x > box.x - pad && n.x < box.x + box.w + pad && n.y > box.y - pad && n.y < box.y + box.h + pad })
    if (!t) return
    if (t.person) this.addFace(t.person, desc)
    else t.faces.push(desc)
  }

  trackAt(x: number, y: number): Track | null {
    let best: Track | null = null, bd = 1e9
    for (const t of this.tracks) {
      const [x0, y0, x1, y1] = t.box, pad = 30
      if (!t.person || x < x0 - pad || x > x1 + pad || y < y0 - pad || y > y1 + pad) continue
      const d = Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2)
      if (d < bd) { bd = d; best = t }
    }
    return best
  }
}
