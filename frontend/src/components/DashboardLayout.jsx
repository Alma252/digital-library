import { Outlet } from 'react-router-dom'
import RoleMenu from './RoleMenu.jsx'
import './dashboard.css'
import './dashboard-home.css'

/** پوسته پیشخوان و صفحه‌های مدیریت. بنر فقط روی داشبورد شخصی /dashboard/account است. */
export default function DashboardLayout() {
  return (
    <div className="dash-shell">
      <div className="dash-wrap">
        <div className="dash">
          <RoleMenu />
          <div className="dash__content">
            <Outlet />
          </div>
        </div>
      </div>
    </div>
  )
}
