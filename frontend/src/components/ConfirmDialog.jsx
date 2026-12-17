import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * پنجره‌ی تأیید مشترک: فوکوس اول روی دکمه‌ی اصلی می‌رود، Tab داخل پنجره می‌ماند و Esc
 * پنجره را بدون ارسال درخواست می‌بندد. با پورتال روی کل صفحه می‌نشیند.
 */
export default function ConfirmDialog({
  title,
  children,
  confirmLabel = 'تأیید',
  busyLabel = 'در حال انجام…',
  busy = false,
  danger = false,
  onConfirm,
  onCancel,
}) {
  const boxRef = useRef(null)
  const confirmRef = useRef(null)
  const cancelRef = useRef(null)
  const titleId = useId()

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

  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="modal__box" ref={boxRef}>
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="modal__actions">
          <button
            type="button"
            className={`btn ${danger ? 'panel-confirm__danger' : 'btn--primary'}`}
            ref={confirmRef}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            ref={cancelRef}
            disabled={busy}
            onClick={onCancel}
          >
            انصراف
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
