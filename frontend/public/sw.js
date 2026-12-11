// Bộ nhớ đệm để mở ứng dụng và chấm bài khi không có mạng.
// - Khi cài: lưu khung ứng dụng (index.html, mã JS/CSS) theo danh sách precache.json do bước build tạo.
// - Mô hình (MediaPipe, khuôn mặt): lưu khi dùng lần đầu, hoặc khi bấm "Tải về để dùng không có mạng".
// - API: không lưu ở đây; ứng dụng tự lưu dữ liệu cần thiết trong IndexedDB.
const SHELL = 'tl-shell-'
const MODELS = 'tl-models-v1'

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const list = await (await fetch('/precache.json', { cache: 'no-store' })).json()
    const cache = await caches.open(SHELL + list.version)
    await cache.addAll(list.shell)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const list = await (await fetch('/precache.json', { cache: 'no-store' })).json().catch(() => null)
    if (list) for (const k of await caches.keys()) if (k.startsWith(SHELL) && k !== SHELL + list.version) await caches.delete(k)
    await self.clients.claim()
  })())
})

const isModel = (p) => p.startsWith('/mediapipe/') || p.startsWith('/models/')

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  if (req.mode === 'navigate') {
    // Trang: lấy bản mới nếu có mạng, không thì dùng bản đã lưu
    event.respondWith(fetch(req).catch(async () => (await caches.match('/index.html', { ignoreSearch: true })) || Response.error()))
    return
  }
  if (isModel(url.pathname) || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith((async () => {
      const hit = await caches.match(req, { ignoreSearch: true })
      if (hit) return hit
      const res = await fetch(req)
      if (res.ok) {
        const name = isModel(url.pathname) ? MODELS : (await caches.keys()).find((k) => k.startsWith(SHELL)) || MODELS
        ;(await caches.open(name)).put(req, res.clone())
      }
      return res
    })())
  }
})

// Ứng dụng nhờ tải trước mô hình để dùng khi không có mạng
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'cache-models') return
  event.waitUntil((async () => {
    const list = await (await fetch('/precache.json', { cache: 'no-store' })).json()
    const cache = await caches.open(MODELS)
    let done = 0
    for (const u of list.models) {
      if (!(await cache.match(u))) await cache.add(u)
      done++
      event.source?.postMessage({ type: 'cache-progress', done, total: list.models.length })
    }
  })().catch((e) => event.source?.postMessage({ type: 'cache-error', message: String(e) })))
})
