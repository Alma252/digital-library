import { useEffect, useState } from 'react'
import {
  createPanelCategory,
  deletePanelCategory,
  listPanelCategories,
  updatePanelCategory,
} from '../api/taxonomy.js'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { formMessage, parseApiError } from '../utils/errors.js'
import { faNumber } from '../utils/format.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/dashboard.css'
import '../components/panel.css'

// هر کلید usage در پاسخ ۴۰۹ in_use (بخش ۱ قرارداد ۲.۱)
const USAGE_LABELS = {
  children: 'زیردسته',
  resources: 'منبع',
  plans: 'طرح اشتراک',
  grants: 'مجوز اختصاصی فعال',
  librarians: 'کتابدار',
}

const PAGE_SIZE = 50

// همه‌ی صفحه‌ها را می‌گیرد تا درخت کامل باشد (بیشتر از ۵۰ دسته هم پشتیبانی می‌شود).
async function loadAllCategories(search) {
  const rows = []
  let page = 1
  let totalPages = 1
  do {
    const payload = await listPanelCategories({
      search: search || undefined,
      page,
      page_size: PAGE_SIZE,
    })
    rows.push(...payload.results)
    totalPages = payload.total_pages
    page += 1
  } while (page <= totalPages)
  return rows
}

function buildTree(rows) {
  const byId = new Map(rows.map((row) => [row.id, { ...row, children: [] }]))
  const roots = []
  for (const node of byId.values()) {
    const parent = node.parent ? byId.get(node.parent.id) : null
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

function descendantIds(rows, id) {
  const ids = new Set([id])
  let changed = true
  while (changed) {
    changed = false
    for (const row of rows) {
      if (row.parent && ids.has(row.parent.id) && !ids.has(row.id)) {
        ids.add(row.id)
        changed = true
      }
    }
  }
  return ids
}

function CategoryTree({ nodes, depth = 1, onAddChild, onEdit, onDelete, busy }) {
  return (
    <ul className="category-tree">
      {nodes.map((node) => (
        <li key={node.id} className="category-node">
          <div className="category-node__row">
            <span className="grant-name">{node.name}</span>
            <span className="category-node__counts">
              {faNumber(node.children_count)} زیردسته · {faNumber(node.resources_count)} منبع
            </span>
            <div className="panel-row-actions">
              {depth < 3 && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  aria-label={`افزودن زیردسته به ${node.name}`}
                  disabled={busy}
                  onClick={() => onAddChild(node)}
                >
                  افزودن زیردسته
                </button>
              )}
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                aria-label={`ویرایش ${node.name}`}
                disabled={busy}
                onClick={() => onEdit(node)}
              >
                ویرایش
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm panel-row-actions__danger"
                aria-label={`حذف ${node.name}`}
                disabled={busy}
                onClick={() => onDelete(node)}
              >
                حذف
              </button>
            </div>
          </div>
          {node.children.length > 0 && (
            <CategoryTree
              nodes={node.children}
              depth={depth + 1}
              onAddChild={onAddChild}
              onEdit={onEdit}
              onDelete={onDelete}
              busy={busy}
            />
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * پنل دسته‌بندی (F10) — بخش ۱ قرارداد ۲.۱، فقط مدیر.
 * درخت تا ۳ سطح، ساخت/ویرایش/حذف با تأیید و نمایش خطوط ۴۰۹ in_use.
 */
export default function Categories() {
  const [searchText, setSearchText] = useState('')
  const [search, setSearch] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [result, setResult] = useState({ key: null, rows: null, error: null })
  const [form, setForm] = useState(null)
  const [formError, setFormError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [pending, setPending] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState(null)

  const requestKey = JSON.stringify({ search, reload: reloadToken })

  useEffect(() => {
    let ignore = false
    const query = JSON.parse(requestKey).search
    loadAllCategories(query)
      .then((rows) => {
        if (!ignore) setResult({ key: requestKey, rows, error: null })
      })
      .catch((failure) => {
        if (!ignore) setResult({ key: requestKey, rows: null, error: parseApiError(failure) })
      })
    return () => {
      ignore = true
    }
  }, [requestKey])

  const settled = result.key === requestKey
  const loading = !settled
  const rows = result.rows ?? []
  const error = settled ? result.error : null
  const reload = () => setReloadToken((token) => token + 1)

  function openCreate(parent = null) {
    setForm({
      mode: 'create',
      id: null,
      name: '',
      parentId: parent ? String(parent.id) : '',
      parentName: parent ? parent.name : '',
    })
    setFormError(null)
    setNotice('')
    setActionError(null)
  }

  function openEdit(category) {
    setForm({
      mode: 'edit',
      id: category.id,
      name: category.name,
      parentId: category.parent ? String(category.parent.id) : '',
      parentName: category.parent ? category.parent.name : '',
    })
    setFormError(null)
    setNotice('')
    setActionError(null)
  }

  function setField(key, value) {
    setForm((current) => ({ ...current, [key]: value }))
    setFormError((current) => {
      if (!current?.fieldErrors?.[key]) return current
      const fieldErrors = { ...current.fieldErrors }
      delete fieldErrors[key]
      return { ...current, fieldErrors }
    })
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!form || submitting) return
    setFormError(null)
    setSubmitting(true)
    try {
      const payload = {
        name: form.name,
        parent_id: form.parentId ? Number(form.parentId) : null,
      }
      if (form.mode === 'create') {
        await createPanelCategory(payload)
        setNotice(`دسته «${form.name.trim()}» ساخته شد.`)
      } else {
        await updatePanelCategory(form.id, payload)
        setNotice(`دسته «${form.name.trim()}» ذخیره شد.`)
      }
      setForm(null)
      reload()
    } catch (failure) {
      setFormError(parseApiError(failure))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete() {
    if (!pending || busy) return
    setBusy(true)
    setActionError(null)
    setNotice('')
    try {
      await deletePanelCategory(pending.id)
      setNotice(`دسته «${pending.name}» حذف شد.`)
      setPending(null)
      reload()
    } catch (failure) {
      setPending(null)
      setActionError(parseApiError(failure))
    } finally {
      setBusy(false)
    }
  }

  const fieldErrors = formError?.fieldErrors ?? {}
  const tree = buildTree(rows)
  const blockedIds = form?.mode === 'edit' ? descendantIds(rows, form.id) : new Set()
  const parentMissing = Boolean(
    form?.parentId && !rows.some((row) => String(row.id) === String(form.parentId)),
  )
  const usage = actionError?.code === 'in_use' ? actionError.data?.usage ?? {} : null

  return (
    <section>
      <div className="panel-head">
        <h1>دسته‌بندی‌ها</h1>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => openCreate(null)}>
          ساخت دسته جدید
        </button>
      </div>
      <p className="panel-note">
        درخت دسته‌بندی حداکثر سه سطح دارد. دسته‌ای که زیردسته، منبع، طرح، مجوز فعال یا محدوده‌ی
        کتابدار دارد حذف نمی‌شود.
      </p>

      {notice && (
        <p className="form-alert form-alert--success" role="status">
          {notice}
        </p>
      )}

      {actionError && (
        <div className="form-alert" role="alert">
          <p>
            {usage
              ? 'این دسته در حال استفاده است و حذف نمی‌شود:'
              : actionError.message}
          </p>
          {usage && (
            <ul className="panel-in-use">
              {Object.entries(usage)
                .filter(([, count]) => Number(count) > 0)
                .map(([key, count]) => (
                  <li key={key}>
                    {faNumber(count)} {USAGE_LABELS[key] ?? key}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      {form && (
        <form className="panel-card" onSubmit={handleSubmit} noValidate>
          <h2>{form.mode === 'create' ? 'ساخت دسته جدید' : 'ویرایش دسته'}</h2>
          {formError && formMessage(formError) && (
            <p className="form-alert" role="alert">
              {formMessage(formError)}
            </p>
          )}
          <div className="panel-grid">
            <div className={`field${fieldErrors.name ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="category-name">
                نام <span className="field__required">*</span>
              </label>
              <input
                id="category-name"
                className="field__input"
                value={form.name}
                onChange={(event) => setField('name', event.target.value)}
                aria-invalid={fieldErrors.name ? 'true' : undefined}
              />
              {fieldErrors.name && <p className="field__error">{fieldErrors.name}</p>}
            </div>
            <div className={`field${fieldErrors.parent_id ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="category-parent">
                دسته‌ی والد
              </label>
              <select
                id="category-parent"
                className="field__input"
                value={form.parentId}
                onChange={(event) => setField('parentId', event.target.value)}
                disabled={Boolean(search)}
                aria-invalid={fieldErrors.parent_id ? 'true' : undefined}
              >
                <option value="">بدون والد (سطح اول)</option>
                {parentMissing && (
                  <option value={form.parentId}>{form.parentName || 'والد فعلی'}</option>
                )}
                {rows
                  .filter((row) => !blockedIds.has(row.id))
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.parent ? `${row.parent.name} / ${row.name}` : row.name}
                    </option>
                  ))}
              </select>
              {fieldErrors.parent_id ? (
                <p className="field__error">{fieldErrors.parent_id}</p>
              ) : (
                <p className="field__hint">
                  {search
                    ? 'در حالت جست‌وجو تغییر والد غیرفعال است.'
                    : 'دسته نمی‌تواند والد خودش یا زیردسته‌ی خودش باشد.'}
                </p>
              )}
            </div>
          </div>
          <div className="panel-actions">
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'در حال ذخیره…' : form.mode === 'create' ? 'ساخت دسته' : 'ذخیره تغییرات'}
            </button>
            <button type="button" className="btn btn--secondary" onClick={() => setForm(null)}>
              انصراف
            </button>
          </div>
        </form>
      )}

      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault()
          setSearch(searchText.trim())
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor="category-search">
            جست‌وجو
          </label>
          <input
            id="category-search"
            className="field__input"
            type="search"
            placeholder="نام دسته"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <button type="submit" className="btn btn--secondary">
          جست‌وجو
        </button>
      </form>

      {loading && !result.rows && (
        <p className="page-status" role="status">
          در حال بارگذاری…
        </p>
      )}

      {error && (
        <StateMessage
          tone="error"
          title="فهرست دسته‌بندی‌ها بارگذاری نشد"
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

      {!error && settled && rows.length === 0 && (
        <StateMessage title="دسته‌ای پیدا نشد">
          {search ? 'عبارت جست‌وجو را عوض کنید.' : 'اولین دسته را بسازید.'}
        </StateMessage>
      )}

      {!error && settled && rows.length > 0 && (
        <div className={loading ? 'results--loading' : undefined}>
          <CategoryTree
            nodes={tree}
            onAddChild={(node) => openCreate(node)}
            onEdit={openEdit}
            onDelete={(node) => {
              setNotice('')
              setActionError(null)
              setPending(node)
            }}
            busy={busy}
          />
        </div>
      )}

      {pending && (
        <ConfirmDialog
          title="حذف دسته"
          confirmLabel="بله، حذف کن"
          busyLabel="در حال حذف…"
          busy={busy}
          danger
          onConfirm={handleDelete}
          onCancel={() => setPending(null)}
        >
          <p>دسته «{pending.name}» حذف شود؟</p>
          <p className="modal__hint">این کار برگشت‌پذیر نیست.</p>
        </ConfirmDialog>
      )}
    </section>
  )
}
