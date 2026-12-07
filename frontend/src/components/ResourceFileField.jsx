import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { formatFileSize } from '../utils/format.js'
import { FILE_TYPE_LABELS, label } from '../utils/labels.js'
import './forms.css'
import './resource-detail.css'
import { FILE_ACCEPT, MAX_UPLOAD_MB } from '../utils/uploadConfig.js'

// فقط برای نمایش به کاربر؛ سرور مرجع نهایی است (413 با max_size_bytes)


export default function ResourceFileField({ editing, files = [], error, disabled, onChange, onCancel }) {
  const describedBy = error ? 'resource-file-error resource-file-hint' : 'resource-file-hint'
  const inputRef = useRef(null)

  useEffect(() => {
    const input = inputRef.current
    if (!input || !onCancel) return

    input.addEventListener('cancel', onCancel)
    return () => input.removeEventListener('cancel', onCancel)
  }, [onCancel])

  return (
    <div className="field">
      <label className="field__label" htmlFor="resource-file">
        {editing ? 'جایگزینی فایل' : 'فایل منبع'}
      </label>

      {editing && (
        files.length === 0 ? (
          <p className="field__hint">برای این منبع هنوز فایلی ثبت نشده است.</p>
        ) : (
          <ul className="files" aria-label="فایل‌های فعلی">
            {files.map((item) => (
              <li key={item.id} className="files__item">
                <bdi className="files__name" dir="ltr">{item.original_name}</bdi>
                <span className="badge badge--format" dir="ltr">{label(FILE_TYPE_LABELS, item.file_type)}</span>
                <span>{formatFileSize(item.size)}</span>
              </li>
            ))}
          </ul>
        )
      )}

      <input
        id="resource-file"
        ref={inputRef}
        type="file"
                accept={FILE_ACCEPT}
        className="field__input"
        disabled={disabled}
        onChange={onChange}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
      />

      <p id="resource-file-hint" className="field__hint">
        قالب‌های مجاز: PDF و EPUB، حداکثر {MAX_UPLOAD_MB.toLocaleString('fa-IR')} مگابایت.
        هر منبع برای هر قالب یک فایل جاری دارد: بارگذاری PDF جدید، PDF قبلی را غیرجاری می‌کند
        (نسخه‌ی قبلی نگه داشته می‌شود)، ولی بارگذاری EPUB وقتی PDF دارید، فایل دوم اضافه می‌کند.
      </p>

      {error && (
        <div id="resource-file-error" role="alert">
          <p className="field__error">
            {error.message}{' '}
            {error.existingId && <Link to={`/resources/${error.existingId}`}>مشاهده‌ی منبع موجود</Link>}
          </p>
          {error.draftSaved && (
            <p className="field__hint">منبع به‌صورت پیش‌نویس ذخیره شد. فایل دیگری انتخاب کنید و ذخیره بزنید.</p>
          )}
        </div>
      )}
    </div>
  )
}