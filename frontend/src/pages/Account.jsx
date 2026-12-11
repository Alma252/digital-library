import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { me } from '../api/auth.js'
import StateMessage from '../components/StateMessage.jsx'
import { parseApiError } from '../utils/errors.js'
import { formatDate } from '../utils/format.js'
import { SUBSCRIPTION_STATUS_LABELS, label } from '../utils/labels.js'
import { roleLabel } from '../utils/roles.js'
import '../components/dashboard.css'

/**
 * صفحه‌ی «حساب و اشتراک» (F2).
 * مشخصات حساب و اشتراک‌های خود کاربر را از /auth/me/ می‌گیرد.
 * فعال‌سازی و تمدید اشتراک فقط کار مدیر است، پس اینجا فقط خواندنی است.
 */
export default function Account() {
  const [status, setStatus] = useState('loading')
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let ignore = false
    me()
      .then((data) => {
        if (ignore) return
        setProfile(data)
        setStatus('success')
      })
      .catch((failure) => {
        if (ignore) return
        setError(parseApiError(failure))
        setStatus('error')
      })
    return () => {
      ignore = true
    }
  }, [attempt])

  const subscriptions = profile?.subscriptions ?? []

  return (
    <section>
      <h1>حساب و اشتراک</h1>

      {status === 'loading' && (
        <p className="page-status" role="status">
          در حال بارگذاری…
        </p>
      )}

      {status === 'error' && (
        <StateMessage
          tone="error"
          title="مشخصات حساب بارگذاری نشد"
          action={
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => {
                setStatus('loading')
                setAttempt((count) => count + 1)
              }}
            >
              تلاش دوباره
            </button>
          }
        >
          {error?.status === 401 ? 'نشست شما معتبر نیست. دوباره وارد شوید.' : 'ارتباط با سرور برقرار نشد. کمی بعد تلاش کنید.'}
        </StateMessage>
      )}

      {status === 'success' && profile && (
        <>
          <div className="account-card">
            <h2>مشخصات حساب</h2>
            <dl className="account-fields">
              <div>
                <dt>نام کاربری</dt>
                <dd>
                  <bdi>{profile.username}</bdi>
                </dd>
              </div>
              <div>
                <dt>ایمیل</dt>
                <dd dir="ltr">{profile.email || 'ثبت نشده'}</dd>
              </div>
              <div>
                <dt>نقش</dt>
                <dd>{roleLabel(profile)}</dd>
              </div>
            </dl>
            <p className="account-actions">
              <Link to="/change-password">تغییر رمز عبور</Link>
            </p>
          </div>

          <div className="account-card">
            <h2>اشتراک‌های من</h2>
            {subscriptions.length === 0 ? (
              <p className="account-empty">در حال حاضر اشتراکی ندارید. فعال‌سازی اشتراک با مدیر سامانه است.</p>
            ) : (
              <ul className="account-list">
                {subscriptions.map((subscription) => (
                  <li key={subscription.id} className="account-item">
                    <div>
                      <p className="account-item__plan">{subscription.plan?.name ?? 'طرح نامشخص'}</p>
                      <p className="account-item__dates">
                        از {formatDate(subscription.start_date)} تا {formatDate(subscription.end_date)}
                      </p>
                    </div>
                    <span className={`account-status account-status--${subscription.status}`}>
                      {label(SUBSCRIPTION_STATUS_LABELS, subscription.status)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  )
}
