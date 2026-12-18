import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { listCategories } from '../api/resources.js'
import Pagination from '../components/Pagination.jsx'
import ResourceCard from '../components/ResourceCard.jsx'
import ResourceFilters from '../components/ResourceFilters.jsx'
import ResourceListSkeleton from '../components/ResourceListSkeleton.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { useAuth } from '../context/useAuth.js'
import useResourceList from '../hooks/useResourceList.js'
import { faNumber } from '../utils/format.js'
import { FILTER_KEYS, buildResourceParams } from '../utils/searchParams.js'
import '../components/resource-list.css'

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
  const [searchParams, setSearchParams] = useSearchParams()
  const [categories, setCategories] = useState([])

  useEffect(() => {
    if (window.location.hash === "#books") document.getElementById("books")?.scrollIntoView?.()
  }, [searchParams])

  // همه‌چیز در URL نگه داشته می‌شود: دکمه برگشت، رفرش و اشتراک لینک درست کار می‌کنند.
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const filters = {
    ...Object.fromEntries(FILTER_KEYS.map((key) => [key, searchParams.get(key) || ''])),
    category: searchParams.getAll('category').filter(Boolean), // چندمقداری: ?category=1&category=2
  }
  const hasFilters = FILTER_KEYS.some((key) => filters[key]) || filters.category.length > 0

  // ساخت پارامترهای معتبر درخواست و پیام‌های خطای فیلترها (بخش ۷ قرارداد)
  const { params, errors } = buildResourceParams(searchParams)

  const { status, data, error, reload } = useResourceList(params)

  // دسته‌بندی‌ها فقط برای فیلتر هستند. اگر بارگذاری نشدند، بقیه صفحه کار می‌کند.
  useEffect(() => {
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]))
  }, [])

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
      page: '',
    })
  }, [update])

  // شماره صفحه نامعتبر (مثلاً ?page=99): بی‌صدا به صفحه ۱ برمی‌گردیم (SRCH-13)
  useEffect(() => {
    if (status === 'error' && error.status === 404 && page > 1) update({ page: '' }, { replace: true })
  }, [status, error, page, update])

  function goToPage(next) {
    update({ page: next > 1 ? String(next) : '' })
    window.scrollTo({ top: 0 })
  }

  let content
  if (status === 'error') {
    content = <ErrorState error={error} onRetry={reload} isAuthenticated={isAuthenticated} />
  } else if (!data) {
    content = <ResourceListSkeleton />
  } else if (data.count === 0) {
    content = hasFilters ? (
      <StateMessage
        title="نتیجه‌ای پیدا نشد"
        action={
          <button type="button" className="btn btn--secondary btn--sm" onClick={clearFilters}>
            پاک‌کردن فیلترها
          </button>
        }
      >
        عبارت جست‌وجو یا فیلترها را تغییر دهید. مثلاً املای دیگری از کلمه را امتحان کنید.
      </StateMessage>
    ) : (
      <StateMessage title="هنوز منبعی ثبت نشده است">وقتی کتابدار منبع تازه‌ای منتشر کند، اینجا نمایش داده می‌شود.</StateMessage>
    )
  } else {
    content = (
      <>
        <ul className="resource-grid">
          {data.results.map((resource) => (
            <ResourceCard key={resource.id} resource={resource} />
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
      <h1 id="books">فهرست منابع</h1>
      <ResourceFilters
        values={filters}
        categories={categories}
        errors={errors}
        hasFilters={hasFilters}
        onChange={update}
        onClear={clearFilters}
        summary={summary}
      />
      <div className={status === 'loading' && data ? 'results results--loading' : 'results'}>{content}</div>
    </section>
  )
}
