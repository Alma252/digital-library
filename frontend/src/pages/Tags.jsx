import { useEffect, useState } from 'react'
import {
  createPanelTag,
  deletePanelTag,
  listPanelTags,
  updatePanelTag,
} from '../api/taxonomy.js'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import Pagination from '../components/Pagination.jsx'
import StateMessage from '../components/StateMessage.jsx'
import { formMessage, parseApiError } from '../utils/errors.js'
import { faNumber } from '../utils/format.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/dashboard.css'
import '../components/panel.css'

/**
 * پنل برچسب‌ها (F10) — بخش ۱ قرارداد ۲.۱، فقط مدیر.
 * حذف برچسب ۲۰۴ است و پیوند را از منابع برمی‌دارد؛ قبل از حذف با resources_count هشدار می‌دهد.
 */
export default function Tags() {
  const [page, setPage] = useState(1)
  const [searchText, setSearchText] = useState('')
  const [search, setSearch] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [result, setResult] = useState({ key: null, data: null, error: null })
  const [form, setForm] = useState(null)
  const [formError, setFormError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [pending, setPending] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState(null)

  const requestKey = JSON.stringify({ page, search, reload: reloadToken })

  useEffect(() => {
    let ignore = false
    listPanelTags({
      page,
      search: search || undefined,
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
  }, [requestKey, page, search])

  const settled = result.key === requestKey
  const loading = !settled
  const data = result.data
  const error = settled ? result.error : null
  const reload = () => setReloadToken((token) => token + 1)

  function openCreate() {
    setForm({ mode: 'create', id: null, name: '' })
    setFormError(null)
    setNotice('')
    setActionError(null)
  }

  function openEdit(tag) {
    setForm({ mode: 'edit', id: tag.id, name: tag.name })
    setFormError(null)
    setNotice('')
    setActionError(null)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!form || submitting) return
    setFormError(null)
    setSubmitting(true)
    try {
      if (form.mode === 'create') {
        await createPanelTag({ name: form.name })
        setNotice(`برچسب «${form.name.trim()}» ساخته شد.`)
        setPage(1)
      } else {
        await updatePanelTag(form.id, { name: form.name })
        setNotice(`برچسب «${form.name.trim()}» ذخیره شد.`)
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
      await deletePanelTag(pending.id)
      setNotice(`برچسب «${pending.name}» حذف شد.`)
      setPending(null)
      // اگر تنها برچسب صفحه‌ی آخر حذف شد، به صفحه‌ی قبل برگرد تا درخواست بعدی ۴۰۴ نشود.
      if ((data?.results?.length ?? 0) === 1 && page > 1) setPage(page - 1)
      else reload()
    } catch (failure) {
      setPending(null)
      setActionError(parseApiError(failure))
    } finally {
      setBusy(false)
    }
  }

  const fieldErrors = formError?.fieldErrors ?? {}
  const tags = data?.results ?? []

  return (
    <section>
      <div className="panel-head">
        <h1>برچسب‌ها</h1>
        <button type="button" className="btn btn--primary btn--sm" onClick={openCreate}>
          ساخت برچسب جدید
        </button>
      </div>
      <p className="panel-note">
        حذف برچسب پیوند آن را از همه‌ی منابع برمی‌دارد. متن هشدار با تعداد منابعِ حذف‌نشده‌ی
        متصل نمایش داده می‌شود.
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

      {form && (
        <form className="panel-card" onSubmit={handleSubmit} noValidate>
          <h2>{form.mode === 'create' ? 'ساخت برچسب جدید' : 'ویرایش برچسب'}</h2>
          {formError && formMessage(formError) && (
            <p className="form-alert" role="alert">
              {formMessage(formError)}
            </p>
          )}
          <div className={`field${fieldErrors.name ? ' field--error' : ''}`}>
            <label className="field__label" htmlFor="tag-name">
              نام <span className="field__required">*</span>
            </label>
            <input
              id="tag-name"
              className="field__input"
              value={form.name}
              onChange={(event) => {
                setForm((current) => ({ ...current, name: event.target.value }))
                setFormError((current) => {
                  if (!current?.fieldErrors?.name) return current
                  const next = { ...current.fieldErrors }
                  delete next.name
                  return { ...current, fieldErrors: next }
                })
              }}
              aria-invalid={fieldErrors.name ? 'true' : undefined}
            />
            {fieldErrors.name && <p className="field__error">{fieldErrors.name}</p>}
          </div>
          <div className="panel-actions">
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'در حال ذخیره…' : form.mode === 'create' ? 'ساخت برچسب' : 'ذخیره تغییرات'}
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
          setPage(1)
          setSearch(searchText.trim())
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor="tag-filter-search">
            جست‌وجو
          </label>
          <input
            id="tag-filter-search"
            className="field__input"
            type="search"
            placeholder="نام برچسب"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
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
          title="فهرست برچسب‌ها بارگذاری نشد"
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

      {!error && data && tags.length === 0 && (
        <StateMessage title="برچسبی پیدا نشد">
          {search ? 'عبارت جست‌وجو را عوض کنید.' : 'اولین برچسب را بسازید.'}
        </StateMessage>
      )}

      {!error && data && tags.length > 0 && (
        <>
          <div className={`results${loading ? ' results--loading' : ''}`}>
            <div className="panel-table-wrap">
              <table className="panel-table">
                <caption className="visually-hidden">فهرست برچسب‌ها</caption>
                <thead>
                  <tr>
                    <th scope="col">نام</th>
                    <th scope="col">منابع حذف‌نشده</th>
                    <th scope="col">
                      <span className="visually-hidden">کارها</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tags.map((tag) => (
                    <tr key={tag.id}>
                      <td className="panel-table__title">{tag.name}</td>
                      <td>{faNumber(tag.resources_count)} منبع</td>
                      <td>
                        <div className="panel-row-actions">
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            aria-label={`ویرایش ${tag.name}`}
                            onClick={() => openEdit(tag)}
                          >
                            ویرایش
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm panel-row-actions__danger"
                            aria-label={`حذف ${tag.name}`}
                            onClick={() => {
                              setNotice('')
                              setActionError(null)
                              setPending(tag)
                            }}
                          >
                            حذف
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={data.page} totalPages={data.total_pages} onChange={setPage} />
        </>
      )}

      {pending && (
        <ConfirmDialog
          title="حذف برچسب"
          confirmLabel="بله، حذف کن"
          busyLabel="در حال حذف…"
          busy={busy}
          danger
          onConfirm={handleDelete}
          onCancel={() => setPending(null)}
        >
          <p>برچسب «{pending.name}» حذف شود؟</p>
          <p className="modal__hint">
            {pending.resources_count > 0
              ? `این برچسب روی ${faNumber(pending.resources_count)} منبع حذف‌نشده استفاده شده است. با حذف آن، پیوند برچسب از این منابع برداشته می‌شود.`
              : 'این برچسب به هیچ منبع حذف‌نشده‌ای وصل نیست.'}
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}
