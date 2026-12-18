import { Fragment } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { faNumber } from '../utils/format.js'
import { ACCESS_LABELS, CALENDAR_LABELS, FILE_TYPE_LABELS, LANGUAGE_LABELS, STATUS_LABELS, label } from '../utils/labels.js'
import './resource-list.css'

const COVER_COUNT = 6

function coverIndex(title) {
  let hash = 0
  for (const char of String(title ?? '')) hash = (hash * 31 + char.codePointAt(0)) >>> 0
  return hash % COVER_COUNT
}

function CalendarIcon() {
  return (
    <svg className="resource-card__icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <rect x="2" y="3.5" width="12" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M2 6.5h12M5.5 2v3M10.5 2v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function CategoryIcon() {
  return (
    <svg className="resource-card__icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d="M2 3.5h5l1.3 1.5H14v8H2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

function LanguageIcon() {
  return (
    <svg className="resource-card__icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M2.2 8h11.6M8 2c1.8 1.7 2.6 3.7 2.6 6S9.8 12.3 8 14c-1.8-1.7-2.6-3.7-2.6-6S6.2 3.7 8 2Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d="M8 2v8m0 0 3-3m-3 3L5 7M3 13h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function BookCover({ title, image }) {
  if (image) {
    return <img className="resource-card__cover" src={image} alt="" loading="lazy" />
  }
  const initial = Array.from(String(title ?? '').trim())[0] ?? 'ک'
  return (
    <span
      className={`resource-card__cover resource-card__cover--${coverIndex(title) + 1}`}
      aria-hidden="true"
    >
      <span className="resource-card__cover-letter">{initial}</span>
    </span>
  )
}

export default function ResourceCard({ resource }) {
  const location = useLocation()
  const {
    id,
    title,
    authors,
    publication_year: year,
    calendar,
    language,
    categories,
    file_type: fileType,
    status,
    access_status: access,
    matched_in: matchedIn,
    cover_image: coverImage,
  } = resource

  return (
    <li className="resource-card">
      <BookCover title={title} image={coverImage} />
      <div className="resource-card__body">
        <h2 className="resource-card__title" dir="auto">
          <Link to={`/resources/${id}`} state={{ listSearch: location.search }}>
            {title}
          </Link>
        </h2>

        <p className="resource-card__authors">
          {authors.length > 0
            ? authors.map((author, index) => (
                <Fragment key={author.id}>
                  {index > 0 && '، '}
                  <bdi>{author.name}</bdi>
                </Fragment>
              ))
            : 'نویسنده نامشخص'}
        </p>

        <ul className="resource-card__meta">
          <li>
            <CalendarIcon />
            {year ? `${faNumber(year)} (${label(CALENDAR_LABELS, calendar)})` : 'سال نامشخص'}
          </li>
          {categories.length > 0 && (
            <li>
              <CategoryIcon />
              {categories.map((category) => category.name).join('، ')}
            </li>
          )}
          <li>
            <LanguageIcon />
            {label(LANGUAGE_LABELS, language)}
          </li>
        </ul>

        <div className="resource-card__actions">
          <span className={`btn-accent btn-accent--${access}`}>
            <DownloadIcon />
            {label(ACCESS_LABELS, access)}
          </span>
          <ul className="resource-card__badges">
            {fileType ? (
              <li className="badge badge--format" dir="ltr">
                {label(FILE_TYPE_LABELS, fileType)}
              </li>
            ) : (
              <li className="badge badge--status">بدون فایل</li>
            )}
            {matchedIn?.includes('text') && <li className="badge badge--status">یافت‌شده در متن فایل</li>}
            {status !== 'published' && <li className="badge badge--status">{label(STATUS_LABELS, status)}</li>}
          </ul>
        </div>
      </div>
    </li>
  )
}
