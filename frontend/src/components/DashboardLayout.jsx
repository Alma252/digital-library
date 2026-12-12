import { Outlet } from 'react-router-dom'
import RoleMenu from './RoleMenu.jsx'
import './dashboard.css'

/** پوسته داشبورد: منوی نقش‌ها در کنار محتوا. */
export default function DashboardLayout() {
  return (
    <div className="dash">
      <RoleMenu />
      <div className="dash__content">
        <Outlet />
      </div>
    </div>
  )
}
