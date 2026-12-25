import { Link, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import useTheme from '../hooks/useTheme.js'
import { canManage, roleLabel } from '../utils/roles.js'
import { useEffect, useState } from 'react'
import TopicMenu from './TopicMenu.jsx'
import Hero from './Hero.jsx'
import Footer from './Footer.jsx'
import BackToTop from './BackToTop.jsx'
import './layout.css'

const THEME_LABELS = { light: 'روشن', dark: 'تاریک' }

function BookLogo() {
  return (
    <svg className="brand__logo" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">
      <path d="M16 7c-2.5-2-6-3-11-3v19c5 0 8.5 1 11 3 2.5-2 6-3 11-3V4c-5 0-8.5 1-11 3Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M16 7v19" stroke="currentColor" strokeWidth="2" />
      <path d="M5 4v19c5 0 8.5 1 11 3V7C13.5 5 10 4 5 4Z" fill="currentColor" opacity="0.9" />
    </svg>
  )
}

function ThemeIcon({ dark }) {
  if (dark) {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
        <path d="M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function NavLink({ to, current, children }) {
  return (
    <Link to={to} aria-current={current ? 'page' : undefined}>
      {children}
    </Link>
  )
}

export default function Layout() {
  const { user, logout } = useAuth()
  const { theme, toggle } = useTheme()
  const { pathname } = useLocation()
  const isHome = pathname === '/'
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    function updateScroll() {
      setScrolled(window.scrollY > 8)
    }
    updateScroll()
    window.addEventListener('scroll', updateScroll, { passive: true })
    return () => window.removeEventListener('scroll', updateScroll)
  }, [])
  const nextTheme = theme === 'dark' ? 'light' : 'dark'

  return (
    <>
      <a className="skip-link" href="#main">
        پرش به محتوای اصلی
      </a>
      <header className={scrolled ? 'header header--scrolled' : 'header'}>
        <div className="header__inner">
          <TopicMenu />
          <Link to="/" className="brand">
            <span className="brand__mark">
              <BookLogo />
            </span>
            <span className="brand__name">کتابخانه دیجیتال</span>
          </Link>
          <nav aria-label="منوی اصلی">
            <NavLink to="/articles" current={pathname.startsWith('/articles')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" style={{ verticalAlign: 'middle' }}>
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <path d="M7 8h4m-4 4h4m-4 4h10M15 8h2v4h-2z" />
              </svg>{' '}نوشته
            </NavLink>
            {user ? (
              <>
                <span className="header__user">
                  {user.username} · {roleLabel(user)}
                </span>
                <NavLink to="/dashboard" current={pathname.startsWith('/dashboard')}>
                  داشبورد
                </NavLink>
                {canManage(user) && (
                  <NavLink to="/panel/resources" current={pathname.startsWith('/panel')}>
                    پنل مدیریت
                  </NavLink>
                )}
                {canManage(user) && (
                  <NavLink to="/resources/new" current={pathname === '/resources/new'}>
                    ثبت منبع
                  </NavLink>
                )}
                <button type="button" className="header__logout" onClick={logout}>
                  خروج
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" current={pathname === '/login'}>
                  ورود
                </NavLink>
                <NavLink to="/register" current={pathname === '/register'}>
                  ثبت‌نام
                </NavLink>
              </>
            )}
            <button
              type="button"
              className="header__theme"
              onClick={toggle}
              aria-label={`تغییر به پوسته ${THEME_LABELS[nextTheme]}`}
            >
              <ThemeIcon dark={nextTheme === 'dark'} />
              <span>{THEME_LABELS[nextTheme]}</span>
            </button>
          </nav>
        </div>
      </header>
      {isHome && <Hero />}
      <main
        className={isHome ? 'container container--wide' : pathname.startsWith('/dashboard') ? 'container container--bleed' : 'container'}
        id="main"
        tabIndex={-1}
      >
        <Outlet />
      </main>
      <Footer />
      <BackToTop />
    </>
  )
}
