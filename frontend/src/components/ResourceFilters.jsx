import { useEffect, useRef, useState } from 'react'
import { suggestResources } from '../api/resources.js'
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

const SUGGEST_DELAY_MS = 250
const SUGGEST_TYPE_LABELS = { title: 'عنوان', author: 'نویسنده', keyword: 'کلیدواژه' }
const SUGGEST_LISTBOX_ID = 'filter-search-listbox'

function hasSuggestQuery(text) {
  const query = String(text ?? '').trim()
  return query.length >= 2 && query.length <= 100 && /[\p{L}\p{N}]/u.test(query)
}

function SuggestionIcon({ correction }) {
  if (correction) {
    return (
      <svg className="search-suggest__icon" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
        <path d="m4 15 1-3.5L13 3.5l3.5 3.5L8.5 15 4 15Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="m12 5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg className="search-suggest__icon" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
      <circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="m13.5 13.5 3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function highlightedParts(text, query) {
  const source = String(text ?? '')
  const needle = String(query ?? '').trim()
  if (!needle) return source
  const index = source.toLocaleLowerCase('fa').indexOf(needle.toLocaleLowerCase('fa'))
  if (index === -1) return source
  return (
    <>
      {source.slice(0, index)}
      <strong>{source.slice(index, index + needle.length)}</strong>
      {source.slice(index + needle.length)}
    </>
  )
}

function SearchIcon() {
  return (
    <svg
      className="filters__search-icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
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
  summary = null,
  showStatus = false,
  showLanguageCategory = true,
}) {
  const [searchText, setSearchText] = useState(values.search)
  const [syncedSearch, setSyncedSearch] = useState(values.search)
  const [suggestions, setSuggestions] = useState(null)
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [suggestTyping, setSuggestTyping] = useState(false)
  const [suggestLoading, setSuggestLoading] = useState(false)
  const searchRef = useRef(null)
  const searchBoxRef = useRef(null)
  const categoryButtonRef = useRef(null)
  const categoryRef = useRef(null)
  const [categoryOpen, setCategoryOpen] = useState(false)
  const [categorySearch, setCategorySearch] = useState('')

  // وقتی URL عوض شد (دکمه برگشت مرورگر، پاک‌کردن فیلترها)، کادر جست‌وجو هم هماهنگ شود
  if (values.search !== syncedSearch) {
    setSyncedSearch(values.search)
    // تغییر ناشی از همان تایپ کاربر است؛ پیشنهادها را باز نگه دار.
    // فقط تغییر بیرونی (برگشت مرورگر، پاک‌کردن فیلترها) کادر را هماهنگ و پیشنهادها را بسته می‌کند.
    if (values.search !== searchText.trim()) {
      setSearchText(values.search)
      setSuggestTyping(false)
      setSuggestLoading(false)
      setSuggestions(null)
      setSuggestOpen(false)
      setActiveIndex(-1)
    }
  }

  // جست‌وجو ۴۰۰ میلی‌ثانیه بعد از آخرین تایپ اعمال می‌شود (Enter فوراً اعمال می‌کند)
  useEffect(() => {
    if (searchText.trim() === values.search) return undefined
    const timer = setTimeout(() => onChange({ search: searchText.trim(), page: '' }), 400)
    return () => clearTimeout(timer)
  }, [searchText, values.search, onChange])

  // پیشنهاد عبارت (بخش ۷ قرارداد ۲.۱): تأخیر ۲۵۰ms و لغو درخواست قبلی.
  // برای q کمتر از ۲ نویسه یا بیش از ۱۰۰ نویسه درخواست فرستاده نمی‌شود.
  useEffect(() => {
    if (!suggestTyping) return undefined
    const query = searchText.trim()
    if (!hasSuggestQuery(query)) return undefined
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(() => {
      suggestResources({ q: query }, controller.signal)
        .then((payload) => {
          if (cancelled) return
          setSuggestLoading(false)
          const corrections = Array.isArray(payload?.corrections) ? payload.corrections : []
          const related = Array.isArray(payload?.related) ? payload.related : []
          setSuggestions({ corrections, related })
          setSuggestOpen(true)
          setActiveIndex(-1)
        })
        // ۴۲۹ و قطع شبکه برای پیشنهاد خطای بزرگ نشان نمی‌دهد؛ فقط پیشنهادها پنهان می‌شوند.
        .catch(() => {
          if (cancelled) return
          setSuggestLoading(false)
          setSuggestions(null)
          setSuggestOpen(false)
          setActiveIndex(-1)
        })
    }, SUGGEST_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [searchText, suggestTyping])

  // بستن پنل با کلیک بیرون از کادر جست‌وجو
  useEffect(() => {
    if (!suggestOpen && !suggestLoading) return undefined
    function handlePointerDown(event) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target)) {
        setSuggestOpen(false)
        setSuggestLoading(false)
        setActiveIndex(-1)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [suggestOpen, suggestLoading])

  // بستن منوی دسته‌بندی با کلیک بیرون، Esc و خروج فوکوس از پنل
  useEffect(() => {
    if (!categoryOpen) return undefined
    const node = categoryRef.current
    function handlePointerDown(event) {
      if (node && !node.contains(event.target)) {
        setCategoryOpen(false)
        setCategorySearch('')
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setCategoryOpen(false)
        setCategorySearch('')
        categoryButtonRef.current?.focus()
      }
    }
    function handleFocusOut(event) {
      if (node && !node.contains(event.relatedTarget)) {
        setCategoryOpen(false)
        setCategorySearch('')
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    node?.addEventListener('focusout', handleFocusOut)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      node?.removeEventListener('focusout', handleFocusOut)
    }
  }, [categoryOpen])

  const visibleCategories = categorySearch.trim()
    ? categories.filter((category) => category.name.includes(categorySearch.trim()))
    : categories

  const relatedOptions = suggestions?.related ?? []
  const correctionOptions = suggestions?.corrections ?? []
  const allOptions = [
    ...correctionOptions.map((item) => ({ ...item, kind: 'correction' })),
    ...relatedOptions.map((item) => ({ ...item, kind: 'related' })),
  ]
  const loadedEmpty = suggestOpen && suggestions !== null && allOptions.length === 0
  const panelVisible = suggestLoading || (suggestOpen && suggestions !== null)
  const suggestionsVisible = suggestOpen && Boolean(suggestions)

  function handleSearchChange(event) {
    const value = event.target.value
    setSearchText(value)
    setSuggestTyping(true)
    setSuggestLoading(hasSuggestQuery(value))
    setSuggestions(null)
    setSuggestOpen(false)
    setActiveIndex(-1)
  }

  function applySuggestion(text) {
    const next = String(text ?? '').trim()
    setSearchText(next)
    setSuggestTyping(false)
    setSuggestLoading(false)
    setSuggestions(null)
    setSuggestOpen(false)
    setActiveIndex(-1)
    onChange({ search: next, page: '' })
    searchRef.current?.focus()
  }

  function handleSearchKeyDown(event) {
    if (event.key === 'Escape') {
      if (panelVisible) {
        event.preventDefault()
        setSuggestOpen(false)
        setSuggestLoading(false)
        setActiveIndex(-1)
      }
      return
    }
    if (allOptions.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((current) => (current < allOptions.length - 1 ? current + 1 : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => (current <= 0 ? allOptions.length - 1 : current - 1))
    } else if (event.key === 'Enter' && suggestionsVisible && activeIndex >= 0 && activeIndex < allOptions.length) {
      event.preventDefault()
      applySuggestion(allOptions[activeIndex].text)
    }
  }

  function handleSubmit(event) {
    event.preventDefault()
    setSuggestTyping(false)
    setSuggestLoading(false)
    setSuggestions(null)
    setSuggestOpen(false)
    setActiveIndex(-1)
    onChange({ search: searchText.trim(), page: '' })
  }

  function handleClear() {
    setSearchText('')
    setSuggestTyping(false)
    setSuggestLoading(false)
    setSuggestions(null)
    setSuggestOpen(false)
    setActiveIndex(-1)
    onClear()
  }

  const hasCalendar = Boolean(values.calendar)
  const hasSearch = Boolean(values.search)
  const selectedCategories = values.category ?? []
  const searchLabel = showStatus
    ? 'جست‌وجو بر اساس عنوان یا نام نویسنده'
    : 'جست‌وجو در عنوان، نویسنده، ناشر، کلیدواژه و توضیحات'

  const categoryFilter = (
    <div className="multi-filter" ref={categoryRef}>
      <button
        type="button"
        ref={categoryButtonRef}
        className="field__input multi-filter__summary"
        aria-expanded={categoryOpen}
        aria-controls="category-filter-panel"
        onClick={() => setCategoryOpen((current) => !current)}
      >
        دسته‌بندی
        {selectedCategories.length > 0 && (
          <span className="multi-filter__badge">{faNumber(selectedCategories.length)}</span>
        )}
        <span className="multi-filter__chevron" aria-hidden="true">
          ▾
        </span>
      </button>
      {categoryOpen && (
        <div
          id="category-filter-panel"
          className="multi-filter__panel"
          role="group"
          aria-label="دسته‌بندی"
        >
          {categories.length > 8 && (
            <input
              type="search"
              className="field__input multi-filter__search"
              placeholder="جست‌وجوی دسته"
              value={categorySearch}
              onChange={(event) => setCategorySearch(event.target.value)}
              aria-label="جست‌وجوی دسته"
            />
          )}
          <div className="multi-filter__options">
            {visibleCategories.map((category) => {
              const id = String(category.id)
              const checked = selectedCategories.includes(id)
              return (
                <label
                  key={id}
                  className={checked ? 'multi-filter__option multi-filter__option--selected' : 'multi-filter__option'}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      onChange({
                        category: checked ? selectedCategories.filter((value) => value !== id) : [...selectedCategories, id],
                        page: '',
                      })
                    }
                  />
                  {category.name}
                </label>
              )
            })}
          </div>
          <div className="multi-filter__panel-footer">
            {selectedCategories.length > 0 && (
              <button
                type="button"
                className="link-button"
                onClick={() => onChange({ category: [], page: '' })}
              >
                پاک کردن
              </button>
            )}
            <button type="button" className="link-button" onClick={() => setCategoryOpen(false)}>
              بستن
            </button>
          </div>
        </div>
      )}
    </div>
  )

  const languageFilter = (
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
  )

  const fileTypeFilter = (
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
  )

  const advancedFilter = !showStatus && (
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
  )

  const clearButton = hasFilters ? (
    <button type="button" className="link-button toolbar__clear" onClick={handleClear}>
      پاک‌کردن فیلترها
    </button>
  ) : null

  return (
    <div className={showStatus ? 'toolbar toolbar--admin' : 'filters'}>
      <form className="toolbar__search field filters__search" role="search" onSubmit={handleSubmit}>
        <label className={showStatus ? 'field__label' : 'field__label visually-hidden'} htmlFor="filter-search">
          {searchLabel}
        </label>
        <div ref={searchBoxRef} className="search-suggest filters__search-box">
          {!showStatus && <SearchIcon />}
          <input
            id="filter-search"
            ref={searchRef}
            type="search"
            role="combobox"
            className={errors.search ? 'field__input field__input--invalid' : 'field__input'}
            value={searchText}
            placeholder={searchLabel}
            aria-label={searchLabel}
            onChange={handleSearchChange}
            onKeyDown={handleSearchKeyDown}
            autoComplete="off"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={panelVisible}
            aria-controls={suggestionsVisible && allOptions.length > 0 ? SUGGEST_LISTBOX_ID : undefined}
            aria-activedescendant={
              suggestionsVisible && activeIndex >= 0 ? `filter-search-option-${activeIndex}` : undefined
            }
            aria-invalid={errors.search ? 'true' : undefined}
            aria-describedby={errors.search ? 'filter-search-error' : undefined}
          />

          {panelVisible && (
            <div className="search-suggest__panel">
              {suggestLoading ? (
                <p className="search-suggest__status" role="status">
                  <span className="search-suggest__spinner" aria-hidden="true" />
                  در حال جست‌وجو…
                </p>
              ) : loadedEmpty ? (
                <p className="search-suggest__status">پیشنهادی یافت نشد</p>
              ) : (
                <div
                  id={SUGGEST_LISTBOX_ID}
                  role="listbox"
                  aria-label="پیشنهادهای جست‌وجو"
                  className="search-suggest__listbox"
                >
                  {correctionOptions.length > 0 && (
                    <div
                      className="search-suggest__group"
                      role="group"
                      aria-labelledby="search-suggest-corrections-title"
                    >
                      <p className="search-suggest__group-title" id="search-suggest-corrections-title">
                        آیا منظورتان این بود؟
                      </p>
                      <ul className="search-suggest__list">
                        {correctionOptions.map((item, index) => (
                          <li key={`correction:${item.text}`}>
                            <button
                              type="button"
                              id={`filter-search-option-${index}`}
                              role="option"
                              aria-selected={index === activeIndex}
                              className="search-suggest__option"
                              onMouseDown={(event) => event.preventDefault()}
                              onMouseEnter={() => setActiveIndex(index)}
                              onClick={() => applySuggestion(item.text)}
                            >
                              <SuggestionIcon correction />
                              <span className="search-suggest__text">
                                {highlightedParts(item.text, searchText)}
                              </span>
                              {item.source && (
                                <span className="search-suggest__type">
                                  {SUGGEST_TYPE_LABELS[item.source] ?? item.source}
                                </span>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {relatedOptions.length > 0 && (
                    <div
                      className="search-suggest__group"
                      role="group"
                      aria-labelledby="search-suggest-related-title"
                    >
                      <p className="search-suggest__group-title" id="search-suggest-related-title">
                        جست‌وجوهای مرتبط
                      </p>
                      <ul className="search-suggest__list">
                        {relatedOptions.map((item, relatedIndex) => {
                          const index = correctionOptions.length + relatedIndex
                          return (
                            <li key={`related:${item.type}:${item.text}`}>
                              <button
                                type="button"
                                id={`filter-search-option-${index}`}
                                role="option"
                                aria-selected={index === activeIndex}
                                className="search-suggest__option"
                                onMouseDown={(event) => event.preventDefault()}
                                onMouseEnter={() => setActiveIndex(index)}
                                onClick={() => applySuggestion(item.text)}
                              >
                                <SuggestionIcon />
                                <span className="search-suggest__text">
                                  {highlightedParts(item.text, searchText)}
                                </span>
                                <span className="search-suggest__type">
                                  {SUGGEST_TYPE_LABELS[item.type] ?? item.type}
                                </span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        {errors.search && (
          <p className="field__error" id="filter-search-error">
            {errors.search}
          </p>
        )}
      </form>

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

          {fileTypeFilter}
        </>
      )}

      {showLanguageCategory && !showStatus && (
        <div className="filters__row">
          {categoryFilter}
          {languageFilter}
          {fileTypeFilter}
        </div>
      )}

      {showLanguageCategory && showStatus && (
        <>
          {categoryFilter}
          {languageFilter}
        </>
      )}

      {!showStatus && (
        <div className="filters__bar">
          {summary}
          {advancedFilter}
          {clearButton}
        </div>
      )}

      {showStatus && clearButton}
    </div>
  )
}
