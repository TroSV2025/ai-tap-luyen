import { useEffect, useState } from 'react'
import { isOffline, onNetChange, pending, syncOutbox, type OutboxItem } from '../lib/offline'

/** Trên thanh đầu trang: báo mất mạng và số kết quả đang chờ gửi, bấm để xem và gửi lại. */
export default function NetStatus() {
  const [off, setOff] = useState(isOffline())
  const [items, setItems] = useState<OutboxItem[]>([])
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const refresh = () => { setOff(isOffline()); void pending().then(setItems).catch(() => {}) }
    refresh()
    const un = onNetChange(refresh)
    void syncOutbox()
    const id = setInterval(() => { if (!isOffline()) void syncOutbox() }, 60_000)
    return () => { un(); clearInterval(id) }
  }, [])

  const sync = async () => {
    setMsg('Đang gửi…')
    const r = await syncOutbox()
    setMsg(r.sent || r.failed ? `Đã gửi ${r.sent}${r.failed ? `, ${r.failed} bị máy chủ từ chối (xem lý do bên dưới)` : ''}.` : isOffline() ? 'Vẫn chưa có mạng.' : 'Không gửi được, thử lại sau.')
  }

  if (!off && !items.length) return null
  return (
    <span className="net">
      <button className={`small ${off ? 'warn' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        {off ? 'Không có mạng' : 'Đã có mạng'}{items.length ? ` · ${items.length} chờ gửi` : ''}
      </button>
      {open && (
        <div className="card pop" role="dialog" aria-label="Kết quả chờ gửi">
          {off && <p className="note">Bạn vẫn tập và chấm được. Kết quả được lưu trên máy này và tự gửi khi có mạng. Đừng đăng xuất hoặc xoá dữ liệu trình duyệt trước khi gửi xong.</p>}
          {items.length ? (
            <ul>{items.map((i) => (
              <li key={i.id}>{i.title}<div className="note">{new Date(i.created).toLocaleString('vi-VN')}{i.error ? ` · bị từ chối: ${i.error}` : ''}</div></li>
            ))}</ul>
          ) : <p className="note">Không có kết quả chờ gửi.</p>}
          {items.length > 0 && <button className="pri small" onClick={sync} disabled={off}>Gửi ngay</button>}
          {msg && <p className="note" role="status">{msg}</p>}
        </div>
      )}
    </span>
  )
}
