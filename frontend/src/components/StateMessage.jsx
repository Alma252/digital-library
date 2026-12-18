import './resource-list.css'

function StateIcon({ tone }) {
  if (tone === 'error' || tone === 'forbidden') {
    return (
      <svg className="state__icon" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true" focusable="false">
        <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" strokeWidth="2.5" />
        <path d="M24 15v11M24 32v1" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
    )
  }
  return (
    <svg className="state__icon" viewBox="0 0 48 48" width="48" height="48" aria-hidden="true" focusable="false">
      <circle cx="21" cy="21" r="12" fill="none" stroke="currentColor" strokeWidth="2.5" />
      <path d="m30 30 8 8M16 21h10" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}

/**
 * پیام وضعیت برای حالت‌های جدا از هم: خطای سرور، بدون نتیجه، بدون مجوز.
 * tone: 'error' | 'empty' | 'forbidden'  (فقط برای ظاهر؛ متن همیشه وضعیت را می‌گوید)
 */
export default function StateMessage({ tone = 'empty', title, children, action }) {
  return (
    <section className={`state state--${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <StateIcon tone={tone} />
      <h2 className="state__title">{title}</h2>
      {children && <p className="state__text">{children}</p>}
      {action && <div className="state__action">{action}</div>}
    </section>
  )
}
