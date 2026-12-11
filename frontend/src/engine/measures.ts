// Phép đo trên khung xương MediaPipe (33 điểm, toạ độ điểm ảnh, v = độ tin cậy).
export type Pt = { x: number; y: number; v: number }
export type Pose = Pt[]

export const J = {
  nose: [0, 0], ear: [7, 8], shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16],
  hip: [23, 24], knee: [25, 26], ankle: [27, 28], foot: [31, 32],
} as const
export type Joint = keyof typeof J

export const deg = (r: number) => (r * 180) / Math.PI

export function angle(a: Pt, b: Pt, c: Pt): number {
  const v1 = [a.x - b.x, a.y - b.y], v2 = [c.x - b.x, c.y - b.y]
  const d = Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1
  return deg(Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / d))))
}

const vis = (P: Pose, joints: readonly Joint[], side: 0 | 1) => joints.reduce((s, j) => s + (P[J[j][side]].v ?? 1), 0)
export const bestSide = (P: Pose, joints: readonly Joint[]): 0 | 1 => (vis(P, joints, 0) >= vis(P, joints, 1) ? 0 : 1)
export const pt = (P: Pose, j: Joint, side: 0 | 1) => P[J[j][side]]

/** Góc tại khớp giữa của 3 khớp; side 'best' = bên thấy rõ hơn, 'min' = góc nhỏ hơn trong hai bên thấy rõ. */
export function jointAngle(P: Pose, joints: readonly Joint[], side: 'best' | 'min'): number {
  const at = (s: 0 | 1) => angle(pt(P, joints[0], s), pt(P, joints[1], s), pt(P, joints[2], s))
  if (side === 'min') {
    const ok = ([0, 1] as const).filter((s) => joints.every((j) => (pt(P, j, s).v ?? 1) >= 0.5))
    if (ok.length) return Math.min(...ok.map(at))
  }
  return at(bestSide(P, joints))
}

/** Độ nghiêng thân so với phương thẳng đứng (độ). */
export function torsoLean(P: Pose): number {
  const s = bestSide(P, ['shoulder', 'hip'])
  const sh = pt(P, 'shoulder', s), h = pt(P, 'hip', s)
  return deg(Math.atan2(Math.abs(sh.x - h.x), Math.max(1, h.y - sh.y)))
}

/** Hông lệch khỏi đường vai–cổ chân, chia cho chiều dài đường đó. Dương = võng xuống, âm = đội lên. */
export function hipOffset(P: Pose): number {
  const s = bestSide(P, ['shoulder', 'hip', 'ankle'])
  const sh = pt(P, 'shoulder', s), h = pt(P, 'hip', s), a = pt(P, 'ankle', s)
  const len = Math.hypot(a.x - sh.x, a.y - sh.y) || 1
  const dx = a.x - sh.x || 1e-6
  const yLine = sh.y + ((a.y - sh.y) * (h.x - sh.x)) / dx
  return (h.y - yLine) / len
}

/** Góc của đường vai–cổ chân so với phương ngang (độ). */
export function bodyTilt(P: Pose): number {
  const s = bestSide(P, ['shoulder', 'ankle'])
  const sh = pt(P, 'shoulder', s), a = pt(P, 'ankle', s)
  return deg(Math.atan2(Math.abs(sh.y - a.y), Math.abs(sh.x - a.x) + 1))
}

export function isFrontal(P: Pose): boolean {
  const shW = Math.abs(P[11].x - P[12].x)
  const torso = Math.abs((P[11].y + P[12].y) / 2 - (P[23].y + P[24].y) / 2) || 1
  return shW > 0.45 * torso
}

export const kneeAnkleRatio = (P: Pose) => Math.abs(P[25].x - P[26].x) / (Math.abs(P[27].x - P[28].x) || 1)

export function wristEar(P: Pose): number {
  const s = bestSide(P, ['wrist', 'ear', 'shoulder', 'hip'])
  const w = pt(P, 'wrist', s), e = pt(P, 'ear', s), sh = pt(P, 'shoulder', s), h = pt(P, 'hip', s)
  return Math.hypot(w.x - e.x, w.y - e.y) / (Math.hypot(sh.x - h.x, sh.y - h.y) || 1)
}

export function measure(name: string, P: Pose, metric: number): number {
  switch (name) {
    case 'metric': return metric
    case 'torso_lean': return torsoLean(P)
    case 'hip_offset': return hipOffset(P)
    case 'knee_ankle_ratio': return kneeAnkleRatio(P)
    case 'wrist_ear': return wristEar(P)
    default: return NaN
  }
}

/** Các khớp cần thấy rõ cho một bài. */
export function neededJoints(cfg: { metric?: { joints: Joint[] }; faults: { measure: string }[] }): number[] {
  const set = new Set<number>()
  const add = (j: Joint) => { set.add(J[j][0]); set.add(J[j][1]) }
  cfg.metric?.joints.forEach(add)
  for (const f of cfg.faults) {
    if (f.measure === 'torso_lean') { add('shoulder'); add('hip') }
    if (f.measure === 'hip_offset') { add('shoulder'); add('hip'); add('ankle') }
    if (f.measure === 'knee_ankle_ratio') { add('knee'); add('ankle') }
    if (f.measure === 'wrist_ear') { add('wrist'); add('shoulder'); add('hip') }
  }
  return [...set]
}

/** Đủ rõ nếu mỗi khớp cần đo thấy rõ ít nhất ở một bên. */
export function visibleEnough(P: Pose, idx: number[], min = 0.5): boolean {
  const pairs = new Map<number, number>()
  for (const [l, r] of Object.values(J)) pairs.set(l, r)
  return idx.every((i) => {
    const other = pairs.get(i) ?? [...pairs].find(([, r]) => r === i)?.[0] ?? i
    return Math.max(P[i].v ?? 1, P[other].v ?? 1) >= min
  })
}
