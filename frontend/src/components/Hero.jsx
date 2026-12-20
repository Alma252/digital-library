import './hero.css'

export default function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero__inner">
        <h1 id="hero-title" className="hero__title">
          کتابخانه <span>دیجیتال</span>
        </h1>
        <p className="hero__subtitle">دسترسی آسان به دانش، در هر زمان و مکان</p>
        <ul className="hero__chips" aria-label="ویژگی‌های کتابخانه">
          <li>PDF و EPUB</li>
          <li>خواندن آنلاین</li>
          <li>مناسب موبایل</li>
        </ul>
      </div>
    </section>
  )
}
