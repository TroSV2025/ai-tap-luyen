// Nạp mô hình tư thế (MediaPipe) và khuôn mặt (face-api), mở camera, đọc lời nhắc tiếng Việt.
import type { PoseLandmarker } from '@mediapipe/tasks-vision'
import type { Det } from '../engine/tracker'

let poseP: Promise<PoseLandmarker> | null = null

export function hasWebGL(): boolean {
  const c = document.createElement('canvas')
  return !!(c.getContext('webgl2') || c.getContext('webgl'))
}

export function loadPose(): Promise<PoseLandmarker> {
  if (!hasWebGL()) return Promise.reject(new Error('Trình duyệt chưa bật tăng tốc đồ hoạ (WebGL), không chạy được mô hình tư thế.'))
  poseP ??= (async () => {
    const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision')
    const fs = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: '/mediapipe/pose_landmarker_lite.task', delegate },
      runningMode: 'VIDEO' as const, numPoses: 6,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    })
    try { return await PoseLandmarker.createFromOptions(fs, opts('GPU')) } catch { return await PoseLandmarker.createFromOptions(fs, opts('CPU')) }
  })()
  poseP.catch(() => { poseP = null })
  return poseP
}

/** Chạy mô hình trên khung hình hiện tại của video; trả về danh sách người (toạ độ điểm ảnh). */
export function detect(lm: PoseLandmarker, video: HTMLVideoElement, ts: number): Det[] {
  const res = lm.detectForVideo(video, ts)
  const W = video.videoWidth, H = video.videoHeight
  return (res.landmarks ?? []).map((L, i) => ({
    P: L.map((q) => ({ x: q.x * W, y: q.y * H, v: q.visibility ?? 1 })),
    W: res.worldLandmarks?.[i]?.map((q) => ({ x: q.x, y: q.y, z: q.z })),
  }))
}

export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false })
  video.srcObject = stream
  video.muted = true
  video.playsInline = true
  await video.play()
  return stream
}
export const stopCamera = (s: MediaStream | null) => s?.getTracks().forEach((t) => t.stop())

/** Độ sáng trung bình (0–255) của khung hình, để nhắc khi phòng quá tối. */
export function brightness(video: HTMLVideoElement): number {
  const c = document.createElement('canvas')
  c.width = 64; c.height = 36
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(video, 0, 0, 64, 36)
  const d = g.getImageData(0, 0, 64, 36).data
  let s = 0
  for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  return s / (d.length / 4)
}

// ---------- khuôn mặt ----------
type FaceApi = typeof import('@vladmandic/face-api')
let faceP: Promise<FaceApi> | null = null

export function loadFace(): Promise<FaceApi> {
  faceP ??= (async () => {
    const fa = await import('@vladmandic/face-api')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tf = fa.tf as any
    const ok = await tf.setBackend('webgl').catch(() => false)
    if (!ok) throw new Error('Cần WebGL để chạy nhận dạng khuôn mặt')
    await tf.ready()
    await fa.nets.tinyFaceDetector.loadFromUri('/models')
    await fa.nets.faceLandmark68TinyNet.loadFromUri('/models')
    await fa.nets.faceRecognitionNet.loadFromUri('/models')
    return fa
  })()
  faceP.catch(() => { faceP = null })
  return faceP
}

export type FaceHit = { box: { x: number; y: number; w: number; h: number }; descriptor: Float32Array; ear: number; yaw: number }

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
/** Tỉ lệ mở mắt (EAR) từ 6 điểm mắt của bộ 68 điểm. */
function eyeRatio(e: { x: number; y: number }[]) { return (dist(e[1], e[5]) + dist(e[2], e[4])) / (2 * dist(e[0], e[3]) || 1) }

export async function faces(fa: FaceApi, input: HTMLVideoElement | HTMLCanvasElement): Promise<FaceHit[]> {
  const res = await fa.detectAllFaces(input, new fa.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })).withFaceLandmarks(true).withFaceDescriptors()
  return res.map((r) => {
    const pts = r.landmarks.positions
    const L = pts.slice(36, 42), R = pts.slice(42, 48), nose = pts[30]
    const eyeL = { x: L.reduce((s, p) => s + p.x, 0) / 6, y: 0 }, eyeR = { x: R.reduce((s, p) => s + p.x, 0) / 6, y: 0 }
    const b = r.detection.box
    return {
      box: { x: b.x, y: b.y, w: b.width, h: b.height },
      descriptor: Float32Array.from(r.descriptor),
      ear: (eyeRatio(L) + eyeRatio(R)) / 2,
      // âm = quay sang trái của người dùng trên ảnh, dương = quay phải
      yaw: ((nose.x - eyeL.x) / ((eyeR.x - eyeL.x) || 1)) - 0.5,
    }
  })
}

// ---------- giọng nói ----------
let speaking = false
const queue: string[] = []
export let voiceOn = true
export const setVoice = (on: boolean) => { voiceOn = on; if (!on) { queue.length = 0; speechSynthesis?.cancel() } }

export function speak(text: string) {
  if (!voiceOn || !('speechSynthesis' in window)) return
  queue.push(text)
  if (queue.length > 3) queue.splice(0, queue.length - 3)
  pump()
}
function pump() {
  if (speaking || !queue.length) return
  speaking = true
  const u = new SpeechSynthesisUtterance(queue.shift()!)
  u.lang = 'vi-VN'
  const v = speechSynthesis.getVoices().find((x) => /^vi/i.test(x.lang))
  if (v) u.voice = v
  let fin = false
  const done = () => { if (fin) return; fin = true; speaking = false; setTimeout(pump, 120) }
  u.onend = done; u.onerror = done
  setTimeout(done, Math.max(3000, u.text.length * 90))
  speechSynthesis.speak(u)
}

/** Vẽ khung xương, nhãn tên và số lần lên canvas phủ trên video. */
const EDGES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]]
export function drawPose(g: CanvasRenderingContext2D, P: Det['P'], color: string, tag?: string, bubble?: string) {
  const S = g.canvas.width / 1280
  g.lineCap = 'round'; g.strokeStyle = color; g.lineWidth = 5 * S
  for (const [a, b] of EDGES) {
    if ((P[a].v ?? 1) < 0.4 || (P[b].v ?? 1) < 0.4) continue
    g.beginPath(); g.moveTo(P[a].x, P[a].y); g.lineTo(P[b].x, P[b].y); g.stroke()
  }
  g.fillStyle = '#fff'
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    if ((P[i].v ?? 1) < 0.4) continue
    g.beginPath(); g.arc(P[i].x, P[i].y, 5 * S, 0, 7); g.fill()
  }
  const xs = P.filter((q) => (q.v ?? 1) > 0.4), cx = xs.reduce((s, q) => s + q.x, 0) / (xs.length || 1)
  const top = Math.min(...xs.map((q) => q.y), g.canvas.height), bottom = Math.max(...xs.map((q) => q.y), 0)
  const label = (text: string, y: number, bg: string, fg: string, size: number) => {
    g.font = `700 ${size * S}px "Be Vietnam Pro", system-ui, sans-serif`
    let w = g.measureText(text).width + 24 * S
    if (w > g.canvas.width - 8) { g.font = `700 ${size * S * 0.75}px "Be Vietnam Pro", sans-serif`; w = g.measureText(text).width + 24 * S }
    const x = Math.max(4, Math.min(g.canvas.width - w - 4, cx - w / 2))
    g.fillStyle = bg; g.beginPath(); g.roundRect(x, y, w, 36 * S, 10 * S); g.fill()
    g.fillStyle = fg; g.fillText(text, x + 12 * S, y + 25 * S)
  }
  if (tag) label(tag, Math.max(4, top - 70 * S), color, '#fff', 22)
  if (bubble) label(bubble, Math.min(g.canvas.height - 44 * S, bottom + 12 * S), '#fff', '#111', 20)
}
