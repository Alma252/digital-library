import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createGrant, listGrants, revokeGrant } from '../api/grants.js'
import { listCategories, listResources } from '../api/resources.js'
import { listUsers } from '../api/users.js'
import Pagination from '../components/Pagination.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { formMessage, parseApiError } from '../utils/errors.js'
import { formatDate, faNumber } from '../utils/format.js'
import {
  GRANTEE_TYPE_LABELS,
  GRANT_OPERATION_LABELS,
  GRANT_STATE_LABELS,
  TARGET_TYPE_LABELS,
  label,
} from '../utils/labels.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/dashboard.css'

// قرارداد بخش ۲: مقادیر مجاز عملیات ثابت‌اند.
const OPERATIONS = ['view_info', 'preview', 'read', 'download']
const STATES = ['active', 'scheduled', 'expired', 'revoked']

const EMPTY_FORM = {
  granteeType: 'user',
  user_id: '',
  group_id: '',
  targetType: 'resource',
  resource_id: '',
  category_id: '',
  operation: 'read',
  valid_from: '',
  valid_until: '',
}

// مقدار input تاریخ ← ISO مثل بک‌اند. شروع اعتبار ابتدای روز است و پایان اعتبار انتهای
// روز، تا انتخاب «امروز» هم بعد از شروع اعتبار باشد و بک‌اند ۴۰۰ ندهد.
const toStartIso = (value) => (value ? `${value}T00:00:00Z` : null)
const toEndIso = (value) => (value ? `${value}T23:59:59Z` : null)

// تاریخ امروز به شکل مقدار input type="date" (وقت محلی)
const todayValue = () => {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * پنجره‌ی تأیید لغو: فوکوس اول روی دکمه‌ی اصلی می‌رود، Tab داخل پنجره می‌ماند و Esc
 * پنجره را بدون ارسال درخواست می‌بندد.
 */
function RevokeDialog({ grant, busy, onConfirm, onCancel }) {
  const boxRef = useRef(null)
  const confirmRef = useRef(null)
  const cancelRef = useRef(null)

  useEffect(() => {
    const previous = document.activeElement
    confirmRef.current?.focus()

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        // در حال ارسال درخواست، Esc پنجره را نمی‌بندد
        if (confirmRef.current?.disabled) return
        event.preventDefault()
        cancelRef.current?.click()
        return
      }
      if (event.key !== 'Tab' || !boxRef.current) return
      const items = [...boxRef.current.querySelectorAll(FOCUSABLE)]
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      // فوکوس به دکمه‌ای که پنجره را باز کرد برمی‌گردد
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="revoke-title">
      <div className="modal__box" ref={boxRef}>
        <h2 id="revoke-title">لغو مجوز</h2>
        <p>
          مجوز «{label(GRANT_OPERATION_LABELS, grant.operation)}» برای «{grant.grantee.name}» روی «
          {grant.target.name}» لغو شود؟
        </p>
        <p className="modal__hint">رکورد پاک نمی‌شود؛ فقط از درخواست بعدی اثر ندارد.</p>
        <div className="modal__actions">
          <button
            type="button"
            className="btn btn--primary"
            ref={confirmRef}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? 'در حال لغو…' : 'بله، لغو کن'}
          </button>
          <button type="button" className="btn btn--secondary" ref={cancelRef} onClick={onCancel}>
            انصراف
          </button>
        </div>
      </div>
    </div>
  )
}

/** متن اعتبار: «از … تا …»، «تا …»، «بدون محدودیت» */
function validityText(grant) {
  const parts = []
  if (grant.valid_from) parts.push(`از ${formatDate(grant.valid_from)}`)
  if (grant.valid_until) parts.push(`تا ${formatDate(grant.valid_until)}`)
  return parts.length ? parts.join(' ') : 'بدون محدودیت'
}

/**
 * پنل «مجوزهای اختصاصی» (F7) — بخش ۲ قرارداد ۲.۰، فقط مدیر.
 * فهرست، اعطای مجوز و لغو با تأیید. قاعده‌های سرور (یکی از کاربر یا گروه،
 * یکی از منبع یا دسته، ۴۰۹ مجوز تکراری) در mock هم پیاده شده است.
 */
export default function Grants() {
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({ state: '', operation: '' })
  const [reloadToken, setReloadToken] = useState(0)
  // نتیجه با کلید درخواست نگه داشته می‌شود تا پاسخ قدیمی روی نتیجه تازه ننشیند.
  const [result, setResult] = useState({ key: null, data: null, error: null })
  const [actionError, setActionError] = useState(null)

  const [users, setUsers] = useState([])
  const [resources, setResources] = useState([])
  const [categories, setCategories] = useState([])
  const [pickerError, setPickerError] = useState(false)

  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formError, setFormError] = useState(null)
  // خطاهای سمت کاربر (فیلد خالی) قبل از ارسال؛ جدا از خطای سرور نگه داشته می‌شوند
  const [localErrors, setLocalErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState('')
  const [confirming, setConfirming] = useState(null)
  const [revoking, setRevoking] = useState(false)

  // فهرست مجوزها. کلید درخواست مثل useResourceList است تا پاسخ قدیمی روی تازه ننشیند.
  const requestKey = JSON.stringify({
    page,
    state: filters.state,
    operation: filters.operation,
    reload: reloadToken,
  })
  useEffect(() => {
    let ignore = false
    const { reload: _reload, ...query } = JSON.parse(requestKey)
    listGrants({
      page: query.page,
      state: query.state || undefined,
      operation: query.operation || undefined,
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

  // گزینه‌های فرم اعطا: کاربران (بخش ۳)، منابع و دسته‌ها
  useEffect(() => {
    let ignore = false
    Promise.all([listUsers({ page_size: 50 }), listResources({ page_size: 50 }), listCategories()])
      .then(([userList, resourceList, categoryList]) => {
        if (ignore) return
        setUsers(userList.results)
        setResources(resourceList.results)
        setCategories(categoryList)
      })
      .catch(() => {
        if (!ignore) setPickerError(true)
      })
    return () => {
      ignore = true
    }
  }, [])

  const reload = () => setReloadToken((token) => token + 1)

  // loading یعنی پاسخ همین کلید نرسیده؛ نتیجه‌ی قبلی تا رسیدن پاسخ تازه می‌ماند.
  const settled = result.key === requestKey
  const loading = !settled
  const data = result.data
  const error = settled ? result.error : null

  function openForm() {
    setForm(EMPTY_FORM)
    setFormError(null)
    setLocalErrors({})
    setNotice('')
    setFormOpen(true)
  }

  function closeForm() {
    setFormOpen(false)
    setFormError(null)
    setLocalErrors({})
  }

  function setField(key, value) {
    setForm((current) => ({ ...current, [key]: value }))
    // با تغییر فیلد، خطای محلی همان فیلد پاک می‌شود
    setLocalErrors((current) => {
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  async function handleCreate(event) {
    event.preventDefault()
    setFormError(null)

    // جلوی ارسال مقادیر خالی را بگیر و خطا را زیر همان فیلد نشان بده
    const errors = {}
    if (form.granteeType === 'user' && !form.user_id) errors.user_id = 'کاربر را انتخاب کنید.'
    if (form.granteeType === 'group' && !form.group_id) errors.group_id = 'شناسه گروه را وارد کنید.'
    if (form.targetType === 'resource' && !form.resource_id) errors.resource_id = 'منبع را انتخاب کنید.'
    if (form.targetType === 'category' && !form.category_id) errors.category_id = 'دسته را انتخاب کنید.'
    if (form.valid_until) {
      if (form.valid_from && form.valid_until < form.valid_from) {
        errors.valid_until = 'پایان اعتبار باید بعد از شروع اعتبار باشد.'
      } else if (form.valid_until < todayValue()) {
        errors.valid_until = 'پایان اعتبار باید در آینده باشد.'
      }
    }
    if (Object.keys(errors).length) {
      setLocalErrors(errors)
      return
    }
    setLocalErrors({})
    setSubmitting(true)

    const payload = {
      operation: form.operation,
      valid_from: toStartIso(form.valid_from),
      valid_until: toEndIso(form.valid_until),
    }
    if (form.granteeType === 'user') payload.user_id = Number(form.user_id)
    else payload.group_id = Number(form.group_id)
    if (form.targetType === 'resource') payload.resource_id = form.resource_id
    else payload.category_id = Number(form.category_id)

    try {
      await createGrant(payload)
      setFormOpen(false)
      setPage(1)
      setNotice('مجوز ثبت شد.')
      reload()
    } catch (failure) {
      setFormError(parseApiError(failure))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRevoke() {
    if (!confirming) return
    setRevoking(true)
    try {
      await revokeGrant(confirming.id)
      setNotice(`مجوز «${confirming.grantee.name}» لغو شد.`)
      setConfirming(null)
      reload()
    } catch (failure) {
      setConfirming(null)
      setActionError(parseApiError(failure))
    } finally {
      setRevoking(false)
    }
  }

  const fieldErrors = { ...localErrors, ...(formError?.fieldErrors ?? {}) }
  const grants = data?.results ?? []
  // 409 مجوز تکراری شناسه‌ی مجوز موجود را با خود دارد
  const duplicateId = formError?.code === 'already_exists' ? formError.data?.grant_id : null

  return (
    <section>
      <div className="panel-head">
        <h1>مجوزهای اختصاصی</h1>
        <button type="button" className="btn btn--primary btn--sm" onClick={openForm}>
          اعطای مجوز جدید
        </button>
      </div>
      <p className="panel-note">
        مجوز اختصاصی دسترسی به منبع یا دسته‌ی محدود را برای یک کاربر یا گروه باز می‌کند. لغو مجوز رکورد را
        پاک نمی‌کند و از درخواست بعدی اثر می‌کند.
      </p>

      {notice && (
        <p className="form-alert form-alert--success" role="status">
          {notice}
        </p>
      )}

      {actionError && (
        <p className="form-alert" role="alert">
          {actionError.message}
        </p>
      )}

      {formOpen && (
        <form className="panel-card" onSubmit={handleCreate} noValidate>
          <h2>اعطای مجوز جدید</h2>

          {formError && formMessage(formError) && !duplicateId && (
            <p className="form-alert" role="alert">
              {formMessage(formError)}
            </p>
          )}
          {duplicateId && (
            <p className="form-alert" role="alert">
              مجوز یکسانی از قبل وجود دارد (شناسه {faNumber(duplicateId)}). برای تغییر، همان مجوز را لغو کنید.
            </p>
          )}

          <fieldset className="panel-group">
            <legend className="field__label">گیرنده</legend>
            <label className="panel-radio">
              <input
                type="radio"
                name="grantee"
                checked={form.granteeType === 'user'}
                onChange={() => setField('granteeType', 'user')}
              />
              کاربر
            </label>
            <label className="panel-radio">
              <input
                type="radio"
                name="grantee"
                checked={form.granteeType === 'group'}
                onChange={() => setField('granteeType', 'group')}
              />
              گروه
            </label>
          </fieldset>

          {form.granteeType === 'user' ? (
            <div className={`field${fieldErrors.user_id ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="grant-user">
                کاربر <span className="field__required">*</span>
              </label>
              <select
                id="grant-user"
                className="field__input"
                value={form.user_id}
                onChange={(event) => setField('user_id', event.target.value)}
                aria-invalid={fieldErrors.user_id ? 'true' : undefined}
              >
                <option value="">انتخاب کنید</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.username} ({user.email || 'بدون ایمیل'})
                  </option>
                ))}
              </select>
              {fieldErrors.user_id && <p className="field__error">{fieldErrors.user_id}</p>}
            </div>
          ) : (
            <div className={`field${fieldErrors.group_id ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="grant-group">
                شناسه گروه <span className="field__required">*</span>
              </label>
              <input
                id="grant-group"
                className="field__input"
                type="number"
                inputMode="numeric"
                min="1"
                value={form.group_id}
                onChange={(event) => setField('group_id', event.target.value)}
                aria-invalid={fieldErrors.group_id ? 'true' : undefined}
              />
              {fieldErrors.group_id ? (
                <p className="field__error">{fieldErrors.group_id}</p>
              ) : (
                <p className="field__hint">گروه‌ها فعلاً فقط در پنل جنگو ساخته می‌شوند؛ شناسه‌ی گروه را وارد کنید.</p>
              )}
            </div>
          )}

          <fieldset className="panel-group">
            <legend className="field__label">هدف</legend>
            <label className="panel-radio">
              <input
                type="radio"
                name="target"
                checked={form.targetType === 'resource'}
                onChange={() => setField('targetType', 'resource')}
              />
              منبع
            </label>
            <label className="panel-radio">
              <input
                type="radio"
                name="target"
                checked={form.targetType === 'category'}
                onChange={() => setField('targetType', 'category')}
              />
              دسته
            </label>
          </fieldset>

          {form.targetType === 'resource' ? (
            <div className={`field${fieldErrors.resource_id ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="grant-resource">
                منبع <span className="field__required">*</span>
              </label>
              <select
                id="grant-resource"
                className="field__input"
                value={form.resource_id}
                onChange={(event) => setField('resource_id', event.target.value)}
                aria-invalid={fieldErrors.resource_id ? 'true' : undefined}
              >
                <option value="">انتخاب کنید</option>
                {resources.map((resource) => (
                  <option key={resource.id} value={resource.id}>
                    {resource.title}
                  </option>
                ))}
              </select>
              {fieldErrors.resource_id && <p className="field__error">{fieldErrors.resource_id}</p>}
            </div>
          ) : (
            <div className={`field${fieldErrors.category_id ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="grant-category">
                دسته <span className="field__required">*</span>
              </label>
              <select
                id="grant-category"
                className="field__input"
                value={form.category_id}
                onChange={(event) => setField('category_id', event.target.value)}
                aria-invalid={fieldErrors.category_id ? 'true' : undefined}
              >
                <option value="">انتخاب کنید</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
              {fieldErrors.category_id && <p className="field__error">{fieldErrors.category_id}</p>}
            </div>
          )}

          <div className={`field${fieldErrors.operation ? ' field--error' : ''}`}>
            <label className="field__label" htmlFor="grant-operation">
              نوع عملیات <span className="field__required">*</span>
            </label>
            <select
              id="grant-operation"
              className="field__input"
              value={form.operation}
              onChange={(event) => setField('operation', event.target.value)}
            >
              {OPERATIONS.map((operation) => (
                <option key={operation} value={operation}>
                  {label(GRANT_OPERATION_LABELS, operation)}
                </option>
              ))}
            </select>
            {fieldErrors.operation && <p className="field__error">{fieldErrors.operation}</p>}
            {form.operation === 'preview' && (
              <p className="field__hint">مجوز پیش‌نمایش فقط بخشی از فایل را نشان می‌دهد و اجازه‌ی مطالعه یا دانلود نمی‌دهد.</p>
            )}
          </div>

          <div className="panel-grid">
            <div className={`field${fieldErrors.valid_from ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="grant-from">
                شروع اعتبار
              </label>
              <input
                id="grant-from"
                className="field__input"
                type="date"
                value={form.valid_from}
                onChange={(event) => setField('valid_from', event.target.value)}
              />
              {fieldErrors.valid_from ? (
                <p className="field__error">{fieldErrors.valid_from}</p>
              ) : (
                <p className="field__hint">خالی یعنی از همین حالا.</p>
              )}
            </div>

            <div className={`field${fieldErrors.valid_until ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="grant-until">
                پایان اعتبار
              </label>
              <input
                id="grant-until"
                className="field__input"
                type="date"
                value={form.valid_until}
                min={form.valid_from || todayValue()}
                onChange={(event) => setField('valid_until', event.target.value)}
                aria-invalid={fieldErrors.valid_until ? 'true' : undefined}
              />
              {fieldErrors.valid_until ? (
                <p className="field__error">{fieldErrors.valid_until}</p>
              ) : (
                <p className="field__hint">خالی یعنی بدون پایان. باید در آینده باشد.</p>
              )}
            </div>
          </div>

          <div className="panel-actions">
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'در حال ثبت…' : 'اعطای مجوز'}
            </button>
            <button type="button" className="btn btn--secondary" onClick={closeForm}>
              انصراف
            </button>
          </div>
        </form>
      )}

      {pickerError && (
        <p className="panel-note" role="alert">
          فهرست کاربران، منابع و دسته‌ها کامل بارگذاری نشد. صفحه را دوباره بارگذاری کنید.
        </p>
      )}

      <div className="toolbar">
        <div className="field">
          <label className="field__label" htmlFor="grant-filter-state">
            وضعیت
          </label>
          <select
            id="grant-filter-state"
            className="field__input"
            value={filters.state}
            onChange={(event) => {
              setPage(1)
              setFilters((current) => ({ ...current, state: event.target.value }))
            }}
          >
            <option value="">همه</option>
            {STATES.map((state) => (
              <option key={state} value={state}>
                {label(GRANT_STATE_LABELS, state)}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="grant-filter-operation">
            عملیات
          </label>
          <select
            id="grant-filter-operation"
            className="field__input"
            value={filters.operation}
            onChange={(event) => {
              setPage(1)
              setFilters((current) => ({ ...current, operation: event.target.value }))
            }}
          >
            <option value="">همه</option>
            {OPERATIONS.map((operation) => (
              <option key={operation} value={operation}>
                {label(GRANT_OPERATION_LABELS, operation)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && !data && (
        <p className="page-status" role="status">
          در حال بارگذاری…
        </p>
      )}

      {error && (
        <StateMessage
          tone="error"
          title="فهرست مجوزها بارگذاری نشد"
          action={
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => {
                setActionError(null)
                reload()
              }}
            >
              تلاش دوباره
            </button>
          }
        >
          {error.message}
        </StateMessage>
      )}

      {!error && data && grants.length === 0 && (
        <StateMessage title="مجوزی با این فیلترها نیست">
          فیلترها را عوض کنید یا مجوز جدیدی اعطا کنید.
        </StateMessage>
      )}

      {!error && data && grants.length > 0 && (
        <>
          <div className={`results${loading ? ' results--loading' : ''}`}>
            <table className="grants-table">
              <caption className="visually-hidden">فهرست مجوزهای اختصاصی</caption>
              <thead>
                <tr>
                  <th scope="col">گیرنده</th>
                  <th scope="col">هدف</th>
                  <th scope="col">عملیات</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">اعتبار</th>
                  <th scope="col">ثبت‌کننده</th>
                  <th scope="col">
                    <span className="visually-hidden">کارها</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {grants.map((grant) => (
                  <tr key={grant.id}>
                    <td>
                      <span className="grant-name">{grant.grantee.name}</span>
                      <span className="grant-type">{label(GRANTEE_TYPE_LABELS, grant.grantee.type)}</span>
                    </td>
                    <td>
                      <span className="grant-name">{grant.target.name}</span>
                      <span className="grant-type">{label(TARGET_TYPE_LABELS, grant.target.type)}</span>
                    </td>
                    <td>{label(GRANT_OPERATION_LABELS, grant.operation)}</td>
                    <td>
                      <span className={`grant-state grant-state--${grant.state}`}>
                        {label(GRANT_STATE_LABELS, grant.state)}
                      </span>
                    </td>
                    <td>{validityText(grant)}</td>
                    <td>{grant.granted_by?.username ?? '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        disabled={grant.state === 'revoked'}
                        aria-label={`لغو مجوز ${grant.grantee.name} روی ${grant.target.name}`}
                        onClick={() => {
                          setNotice('')
                          setConfirming(grant)
                        }}
                      >
                        لغو
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination page={data.page} totalPages={data.total_pages} onChange={setPage} />
        </>
      )}

      {/* پورتال تا لایه‌ی تأیید روی کل صفحه بیفتد، نه داخل ستون محتوا */}
      {confirming &&
        createPortal(
          <RevokeDialog
            grant={confirming}
            busy={revoking}
            onConfirm={handleRevoke}
            onCancel={() => setConfirming(null)}
          />,
          document.body,
        )}
    </section>
  )
}
