import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import ActiveFilters from '../components/ActiveFilters.jsx'
import Pagination from '../components/Pagination.jsx'
import ResourceCard from '../components/ResourceCard.jsx'
import ResourceFilters from '../components/ResourceFilters.jsx'
import ResourceListSkeleton from '../components/ResourceListSkeleton.jsx'
import Shelf from '../components/Shelf.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { useAuth } from '../context/useAuth.js'
import useResourceList from '../hooks/useResourceList.js'
import useShelves from '../hooks/useShelf.js'
import useCategories from '../hooks/useCategories.js'
import { faNumber } from '../utils/format.js'
import { FILTER_KEYS, buildResourceParams } from '../utils/searchParams.js'
import { addFavorite, createSavedSearch, listFavorites, removeFavorite } from '../api/account.js'
import { listPopularResources, listResources } from '../api/resources.js'
import { parseApiError } from '../utils/errors.js'
import promoImage from '../assets/library-banner.jpg'
import Icon from '../components/Icon.jsx'
import '../components/resource-list.css'
import '../components/home.css'
import './account.css'

const VIEW_STORAGE_KEY = 'resources_view'

function readStoredView() {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

const CATEGORY_LOOK = {
  ادبیات: { icon: 'bookOpen', tone: 'literature' },
  تاریخ: { icon: 'landmark', tone: 'history' },
  رمان: { icon: 'bookHeart', tone: 'novel' },
  ریاضی: { icon: 'graduationCap', tone: 'math' },
  شعر: { icon: 'feather', tone: 'poetry' },
  علوم: { icon: 'atom', tone: 'science' },
  کامپیوتر: { icon: 'monitor', tone: 'computer' },
}

function categoryLook(name) {
  return CATEGORY_LOOK[name] || { icon: 'bookOpen', tone: 'literature' }
}

function GridIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="5.5" height="5.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="11.5" y="3" width="5.5" height="5.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="3" y="11.5" width="5.5" height="5.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function ListIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        d="M4 5h12M4 10h12M4 15h12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** پیام مناسب هر نوع خطا. چهار حالت (بارگذاری، خطای سرور، بدون نتیجه، بدون مجوز) از هم جدا هستند. */
function ErrorState({ error, onRetry, isAuthenticated }) {
  if (error.status === 403) {
    return (
      <StateMessage
        tone="forbidden"
        title="اجازه دیدن این فهرست را ندارید"
        action={!isAuthenticated && <Link to="/login">برای ادامه وارد شوید</Link>}
      >
        حساب شما به این بخش دسترسی ندارد.
      </StateMessage>
    )
  }

  const offline = error.code === 'network_error'
  return (
    <StateMessage
      tone="error"
      title={offline ? 'ارتباط با سرور برقرار نشد' : 'مشکلی در سرور پیش آمد'}
      action={
        <button type="button" className="btn btn--secondary btn--sm" onClick={onRetry}>
          تلاش دوباره
        </button>
      }
    >
      {offline ? 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' : 'مشکل از شما نیست. کمی بعد دوباره تلاش کنید.'}
    </StateMessage>
  )
}

export default function ResourceList() {
  const { isAuthenticated } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { categories, loaded: categoriesLoaded } = useCategories()
  const [view, setView] = useState(readStoredView)
  const [saveName, setSaveName] = useState('')
  const [saveMessage, setSaveMessage] = useState('')
  const [saveError, setSaveError] = useState('')
  const [savingSearch, setSavingSearch] = useState(false)
  const [favoriteIds, setFavoriteIds] = useState(() => new Set())
  const [categoryCounts, setCategoryCounts] = useState({})
  const listTopRef = useRef(null)

  useEffect(() => {
    if (window.location.hash === "#books") document.getElementById("books")?.scrollIntoView?.()
  }, [searchParams])

  // همه‌چیز در URL نگه داشته می‌شود: دکمه برگشت، رفرش و اشتراک لینک درست کار می‌کنند.
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const filters = {
    ...Object.fromEntries(FILTER_KEYS.map((key) => [key, searchParams.get(key) || ''])),
    category: searchParams.getAll('category').filter(Boolean), // چندمقداری: ?category=1&category=2
  }
  const catalogFilters = FILTER_KEYS.some((key) => filters[key]) || filters.category.length > 0
  const popularView = searchParams.get('popular') === '1' && !catalogFilters
  const hasFilters = catalogFilters || popularView

  // ساخت پارامترهای معتبر درخواست و پیام‌های خطای فیلترها (بخش ۷ قرارداد)
  const { params, errors } = buildResourceParams(searchParams)
  const listParams = popularView ? (page > 1 ? { page } : {}) : params
  const listFetcher = popularView ? listPopularResources : listResources

  const { status, data, error, reload } = useResourceList(listParams, listFetcher)
  const shelves = useShelves(!hasFilters)
  const shelvesPending = !hasFilters && shelves.some((shelf) => shelf.status === 'loading')
  const popularShelf = shelves.find((shelf) => shelf.key === 'popular')
  const latestShelf = shelves.find((shelf) => shelf.key === 'latest')

  useEffect(() => {
    if (!isAuthenticated) {
      setFavoriteIds(new Set())
      return undefined
    }
    let ignore = false
    async function loadFavorites() {
      const ids = new Set()
      for (let pageNumber = 1; pageNumber <= 40; pageNumber += 1) {
        const payload = await listFavorites({ page: pageNumber, page_size: 50 })
        for (const item of payload.results) ids.add(item.id)
        if (!payload.next) break
      }
      if (!ignore) setFavoriteIds(ids)
    }
    loadFavorites().catch(() => {
      if (!ignore) setFavoriteIds(new Set())
    })
    return () => {
      ignore = true
    }
  }, [isAuthenticated])

  useEffect(() => {
    if (hasFilters || !categoriesLoaded || categories.length === 0) return undefined
    let ignore = false
    Promise.all(
      categories.map(async (category) => {
        const payload = await listResources({ category: String(category.id), page_size: 1 })
        return [category.id, payload.count]
      }),
    )
      .then((entries) => {
        if (!ignore) setCategoryCounts(Object.fromEntries(entries))
      })
      .catch(() => {
        if (!ignore) setCategoryCounts({})
      })
    return () => {
      ignore = true
    }
  }, [categories, categoriesLoaded, hasFilters])

  async function toggleFavorite(resource) {
    if (!isAuthenticated) {
      navigate('/login')
      return
    }
    const saved = favoriteIds.has(resource.id)
    setFavoriteIds((current) => {
      const next = new Set(current)
      if (saved) next.delete(resource.id)
      else next.add(resource.id)
      return next
    })
    try {
      if (saved) await removeFavorite(resource.id)
      else await addFavorite(resource.id)
    } catch {
      setFavoriteIds((current) => {
        const next = new Set(current)
        if (saved) next.add(resource.id)
        else next.delete(resource.id)
        return next
      })
    }
  }

  const update = useCallback(
    (changes, options) => {
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous)
        for (const [key, value] of Object.entries(changes)) {
          next.delete(key)
          for (const item of [].concat(value)) if (item) next.append(key, item)
        }
        return next
      }, options)
    },
    [setSearchParams],
  )

  const clearFilters = useCallback(() => {
    update({
      ...Object.fromEntries(FILTER_KEYS.map((key) => [key, ''])),
      category: [],
      popular: '',
      page: '',
    })
  }, [update])

  function chooseView(nextView) {
    setView(nextView)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, nextView)
    } catch {
      // حالت خصوصی مرورگر: انتخاب فقط در همین صفحه می‌ماند
    }
  }

  // شماره صفحه نامعتبر (مثلاً ?page=99): بی‌صدا به صفحه ۱ برمی‌گردیم (SRCH-13)
  useEffect(() => {
    if (status === 'error' && error.status === 404 && page > 1) update({ page: '' }, { replace: true })
  }, [status, error, page, update])

  function scrollToListTop() {
    const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    const behavior = reduceMotion ? 'auto' : 'smooth'
    const target = listTopRef.current
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior, block: 'start' })
    } else {
      window.scrollTo({ top: 0, behavior })
    }
  }

  function goToPage(next) {
    update({ page: next > 1 ? String(next) : '' })
    scrollToListTop()
  }

  let content
  if (status === 'error') {
    content = <ErrorState error={error} onRetry={reload} isAuthenticated={isAuthenticated} />
  } else if (!data) {
    content = <ResourceListSkeleton />
  } else if (data.count === 0) {
    content = popularView ? (
      <StateMessage
        title="هنوز کتاب محبوبی برای نمایش نیست"
        action={
          <button type="button" className="btn btn--secondary btn--sm" onClick={clearFilters}>
            بازگشت به فهرست
          </button>
        }
      >
        وقتی مطالعهٔ موفق یا مشاهدهٔ صفحه ثبت شود، کتاب‌ها اینجا می‌آیند.
      </StateMessage>
    ) : hasFilters ? (
      <StateMessage
        title="نتیجه‌ای پیدا نشد"
        action={
          <button type="button" className="btn btn--secondary btn--sm" onClick={clearFilters}>
            پاک کردن همه‌ی فیلترها
          </button>
        }
      >
        فیلترها را کم کنید یا عبارت دیگری را امتحان کنید.
      </StateMessage>
    ) : (
      <StateMessage title="هنوز منبعی ثبت نشده است">وقتی کتابدار منبع تازه‌ای منتشر کند، اینجا نمایش داده می‌شود.</StateMessage>
    )
  } else {
    content = (
      <>
        <ul className={view === 'list' ? 'resource-grid resource-grid--list' : 'resource-grid'}>
          {data.results.map((resource, index) => (
            <ResourceCard key={resource.id} resource={resource} view={view} index={Math.min(index, 10)} />
          ))}
        </ul>
        <Pagination page={data.page} totalPages={data.total_pages} onChange={goToPage} />
      </>
    )
  }

  const summary =
    status !== 'error' && data && data.count > 0 ? (
      <p className="filters__summary" aria-live="polite">
        {faNumber(data.count, { grouping: true })} منبع
        {data.total_pages > 1 && ` · صفحه ${faNumber(data.page)} از ${faNumber(data.total_pages)}`}
      </p>
    ) : null

  return (
    <section aria-busy={status === 'loading'}>
      <h2 className="visually-hidden">فهرست منابع</h2>
      <ResourceFilters
        values={filters}
        categories={categories}
        errors={errors}
        hasFilters={hasFilters}
        onChange={update}
        onClear={clearFilters}
        summary={hasFilters ? null : summary}
      />

      {!hasFilters && (
        <>
          {categories.length > 0 && (
            <section className="home-categories" aria-labelledby="home-categories-title">
              <h2 id="home-categories-title" className="section-title">
                دسته‌بندی‌های کتاب
              </h2>
              <ul className="home-categories__row">
                {categories.map((category) => {
                  const look = categoryLook(category.name)
                  return (
                  <li key={category.id}>
                    <button
                      type="button"
                      className={`home-category home-category--${look.tone}`}
                      onClick={() => update({ category: [String(category.id)], page: '' })}
                    >
                      <span className="home-category__icon" aria-hidden="true">
                        <Icon name={look.icon} size={26} />
                      </span>
                      <strong>{category.name}</strong>
                      <span>
                        {categoryCounts[category.id] == null
                          ? 'در حال شمارش'
                          : `${faNumber(categoryCounts[category.id])} کتاب`}
                      </span>
                    </button>
                  </li>
                  )
                })}
              </ul>
            </section>
          )}

          <div className="home-feature">
            {popularShelf && (
              <div className="shelves" aria-busy={shelvesPending}>
                <Shelf
                  title={popularShelf.title}
                  viewAllTo={popularShelf.viewAllTo}
                  status={popularShelf.status}
                  items={popularShelf.items}
                  favoriteIds={favoriteIds}
                  onToggleFavorite={toggleFavorite}
                />
              </div>
            )}
            <aside className="home-promo" aria-labelledby="home-promo-title">
              <img
                className="home-promo__image"
                src={promoImage}
                alt=""
                width={2000}
                height={1333}
              />
              <div className="home-promo__copy">
                <h2 id="home-promo-title">ادامه مسیر دانایی</h2>
                <p>هر کتاب، یک دنیای جدید است.</p>
              </div>
              <span className="visually-hidden">
                عکس: Rodrigo Argenton، کتابخانه وست‌مونت، Wikimedia Commons، CC BY-SA 4.0
              </span>
            </aside>
          </div>

          {latestShelf && (
            <div className="shelves" aria-busy={shelvesPending}>
              <Shelf
                title={latestShelf.title}
                viewAllTo={latestShelf.viewAllTo}
                status={latestShelf.status}
                items={latestShelf.items}
                favoriteIds={favoriteIds}
                onToggleFavorite={toggleFavorite}
              />
            </div>
          )}
        </>
      )}

      {hasFilters && (
        <div className="filtered-summary">
          <ActiveFilters filters={filters} categories={categories} onChange={update} onClear={clearFilters} />
          {summary}
          {popularView && (
            <p className="filters__summary">مرتب‌شده بر اساس مطالعهٔ موفق، و در صورت تساوی مشاهدهٔ صفحه.</p>
          )}
          {isAuthenticated && !popularView && Object.keys(errors).length === 0 && (
            <form
              className="account-inline"
              onSubmit={async (event) => {
                event.preventDefault()
                setSavingSearch(true)
                setSaveError('')
                setSaveMessage('')
                const query = { ...params }
                delete query.page
                if (query.category) query.category = query.category.map(Number)
                if (query.in_text) query.in_text = true
                if (query.accessible) query.accessible = true
                try {
                  await createSavedSearch({ name: saveName, query })
                  setSaveName('')
                  setSaveMessage('جست‌وجو ذخیره شد.')
                } catch (failure) {
                  const parsed = parseApiError(failure)
                  setSaveError(parsed.fieldErrors.name || parsed.fieldErrors.query || parsed.formErrors[0] || parsed.message)
                } finally {
                  setSavingSearch(false)
                }
              }}
            >
              <label>
                نام جست‌وجو
                <input value={saveName} onChange={(event) => setSaveName(event.target.value)} />
              </label>
              <button type="submit" className="btn btn--secondary btn--sm" disabled={savingSearch}>ذخیره این جست‌وجو</button>
              {saveMessage && <p role="status">{saveMessage}</p>}
              {saveError && <p className="form-alert" role="alert">{saveError}</p>}
            </form>
          )}
        </div>
      )}

      <section className="all-resources" id="all-resources" ref={listTopRef} aria-labelledby="all-resources-title">
        <header className="all-resources__header">
          <h2 id="all-resources-title" className="section-title">
            {popularView ? 'کتاب‌های محبوب و پرطرفدار' : 'همه‌ی منابع'}
          </h2>
          <div className="view-toggle" role="group" aria-label="نمای فهرست منابع">
            <button
              type="button"
              className="view-toggle__button"
              aria-label="نمای شبکه"
              aria-pressed={view === 'grid'}
              onClick={() => chooseView('grid')}
            >
              <GridIcon />
            </button>
            <button
              type="button"
              className="view-toggle__button"
              aria-label="نمای لیست"
              aria-pressed={view === 'list'}
              onClick={() => chooseView('list')}
            >
              <ListIcon />
            </button>
          </div>
        </header>
        <div className={status === 'loading' && data ? 'results results--loading' : 'results'}>{content}</div>
      </section>

    </section>
  )
}
