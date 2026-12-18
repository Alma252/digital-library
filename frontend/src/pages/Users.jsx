import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { me } from '../api/auth.js'
import { listCategories } from '../api/resources.js'
import { createUser, getUserScope, listUsers, updateUser, updateUserScope } from '../api/users.js'
import Pagination from '../components/Pagination.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { buildCategoryTree } from '../utils/categoryTree.js'
import { formMessage, parseApiError } from '../utils/errors.js'
import { formatDate } from '../utils/format.js'
import { ROLE_LABELS, roleLabel } from '../utils/roles.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/dashboard.css'

// قرارداد بخش ۳: از این مسیر فقط librarian و user ساخته می‌شود؛ ارتقا به مدیر نداریم.
const ASSIGNABLE_ROLES = ['librarian', 'user']

const EMPTY_FORM = { username: '', email: '', password: '', role: 'user' }

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * پنجره‌ی تأیید: فوکوس اول روی دکمه‌ی اصلی می‌رود، Tab داخل پنجره می‌ماند و Esc
 * پنجره را بدون ارسال درخواست می‌بندد.
 */
function ConfirmDialog({ title, text, hint, confirmLabel, busy, onConfirm, onCancel }) {
  const boxRef = useRef(null)
  const confirmRef = useRef(null)
  const cancelRef = useRef(null)

  useEffect(() => {
    const previous = document.activeElement
    confirmRef.current?.focus()

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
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
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="users-confirm-title">
      <div className="modal__box" ref={boxRef}>
        <h2 id="users-confirm-title">{title}</h2>
        <p>{text}</p>
        {hint && <p className="modal__hint">{hint}</p>}
        <div className="modal__actions">
          <button
            type="button"
            className="btn btn--primary"
            ref={confirmRef}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? 'در حال ذخیره…' : confirmLabel}
          </button>
          <button type="button" className="btn btn--secondary" ref={cancelRef} onClick={onCancel}>
            انصراف
          </button>
        </div>
      </div>
    </div>
  )
}

function CategoryTree({ nodes, selectedIds, onToggle }) {
  if (!nodes.length) return null
  return (
    <ul className="scope-tree">
      {nodes.map((node) => (
        <li key={node.id}>
          <label className="scope-tree__option">
            <input
              type="checkbox"
              checked={selectedIds.includes(node.id)}
              onChange={() => onToggle(node.id)}
            />
            {node.name}
          </label>
          {node.children?.length > 0 && (
            <CategoryTree nodes={node.children} selectedIds={selectedIds} onToggle={onToggle} />
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * پنجره‌ی حدود اختیار کتابدار (F15) — بخش ۵ قرارداد ۲.۱.
 * restricted=false یعنی بدون محدودیت؛ restricted=true یعنی فقط دسته‌های انتخاب‌شده و نوادگانشان.
 */
function ScopeDialog({ target, onClose, onSaved }) {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [categories, setCategories] = useState([])
  const [restricted, setRestricted] = useState(false)
  const [categoryIds, setCategoryIds] = useState([])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)

  useEffect(() => {
    let ignore = false
    Promise.all([getUserScope(target.id), listCategories()])
      .then(([scope, categoryRows]) => {
        if (ignore) return
        setCategories(categoryRows || [])
        setRestricted(Boolean(scope?.restricted))
        setCategoryIds((scope?.categories || []).map((category) => category.id))
      })
      .catch((failure) => {
        if (!ignore) setLoadError(parseApiError(failure))
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })
    return () => {
      ignore = true
    }
  }, [target.id])

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !saving) onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose, saving])

  function toggleCategory(id) {
    setCategoryIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  async function save() {
    if (saving) return
    setSaving(true)
    setSaveError(null)
    try {
      await updateUserScope(target.id, {
        restricted,
        category_ids: restricted ? categoryIds : [],
      })
      onSaved()
    } catch (failure) {
      setSaveError(parseApiError(failure))
      setSaving(false)
    }
  }

  const tree = buildCategoryTree(categories)
  const fieldError = saveError?.fieldErrors?.category_ids

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="scope-title">
      <div className="modal__box modal__box--wide">
        <h2 id="scope-title">حدود اختیار «{target.username}»</h2>
        {loading ? (
          <p className="page-status" role="status">در حال بارگذاری…</p>
        ) : loadError ? (
          <>
            <p className="form-alert" role="alert">{formMessage(loadError) || loadError.message}</p>
            <div className="modal__actions">
              <button type="button" className="btn btn--secondary" onClick={onClose}>بستن</button>
            </div>
          </>
        ) : (
          <>
            {saveError && formMessage(saveError) && (
              <p className="form-alert" role="alert">{formMessage(saveError)}</p>
            )}
            <fieldset className="panel-group">
              <legend className="field__label">محدوده‌ی مدیریت</legend>
              <label className="panel-radio">
                <input
                  type="radio"
                  name="scope-mode"
                  checked={!restricted}
                  onChange={() => setRestricted(false)}
                />
                بدون محدودیت
              </label>
              <label className="panel-radio">
                <input
                  type="radio"
                  name="scope-mode"
                  checked={restricted}
                  onChange={() => setRestricted(true)}
                />
                فقط این دسته‌ها
              </label>
            </fieldset>
            <p className="field__hint">
              {restricted
                ? 'فقط منابع دسته‌های انتخاب‌شده (و زیرشاخه‌هایشان) مدیریت می‌شود.'
                : 'کتابدار همه‌ی منابع را مدیریت می‌کند.'}
            </p>

            {restricted && (
              <fieldset className={`field scope-tree-field${fieldError ? ' field--error' : ''}`}>
                <legend className="field__label">دسته‌های مجاز</legend>
                {categories.length === 0 ? (
                  <p className="field__hint">دسته‌ای ثبت نشده است.</p>
                ) : (
                  <CategoryTree
                    nodes={tree}
                    selectedIds={categoryIds}
                    onToggle={toggleCategory}
                  />
                )}
                {fieldError && <p className="field__error">{fieldError}</p>}
              </fieldset>
            )}

            {restricted && categoryIds.length === 0 && (
              <p className="form-warning" role="status">
                حالت محدودشده با فهرست خالی یعنی «فقط منابع ساخته‌ی خودش»؛ کتابدار فقط منابعی را که
                خودش ساخته مدیریت می‌کند.
              </p>
            )}

            <div className="modal__actions">
              <button type="button" className="btn btn--primary" onClick={save} disabled={saving}>
                {saving ? 'در حال ذخیره…' : 'ذخیره حدود اختیار'}
              </button>
              <button type="button" className="btn btn--secondary" onClick={onClose} disabled={saving}>
                انصراف
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const login = (value) => (value ? formatDate(value) : 'بدون ورود')

/**
 * پنل «کاربران و نقش‌ها» (F5) — بخش ۳ قرارداد ۲.۰، فقط مدیر.
 * فهرست با جست‌وجو و فیلتر، ساخت کاربر جدید، تغییر نقش و فعال/غیرفعال‌کردن.
 * تغییر نقش و غیرفعال‌کردن با تأیید نام کاربری انجام می‌شود.
 */
export default function Users() {
  const [page, setPage] = useState(1)
  const [searchText, setSearchText] = useState('')
  const [filters, setFilters] = useState({ search: '', role: '', is_active: '' })
  const [reloadToken, setReloadToken] = useState(0)
  const [result, setResult] = useState({ key: null, data: null, error: null })
  const [actionError, setActionError] = useState(null)
  const [notice, setNotice] = useState('')
  const [selfId, setSelfId] = useState(null)

  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formError, setFormError] = useState(null)
  const [localErrors, setLocalErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)

  // pending: { user, kind: 'role', role } یا { user, kind: 'deactivate' }
  const [pending, setPending] = useState(null)
  const [saving, setSaving] = useState(false)
  const [scopeTarget, setScopeTarget] = useState(null)

  const requestKey = JSON.stringify({
    page,
    search: filters.search,
    role: filters.role,
    is_active: filters.is_active,
    reload: reloadToken,
  })

  useEffect(() => {
    let ignore = false
    const query = JSON.parse(requestKey)
    listUsers({
      page: query.page,
      search: query.search || undefined,
      role: query.role || undefined,
      is_active: query.is_active || undefined,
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

  // شناسه‌ی حساب خودمان، تا دکمه‌های ردیف خودمان خاموش باشد
  useEffect(() => {
    let ignore = false
    me()
      .then((profile) => {
        if (!ignore) setSelfId(profile.id)
      })
      .catch(() => {
        // سرور خودش تغییر حساب خود مدیر را رد می‌کند (۴۰۰)؛ اینجا فقط تجربه‌ی کاربری است
      })
    return () => {
      ignore = true
    }
  }, [])

  const reload = () => setReloadToken((token) => token + 1)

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
    setLocalErrors((current) => {
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    // خطای فیلد که از سرور آمده هم با تایپ دوباره پاک می‌شود
    setFormError((current) => {
      if (!current?.fieldErrors?.[key]) return current
      const fieldErrors = { ...current.fieldErrors }
      delete fieldErrors[key]
      return { ...current, fieldErrors }
    })
  }

  async function handleCreate(event) {
    event.preventDefault()
    setFormError(null)

    // فقط خالی‌بودن فیلدها اینجا سنجیده می‌شود؛ قواعد رمز و ایمیل سمت سرور است
    // و پیام خود سرور زیر همان فیلد نمایش داده می‌شود.
    const errors = {}
    if (!form.username.trim()) errors.username = 'نام کاربری را وارد کنید.'
    if (!form.email.trim()) errors.email = 'ایمیل را وارد کنید.'
    if (!form.password) errors.password = 'رمز عبور را وارد کنید.'
    if (Object.keys(errors).length) {
      setLocalErrors(errors)
      return
    }
    setLocalErrors({})
    setSubmitting(true)

    try {
      await createUser({
        username: form.username.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
      })
      setFormOpen(false)
      setPage(1)
      setNotice(`کاربر «${form.username.trim()}» ساخته شد.`)
      reload()
    } catch (failure) {
      setFormError(parseApiError(failure))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUpdate(target, payload) {
    setSaving(true)
    setActionError(null)
    setNotice('')
    try {
      await updateUser(target.id, payload)
      setPending(null)
      if (payload.role !== undefined) {
        setNotice(
          `نقش «${target.username}» به «${roleLabel({ role: payload.role })}» تغییر کرد. کاربر باید دوباره وارد شود.`,
        )
      } else if (payload.is_active === false) {
        setNotice(`حساب «${target.username}» غیرفعال شد. کاربر باید دوباره وارد شود.`)
      } else {
        setNotice(`حساب «${target.username}» فعال شد.`)
      }
      reload()
    } catch (failure) {
      setPending(null)
      setActionError(parseApiError(failure))
    } finally {
      setSaving(false)
    }
  }

  const fieldErrors = { ...localErrors, ...(formError?.fieldErrors ?? {}) }
  const users = data?.results ?? []
  const self = users.find((user) => user.id === selfId) ?? null

  return (
    <section>
      <div className="panel-head">
        <h1>کاربران و نقش‌ها</h1>
        <button type="button" className="btn btn--primary btn--sm" onClick={openForm}>
          ساخت کاربر جدید
        </button>
      </div>
      <p className="panel-note">
        از این صفحه فقط حساب «کتابدار» و «کاربر» ساخته می‌شود. تغییر نقش یا غیرفعال‌کردن حساب، همه‌ی
        نشست‌های آن کاربر را می‌بندد؛ او باید دوباره وارد شود.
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
          <h2>ساخت کاربر جدید</h2>

          {formError && formMessage(formError) && (
            <p className="form-alert" role="alert">
              {formMessage(formError)}
            </p>
          )}

          <div className="panel-grid">
            <div className={`field${fieldErrors.username ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="user-username">
                نام کاربری <span className="field__required">*</span>
              </label>
              <input
                id="user-username"
                className="field__input"
                dir="ltr"
                value={form.username}
                onChange={(event) => setField('username', event.target.value)}
                aria-invalid={fieldErrors.username ? 'true' : undefined}
              />
              {fieldErrors.username && <p className="field__error">{fieldErrors.username}</p>}
            </div>

            <div className={`field${fieldErrors.email ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="user-email">
                ایمیل <span className="field__required">*</span>
              </label>
              <input
                id="user-email"
                className="field__input"
                dir="ltr"
                type="email"
                value={form.email}
                onChange={(event) => setField('email', event.target.value)}
                aria-invalid={fieldErrors.email ? 'true' : undefined}
              />
              {fieldErrors.email && <p className="field__error">{fieldErrors.email}</p>}
            </div>
          </div>

          <div className="panel-grid">
            <div className={`field${fieldErrors.password ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="user-password">
                رمز عبور <span className="field__required">*</span>
              </label>
              <input
                id="user-password"
                className="field__input"
                dir="ltr"
                type="password"
                autoComplete="new-password"
                value={form.password}
                onChange={(event) => setField('password', event.target.value)}
                aria-invalid={fieldErrors.password ? 'true' : undefined}
              />
              {fieldErrors.password ? (
                <p className="field__error">{fieldErrors.password}</p>
              ) : (
                <p className="field__hint">
                  قواعد امنیتی رمز (طول و رمز رایج) را سرور بررسی می‌کند. رمز در هیچ پاسخی نمایش داده نمی‌شود.
                </p>
              )}
            </div>

            <div className={`field${fieldErrors.role ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="user-role">
                نقش <span className="field__required">*</span>
              </label>
              <select
                id="user-role"
                className="field__input"
                value={form.role}
                onChange={(event) => setField('role', event.target.value)}
              >
                {ASSIGNABLE_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {roleLabel({ role })}
                  </option>
                ))}
              </select>
              {fieldErrors.role ? (
                <p className="field__error">{fieldErrors.role}</p>
              ) : (
                <p className="field__hint">نقش «مدیر» از این مسیر ساخته نمی‌شود.</p>
              )}
            </div>
          </div>

          <div className="panel-actions">
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'در حال ساخت…' : 'ساخت کاربر'}
            </button>
            <button type="button" className="btn btn--secondary" onClick={closeForm}>
              انصراف
            </button>
          </div>
        </form>
      )}

      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault()
          setPage(1)
          setFilters((current) => ({ ...current, search: searchText.trim() }))
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor="user-filter-search">
            جست‌وجو
          </label>
          <input
            id="user-filter-search"
            className="field__input"
            type="search"
            placeholder="نام کاربری یا ایمیل"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>

        <div className="field">
          <label className="field__label" htmlFor="user-filter-role">
            نقش
          </label>
          <select
            id="user-filter-role"
            className="field__input"
            value={filters.role}
            onChange={(event) => {
              setPage(1)
              setFilters((current) => ({ ...current, role: event.target.value }))
            }}
          >
            <option value="">همه</option>
            {Object.entries(ROLE_LABELS).map(([role, text]) => (
              <option key={role} value={role}>
                {text}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="user-filter-active">
            وضعیت
          </label>
          <select
            id="user-filter-active"
            className="field__input"
            value={filters.is_active}
            onChange={(event) => {
              setPage(1)
              setFilters((current) => ({ ...current, is_active: event.target.value }))
            }}
          >
            <option value="">همه</option>
            <option value="true">فعال</option>
            <option value="false">غیرفعال</option>
          </select>
        </div>

        <button type="submit" className="btn btn--secondary">
          جست‌وجو
        </button>
      </form>

      {loading && !data && (
        <p className="page-status" role="status">
          در حال بارگذاری…
        </p>
      )}

      {error && (
        <StateMessage
          tone="error"
          title="فهرست کاربران بارگذاری نشد"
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

      {!error && data && users.length === 0 && (
        <StateMessage title="کاربری با این فیلترها نیست">
          فیلترها را عوض کنید یا کاربر جدیدی بسازید.
        </StateMessage>
      )}

      {!error && data && users.length > 0 && (
        <>
          <div className={`results${loading ? ' results--loading' : ''}`}>
            <table className="users-table">
              <caption className="visually-hidden">فهرست کاربران</caption>
              <thead>
                <tr>
                  <th scope="col">کاربر</th>
                  <th scope="col">نقش</th>
                  <th scope="col">حدود اختیار</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">عضویت</th>
                  <th scope="col">آخرین ورود</th>
                  <th scope="col">
                    <span className="visually-hidden">کارها</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const isSelf = user.id === selfId
                  // پاسخ /users/ فیلد is_superuser ندارد؛ پس هر ردیف مدیر از این مسیر بسته می‌ماند.
                  // این کار ردیف حساب خود مدیر و حساب superuser را هم می‌بندد.
                  const isAdminRow = user.role === 'admin'
                  const locked = isSelf || isAdminRow
                  return (
                    <tr key={user.id}>
                      <td>
                        <span className="grant-name">{user.username}</span>
                        <span className="grant-type" dir="ltr">
                          {user.email || 'بدون ایمیل'}
                        </span>
                      </td>
                      <td>
                        <select
                          className="field__input user-role"
                          aria-label={`نقش ${user.username}`}
                          value={user.role}
                          disabled={locked}
                          onChange={(event) => {
                            setNotice('')
                            setPending({ user, kind: 'role', role: event.target.value })
                          }}
                        >
                          {/* نقش مدیر فعلی نمایش داده می‌شود ولی از این مسیر دوباره انتخاب نمی‌شود */}
                          {user.role === 'admin' && (
                            <option value="admin" disabled>
                              {ROLE_LABELS.admin}
                            </option>
                          )}
                          {ASSIGNABLE_ROLES.map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                        {isSelf && <span className="user-hint">حساب خودتان</span>}
                        {!isSelf && isAdminRow && (
                          <span className="user-hint">حساب مدیر از این مسیر تغییرپذیر نیست</span>
                        )}
                      </td>
                      <td>
                        {user.role === 'librarian' ? (
                          <>
                            <span className="user-scope-state">
                              {user.scope_restricted ? 'فقط این دسته‌ها' : 'بدون محدودیت'}
                            </span>
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              aria-label={`حدود اختیار ${user.username}`}
                              onClick={() => {
                                setNotice('')
                                setActionError(null)
                                setScopeTarget(user)
                              }}
                            >
                              حدود اختیار
                            </button>
                          </>
                        ) : (
                          <span className="user-hint">—</span>
                        )}
                      </td>
                      <td>
                        <span className={`user-state user-state--${user.is_active ? 'active' : 'inactive'}`}>
                          {user.is_active ? 'فعال' : 'غیرفعال'}
                        </span>
                      </td>
                      <td>{login(user.date_joined)}</td>
                      <td>{login(user.last_login)}</td>
                      <td>
                        {user.is_active ? (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            disabled={locked}
                            aria-label={`غیرفعال کردن ${user.username}`}
                            onClick={() => {
                              setNotice('')
                              setPending({ user, kind: 'deactivate' })
                            }}
                          >
                            غیرفعال کردن
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            disabled={locked || saving}
                            aria-label={`فعال کردن ${user.username}`}
                            onClick={() => handleUpdate(user, { is_active: true })}
                          >
                            فعال کردن
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <Pagination page={data.page} totalPages={data.total_pages} onChange={setPage} />
        </>
      )}

      {self && self.role === 'admin' && (
        <p className="panel-note">
          نقش و وضعیت حساب خودتان را نمی‌شود از این صفحه عوض کرد.
        </p>
      )}

      {scopeTarget &&
        createPortal(
          <ScopeDialog
            target={scopeTarget}
            onClose={() => setScopeTarget(null)}
            onSaved={() => {
              const username = scopeTarget.username
              setScopeTarget(null)
              setNotice(`حدود اختیار «${username}» ذخیره شد.`)
              reload()
            }}
          />,
          document.body,
        )}

      {pending &&
        createPortal(
          <ConfirmDialog
            title={pending.kind === 'role' ? 'تغییر نقش' : 'غیرفعال کردن حساب'}
            text={
              pending.kind === 'role'
                ? `نقش «${pending.user.username}» از «${roleLabel(pending.user)}» به «${roleLabel({ role: pending.role })}» تغییر کند؟`
                : `حساب «${pending.user.username}» غیرفعال شود؟`
            }
            hint={
              pending.kind === 'role'
                ? 'همه‌ی نشست‌های این کاربر بسته می‌شود و باید دوباره وارد شود.'
                : 'این کاربر تا فعال‌شدن دوباره نمی‌تواند وارد شود.'
            }
            confirmLabel={pending.kind === 'role' ? 'بله، نقش را عوض کن' : 'بله، غیرفعال کن'}
            busy={saving}
            onConfirm={() =>
              handleUpdate(
                pending.user,
                pending.kind === 'role' ? { role: pending.role } : { is_active: false },
              )
            }
            onCancel={() => setPending(null)}
          />,
          document.body,
        )}
    </section>
  )
}
