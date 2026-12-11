import { createContext, useContext, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { api, getToken, ROLE_NAMES, setOwner, setToken, type User } from './lib/api'
import NetStatus from './components/NetStatus'
import { pending } from './lib/offline'
import Videos from './pages/Videos'
import Account from './pages/Account'
import AdminUsers from './pages/AdminUsers'
import ClassDetail from './pages/ClassDetail'
import ClassSession from './pages/ClassSession'
import Classes from './pages/Classes'
import CriteriaPage from './pages/CriteriaPage'
import FaceEnroll from './pages/FaceEnroll'
import Login from './pages/Login'
import StudentHome from './pages/StudentHome'
import Workout from './pages/Workout'

type Ctx = { user: User; refresh: () => Promise<void> }
const UserCtx = createContext<Ctx | null>(null)
export const useUser = () => useContext(UserCtx)!

const NAV: Record<string, [string, string][]> = {
  student: [['/', 'Bài của tôi'], ['/luyen-tap', 'Luyện tập tự do'], ['/khuon-mat', 'Khuôn mặt']],
  teacher: [['/lop', 'Lớp của tôi'], ['/video', 'Video chấm lại'], ['/luyen-tap', 'Thử bài tập']],
  expert: [['/tieu-chi', 'Tiêu chí chấm'], ['/video', 'Video & gán nhãn'], ['/luyen-tap', 'Thử bài tập']],
  admin: [['/nguoi-dung', 'Tài khoản'], ['/lop', 'Lớp'], ['/tieu-chi', 'Tiêu chí chấm'], ['/video', 'Video']],
}
const LAST_USER = 'tl_user'
const HOME: Record<string, string> = { student: '/', teacher: '/lop', expert: '/tieu-chi', admin: '/nguoi-dung' }

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(!!getToken())
  const nav = useNavigate()

  const remember = (u: User) => { setOwner(u.username); localStorage.setItem(LAST_USER, JSON.stringify(u)); setUser(u) }
  const refresh = async () => remember(await api<User>('/api/auth/me'))
  useEffect(() => {
    if (!getToken()) return
    // Đã đăng nhập trên máy này: dùng được ngay cả khi không có mạng
    const last = localStorage.getItem(LAST_USER)
    if (last) setOwner(JSON.parse(last).username)
    api<{ token: string; user: User }>('/api/auth/refresh', { method: 'POST' })
      .then((r) => { setToken(r.token); remember(r.user) })
      .catch((e) => {
        if (e.network && last) setUser(JSON.parse(last))
        else setToken(null)
      })
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <main><p className="note">Đang tải…</p></main>
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login onLogin={(u) => { remember(u); nav(HOME[u.role]) }} />} />
      </Routes>
    )
  }
  const logout = async () => {
    const left = (await pending().catch(() => [])).length
    if (left && !window.confirm(`Còn ${left} kết quả chưa gửi lên máy chủ. Đăng xuất bây giờ thì phải đăng nhập lại đúng tài khoản này mới gửi được. Vẫn đăng xuất?`)) return
    setToken(null); setOwner(''); localStorage.removeItem(LAST_USER); setUser(null); nav('/dang-nhap') }
  const r = user.role
  return (
    <UserCtx.Provider value={{ user, refresh }}>
      <header className="top">
        <a className="brand" href={HOME[r]}>AI <b>tập luyện</b></a>
        <nav aria-label="Điều hướng chính">
          {NAV[r].map(([to, label]) => <NavLink key={to} to={to} end>{label}</NavLink>)}
        </nav>
        <NetStatus />
        <span className="who">{user.full_name} · {ROLE_NAMES[r]}</span>
        <NavLink to="/tai-khoan" className="btn small">Tài khoản</NavLink>
        <button className="small ghost" onClick={logout}>Đăng xuất</button>
      </header>
      <Routes>
        <Route path="/" element={r === 'student' ? <StudentHome /> : <Navigate to={HOME[r]} replace />} />
        <Route path="/luyen-tap" element={<Workout />} />
        <Route path="/tap/:assignmentId" element={<Workout />} />
        <Route path="/khuon-mat" element={<FaceEnroll />} />
        <Route path="/lop" element={<Classes />} />
        <Route path="/lop/:classId" element={<ClassDetail />} />
        <Route path="/lop/:classId/buoi-tap" element={<ClassSession />} />
        <Route path="/tieu-chi" element={<CriteriaPage />} />
        <Route path="/nguoi-dung" element={<AdminUsers />} />
        <Route path="/tai-khoan" element={<Account />} />
        <Route path="/video" element={<Videos />} />
        <Route path="/video/:jobId" element={<Videos />} />
        <Route path="*" element={<Navigate to={HOME[r]} replace />} />
      </Routes>
    </UserCtx.Provider>
  )
}
