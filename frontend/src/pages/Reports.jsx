import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getReportOverview, getTopResourcesReport } from '../api/reports.js'
import StateMessage from '../components/StateMessage.jsx'
import { parseApiError } from '../utils/errors.js'
import { faNumber } from '../utils/format.js'
import { STATUS_LABELS, label } from '../utils/labels.js'
import { ROLE_LABELS } from '../utils/roles.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/dashboard.css'

// بخش ۶ قرارداد ۲.۱: انتخاب شاخص برای پرمراجعه‌ترین منابع
const METRICS = [
  { value: 'page_view', label: 'مشاهده‌ی صفحه', definitionKey: 'page_views', countLabel: 'تعداد مشاهده‌ی صفحه' },
  { value: 'read', label: 'مطالعه‌ی آنلاین', definitionKey: 'reads', countLabel: 'تعداد مطالعه‌ی آنلاین' },
  { value: 'download', label: 'دانلود موفق', definitionKey: 'downloads', countLabel: 'تعداد دانلود موفق' },
]

const METRIC_BY_VALUE = Object.fromEntries(METRICS.map((metric) => [metric.value, metric]))

// پیش‌فرض فرم: ۳۰ روز اخیر (تاریخ‌های UTC، مثل مرزهای سرور)
function defaultValues() {
  const now = new Date()
  const to = now.toISOString().slice(0, 10)
  const from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  return { from, to, metric: 'page_view', limit: '10' }
}

// صفر عدد معتبر است؛ فقط مقدار غایب «—» می‌شود.
const showCount = (value) => (typeof value === 'number' && Number.isFinite(value) ? faNumber(value) : '—')

// مرزهای بازه را سرور به UTC برمی‌گرداند؛ همان‌طور به وقت UTC نشان داده می‌شوند.
function formatUtcBound(iso) {
  const date = new Date(iso)
  const day = date.toLocaleDateString('fa-IR', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
  const time = date.toLocaleTimeString('fa-IR', {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  return `${day}، ساعت ${time}`
}

function settled(result, key) {
  const done = result.key === key
  return { loading: !done, data: done ? result.data : null, error: done ? result.error : null }
}

function MetricCard({ labelText, value, definition, variant }) {
  return (
    <article className={`report-card${variant ? ` report-card--${variant}` : ''}`}>
      <h3 className="report-card__label">{labelText}</h3>
      <p className="report-card__value">{showCount(value)}</p>
      {definition && <p className="report-card__definition">{definition}</p>}
    </article>
  )
}

/**
 * پنل «گزارش‌ها» (F11) — بخش ۶ قرارداد ۲.۱، فقط مدیر و فقط خواندنی.
 * تعریف هر شاخص از پاسخ سرور (definitions) کنار همان شاخص نمایش داده می‌شود.
 * «مشاهده‌ی صفحه» جدا از «دانلود موفق» و «مطالعه‌ی آنلاین» نمایش داده می‌شود.
 * منابع و کاربران وضعیت همین لحظه‌اند و زیر عنوان جدا آمده‌اند.
 */
export default function Reports() {
  const [draft, setDraft] = useState(defaultValues)
  const [applied, setApplied] = useState(draft)
  const [reloadToken, setReloadToken] = useState(0)

  const [overviewResult, setOverviewResult] = useState({ key: null, data: null, error: null })
  const [topResult, setTopResult] = useState({ key: null, data: null, error: null })

  const overviewKey = JSON.stringify({
    from: applied.from,
    to: applied.to,
    reload: reloadToken,
  })
  const topKey = JSON.stringify({
    metric: applied.metric,
    limit: applied.limit,
    from: applied.from,
    to: applied.to,
    reload: reloadToken,
  })

  useEffect(() => {
    let ignore = false
    const query = JSON.parse(overviewKey)
    getReportOverview({
      from: query.from || undefined,
      to: query.to || undefined,
    })
      .then((payload) => {
        if (!ignore) setOverviewResult({ key: overviewKey, data: payload, error: null })
      })
      .catch((failure) => {
        if (!ignore) setOverviewResult({ key: overviewKey, data: null, error: parseApiError(failure) })
      })
    return () => {
      ignore = true
    }
  }, [overviewKey])

  useEffect(() => {
    let ignore = false
    const query = JSON.parse(topKey)
    getTopResourcesReport({
      metric: query.metric,
      from: query.from || undefined,
      to: query.to || undefined,
      limit: query.limit || undefined,
    })
      .then((payload) => {
        if (!ignore) setTopResult({ key: topKey, data: payload, error: null })
      })
      .catch((failure) => {
        if (!ignore) setTopResult({ key: topKey, data: null, error: parseApiError(failure) })
      })
    return () => {
      ignore = true
    }
  }, [topKey])

  const { loading: overviewLoading, data: overview, error: overviewError } = settled(
    overviewResult,
    overviewKey,
  )
  const { loading: topLoading, data: top, error: topError } = settled(topResult, topKey)

  const fieldErrors = {
    ...(overviewError?.status === 400 ? overviewError.fieldErrors : {}),
    ...(topError?.status === 400 ? topError.fieldErrors : {}),
  }
  const overviewBlocking = overviewError && overviewError.status !== 400
  const topBlocking = topError && topError.status !== 400

  const selectedMetric = METRIC_BY_VALUE[applied.metric] ?? METRICS[0]
  const metricDefinition = top?.definitions?.[selectedMetric.definitionKey]

  function setField(key, value) {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  function apply(event) {
    event.preventDefault()
    setApplied({
      from: draft.from.trim(),
      to: draft.to.trim(),
      metric: draft.metric,
      limit: draft.limit.trim(),
    })
  }

  function retry() {
    setReloadToken((token) => token + 1)
  }

  return (
    <section>
      <div className="panel-head">
        <h1>گزارش‌ها</h1>
      </div>
      <p className="panel-note">
        گزارش مصرف منابع و پرمراجعه‌ترین منابع. بازه‌ی پیش‌فرض ۳۰ روز اخیر است و حداکثر بازه ۳۶۶ روز است.
        مرزهای زمانی به UTC حساب می‌شوند؛ تاریخ بدون ساعت برای «تا تاریخ» یعنی تا پایان همان روز UTC.
      </p>

      <form className="toolbar reports-toolbar" onSubmit={apply} noValidate>
        <div className={`field${fieldErrors.from ? ' field--error' : ''}`}>
          <label className="field__label" htmlFor="reports-from">
            از تاریخ
          </label>
          <input
            id="reports-from"
            className="field__input"
            type="date"
            dir="ltr"
            value={draft.from}
            aria-invalid={fieldErrors.from ? 'true' : undefined}
            onChange={(event) => setField('from', event.target.value)}
          />
          {fieldErrors.from && <p className="field__error">{fieldErrors.from}</p>}
        </div>

        <div className={`field${fieldErrors.to ? ' field--error' : ''}`}>
          <label className="field__label" htmlFor="reports-to">
            تا تاریخ
          </label>
          <input
            id="reports-to"
            className="field__input"
            type="date"
            dir="ltr"
            value={draft.to}
            aria-invalid={fieldErrors.to ? 'true' : undefined}
            onChange={(event) => setField('to', event.target.value)}
          />
          {fieldErrors.to && <p className="field__error">{fieldErrors.to}</p>}
        </div>

        <div className={`field${fieldErrors.metric ? ' field--error' : ''}`}>
          <label className="field__label" htmlFor="reports-metric">
            شاخص
          </label>
          <select
            id="reports-metric"
            className="field__input"
            value={draft.metric}
            aria-invalid={fieldErrors.metric ? 'true' : undefined}
            onChange={(event) => setField('metric', event.target.value)}
          >
            {METRICS.map((metric) => (
              <option key={metric.value} value={metric.value}>
                {metric.label}
              </option>
            ))}
          </select>
          {fieldErrors.metric && <p className="field__error">{fieldErrors.metric}</p>}
          {metricDefinition && <p className="field__hint report-metric-definition">{metricDefinition}</p>}
        </div>

        <div className={`field${fieldErrors.limit ? ' field--error' : ''}`}>
          <label className="field__label" htmlFor="reports-limit">
            تعداد نمایش
          </label>
          <input
            id="reports-limit"
            className="field__input reports-limit"
            type="number"
            min="1"
            max="50"
            dir="ltr"
            value={draft.limit}
            aria-invalid={fieldErrors.limit ? 'true' : undefined}
            onChange={(event) => setField('limit', event.target.value)}
          />
          {fieldErrors.limit ? (
            <p className="field__error">{fieldErrors.limit}</p>
          ) : (
            <p className="field__hint">پیش‌فرض ۱۰ و حداکثر ۵۰</p>
          )}
        </div>

        <button type="submit" className="btn btn--secondary">
          نمایش گزارش
        </button>
      </form>

      {overviewError?.status === 400 && overviewError.formErrors?.length > 0 && (
        <p className="form-alert" role="alert">
          {overviewError.formErrors.join(' ')}
        </p>
      )}

      {overviewLoading && !overview && (
        <p className="page-status" role="status">
          در حال بارگذاری…
        </p>
      )}

      {overviewBlocking && (
        <StateMessage
          tone="error"
          title="گزارش‌ها بارگذاری نشد"
          action={
            <button type="button" className="btn btn--secondary btn--sm" onClick={retry}>
              تلاش دوباره
            </button>
          }
        >
          {overviewError.code === 'forbidden' ? 'این بخش فقط برای مدیر سامانه است.' : overviewError.message}
        </StateMessage>
      )}

      {overview && (
        <>
          <section className="report-section" aria-labelledby="reports-usage-title">
            <h2 id="reports-usage-title">مصرف در بازه</h2>
            {overview.range && (
              <p className="panel-note report-range">
                بازه‌ی سنجیده‌شده (UTC): از{' '}
                <time dateTime={overview.range.from}>{formatUtcBound(overview.range.from)}</time> تا{' '}
                <time dateTime={overview.range.to}>{formatUtcBound(overview.range.to)}</time>
              </p>
            )}

            <div className="report-pageview">
              <MetricCard
                labelText="مشاهده‌ی صفحه"
                value={overview.usage?.page_views}
                definition={overview.definitions?.page_views}
                variant="page-view"
              />
            </div>

            <h3 className="report-group-title">تحویل فایل: مطالعه و دانلود</h3>
            <div className="report-cards">
              <MetricCard
                labelText="مطالعه‌ی آنلاین موفق"
                value={overview.usage?.reads}
                definition={overview.definitions?.reads}
              />
              <MetricCard
                labelText="دانلود موفق"
                value={overview.usage?.downloads}
                definition={overview.definitions?.downloads}
              />
              <MetricCard
                labelText="مطالعه‌ی ناموفق"
                value={overview.usage?.failed_reads}
                definition={overview.definitions?.failed_reads}
              />
              <MetricCard
                labelText="دانلود ناموفق"
                value={overview.usage?.failed_downloads}
                definition={overview.definitions?.failed_downloads}
              />
              <MetricCard
                labelText="کاربران فعال در بازه"
                value={overview.usage?.active_users}
                definition={overview.definitions?.active_users}
              />
              <MetricCard
                labelText="منابع ساخته‌شده در بازه"
                value={overview.resources?.created_in_range}
              />
            </div>
          </section>

          <section className="account-card report-snapshot" aria-labelledby="reports-snapshot-title">
            <h2 id="reports-snapshot-title">وضعیت همین لحظه</h2>
            <p className="panel-note">
              این اعداد وضعیت فعلی منابع و کاربران‌اند و به بازه‌ی زمانی وابسته نیستند؛ با تغییر بازه عوض
              نمی‌شوند.
            </p>
            <dl className="report-snapshot-grid">
              <div>
                <dt>کل منابع</dt>
                <dd>{showCount(overview.resources?.total)}</dd>
              </div>
              {Object.entries(overview.resources?.by_status ?? {}).map(([status, count]) => (
                <div key={status}>
                  <dt>منابع {label(STATUS_LABELS, status)}</dt>
                  <dd>{showCount(count)}</dd>
                </div>
              ))}
              <div>
                <dt>کل کاربران</dt>
                <dd>{showCount(overview.users?.total)}</dd>
              </div>
              <div>
                <dt>حساب‌های فعال</dt>
                <dd>{showCount(overview.users?.active)}</dd>
              </div>
              {Object.entries(overview.users?.by_role ?? {}).map(([role, count]) => (
                <div key={role}>
                  <dt>کاربران با نقش {label(ROLE_LABELS, role)}</dt>
                  <dd>{showCount(count)}</dd>
                </div>
              ))}
              <div>
                <dt>اشتراک‌های فعال هم‌اکنون</dt>
                <dd>{showCount(overview.subscriptions?.active_now)}</dd>
              </div>
            </dl>
          </section>
        </>
      )}

      <section className="report-section" aria-labelledby="reports-top-title">
        <h2 id="reports-top-title">پرمراجعه‌ترین منابع</h2>

        {topLoading && !top && (
          <p className="page-status" role="status">
            در حال بارگذاری…
          </p>
        )}

        {topBlocking && (
          <StateMessage
            tone="error"
            title="فهرست پرمراجعه‌ترین منابع بارگذاری نشد"
            action={
              <button type="button" className="btn btn--secondary btn--sm" onClick={retry}>
                تلاش دوباره
              </button>
            }
          >
            {topError.code === 'forbidden' ? 'این بخش فقط برای مدیر سامانه است.' : topError.message}
          </StateMessage>
        )}

        {top && top.results?.length === 0 && (
          <StateMessage title="در این بازه رویدادی ثبت نشده">بازه یا شاخص را عوض کنید.</StateMessage>
        )}

        {top && top.results?.length > 0 && (
          <div className="results">
            <table className="activity-table reports-table">
              <caption className="visually-hidden">
                پرمراجعه‌ترین منابع بر اساس {selectedMetric.label}
              </caption>
              <thead>
                <tr>
                  <th scope="col">منبع</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">{selectedMetric.countLabel}</th>
                </tr>
              </thead>
              <tbody>
                {top.results.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link to={`/resources/${item.id}`}>{item.title}</Link>
                    </td>
                    <td>{label(STATUS_LABELS, item.status)}</td>
                    <td>{showCount(item.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  )
}
