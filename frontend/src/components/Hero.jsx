import './hero.css'

export default function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero__inner">
        <h1 id="hero-title" className="hero__title">
          کتابخانه <span>دیجیتال</span>
        </h1>
        <p className="hero__subtitle">دسترسی آسان به دانش، در هر زمان و مکان</p>
        <ul className="hero__stats" aria-label="آمار کتابخانه">
          <li>
            <strong>هزاران</strong>
            <span>منبع آموزشی</span>
          </li>
          <li>
            <strong>PDF و EPUB</strong>
            <span>خواندن آنلاین و دانلود</span>
          </li>
          <li>
            <strong>همه‌جا</strong>
            <span>روی موبایل و دسکتاپ</span>
          </li>
        </ul>
      </div>
    </section>
  )
}
