import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  archiveResource,
  deleteResource,
  listPanelResources,
  publishResource,
  requestExtraction,
} from '../api/resources.js'
import Pagination from '../components/Pagination.jsx'
import ResourceFilters from '../components/ResourceFilters.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { useAuth } from '../context/useAuth.js'
import useResourceList from '../hooks/useResourceList.js'
import { parseApiError } from '../utils/errors.js'
import { faNumber } from '../utils/format.js'
import {
  ACCESS_POLICY_LABELS,
  CALENDAR_LABELS,
  EXTRACTION_STATUS_LABELS,
  FILE_TYPE_LABELS,
  STATUS_LABELS,
  label,
} from '../utils/labels.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/panel.css'

const FILTER_KEYS = ['search', 'status', 'access_policy', 'file_type', 'extraction']

const ACTIONS = {
  publish: {
    question: (title) => `آیا از انتشار «${title}» مطمئن هستید؟`,
    confirm: 'تأیید انتشار',
    done: 'منبع با موفقیت منتشر شد.',
  },
  archive: {
    question: (title) => `آیا از بایگانی «${title}» مطمئن هستید؟`,
    confirm: 'تأیید بایگانی',
    done: 'منبع با موفقیت بایگانی شد.',
  },
  delete: {
    question: (title) =>
      `آیا از حذف «${title}» مطمئن هستید؟ این عملیات منبع را از فهرست خارج می‌کند.`,
    confirm: 'تأیید حذف',
    done: 'منبع با موفقیت حذف شد.',
  },
}

function TableSkeleton() {
  return (
    <div>
      <p role="status" className="visually-hidden">
        در حال بارگذاری منابع…
      </p>
      <div aria-hidden="true" className="panel-skeleton">
        {Array.from({ length: 5 }, (_, index) => (
          <span key={index} className="skeleton skeleton--line" />
        ))}
      </div>
    </div>
  )
}

function ErrorState({ error, onRetry }) {
  if (error.status === 403) {
    return (
      <StateMessage tone="forbidden" title="اجازه دیدن پنل مدیریت را ندارید">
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

function actionErrorMessage(error, action) {
  const parsed = parseApiError(error)
  if (parsed.status === 403 && action !== 'delete') {
    return 'این منبع در محدوده‌ی مدیریت شما نیست.'
  }
  const details = [...parsed.formErrors, ...Object.values(parsed.fieldErrors)].filter(Boolean)
  return details.length ? details.join(' ') : parsed.message
}

export default function AdminResourceList() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [pending, setPending] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [extracting, setExtracting] = useState(null)
  const confirmRef = useRef(null)

  // مثل فهرست عمومی، همه‌ی حالت صفحه در URL می‌ماند تا لینک قابل اشتراک باشد.
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const filters = Object.fromEntries(FILTER_KEYS.map((key) => [key, searchParams.get(key) || '']))
  const hasFilters = FILTER_KEYS.some((key) => filters[key])

  const params = { page }
  for (const key of FILTER_KEYS) if (filters[key]) params[key] = filters[key]

  const { status, data, error, reload } = useResourceList(params, listPanelResources)

  const update = useCallback(
    (changes, options) => {
      setPending(null)
      setNotice('')
      setActionError('')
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
      search: '',
      status: '',
      access_policy: '',
      file_type: '',
      extraction: '',
      page: '',
    })
  }, [update])

  // حذف آخرین منبع یک صفحه، صفحه را خالی می‌کند؛ بی‌صدا به صفحه ۱ برمی‌گردیم.
  useEffect(() => {
    if (status === 'error' && error.status === 404 && page > 1) {
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous)
        next.delete('page')
        return next
      }, { replace: true })
    }
  }, [status, error, page, setSearchParams])

  // بعد از باز شدن تأیید، فوکوس روی دکمه‌ی اصلی می‌رود تا کار با صفحه‌کلید ساده باشد.
  useEffect(() => {
    if (pending) confirmRef.current?.focus()
  }, [pending])

  function requestAction(resource, action) {
    setActionError('')
    setNotice('')
    setPending({ id: resource.id, title: resource.title, action })
  }

  async function confirmAction() {
    if (!pending || busy) return

    setBusy(true)
    setActionError('')

    try {
      if (pending.action === 'publish') await publishResource(pending.id)
      else if (pending.action === 'archive') await archiveResource(pending.id)
      else if (pending.action === 'delete') await deleteResource(pending.id)

      setNotice(ACTIONS[pending.action].done)
      setPending(null)
      reload()
    } catch (error) {
      setActionError(actionErrorMessage(error, pending.action))
    } finally {
      setBusy(false)
    }
  }

  async function retryExtraction(resource, file) {
    const key = `${resource.id}:${file.id}`
    setExtracting(key)
    setActionError('')
    setNotice('')

    try {
      await requestExtraction(resource.id, file.id)
      setNotice(`استخراج متن فایل «${file.original_name}» دوباره در صف قرار گرفت.`)
      reload()
    } catch (error) {
      setActionError(actionErrorMessage(error, 'extract'))
    } finally {
      setExtracting(null)
    }
  }

  function goToPage(next) {
    update({ page: next > 1 ? String(next) : '' })
    window.scrollTo({ top: 0 })
  }

  let content
  if (status === 'error') {
    content = <ErrorState error={error} onRetry={reload} />
  } else if (!data) {
    content = <TableSkeleton />
  } else if (data.count === 0) {
    content = hasFilters ? (
      <StateMessage
        title="منبعی با این فیلترها پیدا نشد"
        action={
          <button type="button" className="btn btn--secondary btn--sm" onClick={clearFilters}>
            پاک‌کردن فیلترها
          </button>
        }
      >
        وضعیت انتشار یا فیلترهای دیگر را تغییر دهید.
      </StateMessage>
    ) : (
      <StateMessage
        title="هنوز منبعی ثبت نشده است"
        action={
          <Link className="btn btn--primary btn--sm" to="/resources/new">
            ثبت منبع
          </Link>
        }
      >
        اولین منبع را ثبت کنید تا در این پنل مدیریت شود.
      </StateMessage>
    )
  } else {
    content = (
      <>
        <p className="results-count" aria-live="polite">
          {faNumber(data.count, { grouping: true })} منبع
          {data.total_pages > 1 && ` · صفحه ${faNumber(data.page)} از ${faNumber(data.total_pages)}`}
        </p>
        <div className={status === 'loading' ? 'results--loading' : undefined}>
          <div className="panel-table-wrap">
            <table className="panel-table">
              <caption className="visually-hidden">فهرست منابع برای مدیریت</caption>
              <thead>
                <tr>
                  <th scope="col">عنوان</th>
                  <th scope="col">نویسنده</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">سیاست دسترسی</th>
                  <th scope="col">قالب</th>
                  <th scope="col">سال</th>
                  <th scope="col">وضعیت استخراج</th>
                  <th scope="col">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {data.results.map((resource) => {
                  // can_manage از سرور می‌آید؛ نبودنش در نسخه‌ی قدیمی‌تر سرور یعنی رفتار قبلی حفظ شود.
                  const canManage = resource.can_manage ?? true
                  const canPublish = canManage && ['draft', 'archived'].includes(resource.status)
                  const canArchive = canManage && resource.status === 'published'
                  const canDelete = user?.role === 'admin'
                  const authors = resource.authors.map((author) => author.name).join('، ')

                  return (
                    <tr key={resource.id}>
                      <td className="panel-table__title">
                        <Link to={`/resources/${resource.id}`} dir="auto">
                          {resource.title}
                        </Link>
                      </td>
                      <td>{authors || '—'}</td>
                      <td>
                        <span className={`badge badge--status badge--resource-${resource.status}`}>
                          {label(STATUS_LABELS, resource.status)}
                        </span>
                      </td>
                      <td>{label(ACCESS_POLICY_LABELS, resource.access_policy)}</td>
                      <td>{resource.file_type ? label(FILE_TYPE_LABELS, resource.file_type) : '—'}</td>
                      <td>
                        {resource.publication_year
                          ? `${faNumber(resource.publication_year)} (${label(CALENDAR_LABELS, resource.calendar)})`
                          : '—'}
                      </td>
                      <td>
                        {(resource.files || []).length === 0 ? (
                          <span>{EXTRACTION_STATUS_LABELS.no_file}</span>
                        ) : (
                          <div className="panel-extractions">
                            {resource.files.map((file) => {
                              const key = `${resource.id}:${file.id}`
                              return (
                                <div key={file.id} className="panel-extraction">
                                  <span>
                                    {label(FILE_TYPE_LABELS, file.file_type)}:{' '}
                                    {label(
                                      EXTRACTION_STATUS_LABELS,
                                      file.extraction_status || 'pending',
                                    )}
                                  </span>
                                  {canManage && (
                                    <button
                                      type="button"
                                      className="btn btn--ghost btn--sm"
                                      onClick={() => retryExtraction(resource, file)}
                                      disabled={busy || extracting === key}
                                    >
                                      {extracting === key ? 'در حال ارسال…' : 'اجرای دوباره'}
                                    </button>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="panel-row-actions">
                          {canManage && (
                            <Link
                              className="btn btn--ghost btn--sm"
                              to={`/resources/${resource.id}/edit`}
                              aria-label={`ویرایش «${resource.title}»`}
                            >
                              ویرایش
                            </Link>
                          )}
                          {canPublish && (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              aria-label={`انتشار «${resource.title}»`}
                              onClick={() => requestAction(resource, 'publish')}
                              disabled={busy}
                            >
                              انتشار
                            </button>
                          )}
                          {canArchive && (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              aria-label={`بایگانی «${resource.title}»`}
                              onClick={() => requestAction(resource, 'archive')}
                              disabled={busy}
                            >
                              بایگانی
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm panel-row-actions__danger"
                              aria-label={`حذف «${resource.title}»`}
                              onClick={() => requestAction(resource, 'delete')}
                              disabled={busy}
                            >
                              حذف
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
        <Pagination page={data.page} totalPages={data.total_pages} onChange={goToPage} />
      </>
    )
  }

  return (
    <section aria-busy={status === 'loading'}>
      <header className="panel__header">
        <h1>مدیریت منابع</h1>
        <div className="panel__actions">
          <Link className="btn btn--secondary btn--sm" to="/panel/bulk">
            ثبت گروهی
          </Link>
          <Link className="btn btn--primary btn--sm" to="/resources/new">
            ثبت منبع
          </Link>
        </div>
      </header>

      <ResourceFilters
        values={filters}
        hasFilters={hasFilters}
        onChange={update}
        onClear={clearFilters}
        showStatus
        showLanguageCategory={false}
      />

      {notice && (
        <p className="form-alert form-alert--success panel__notice" role="status">
          {notice}
        </p>
      )}

      {pending && (
        <section
          className="panel-confirm"
          role="alertdialog"
          aria-labelledby="panel-confirm-title"
          aria-describedby="panel-confirm-question"
        >
          <h2 id="panel-confirm-title" className="panel-confirm__title">
            تأیید عملیات
          </h2>
          <p id="panel-confirm-question">{ACTIONS[pending.action].question(pending.title)}</p>
          <div className="panel-confirm__actions">
            <button
              ref={confirmRef}
              type="button"
              className={`btn btn--sm ${pending.action === 'delete' ? 'panel-confirm__danger' : 'btn--primary'}`}
              onClick={confirmAction}
              disabled={busy}
            >
              {busy ? 'در حال انجام…' : ACTIONS[pending.action].confirm}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setPending(null)}
              disabled={busy}
            >
              انصراف
            </button>
          </div>
        </section>
      )}

      {actionError && (
        <p className="form-alert" role="alert">
          {actionError}
        </p>
      )}

      {content}
    </section>
  )
}
