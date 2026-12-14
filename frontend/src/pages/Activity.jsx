import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { listActivity } from '../api/activity.js'
import { listUsers } from '../api/users.js'
import Pagination from '../components/Pagination.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { parseApiError } from '../utils/errors.js'
import { formatDateTime } from '../utils/format.js'
import {
  ACTIVITY_ACTION_LABELS,
  ACTIVITY_RESULT_LABELS,
  TARGET_TYPE_LABELS,
  label,
} from '../utils/labels.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/dashboard.css'

// بخش ۴ قرارداد ۲.۰: فیلترها در آدرس می‌مانند تا لینک صفحه قابل اشتراک باشد.
const FILTER_KEYS = ['actor', 'action', 'result', 'from', 'to']
const EMPTY_FILTERS = { actor: '', action: '', result: '', from: '', to: '' }

const filtersFromParams = (params) =>
  Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) || '']))

/**
 * پنل «سابقه عملیات» (F8) — بخش ۴ قرارداد ۲.۰، فقط مدیر و فقط خواندنی.
 * فیلتر actor، action (نام کامل یا پیشوند با نقطه)، result و بازه‌ی from/to.
 * actor: null یعنی عملیات خودکار سیستم و «سیستم» نمایش داده می‌شود.
 * note فقط متن ساده است و هیچ‌جا به‌صورت HTML تفسیر نمی‌شود.
 */
export default function Activity() {
  const [searchParams, setSearchParams] = useSearchParams()
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const filters = filtersFromParams(searchParams)

  const [draft, setDraft] = useState(filters)
  const [people, setPeople] = useState([])
  const [reloadToken, setReloadToken] = useState(0)
  const [result, setResult] = useState({ key: null, data: null, error: null })

  const filterKey = JSON.stringify(filters)
  const requestKey = JSON.stringify({ page, ...filters, reload: reloadToken })

  // با تغییر آدرس (بازگشت مرورگر یا پاک‌کردن فیلترها) فرم هم هم‌گام می‌شود.
  // مقایسه در رندر انجام می‌شود تا effect لازم نباشد.
  const [syncedKey, setSyncedKey] = useState(filterKey)
  if (filterKey !== syncedKey) {
    setSyncedKey(filterKey)
    setDraft(JSON.parse(filterKey))
  }

  useEffect(() => {
    let ignore = false
    const query = JSON.parse(requestKey)
    listActivity({
      page: query.page,
      actor: query.actor || undefined,
      action: query.action || undefined,
      result: query.result || undefined,
      from: query.from || undefined,
      to: query.to || undefined,
    })
      .then((payload) => {
        if (!ignore) setResult({ key: requestKey, data: payload, error: null })
      })
      .catch((failure) => {
        if (!ignore) setResult({ key: requestKey, data: null, error: parseApiError(failure) })
      })
    return () => {
      ignore = true
    }
  }, [requestKey])

  // فهرست کاربران فقط برای پر کردن فیلتر actor است؛ اگر نیامد، فیلتر شناسه هم می‌ماند.
  useEffect(() => {
    let ignore = false
    listUsers({ page_size: 50 })
      .then((payload) => {
        if (!ignore) setPeople(payload.results ?? [])
      })
      .catch(() => {
        // خطای این درخواست چیزی را در جدول خراب نمی‌کند.
      })
    return () => {
      ignore = true
    }
  }, [])

  const settled = result.key === requestKey
  const loading = !settled
  const data = result.data
  const error = settled ? result.error : null
  const rows = data?.results ?? []

  const actorOptions = [...people]
  if (filters.actor && !actorOptions.some((person) => String(person.id) === filters.actor)) {
    actorOptions.push({ id: filters.actor, username: `کاربر ${filters.actor}` })
  }

  function applyFilters(event) {
    event.preventDefault()
    const next = new URLSearchParams()
    for (const key of FILTER_KEYS) {
      const value = draft[key].trim()
      if (value) next.set(key, value)
    }
    setSearchParams(next)
  }

  function clearFilters() {
    setDraft(EMPTY_FILTERS)
    setSearchParams(new URLSearchParams())
  }

  function goToPage(target) {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (target === 1) next.delete('page')
      else next.set('page', String(target))
      return next
    })
  }

  // ۴۰۰ اعتبارسنجی زیر همان فیلد می‌آید؛ ۴۰۳ و خطای شبکه پیام کلی می‌گیرند.
  const fieldErrors = error?.status === 400 ? (error.fieldErrors ?? {}) : {}
  const showBanner = error && error.status !== 400

  return (
    <section>
      <div className="panel-head">
        <h1>سابقه عملیات</h1>
      </div>
      <p className="panel-note">
        این صفحه فقط خواندنی است؛ رکوردهای سابقه ویرایش یا حذف نمی‌شوند. هر رکورد زمان، کاربر، عملیات،
        هدف، نتیجه و توضیح کوتاه را نشان می‌دهد. عملیات خودکار سیستم با «سیستم» نمایش داده می‌شود.
      </p>

      <form className="toolbar" onSubmit={applyFilters} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="activity-actor">
            کاربر
          </label>
          <select
            id="activity-actor"
            className="field__input"
            value={draft.actor}
            aria-invalid={fieldErrors.actor ? 'true' : undefined}
            onChange={(event) => setDraft((current) => ({ ...current, actor: event.target.value }))}
          >
            <option value="">همه</option>
            {actorOptions.map((person) => (
              <option key={person.id} value={String(person.id)}>
                {person.username}
              </option>
            ))}
          </select>
          {fieldErrors.actor && <p className="field__error">{fieldErrors.actor}</p>}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="activity-action">
            عملیات
          </label>
          <input
            id="activity-action"
            className="field__input"
            dir="ltr"
            list="activity-actions"
            placeholder="resource.publish یا resource."
            value={draft.action}
            aria-invalid={fieldErrors.action ? 'true' : undefined}
            onChange={(event) => setDraft((current) => ({ ...current, action: event.target.value }))}
          />
          <datalist id="activity-actions">
            {Object.keys(ACTIVITY_ACTION_LABELS).map((action) => (
              <option key={action} value={action} />
            ))}
          </datalist>
          <p className="field__hint">نام کامل یا پیشوند با نقطه؛ مثلاً resource. همه‌ی عملیات منبع را می‌دهد.</p>
          {fieldErrors.action && <p className="field__error">{fieldErrors.action}</p>}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="activity-result">
            نتیجه
          </label>
          <select
            id="activity-result"
            className="field__input"
            value={draft.result}
            aria-invalid={fieldErrors.result ? 'true' : undefined}
            onChange={(event) => setDraft((current) => ({ ...current, result: event.target.value }))}
          >
            <option value="">همه</option>
            {Object.entries(ACTIVITY_RESULT_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
          {fieldErrors.result && <p className="field__error">{fieldErrors.result}</p>}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="activity-from">
            از تاریخ
          </label>
          <input
            id="activity-from"
            className="field__input"
            type="date"
            dir="ltr"
            value={draft.from}
            aria-invalid={fieldErrors.from ? 'true' : undefined}
            onChange={(event) => setDraft((current) => ({ ...current, from: event.target.value }))}
          />
          {fieldErrors.from && <p className="field__error">{fieldErrors.from}</p>}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="activity-to">
            تا تاریخ
          </label>
          <input
            id="activity-to"
            className="field__input"
            type="date"
            dir="ltr"
            value={draft.to}
            aria-invalid={fieldErrors.to ? 'true' : undefined}
            onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))}
          />
          {fieldErrors.to && <p className="field__error">{fieldErrors.to}</p>}
        </div>

        <button type="submit" className="btn btn--secondary">
          اعمال فیلتر
        </button>
        <button type="button" className="btn btn--ghost" onClick={clearFilters}>
          پاک کردن فیلترها
        </button>
      </form>

      {showBanner && (
        <StateMessage
          tone="error"
          title="سابقه عملیات بارگذاری نشد"
          action={
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setReloadToken((token) => token + 1)}
            >
              تلاش دوباره
            </button>
          }
        >
          {error.code === 'forbidden' ? 'این بخش فقط برای مدیر سامانه است.' : error.message}
        </StateMessage>
      )}

      {loading && !data && (
        <p className="page-status" role="status">
          در حال بارگذاری…
        </p>
      )}

      {!showBanner && data && rows.length === 0 && (
        <StateMessage title="رکوردی با این فیلترها نیست">
          بازه یا فیلترها را عوض کنید.
        </StateMessage>
      )}

      {!showBanner && data && rows.length > 0 && (
        <>
          <div className={`results${loading ? ' results--loading' : ''}`}>
            <table className="activity-table">
              <caption className="visually-hidden">سابقه عملیات</caption>
              <thead>
                <tr>
                  <th scope="col">زمان</th>
                  <th scope="col">کاربر</th>
                  <th scope="col">عملیات</th>
                  <th scope="col">هدف</th>
                  <th scope="col">نتیجه</th>
                  <th scope="col">توضیح</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((entry) => (
                  <tr key={entry.id}>
                    <td className="activity-time">{formatDateTime(entry.created_at)}</td>
                    <td>
                      {entry.actor ? (
                        <span className="grant-name">{entry.actor.username}</span>
                      ) : (
                        <span className="activity-actor--system">سیستم</span>
                      )}
                    </td>
                    <td>
                      <span className="grant-name">{label(ACTIVITY_ACTION_LABELS, entry.action)}</span>
                      <span className="grant-type" dir="ltr">
                        {entry.action}
                      </span>
                    </td>
                    <td>
                      <span>{label(TARGET_TYPE_LABELS, entry.target_type)}</span>
                      <span className="grant-type" dir="ltr">
                        {entry.target_id}
                      </span>
                    </td>
                    <td>
                      <span className={`activity-result activity-result--${entry.result}`}>
                        {label(ACTIVITY_RESULT_LABELS, entry.result)}
                      </span>
                    </td>
                    <td>
                      {entry.note ? (
                        <span className="activity-note" dir="auto">
                          {entry.note}
                        </span>
                      ) : (
                        <span className="activity-note activity-note--empty">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination page={data.page} totalPages={data.total_pages} onChange={goToPage} />
        </>
      )}
    </section>
  )
}
