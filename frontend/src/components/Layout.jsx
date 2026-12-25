import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import useTheme from '../hooks/useTheme.js'
import { canManage } from '../utils/roles.js'
import TopicMenu from './TopicMenu.jsx'
import Hero from './Hero.jsx'
import Footer from './Footer.jsx'
import BackToTop from './BackToTop.jsx'
import Icon from './Icon.jsx'
import UserMenu from './UserMenu.jsx'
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

export default function Layout() {
  const { user, logout } = useAuth()
  const { theme, toggle } = useTheme()
  const { pathname, hash } = useLocation()
  const isHome = pathname === '/'
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    function updateScroll() {
      setScrolled(window.scrollY > 8)
    }
    updateScroll()
    window.addEventListener('scroll', updateScroll, { passive: true })
    return () => window.removeEventListener('scroll', updateScroll)
  }, [])

  useEffect(() => {
    setMenuOpen(false)
  }, [pathname])

  // لنگر «کتاب‌ها» در SPA خودکار اسکرول نمی‌شود.
  useEffect(() => {
    if (!hash) return undefined
    const id = hash.slice(1)
    const reduce = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    const scrollToTarget = () => {
      const target = document.getElementById(id)
      if (!target) return false
      target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
      return true
    }
    if (scrollToTarget()) return undefined
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      if (scrollToTarget() || tries >= 20) window.clearInterval(timer)
    }, 50)
    return () => window.clearInterval(timer)
  }, [hash, pathname])

  const nextTheme = theme === 'dark' ? 'light' : 'dark'

  return (
    <>
      <a className="skip-link" href="#main">
        پرش به محتوای اصلی
      </a>
      <header className={scrolled ? 'header header--scrolled' : 'header'}>
        <Link to="/" className="brand">
          <BookLogo />
          <span>کتابخانه دیجیتال</span>
        </Link>

        <nav id="main-nav" className={menuOpen ? 'header__nav header__nav--open' : 'header__nav'} aria-label="منوی اصلی">
          <NavLink to="/" end className="header__link">
            <Icon name="home" size={18} />
            خانه
          </NavLink>
          <Link to={{ pathname: '/', hash: '#all-resources' }} className="header__link">
            کتاب‌ها
          </Link>
          <TopicMenu />
          <NavLink to="/articles" className="header__link">
            نوشته
          </NavLink>
          {user && canManage(user) && (
            <NavLink to="/panel/resources" className="header__link">پنل مدیریت</NavLink>
          )}
          {user && (
            <NavLink to="/dashboard" className="header__link header__link--accent">
              <Icon name="dashboard" size={18} />
              داشبورد
            </NavLink>
          )}
        </nav>

        <div className="header__end">
          {user ? (
            <UserMenu user={user} canCreate={canManage(user)} onLogout={logout} />
          ) : (
            <>
              <Link to="/login" className="header__link">ورود</Link>
              <Link to="/register" className="header__cta">ثبت‌نام</Link>
            </>
          )}
          <span className="header__divider" aria-hidden="true" />
          <button type="button" className="header__icon-button" onClick={toggle} aria-label={`تغییر به پوسته ${THEME_LABELS[nextTheme]}`}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={20} />
          </button>
          <button
            type="button"
            className="header__icon-button header__toggle"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            aria-label={menuOpen ? 'بستن منو' : 'باز کردن منو'}
            onClick={() => setMenuOpen((value) => !value)}
          >
            <Icon name={menuOpen ? 'close' : 'menu'} size={22} />
          </button>
        </div>
      </header>
      {isHome && (
        <div className="home-hero">
          <Hero />
        </div>
      )}
      <main
        className={isHome ? 'container container--wide home-main' : pathname.startsWith('/dashboard') ? 'container container--bleed' : 'container'}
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
