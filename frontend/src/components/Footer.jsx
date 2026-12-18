import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { listCategories } from '../api/resources.js'
import { canManage } from '../utils/roles.js'
import './footer.css'

function SocialIcon({ kind }) {
  if (kind === 'telegram') {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
        <path
          d="M21 4 3.6 10.7c-.9.3-.9 1.6 0 1.9l4.4 1.4 1.7 5.4c.2.7 1.1.9 1.6.4l2.5-2.4 4.5 3.3c.6.4 1.4.1 1.6-.6L21 4Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  if (kind === 'github') {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
        <path
          d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.2-3.4-1.2-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7 3.6 3.6 0 0 1 .1-2.7s.8-.3 2.7 1a9.3 9.3 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .4 1 .4 1.9.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.4 4.7-4.6 5 .4.3.7 1 .7 2v3c0 .3.2.6.7.5A10 10 0 0 0 12 2Z"
          fill="currentColor"
        />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="m4 7 8 6 8-6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  )
}

function BookLogo() {
  return (
    <svg className="footer__logo" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">
      <path d="M16 7c-2.5-2-6-3-11-3v19c5 0 8.5 1 11 3 2.5-2 6-3 11-3V4c-5 0-8.5 1-11 3Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M16 7v19" stroke="currentColor" strokeWidth="2" />
      <path d="M5 4v19c5 0 8.5 1 11 3V7C13.5 5 10 4 5 4Z" fill="currentColor" opacity="0.9" />
    </svg>
  )
}

export default function Footer() {
  const { user } = useAuth()
  const [categories, setCategories] = useState([])
  const [year] = useState(() => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric' }).format(new Date()))

  useEffect(() => {
    listCategories()
      .then((rows) => setCategories(Array.isArray(rows) ? rows.filter((item) => item.parent == null).slice(0, 5) : []))
      .catch(() => setCategories([]))
  }, [])

  const canManageResources = Boolean(user && canManage(user))

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <footer className="footer" role="contentinfo">
      <div className="footer__cta-wrap">
        <section className="footer__cta" aria-labelledby="footer-cta-title">
          <div className="footer__cta-deco" aria-hidden="true" />
          <div className="footer__cta-body">
            <h2 id="footer-cta-title" className="footer__cta-title">
              دانش، یک جست‌وجو فاصله دارد
            </h2>
            <p className="footer__cta-text">منابع آموزشی و پژوهشی را در یک جا جست‌وجو کنید.</p>
            <Link to="/" className="footer__cta-button" onClick={scrollToTop}>
              شروع جست‌وجو
            </Link>
          </div>
        </section>
      </div>

      <div className="footer__body">
        <div className="footer__grid">
          <section className="footer__col footer__col--brand" aria-labelledby="footer-brand-title">
            <div className="footer__brand">
              <span className="footer__brand-mark">
                <BookLogo />
              </span>
              <h3 id="footer-brand-title" className="footer__brand-name">
                کتابخانه دیجیتال
              </h3>
            </div>
            <p className="footer__brand-text">دسترسی آسان به منابع آموزشی و پژوهشی، در هر زمان و مکان.</p>
            <div className="footer__social" aria-label="شبکه‌های اجتماعی">
              <a href="#" aria-label="تلگرام" rel="noopener" className="footer__social-link">
                <SocialIcon kind="telegram" />
              </a>
              <a href="#" aria-label="گیت‌هاب" rel="noopener" className="footer__social-link">
                <SocialIcon kind="github" />
              </a>
              <a href="#" aria-label="ایمیل" rel="noopener" className="footer__social-link">
                <SocialIcon kind="email" />
              </a>
            </div>
          </section>

          <nav className="footer__col" aria-label="دسترسی سریع">
            <h3 className="footer__col-title">دسترسی سریع</h3>
            <ul className="footer__links">
              <li>
                <Link to="/">صفحه‌ی اصلی</Link>
              </li>
              {!user && (
                <>
                  <li>
                    <Link to="/login">ورود</Link>
                  </li>
                  <li>
                    <Link to="/register">ثبت‌نام</Link>
                  </li>
                </>
              )}
              {user && (
                <li>
                  <Link to="/dashboard">داشبورد</Link>
                </li>
              )}
              {canManageResources && (
                <li>
                  <Link to="/resources/new">ثبت منبع</Link>
                </li>
              )}
            </ul>
          </nav>

          {categories.length > 0 && (
            <nav className="footer__col" aria-label="دسته‌بندی‌ها">
              <h3 className="footer__col-title">دسته‌بندی‌ها</h3>
              <ul className="footer__links">
                {categories.map((category) => (
                  <li key={category.id}>
                    <Link to={`/?category=${category.id}`}>{category.name}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <section className="footer__col" aria-labelledby="footer-about-title">
            <h3 id="footer-about-title" className="footer__col-title">
              درباره‌ی پروژه
            </h3>
            <p className="footer__about">پروژه‌ی درس مهندسی نرم‌افزار</p>
            <p className="footer__contact">تماس: library@example.com</p>
          </section>
        </div>
      </div>

      <div className="footer__bottom">
        <p className="footer__copyright">© {year} کتابخانه دیجیتال. همه‌ی حقوق محفوظ است.</p>
        <button type="button" className="footer__top-link" onClick={scrollToTop}>
          بازگشت به بالا ↑
        </button>
      </div>
    </footer>
  )
}
