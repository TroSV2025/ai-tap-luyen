import { createContext, useContext, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { api, getToken, ROLE_NAMES, setToken, type User } from './lib/api'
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
  teacher: [['/lop', 'Lớp của tôi'], ['/luyen-tap', 'Thử bài tập']],
  expert: [['/tieu-chi', 'Tiêu chí chấm'], ['/luyen-tap', 'Thử bài tập']],
  admin: [['/nguoi-dung', 'Tài khoản'], ['/lop', 'Lớp'], ['/tieu-chi', 'Tiêu chí chấm']],
}
const HOME: Record<string, string> = { student: '/', teacher: '/lop', expert: '/tieu-chi', admin: '/nguoi-dung' }

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(!!getToken())
  const nav = useNavigate()

  const refresh = async () => setUser(await api<User>('/api/auth/me'))
  useEffect(() => {
    if (getToken()) refresh().catch(() => setToken(null)).finally(() => setLoading(false))
  }, [])

  if (loading) return <main><p className="note">Đang tải…</p></main>
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login onLogin={(u) => { setUser(u); nav(HOME[u.role]) }} />} />
      </Routes>
    )
  }
  const logout = () => { setToken(null); setUser(null); nav('/dang-nhap') }
  const r = user.role
  return (
    <UserCtx.Provider value={{ user, refresh }}>
      <header className="top">
        <a className="brand" href={HOME[r]}>AI <b>tập luyện</b></a>
        <nav aria-label="Điều hướng chính">
          {NAV[r].map(([to, label]) => <NavLink key={to} to={to} end>{label}</NavLink>)}
        </nav>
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
        <Route path="*" element={<Navigate to={HOME[r]} replace />} />
      </Routes>
    </UserCtx.Provider>
  )
}
