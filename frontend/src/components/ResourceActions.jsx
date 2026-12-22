import { Link } from 'react-router-dom'
import './forms.css'
import './resource-detail.css'

const ACTIONS = [
  { key: 'preview', label: 'پیش‌نمایش' },
  { key: 'read', label: 'مطالعه آنلاین' },
  { key: 'download', label: 'دانلود' },
]

/**
 * سه عملیات مستقل (پیش‌نمایش، مطالعه، دانلود). فقط بر اساس permissions سرور فعال می‌شوند.
 * کنترل نهایی همیشه با سرور است؛ این فقط تجربه کاربری است (RBAC-11).
 */
export default function ResourceActions({
  permissions,
  accessStatus,
  isAuthenticated,
  files = [],
  selectedFileId,
  onSelectFile,
  onAction,
  busyAction = null,
}) {
  // پیش‌نمایش مجوز مطالعه یا دانلود نیست
  const hasFullOperation = permissions.read || permissions.download

  return (
    <section className="actions" aria-label="عملیات">
      {files.length > 1 && (
        <label className="actions__file">
          <span>فایل</span>
          <select
            value={selectedFileId ?? ''}
            onChange={(event) => onSelectFile?.(event.target.value)}
          >
            {files.map((file) => (
              <option key={file.id} value={file.id}>
                {file.original_name}
              </option>
            ))}
          </select>
        </label>
      )}
      <ul className="actions__list">
        {ACTIONS.map(({ key, label }) => (
          <li key={key}>
            <button
              type="button"
              className={key === 'read' ? 'btn btn--primary' : 'btn btn--secondary'}
              disabled={!permissions[key] || Boolean(busyAction)}
              onClick={() => onAction(key)}
            >
              {key === 'download' && busyAction === 'download' ? 'در حال دانلود…' : label}
            </button>
            {!permissions[key] && <span className="actions__reason">مجاز نیست</span>}
          </li>
        ))}
      </ul>

      {!hasFullOperation && isAuthenticated && (
        <p className="actions__hint">حساب شما مجوز مطالعه یا دانلود این منبع را ندارد.</p>
      )}
      {accessStatus !== 'full' && !isAuthenticated && (
        <p className="actions__hint">
          با ورود به حساب ممکن است دسترسی بیشتری داشته باشید. <Link to="/login">وارد شوید</Link>
        </p>
      )}
    </section>
  )
}
