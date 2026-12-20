import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import useCategories from '../hooks/useCategories.js'
import { canManage } from '../utils/roles.js'
import './footer.css'

const REPO_URL = 'https://github.com/Alma252/digital-library'

function currentPersianYear() {
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric' }).format(new Date())
  } catch {
    return ''
  }
}

const YEAR = currentPersianYear()

function BookMark() {
  return (
    <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false">
      <path d="M16 7c-2.5-2-6-3-11-3v19c5 0 8.5 1 11 3 2.5-2 6-3 11-3V4c-5 0-8.5 1-11 3Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M16 7v19" stroke="currentColor" strokeWidth="2" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function GithubIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// CTA فقط در صفحه‌ی اصلی است؛ کادر جست‌وجو همان‌جا وجود دارد.
function startSearch() {
  const input = document.getElementById('filter-search')
  if (!input) return
  const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  input.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
  input.focus({ preventScroll: true })
}

export default function Footer() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const { categories } = useCategories()
  const showCta = pathname === '/'
  const topCategories = categories.filter((category) => category.parent == null).slice(0, 5)
  const hasCategories = topCategories.length > 0

  return (
    <footer className={showCta ? 'footer' : 'footer footer--plain'}>
      {showCta && (
        <div className="footer__cta-wrap">
          <section className="footer__cta" aria-labelledby="footer-cta-title">
            <div className="footer__cta-text">
              <h2 id="footer-cta-title">دانش، یک جست‌وجو فاصله دارد</h2>
              <p>در میان منابع آموزشی و پژوهشی کتابخانه بگردید و همین حالا بخوانید.</p>
            </div>
            <button type="button" className="footer__cta-button" onClick={startSearch}>
              <SearchIcon />
              شروع جست‌وجو
            </button>
          </section>
        </div>
      )}

      <div className="footer__main">
        <div className="footer__inner">
          <div className={hasCategories ? 'footer__grid' : 'footer__grid footer__grid--3'}>
            <div className="footer__brand">
              <p className="footer__brand-name">
                <BookMark />
                کتابخانه دیجیتال
              </p>
              <p className="footer__about">دسترسی آسان به منابع آموزشی و پژوهشی، در هر زمان و مکان.</p>
              <a
                className="footer__social"
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="مخزن پروژه در گیت‌هاب (در تب جدید)"
              >
                <GithubIcon />
              </a>
            </div>

            <nav className="footer__col" aria-label="دسترسی سریع">
              <h2 className="footer__title">دسترسی سریع</h2>
              <ul>
                <li>
                  <Link to="/">صفحه‌ی اصلی</Link>
                </li>
                {user ? (
                  <li>
                    <Link to="/dashboard">داشبورد</Link>
                  </li>
                ) : (
                  <>
                    <li>
                      <Link to="/login">ورود</Link>
                    </li>
                    <li>
                      <Link to="/register">ثبت‌نام</Link>
                    </li>
                  </>
                )}
                {user && canManage(user) && (
                  <li>
                    <Link to="/resources/new">ثبت منبع</Link>
                  </li>
                )}
              </ul>
            </nav>

            {hasCategories && (
              <nav className="footer__col" aria-label="دسته‌بندی‌ها">
                <h2 className="footer__title">دسته‌بندی‌ها</h2>
                <ul>
                  {topCategories.map((category) => (
                    <li key={category.id}>
                      <Link to={`/?category=${category.id}`}>{category.name}</Link>
                    </li>
                  ))}
                </ul>
              </nav>
            )}

            <div className="footer__col">
              <h2 className="footer__title">درباره‌ی پروژه</h2>
              <p className="footer__about">پروژه‌ی درس مهندسی نرم‌افزار؛ یک کتابخانه‌ی دیجیتال برای جست‌وجو، مطالعه و مدیریت منابع.</p>
            </div>
          </div>

          <div className="footer__bottom">
            <p>© {YEAR} کتابخانه دیجیتال. همه‌ی حقوق محفوظ است.</p>
          </div>
        </div>
      </div>
    </footer>
  )
}
