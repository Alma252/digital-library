import { useState } from 'react'
import heroImage from '../assets/hero.jpg'
import heroLibrary from '../assets/Untitled۱۱۲.png'
import Icon from './Icon.jsx'
import './hero.css'

const SLIDES = [
  {
    src: heroLibrary,
    width: 2048,
    height: 768,
    label: 'تالار مطالعه',
  },
  {
    src: heroImage,
    width: 2048,
    height: 535,
    label: 'کتابخانه',
  },
]

export default function Hero() {
  const [index, setIndex] = useState(0)

  function show(next) {
    setIndex((next + SLIDES.length) % SLIDES.length)
  }

  function startSearch() {
    const input = document.getElementById('filter-search')
    const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    input?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
    input?.focus()
  }

  return (
    <section className="hero" aria-labelledby="hero-title" aria-roledescription="carousel">
      {SLIDES.map((item, slideIndex) => (
        <img
          key={item.label}
          className={slideIndex === index ? 'hero__image hero__image--active' : 'hero__image'}
          src={item.src}
          alt=""
          width={item.width}
          height={item.height}
        />
      ))}
      <div className="hero__overlay" aria-hidden="true" />
      <div className="hero__inner">
        <h1 id="hero-title" className="hero__title">
          کتابخانه دیجیتال
        </h1>
        <p className="hero__subtitle">دسترسی آسان به دانش، در هر زمان و مکان</p>
        <button type="button" className="hero__search" onClick={startSearch}>
          <Icon name="search" size={18} />
          شروع جست‌وجو
        </button>
      </div>
      <div className="hero__controls">
        <button type="button" className="hero__nav" aria-label="تصویر قبلی بنر" onClick={() => show(index - 1)}>
          <Icon name="chevronRight" size={18} />
        </button>
        <div className="hero__dots" role="tablist" aria-label="تصویرهای بنر">
          {SLIDES.map((item, slideIndex) => (
            <button
              key={item.label}
              type="button"
              role="tab"
              aria-selected={slideIndex === index}
              aria-label={item.label}
              className={slideIndex === index ? 'hero__dot hero__dot--active' : 'hero__dot'}
              onClick={() => setIndex(slideIndex)}
            />
          ))}
        </div>
        <button type="button" className="hero__nav" aria-label="تصویر بعدی بنر" onClick={() => show(index + 1)}>
          <Icon name="chevronLeft" size={18} />
        </button>
      </div>
    </section>
  )
}
