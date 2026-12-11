// "Tải về để dùng không có mạng": lưu dữ liệu lớp, bài giao, tiêu chí và mô hình lên điện thoại.
import { api } from './api'

type Klass = { id: number }

/** Lưu mô hình nhận dạng vào bộ nhớ đệm của service worker. onProgress(done, total). */
export function cacheModels(onProgress: (done: number, total: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!('serviceWorker' in navigator)) return reject(new Error('Trình duyệt này không hỗ trợ dùng không có mạng'))
    navigator.serviceWorker.ready.then((reg) => {
      const sw = reg.active
      if (!sw) return reject(new Error('Ứng dụng chưa sẵn sàng, hãy tải lại trang rồi thử lại'))
      const onMsg = (e: MessageEvent) => {
        if (e.data?.type === 'cache-progress') {
          onProgress(e.data.done, e.data.total)
          if (e.data.done === e.data.total) { navigator.serviceWorker.removeEventListener('message', onMsg); resolve() }
        } else if (e.data?.type === 'cache-error') {
          navigator.serviceWorker.removeEventListener('message', onMsg); reject(new Error(e.data.message))
        }
      }
      navigator.serviceWorker.addEventListener('message', onMsg)
      sw.postMessage({ type: 'cache-models' })
    }, reject)
  })
}

/** Gọi các API cần cho buổi tập để api() lưu bản sao. Trả về số lớp đã lưu. */
export async function prefetchData(): Promise<number> {
  await api('/api/criteria')
  const classes = await api<Klass[]>('/api/classes')
  for (const k of classes) {
    await api(`/api/classes/${k.id}`)
    await api(`/api/classes/${k.id}/assignments`)
  }
  return classes.length
}

/** Xin trình duyệt không tự xoá dữ liệu đã lưu khi máy đầy bộ nhớ. */
export const persist = () => navigator.storage?.persist?.().catch(() => false)
