import { Link, Outlet } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import useTheme from '../hooks/useTheme.js'
import './layout.css'

const canManage = (user) => user?.role === 'admin' || user?.role === 'librarian'

const THEME_LABELS = { light: 'روشن', dark: 'تاریک' }

export default function Layout() {
  const { user, logout } = useAuth()
  const { theme, toggle } = useTheme()
  const nextTheme = theme === 'dark' ? 'light' : 'dark'

  return (
    <>
      <a className="skip-link" href="#main">
        پرش به محتوای اصلی
      </a>
      <header className="header">
        <Link to="/" className="brand">
          کتابخانه دیجیتال
        </Link>
        <nav aria-label="منوی اصلی">
          {user ? (
            <>
              <span className="header__user">{user.username}</span>
              <Link to="/change-password">تغییر رمز</Link>
              {canManage(user) && <Link to="/panel/resources">پنل مدیریت</Link>}
              {canManage(user) && <Link to="/resources/new">ثبت منبع</Link>}
              <button type="button" className="header__logout" onClick={logout}>
                خروج
              </button>
            </>
          ) : (
            <>
              <Link to="/login">ورود</Link>
              <Link to="/register">ثبت‌نام</Link>
            </>
          )}
          <button
            type="button"
            className="header__theme"
            onClick={toggle}
            aria-label={`تغییر به پوسته ${THEME_LABELS[nextTheme]}`}
          >
            {THEME_LABELS[nextTheme]}
          </button>
        </nav>
      </header>
      <main className="container" id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </>
  )
}