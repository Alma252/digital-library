import { Outlet } from 'react-router-dom'
import RoleMenu from './RoleMenu.jsx'
import './dashboard.css'
import './dashboard-home.css'

/** پوسته داشبورد: منوی نقش‌ها و محتوا. بنر فقط روی صفحه حساب شخصی است، چون دکمه ویرایش به state همان صفحه وصل است. */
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
