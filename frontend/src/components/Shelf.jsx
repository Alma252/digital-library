import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import ResourceCover from './ResourceCover.jsx'
import Icon from './Icon.jsx'
import { FILE_TYPE_LABELS, label } from '../utils/labels.js'
import './resource-list.css'
import './shelf.css'

function ArrowIcon({ direction }) {
  const rotate = direction === 'prev' ? 'rotate(180 12 12)' : undefined
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        d="M5 12h14m0 0-5-5m5 5-5 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        transform={rotate}
      />
    </svg>
  )
}

export function ShelfCard({ resource, favorite = false, onToggleFavorite }) {
  const location = useLocation()
  const { id, title, authors = [], file_type: fileType, cover_image: coverImage } = resource
  const authorNames = authors.length > 0 ? authors.map((author) => author.name).join('، ') : 'نویسنده نامشخص'

  return (
    <li className="shelf-card">
      <div className="shelf-card__cover-wrap">
        <Link className="shelf-card__link" to={`/resources/${id}`} state={{ listSearch: location.search }}>
          <ResourceCover id={id} title={title} image={coverImage} className="shelf-card__cover" />
          {fileType && (
            <span className="shelf-card__format" dir="ltr">
              {label(FILE_TYPE_LABELS, fileType)}
            </span>
          )}
        </Link>
        {onToggleFavorite && (
          <button
            type="button"
            className={favorite ? 'shelf-card__fav shelf-card__fav--on' : 'shelf-card__fav'}
            aria-pressed={favorite}
            aria-label={favorite ? `حذف ${title} از علاقه‌مندی‌ها` : `افزودن ${title} به علاقه‌مندی‌ها`}
            onClick={() => onToggleFavorite(resource)}
          >
            <Icon name="heart" size={16} />
          </button>
        )}
      </div>
      <Link className="shelf-card__link" to={`/resources/${id}`} state={{ listSearch: location.search }}>
        <h3 className="shelf-card__title" dir="auto">
          {title}
        </h3>
        <p className="shelf-card__author" dir="auto">
          {authorNames}
        </p>
      </Link>
    </li>
  )
}

function ShelfSkeleton() {
  return (
    <ul className="shelf__row" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <li key={index} className="shelf-card shelf-card--skeleton">
          <span className="shelf-skeleton shelf-skeleton--cover" />
          <span className="shelf-skeleton shelf-skeleton--title" />
          <span className="shelf-skeleton shelf-skeleton--author" />
        </li>
      ))}
    </ul>
  )
}

/**
 * یک قفسه‌ی افقی کتاب با اسکرول دکمه‌ای (سازگار با RTL) و اسنپ.
 */
export default function Shelf({ title, viewAllTo, items = [], status = 'ready', favoriteIds, onToggleFavorite }) {
  const headingId = useId()
  const rowRef = useRef(null)
  const [canPrev, setCanPrev] = useState(false)
  const [canNext, setCanNext] = useState(false)

  const updateArrows = useCallback(() => {
    const row = rowRef.current
    if (!row) return
    const maxScroll = Math.max(0, row.scrollWidth - row.clientWidth)
    const position = Math.abs(row.scrollLeft)
    setCanPrev(position > 1)
    setCanNext(position < maxScroll - 1)
  }, [])

  useEffect(() => {
    updateArrows()
    const row = rowRef.current
    if (!row) return undefined
    row.addEventListener('scroll', updateArrows, { passive: true })
    window.addEventListener('resize', updateArrows)
    return () => {
      row.removeEventListener('scroll', updateArrows)
      window.removeEventListener('resize', updateArrows)
    }
  }, [items, status, updateArrows])

  function scrollRow(direction) {
    const row = rowRef.current
    if (!row) return
    const rtl = window.getComputedStyle(row).direction === 'rtl'
    const amount = row.clientWidth * 0.8
    // در RTL جدید مرورگرها scrollLeft در ابتدا ۰ است و به سمت انتها منفی می‌شود.
    const sign = direction === 'next' ? (rtl ? -1 : 1) : rtl ? 1 : -1
    const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    row.scrollBy({ left: sign * amount, behavior: reduceMotion ? 'auto' : 'smooth' })
  }

  return (
    <section className="shelf" aria-labelledby={headingId}>
      <header className="shelf__header">
        <h2 id={headingId} className="shelf__title">
          {title}
        </h2>
        <div className="shelf__actions">
          <Link className="shelf__view-all" to={viewAllTo}>
            مشاهده‌ی همه ←
          </Link>
          {status === 'ready' && (
            <div className="shelf__controls">
              <button
                type="button"
                className="shelf__scroll"
                aria-label={`موارد قبلی ${title}`}
                disabled={!canPrev}
                onClick={() => scrollRow('prev')}
              >
                <ArrowIcon direction="prev" />
              </button>
              <button
                type="button"
                className="shelf__scroll"
                aria-label={`موارد بعدی ${title}`}
                disabled={!canNext}
                onClick={() => scrollRow('next')}
              >
                <ArrowIcon direction="next" />
              </button>
            </div>
          )}
        </div>
      </header>

      {status === 'loading' ? (
        <ShelfSkeleton />
      ) : (
        <ul
          ref={rowRef}
          role="list"
          className={`shelf__row${canNext ? ' shelf__row--fade' : ''}`}
        >
          {items.map((resource) => (
            <ShelfCard
              key={resource.id}
              resource={resource}
              favorite={favoriteIds?.has(resource.id)}
              onToggleFavorite={onToggleFavorite}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
