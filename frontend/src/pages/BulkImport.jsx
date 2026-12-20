import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { bulkImportResources, downloadBulkTemplate } from '../api/resources.js'
import { parseApiError } from '../utils/errors.js'
import { faNumber, formatFileSize } from '../utils/format.js'
import { label } from '../utils/labels.js'
import '../components/forms.css'
import '../components/resource-list.css'
import '../components/panel.css'
import '../components/dashboard.css'
import '../components/bulk-import.css'

// بخش ۴ قرارداد ۲.۱: ثبت گروهی منابع (فقط کتابدار و مدیر)
const MAX_BULK_BYTES = 1024 * 1024
const TEMPLATE_NAME = 'resource-import-template.csv'

const COLUMN_LABELS = {
  title: 'عنوان',
  authors: 'نویسنده',
  categories: 'دسته‌بندی',
  tags: 'برچسب',
  publisher: 'ناشر',
  publication_year: 'سال انتشار',
  calendar: 'تقویم',
  language: 'زبان',
  description: 'توضیحات',
  keywords: 'کلیدواژه‌ها',
  isbn: 'شابک',
  access_policy: 'سیاست دسترسی',
  non_field_errors: 'خطای ردیف',
}

const BULK_STATUS_LABELS = {
  created: 'ساخته شد',
  skipped: 'مشابه؛ رد شد',
  rejected: 'نامعتبر',
}

const first = (value) => (Array.isArray(value) ? value[0] : value)

function validateFile(selected) {
  if (!selected) return 'فایل CSV را انتخاب کنید.'
  if (!/\.csv$/i.test(selected.name)) return 'فقط فایل CSV پذیرفته می‌شود.'
  if (selected.size > MAX_BULK_BYTES) return 'حجم فایل بیشتر از یک مگابایت است.'
  return ''
}

function RowDetails({ row }) {
  const errorEntries = row.errors ? Object.entries(row.errors) : []
  return (
    <>
      {errorEntries.length > 0 && (
        <ul className="bulk-row__errors">
          {errorEntries.map(([key, messages]) => (
            <li key={key}>
              <span className="bulk-row__field">{label(COLUMN_LABELS, key)}:</span>{' '}
              {(Array.isArray(messages) ? messages : [String(messages)]).join(' ')}
            </li>
          ))}
        </ul>
      )}
      {row.warnings?.length > 0 && (
        <ul className="bulk-row__warnings">
          {row.warnings.map((warning, index) => (
            <li key={`${warning?.code ?? 'warning'}-${index}`}>
              {warning?.message}
              {warning?.resource_ids?.length > 0 && (
                <>
                  {' · '}
                  <Link to={`/resources/${warning.resource_ids[0]}`}>منبع مشابه</Link>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {row.resource_id && (
        <p className="bulk-row__link">
          <Link to={`/resources/${row.resource_id}`}>مشاهده‌ی منبع</Link>
        </p>
      )}
    </>
  )
}

function ResultTable({ result }) {
  return (
    <section className="bulk-result" aria-labelledby="bulk-result-title">
      <h2 id="bulk-result-title">نتیجه‌ی ثبت گروهی</h2>
      <p className="bulk-result__summary" role="status">
        {faNumber(result.total)} ردیف بررسی شد: {faNumber(result.created)} ساخته شد،{' '}
        {faNumber(result.skipped)} مشابه رد شد و {faNumber(result.rejected)} نامعتبر بود.
      </p>
      <dl className="bulk-stats">
        <div className="bulk-stat">
          <dt>کل ردیف‌ها</dt>
          <dd>{faNumber(result.total)}</dd>
        </div>
        <div className="bulk-stat bulk-stat--created">
          <dt>ساخته‌شده</dt>
          <dd>{faNumber(result.created)}</dd>
        </div>
        <div className="bulk-stat bulk-stat--skipped">
          <dt>ردشده (مشابه)</dt>
          <dd>{faNumber(result.skipped)}</dd>
        </div>
        <div className="bulk-stat bulk-stat--rejected">
          <dt>نامعتبر</dt>
          <dd>{faNumber(result.rejected)}</dd>
        </div>
      </dl>
      <p className="panel-note">
        منابع ساخته‌شده در وضعیت «پیش‌نویس» هستند. فایل هر منبع را از صفحه‌ی ویرایش آن بارگذاری کنید.
      </p>
      <div className="panel-table-wrap">
        <table className="panel-table bulk-table">
          <caption className="visually-hidden">نتیجه‌ی هر ردیف فایل CSV</caption>
          <thead>
            <tr>
              <th scope="col">ردیف</th>
              <th scope="col">عنوان</th>
              <th scope="col">وضعیت</th>
              <th scope="col">توضیح</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={row.row}>
                <td>{faNumber(row.row)}</td>
                <td className="panel-table__title" dir="auto">
                  {row.title || '—'}
                </td>
                <td>
                  <span
                    className={`badge badge--status bulk-row__status bulk-row__status--${row.status}`}
                  >
                    {label(BULK_STATUS_LABELS, row.status)}
                  </span>
                </td>
                <td>
                  <RowDetails row={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default function BulkImport() {
  const [file, setFile] = useState(null)
  const [allowSimilar, setAllowSimilar] = useState(false)
  const [fileError, setFileError] = useState('')
  const [allowError, setAllowError] = useState('')
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState(null)
  const [templateBusy, setTemplateBusy] = useState(false)
  const [templateError, setTemplateError] = useState('')
  const fileInputRef = useRef(null)

  function handleFileChange(event) {
    const selected = event.target.files?.[0] ?? null
    setFile(selected)
    setFileError('')
    setFormError('')
    setResult(null)
  }

  async function handleTemplate() {
    if (templateBusy) return
    setTemplateBusy(true)
    setTemplateError('')
    try {
      const blob = await downloadBulkTemplate()
      if (typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = TEMPLATE_NAME
        document.body.append(link)
        link.click()
        link.remove()
        URL.revokeObjectURL(url)
      }
    } catch (error) {
      setTemplateError(parseApiError(error).message)
    } finally {
      setTemplateBusy(false)
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return

    setAllowError('')
    setFormError('')
    const clientError = validateFile(file)
    setFileError(clientError)
    if (clientError) return

    setSubmitting(true)
    setResult(null)
    try {
      const payload = await bulkImportResources({ file, allowSimilar })
      setResult(payload)
    } catch (error) {
      const parsed = parseApiError(error)
      const serverFileError = parsed.fieldErrors.file ?? first(parsed.data?.file)
      const serverAllowError =
        parsed.fieldErrors.allow_similar ?? first(parsed.data?.allow_similar)
      if (serverFileError) setFileError(serverFileError)
      else if (serverAllowError) setAllowError(serverAllowError)
      else if (parsed.status === 403) setFormError('شما اجازه‌ی ثبت گروهی ندارید.')
      else if (parsed.status === 413) {
        const max = parsed.data?.max_size_bytes ?? MAX_BULK_BYTES
        setFormError(`حجم فایل بیشتر از سقف مجاز (${formatFileSize(max)}) است.`)
      } else if (parsed.status === 415) setFormError('فقط فایل CSV پذیرفته می‌شود.')
      else {
        setFormError(parsed.formErrors.length ? parsed.formErrors.join(' ') : parsed.message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="bulk-import" aria-busy={submitting}>
      <div className="panel-head">
        <h1>ثبت گروهی منابع</h1>
        <Link className="btn btn--ghost btn--sm" to="/panel/resources">
          بازگشت به مدیریت منابع
        </Link>
      </div>
      <p className="panel-note">
        چند منبع را با یک فایل CSV ثبت کنید. منابع همیشه در وضعیت «پیش‌نویس» ساخته می‌شوند و فایل
        هر منبع را بعداً از صفحه‌ی ویرایش آن بارگذاری می‌کنید. حداکثر حجم فایل ۱ مگابایت و حداکثر
        ۲۰۰ ردیف داده است.
      </p>

      <div className="bulk-grid">
        <section className="panel-card" aria-labelledby="bulk-template-title">
          <h2 id="bulk-template-title">۱. دریافت قالب</h2>
          <p>
            قالب CSV را بگیرید و ردیف‌ها را در آن پر کنید. ستون <code dir="ltr">title</code> الزامی
            است. نام چند نویسنده، دسته یا برچسب را با <code dir="ltr">|</code> جدا کنید. دسته و
            برچسب باید از قبل در سامانه وجود داشته باشند؛ نویسنده‌ی ناموجود ساخته می‌شود.
          </p>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={handleTemplate}
            disabled={templateBusy}
          >
            {templateBusy ? 'در حال آماده‌سازی…' : 'دریافت قالب CSV'}
          </button>
          {templateError && (
            <p className="form-alert bulk-template__error" role="alert">
              {templateError}
            </p>
          )}
        </section>

        <section className="panel-card" aria-labelledby="bulk-upload-title">
          <h2 id="bulk-upload-title">۲. بارگذاری فایل</h2>
          <form onSubmit={handleSubmit} noValidate>
            <div className={`field${fileError ? ' field--error' : ''}`}>
              <label className="field__label" htmlFor="bulk-file">
                فایل CSV
              </label>
              <input
                id="bulk-file"
                ref={fileInputRef}
                className="field__input bulk-file"
                type="file"
                accept=".csv,text/csv"
                aria-invalid={fileError ? 'true' : undefined}
                aria-describedby="bulk-file-hint"
                onChange={handleFileChange}
              />
              <p className="field__hint" id="bulk-file-hint">
                فقط فایل CSV با کدگذاری UTF-8؛ حداکثر ۱ مگابایت و ۲۰۰ ردیف داده.
              </p>
              {fileError && <p className="field__error">{fileError}</p>}
            </div>

            <div className={`field${allowError ? ' field--error' : ''}`}>
              <label className="bulk-checkbox" htmlFor="bulk-allow-similar">
                <input
                  id="bulk-allow-similar"
                  type="checkbox"
                  checked={allowSimilar}
                  aria-invalid={allowError ? 'true' : undefined}
                  onChange={(event) => setAllowSimilar(event.target.checked)}
                />
                <span>ساخت منابع مشابه</span>
              </label>
              <p className="field__hint">
                در حالت پیش‌فرض، ردیفی که عنوان یا شابکش با منبع موجود یا ردیف قبلی مشابه باشد رد
                می‌شود. با این گزینه ساخته می‌شود و هشدار می‌گیرد.
              </p>
              {allowError && <p className="field__error">{allowError}</p>}
            </div>

            {formError && (
              <p className="form-alert" role="alert">
                {formError}
              </p>
            )}

            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'در حال ثبت…' : 'ثبت گروهی'}
            </button>
          </form>
        </section>
      </div>

      {result && <ResultTable result={result} />}
    </section>
  )
}
