// Khung xương mô phỏng, nhìn ngang, dùng cho kiểm thử và chế độ chạy thử không cần camera.
import type { Pose, Pt } from './measures'

const rad = (d: number) => (d * Math.PI) / 180
const p = (x: number, y: number): Pt => ({ x, y, v: 1 })
const along = (o: Pt, a: number, l: number) => p(o.x + Math.cos(rad(a)) * l, o.y + Math.sin(rad(a)) * l)
const G = 650

function finish(P: Pose, off: [number, number] = [7, -4]): Pose {
  for (const [l, r] of [[7, 8], [11, 12], [13, 14], [15, 16], [23, 24], [25, 26], [27, 28], [31, 32]])
    P[r] = p(P[l].x + off[0], P[l].y + off[1])
  return P
}
const blank = (X: number): Pose => Array.from({ length: 33 }, () => p(X, G - 500))

/** d: 0 đứng thẳng → 1 xuống sâu nhất. depth: độ sâu tối đa (1 = đúng), lean: độ nghiêng thân tối đa. */
export function squat(d: number, { depth = 1, lean = 28, X = 400 } = {}): Pose {
  const P = blank(X)
  const k = 175 - d * 92 * depth, s = (180 - k) * 0.5, ank = p(X, G - 18)
  const knee = p(ank.x + Math.sin(rad(s)) * 130, ank.y - Math.cos(rad(s)) * 130)
  const hip = along(knee, 90 + s + k, 135), tl = 8 + d * lean
  const sh = p(hip.x + Math.sin(rad(tl)) * 170, hip.y - Math.cos(rad(tl)) * 170)
  const el = along(sh, 80 - d * 85, 92), wr = along(el, 80 - d * 85, 88)
  Object.assign(P, { 0: p(sh.x + 20, sh.y - 55), 7: p(sh.x + 5, sh.y - 50), 11: sh, 13: el, 15: wr, 23: hip, 25: knee, 27: ank, 31: p(ank.x + 42, ank.y + 8) })
  return finish(P)
}

export function pushup(d: number, { depth = 1, sag = 0, X = 300 } = {}): Pose {
  const P = blank(X)
  const e = 170 - d * 95 * depth, wr = p(X + 150, G - 8), D = 2 * 100 * Math.sin(rad(e / 2))
  const sh = p(wr.x - 6, wr.y - D), half = Math.sqrt(Math.max(0, 100 * 100 - (D / 2) ** 2))
  const el = p((sh.x + wr.x) / 2 - half, (sh.y + wr.y) / 2)
  const ank = p(X - 200, G - 16), dx = ank.x - sh.x, dy = ank.y - sh.y
  const hip = p(sh.x + dx * 0.55, sh.y + dy * 0.55 + sag), knee = p(sh.x + dx * 0.78, sh.y + dy * 0.78 + sag / 2)
  Object.assign(P, { 0: p(sh.x + 40, sh.y - 10), 7: p(sh.x + 30, sh.y - 20), 11: sh, 13: el, 15: wr, 23: hip, 25: knee, 27: ank, 31: p(ank.x + 4, ank.y + 14) })
  return finish(P, [8, -5])
}

/** d: 0 nằm → 1 ngồi dậy. rise: góc nâng thân tối đa (độ). handsOff: tay rời đầu. */
export function situp(d: number, { rise = 90, handsOff = false, X = 500 } = {}): Pose {
  const P = blank(X)
  const hip = p(X, G - 20), knee = p(X + 110, G - 110), ank = p(X + 200, G - 20)
  const th = d * rise, sh = p(hip.x - Math.cos(rad(th)) * 160, hip.y - Math.sin(rad(th)) * 160)
  const ear = p(sh.x - Math.cos(rad(th)) * 45, sh.y - Math.sin(rad(th)) * 45 - 5)
  const wr = handsOff ? p(knee.x - 10, knee.y + 10) : p(ear.x - 8, ear.y - 6)
  const el = p((sh.x + wr.x) / 2 + 20, (sh.y + wr.y) / 2 - 20)
  Object.assign(P, { 0: p(ear.x + 10, ear.y - 5), 7: ear, 11: sh, 13: el, 15: wr, 23: hip, 25: knee, 27: ank, 31: p(ank.x + 30, ank.y) })
  return finish(P)
}

export function plank(sag = 0, X = 300): Pose {
  const P = blank(X)
  const sh = p(X + 150, G - 110), wr = p(X + 220, G - 10), el = p(X + 150, G - 10), ank = p(X - 230, G - 16)
  const dx = ank.x - sh.x, dy = ank.y - sh.y
  const hip = p(sh.x + dx * 0.55, sh.y + dy * 0.55 + sag), knee = p(sh.x + dx * 0.78, sh.y + dy * 0.78 + sag / 2)
  Object.assign(P, { 0: p(sh.x + 40, sh.y - 10), 7: p(sh.x + 30, sh.y - 20), 11: sh, 13: el, 15: wr, 23: hip, 25: knee, 27: ank, 31: p(ank.x + 4, ank.y + 14) })
  return finish(P, [8, -5])
}

/** Một chu kỳ: 0 → 1 → 0 theo hình sin. */
export const wave = (t: number, period: number) => (1 - Math.cos((2 * Math.PI * (t % period)) / period)) / 2
