import { useEffect, useState } from 'react'
import { faNumber } from '../utils/format.js'
import {
  ACCESS_POLICY_LABELS,
  CALENDAR_LABELS,
  EXTRACTION_STATUS_LABELS,
  FILE_TYPE_LABELS,
  LANGUAGE_LABELS,
  STATUS_LABELS,
} from '../utils/labels.js'
import { ORDERING_VALUES } from '../utils/searchParams.js'
import './forms.css'
import './resource-list.css'

const ORDERING_LABELS = {
  relevance: 'مرتبط‌ترین',
  '-created_at': 'جدیدترین',
  created_at: 'قدیمی‌ترین',
  title: 'عنوان (الفبا)',
  '-title': 'عنوان (برعکس الفبا)',
  publication_year: 'سال انتشار (صعودی)',
  '-publication_year': 'سال انتشار (نزولی)',
}

/**
 * نوار جست‌وجو و فیلتر. مقدارها از URL می‌آیند (values) و تغییرها با onChange به صفحه برمی‌گردند.
 * تغییر هر فیلتر صفحه را به ۱ برمی‌گرداند (page: '').
 * errors پیام‌های اعتبارسنجی پارامترها است (بخش ۷ قرارداد).
 */
export default function ResourceFilters({
  values,
  categories = [],
  hasFilters,
  errors = {},
  onChange,
  onClear,
  showStatus = false,
  showLanguageCategory = true,
}) {
  const [searchText, setSearchText] = useState(values.search)
  const [syncedSearch, setSyncedSearch] = useState(values.search)

  // وقتی URL عوض شد (دکمه برگشت مرورگر، پاک‌کردن فیلترها)، کادر جست‌وجو هم هماهنگ شود
  if (values.search !== syncedSearch) {
    setSyncedSearch(values.search)
    setSearchText(values.search)
  }

  // جست‌وجو ۴۰۰ میلی‌ثانیه بعد از آخرین تایپ اعمال می‌شود (Enter فوراً اعمال می‌کند)
  useEffect(() => {
    if (searchText.trim() === values.search) return undefined
    const timer = setTimeout(() => onChange({ search: searchText.trim(), page: '' }), 400)
    return () => clearTimeout(timer)
  }, [searchText, values.search, onChange])

  function handleSubmit(event) {
    event.preventDefault()
    onChange({ search: searchText.trim(), page: '' })
  }

  function handleClear() {
    setSearchText('')
    onClear()
  }

  const hasCalendar = Boolean(values.calendar)
  const hasSearch = Boolean(values.search)

  return (
    <div className={showStatus ? 'toolbar toolbar--admin' : 'toolbar'}>
      <form className="toolbar__search field" role="search" onSubmit={handleSubmit}>
        <label className="field__label" htmlFor="filter-search">
          {showStatus
            ? 'جست‌وجو بر اساس عنوان یا نام نویسنده'
            : 'جست‌وجو در عنوان، نویسنده، ناشر، کلیدواژه و توضیحات'}
        </label>
        <input
          id="filter-search"
          type="search"
          className={errors.search ? 'field__input field__input--invalid' : 'field__input'}
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          autoComplete="off"
          aria-invalid={errors.search ? 'true' : undefined}
          aria-describedby={errors.search ? 'filter-search-error' : undefined}
        />
        {errors.search && (
          <p className="field__error" id="filter-search-error">
            {errors.search}
          </p>
        )}
      </form>

      {showLanguageCategory && (
        <details className="multi-filter">
          <summary className="field__input multi-filter__summary">
            دسته‌بندی
            {values.category.length > 0 && <span className="multi-filter__count"> ({faNumber(values.category.length)} انتخاب)</span>}
          </summary>
          <fieldset className="multi-filter__options">
            <legend className="visually-hidden">دسته‌بندی (می‌توانید چند مورد انتخاب کنید)</legend>
            {categories.map((category) => {
              const id = String(category.id)
              const checked = values.category.includes(id)
              return (
                <label key={id} className="multi-filter__option">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      onChange({
                        category: checked ? values.category.filter((value) => value !== id) : [...values.category, id],
                        page: '',
                      })
                    }
                  />
                  {category.name}
                </label>
              )
            })}
          </fieldset>
        </details>
      )}

      {showStatus && (
        <>
          <div className="field">
            <label className="field__label" htmlFor="filter-status">
              وضعیت انتشار
            </label>
            <select
              id="filter-status"
              className="field__input"
              value={values.status || ''}
              onChange={(event) => onChange({ status: event.target.value, page: '' })}
            >
              <option value="">همه</option>
              {Object.entries(STATUS_LABELS).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="filter-access-policy">
              سیاست دسترسی
            </label>
            <select
              id="filter-access-policy"
              className="field__input"
              value={values.access_policy || ''}
              onChange={(event) => onChange({ access_policy: event.target.value, page: '' })}
            >
              <option value="">همه</option>
              {Object.entries(ACCESS_POLICY_LABELS).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="filter-extraction">
              وضعیت استخراج
            </label>
            <select
              id="filter-extraction"
              className="field__input"
              value={values.extraction || ''}
              onChange={(event) => onChange({ extraction: event.target.value, page: '' })}
            >
              <option value="">همه</option>
              {Object.entries(EXTRACTION_STATUS_LABELS).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {showLanguageCategory && (
        <div className="field">
          <label className="field__label" htmlFor="filter-language">
            زبان
          </label>
          <select
            id="filter-language"
            className="field__input"
            value={values.language}
            onChange={(event) => onChange({ language: event.target.value, page: '' })}
          >
            <option value="">همه</option>
            {Object.entries(LANGUAGE_LABELS).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="field">
        <label className="field__label" htmlFor="filter-file-type">
          قالب فایل
        </label>
        <select
          id="filter-file-type"
          className="field__input"
          value={values.file_type}
          onChange={(event) => onChange({ file_type: event.target.value, page: '' })}
        >
          <option value="">همه</option>
          {Object.entries(FILE_TYPE_LABELS).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </div>

      {!showStatus && (
      <details className="advanced">
        <summary className="link-button advanced__summary">جست‌وجوی پیشرفته</summary>
        <div className="advanced__grid">
          <label className="advanced__check">
            <input
              type="checkbox"
              checked={values.in_text === 'true'}
              disabled={!hasSearch}
              onChange={(event) => onChange({ in_text: event.target.checked ? 'true' : '', page: '' })}
            />
            جست‌وجو در متن فایل‌ها
          </label>
          <p className="field__hint advanced__hint">
            {hasSearch ? 'فقط منابعی که مجوز خواندن دارید در متن جست‌وجو می‌شوند.' : 'اول یک عبارت جست‌وجو بنویسید.'}
          </p>

          <label className="advanced__check">
            <input
              type="checkbox"
              checked={values.accessible === 'true'}
              onChange={(event) => onChange({ accessible: event.target.checked ? 'true' : '', page: '' })}
            />
            فقط منابعی که به آن‌ها دسترسی دارم
          </label>

          <div className="field">
            <label className="field__label" htmlFor="filter-calendar">
              تقویم سال انتشار
            </label>
            <select
              id="filter-calendar"
              className="field__input"
              value={values.calendar}
              onChange={(event) => onChange({ calendar: event.target.value, page: '' })}
            >
              <option value="">همه</option>
              {Object.entries(CALENDAR_LABELS).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="filter-year-from">
              از سال
            </label>
            <input
              id="filter-year-from"
              className="field__input"
              type="number"
              inputMode="numeric"
              min="1"
              max="2200"
              disabled={!hasCalendar}
              value={values.year_from}
              onChange={(event) => onChange({ year_from: event.target.value, page: '' })}
            />
          </div>

          <div className="field">
            <label className="field__label" htmlFor="filter-year-to">
              تا سال
            </label>
            <input
              id="filter-year-to"
              className="field__input"
              type="number"
              inputMode="numeric"
              min="1"
              max="2200"
              disabled={!hasCalendar}
              value={values.year_to}
              onChange={(event) => onChange({ year_to: event.target.value, page: '' })}
            />
          </div>

          <div className="field">
            <label className="field__label" htmlFor="filter-ordering">
              ترتیب
            </label>
            <select
              id="filter-ordering"
              className="field__input"
              value={values.ordering}
              onChange={(event) => onChange({ ordering: event.target.value, page: '' })}
            >
              <option value="">پیش‌فرض</option>
              {ORDERING_VALUES.map((value) => (
                <option
                  key={value}
                  value={value}
                  disabled={
                    (value === 'relevance' && !hasSearch) ||
                    ((value === 'publication_year' || value === '-publication_year') && !hasCalendar)
                  }
                >
                  {ORDERING_LABELS[value]}
                </option>
              ))}
            </select>
          </div>

          {(errors.calendar || errors.year || errors.yearRange || errors.ordering) && (
            <p className="field__error advanced__error" role="alert">
              {errors.calendar || errors.year || errors.yearRange || errors.ordering}
            </p>
          )}
        </div>
      </details>
      )}

      {hasFilters && (
        <button type="button" className="link-button toolbar__clear" onClick={handleClear}>
          پاک‌کردن فیلترها
        </button>
      )}
    </div>
  )
}
