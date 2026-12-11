// Chép tệp chạy MediaPipe, mô hình khuôn mặt và tải mô hình tư thế vào public/ (chạy một lần sau npm install).
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const nm = join(root, 'node_modules')
const mp = join(root, 'public', 'mediapipe')
const models = join(root, 'public', 'models')
mkdirSync(mp, { recursive: true })
mkdirSync(models, { recursive: true })
cpSync(join(nm, '@mediapipe', 'tasks-vision', 'wasm'), join(mp, 'wasm'), { recursive: true })
for (const n of ['tiny_face_detector_model', 'face_landmark_68_tiny_model', 'face_recognition_model']) {
  for (const ext of ['-weights_manifest.json', '.bin']) {
    cpSync(join(nm, '@vladmandic', 'face-api', 'model', n + ext), join(models, n + ext))
  }
}
const pose = join(mp, 'pose_landmarker_lite.task')
if (!existsSync(pose)) {
  const url = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Không tải được mô hình tư thế: ${res.status}`)
  writeFileSync(pose, Buffer.from(await res.arrayBuffer()))
}
console.log('Đã chuẩn bị public/mediapipe và public/models')
