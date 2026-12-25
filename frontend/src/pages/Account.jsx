import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  createPersonalList,
  deletePersonalList,
  deleteSavedSearch,
  getDashboard,
  getReadStats,
  listFavorites,
  listMyActivity,
  listPersonalListResources,
  listPersonalLists,
  listReading,
  listSavedSearches,
  runSavedSearch,
} from '../api/account.js'
import { deleteAvatar, getAvatar, me, updateMe, uploadAvatar } from '../api/auth.js'
import bannerImage from '../assets/account-banner.jpg'
import Icon from '../components/Icon.jsx'
import ResourceCover from '../components/ResourceCover.jsx'
import SmoothAreaChart from '../components/SmoothAreaChart.jsx'
import StatCard from '../components/StatCard.jsx'
import StateMessage from '../components/StateMessage.jsx'
import useScrollRow from '../components/useScrollRow.js'
import { useAuth } from '../context/useAuth.js'
import { parseApiError } from '../utils/errors.js'
import { faNumber, formatDate } from '../utils/format.js'
import { SUBSCRIPTION_STATUS_LABELS, label } from '../utils/labels.js'
import { roleLabel } from '../utils/roles.js'
import '../components/dashboard.css'
import '../components/dashboard-home.css'
import '../components/resource-list.css'
import './account.css'

const KIND_LABELS = { page_view: 'مشاهده صفحه', read: 'مطالعه', download: 'دانلود' }

const NAV = [
  ['dashboard', 'داشبورد', 'dashboard'],
  ['favorites', 'علاقه‌مندی‌ها', 'bookmark'],
  ['reading', 'وضعیت مطالعه کتاب', 'book'],
  ['lists', 'فهرست‌های شخصی', 'list'],
  ['stats', 'آمار مطالعه', 'chart'],
  ['searches', 'جست‌وجوهای ذخیره‌شده', 'search'],
  ['settings', 'تنظیمات حساب', 'settings'],
]

const LIST_LOOKS = [
  ['code', 'violet'],
  ['book', 'blue'],
  ['star', 'amber'],
]

function displayName(profile) {
  return profile.display_name?.trim() || profile.username
}

function authorText(item) {
  const names = (item.authors || []).map((author) => author.name).filter(Boolean)
  return names.length > 0 ? names.join('، ') : 'نویسنده نامشخص'
}

function relativeTime(iso) {
  const minutes = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (minutes < 60) return `${faNumber(minutes)} دقیقه پیش`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${faNumber(hours)} ساعت پیش`
  const days = Math.round(hours / 24)
  if (days < 7) return `${faNumber(days)} روز پیش`
  return formatDate(iso)
}

function dayLabel(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('fa-IR', { timeZone: 'UTC', weekday: 'short' })
}

function EmptyState({ icon, action, children }) {
  return (
    <div className="dash-empty">
      <span className="dash-empty__icon">
        <Icon name={icon} size={22} />
      </span>
      {children}
      {action}
    </div>
  )
}

function BookLink({ item, marked }) {
  return (
    <Link className="dash-book" to={`/resources/${item.id}`}>
      <ResourceCover id={item.id} title={item.title} />
      {marked && (
        <span className="dash-book__badge" aria-hidden="true">
          <Icon name="heart" filled size={14} />
        </span>
      )}
      <h3 className="dash-book__title" dir="auto">{item.title}</h3>
      <p className="dash-book__author" dir="auto">{authorText(item)}</p>
    </Link>
  )
}

function BookCarousel({ items, marked }) {
  const { rowRef, canPrev, canNext, scrollRow } = useScrollRow(items.length)

  return (
    <div className="dash-carousel">
      <button
        type="button"
        className="dash-carousel__arrow dash-carousel__arrow--prev"
        aria-label="قبلی"
        disabled={!canPrev}
        onClick={() => scrollRow('prev')}
      >
        <Icon name="chevronRight" size={18} />
      </button>
      <ul className="dash-carousel__row" ref={rowRef}>
        {items.map((item) => (
          <li key={item.id}>
            <BookLink item={item} marked={marked} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="dash-carousel__arrow dash-carousel__arrow--next"
        aria-label="بعدی"
        disabled={!canNext}
        onClick={() => scrollRow('next')}
      >
        <Icon name="chevronLeft" size={18} />
      </button>
    </div>
  )
}

function PanelState({ state, empty, icon = 'book', action, children }) {
  if (state.status === 'loading') return <p className="account-note" role="status">در حال بارگذاری…</p>
  if (state.status === 'error') return <p className="form-alert" role="alert">{state.error}</p>
  if (state.empty) return <EmptyState icon={icon} action={action}>{empty}</EmptyState>
  return children
}

/**
 * صفحه‌ی حساب شخصی. عددها و عنوان‌ها فقط از پاسخ سرور می‌آیند.
 * اشتراک، تغییر رمز و خروج مثل قبل در همین بخش می‌مانند.
 */
export default function Account() {
  const { logout } = useAuth()
  const [status, setStatus] = useState('loading')
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [avatarUrl, setAvatarUrl] = useState('')
  const [dashboard, setDashboard] = useState({ status: 'loading' })
  const [favorites, setFavorites] = useState({ status: 'loading', items: [] })
  const [reading, setReading] = useState({ status: 'loading', items: [] })
  const [completed, setCompleted] = useState({ status: 'loading', items: [] })
  const [lists, setLists] = useState({ status: 'loading', items: [] })
  const [stats, setStats] = useState({ status: 'loading', days: [] })
  const [activity, setActivity] = useState({ status: 'loading', items: [] })
  const [searches, setSearches] = useState({ status: 'loading', items: [] })
  const [view, setView] = useState('dashboard')
  const [shelfTab, setShelfTab] = useState('reading')
  const [listBooks, setListBooks] = useState({ status: 'loading', items: [] })
  const [listName, setListName] = useState('')
  const [listError, setListError] = useState('')
  const [editing, setEditing] = useState(false)
  const [displayNameValue, setDisplayNameValue] = useState('')
  const [profileError, setProfileError] = useState('')
  const [profileBusy, setProfileBusy] = useState(false)
  const [runResult, setRunResult] = useState(null)

  useEffect(() => {
    let ignore = false
    let objectUrl = ''
    setStatus('loading')
    me()
      .then(async (data) => {
        if (ignore) return
        setProfile(data)
        setDisplayNameValue(data.display_name || '')
        setStatus('success')
        if (!data.has_avatar) return
        try {
          const blob = await getAvatar()
          if (ignore) return
          objectUrl = URL.createObjectURL(blob)
          setAvatarUrl(objectUrl)
        } catch {
          if (!ignore) setAvatarUrl('')
        }
      })
      .catch((failure) => {
        if (ignore) return
        setError(parseApiError(failure))
        setStatus('error')
      })
    return () => {
      ignore = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [attempt])

  useEffect(() => {
    if (status !== 'success') return undefined
    let ignore = false
    const load = (setter, request, map) => {
      setter({ status: 'loading' })
      request()
        .then((data) => {
          if (!ignore) setter({ status: 'success', ...map(data) })
        })
        .catch((failure) => {
          if (!ignore) setter({ status: 'error', error: parseApiError(failure).message })
        })
    }
    load(setDashboard, getDashboard, (data) => data)
    load(setFavorites, () => listFavorites({ page_size: 12 }), (data) => ({ items: data.results, empty: data.count === 0 }))
    load(setReading, () => listReading({ status: 'reading', page_size: 12 }), (data) => ({ items: data.results, empty: data.count === 0 }))
    load(setCompleted, () => listReading({ status: 'completed', page_size: 12 }), (data) => ({ items: data.results, empty: data.count === 0 }))
    load(setLists, () => listPersonalLists({ page_size: 50 }), (data) => ({ items: data.results, empty: data.count === 0 }))
    load(setStats, getReadStats, (data) => ({ days: data.days, empty: false }))
    load(setActivity, () => listMyActivity({ page_size: 6 }), (data) => ({ items: data.results, empty: data.count === 0 }))
    load(setSearches, () => listSavedSearches({ page_size: 20 }), (data) => ({ items: data.results, empty: data.count === 0 }))
    return () => {
      ignore = true
    }
  }, [status, attempt])

  useEffect(() => {
    if (!shelfTab.startsWith('list:')) return undefined
    const listId = shelfTab.slice(5)
    let ignore = false
    setListBooks({ status: 'loading', items: [] })
    listPersonalListResources(listId, { page_size: 12 })
      .then((data) => {
        if (!ignore) setListBooks({ status: 'success', items: data.results, empty: data.count === 0 })
      })
      .catch((failure) => {
        if (!ignore) setListBooks({ status: 'error', items: [], error: parseApiError(failure).message })
      })
    return () => {
      ignore = true
    }
  }, [shelfTab])

  async function refreshLists() {
    const data = await listPersonalLists({ page_size: 50 })
    setLists({ status: 'success', items: data.results, empty: data.count === 0 })
    const summary = await getDashboard()
    setDashboard({ status: 'success', ...summary })
  }

  const subscriptions = profile?.subscriptions ?? []
  const shelfItems = shelfTab === 'reading'
    ? reading.items || []
    : shelfTab === 'completed'
      ? completed.items || []
      : listBooks.items || []
  const shelfState = shelfTab === 'reading' ? reading : shelfTab === 'completed' ? completed : listBooks
  const chartData = (stats.days || []).map((day) => ({ label: dayLabel(day.date), value: day.reads }))

  return (
    <section className="dash-shell account-page">
      {view !== 'dashboard' && <h1 className="visually-hidden">حساب شخصی</h1>}

      {status === 'loading' && <p className="page-status" role="status">در حال بارگذاری…</p>}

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
        <div className="dash-wrap">
          {view === 'dashboard' && (
            <section
              className="dash-banner"
              style={{ '--banner-image': `url(${bannerImage})` }}
              aria-labelledby="dash-banner-title"
            >
              <div className="dash-banner__inner">
                <div className="dash-banner__avatar" aria-hidden="true">
                  {avatarUrl ? <img src={avatarUrl} alt="" /> : <span>{Array.from(displayName(profile))[0]}</span>}
                </div>
                <div className="dash-banner__text">
                  <h1 id="dash-banner-title" className="dash-banner__title">
                    <span aria-hidden="true">👋</span> سلام، <bdi>{displayName(profile)}</bdi>
                  </h1>
                  <p className="dash-banner__subtitle">به کتابخانه دیجیتال خوش آمدید!</p>
                  <button type="button" className="dash-banner__edit" onClick={() => setEditing((value) => !value)}>
                    ویرایش پروفایل
                    <Icon name="pencil" size={16} />
                  </button>
                </div>
              </div>
            </section>
          )}

          <div className="dash account-shell">
            <nav className="account-side dash-menu" aria-label="بخش‌های حساب">
              <div className="dash-menu__section">
                <ul>
                  {NAV.map(([id, title, icon]) => (
                    <li key={id}>
                      <button type="button" className={view === id ? 'is-active' : ''} onClick={() => setView(id)}>
                        <Icon name={icon} size={20} />
                        {title}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="dash-menu__section">
                <button type="button" className="account-side__logout dash-menu__logout" onClick={logout}>
                  <Icon name="logout" size={20} />
                  خروج از حساب
                </button>
              </div>
            </nav>

            <div className="dash__content account-main">
              {view === 'dashboard' && (
                <div className="dash-home">
                  {editing && <ProfileEditor
                    displayNameValue={displayNameValue}
                    setDisplayNameValue={setDisplayNameValue}
                    profile={profile}
                    profileBusy={profileBusy}
                    profileError={profileError}
                    setProfileBusy={setProfileBusy}
                    setProfileError={setProfileError}
                    setProfile={setProfile}
                    setEditing={setEditing}
                    setAvatarUrl={setAvatarUrl}
                  />}

                  {dashboard.status === 'success' && (
                    <ul className="dash-stats" aria-label="خلاصه‌ی مطالعه">
                      <StatCard icon="book" tone="violet" label="در حال مطالعه" value={dashboard.reading_count} />
                      <StatCard icon="check" tone="green" label="کتاب‌های مطالعه‌شده" value={dashboard.completed_count} />
                      <StatCard icon="heart" tone="blue" label="علاقه‌مندی‌ها" value={dashboard.favorites_count} />
                      <StatCard icon="list" tone="pink" label="فهرست شخصی" value={dashboard.lists_count} />
                    </ul>
                  )}
                  {dashboard.status === 'error' && <p className="form-alert" role="alert">{dashboard.error}</p>}

                  <div className="dash-row dash-row--top">
                    <section className="dash-panel tone-pink" aria-labelledby="dash-saved-title">
                      <header className="dash-panel__head">
                        <h2 id="dash-saved-title" className="dash-panel__title">
                          <span className="dash-panel__title-icon"><Icon name="heart" size={18} /></span>
                          علاقه‌مندی‌ها
                        </h2>
                        <button type="button" className="dash-panel__more" onClick={() => setView('favorites')}>
                          مشاهده همه
                          <Icon name="chevronLeft" size={16} />
                        </button>
                      </header>
                      <PanelState
                        state={favorites}
                        empty="هنوز کتابی به علاقه‌مندی‌ها اضافه نکرده‌اید."
                        icon="heart"
                        action={<Link to="/" className="dash-empty__action">مرور کتاب‌ها</Link>}
                      >
                        <ul className="dash-books">
                          {(favorites.items || []).slice(0, 3).map((item) => (
                            <li key={item.id}>
                              <BookLink item={item} marked />
                            </li>
                          ))}
                          {(favorites.items || []).length > 0 && (favorites.items || []).length < 3 && (
                            <li>
                              <Link to="/" className="dash-book dash-book--placeholder">
                                <span className="dash-book__plus">
                                  <Icon name="plus" size={22} />
                                </span>
                                <span className="dash-book__title">کتاب بیشتری ذخیره کنید</span>
                              </Link>
                            </li>
                          )}
                        </ul>
                      </PanelState>
                    </section>

                    <section className="dash-panel" aria-labelledby="dash-collections-title">
                      <header className="dash-panel__head">
                        <h2 id="dash-collections-title" className="dash-panel__title">
                          <span className="dash-panel__title-icon"><Icon name="book" size={18} /></span>
                          مجموعه‌های من
                        </h2>
                        <button type="button" className="dash-panel__more" onClick={() => setView('lists')}>
                          مشاهده همه
                          <Icon name="chevronLeft" size={16} />
                        </button>
                      </header>
                      <div className="dash-tabs" role="tablist" aria-label="مجموعه‌ها">
                        <button type="button" className="dash-tab" role="tab" aria-selected={shelfTab === 'reading'} onClick={() => setShelfTab('reading')}>
                          <Icon name="book" size={16} />
                          در حال مطالعه
                        </button>
                        <button type="button" className="dash-tab" role="tab" aria-selected={shelfTab === 'completed'} onClick={() => setShelfTab('completed')}>
                          <Icon name="check" size={16} />
                          مطالعه‌شده
                        </button>
                        {(lists.items || []).map((item) => (
                          <button key={item.id} type="button" className="dash-tab" role="tab" aria-selected={shelfTab === `list:${item.id}`} onClick={() => setShelfTab(`list:${item.id}`)}>
                            <Icon name="list" size={16} />
                            {item.name}
                          </button>
                        ))}
                      </div>
                      <PanelState
                        state={shelfState}
                        empty="در این مجموعه هنوز منبعی وجود ندارد."
                        icon="book"
                        action={<Link to="/" className="dash-empty__action">مرور کتاب‌ها</Link>}
                      >
                        <BookCarousel items={shelfItems} />
                      </PanelState>
                    </section>
                  </div>

                  <div className="dash-row dash-row--bottom">
                    <section className="dash-panel" aria-labelledby="dash-activity-title">
                      <header className="dash-panel__head">
                        <h2 id="dash-activity-title" className="dash-panel__title">
                          <span className="dash-panel__title-icon"><Icon name="clock" size={18} /></span>
                          آخرین فعالیت‌ها
                        </h2>
                      </header>
                      <PanelState state={activity} empty="فعالیتی ثبت نشده است." icon="clock">
                        <ul className="dash-timeline">
                          {(activity.items || []).map((item) => (
                            <li key={item.id}>
                              <strong>
                                <Link to={`/resources/${item.resource.id}`} dir="auto">{item.resource.title}</Link>
                              </strong>
                              <span>{label(KIND_LABELS, item.kind)} · {relativeTime(item.created_at)}</span>
                            </li>
                          ))}
                        </ul>
                      </PanelState>
                    </section>

                    <section className="dash-panel" aria-labelledby="dash-stats-title">
                      <header className="dash-panel__head">
                        <h2 id="dash-stats-title" className="dash-panel__title">
                          <span className="dash-panel__title-icon"><Icon name="bars" size={18} /></span>
                          آمار مطالعه
                        </h2>
                        <button type="button" className="dash-panel__more" onClick={() => setView('stats')}>
                          مشاهده همه
                          <Icon name="chevronLeft" size={16} />
                        </button>
                      </header>
                      <p className="account-note">تعداد مطالعه موفق در ۷ روز اخیر</p>
                      <PanelState state={stats} empty="">
                        <SmoothAreaChart
                          data={chartData}
                          unit="مطالعه"
                          ariaLabel="نمودار تعداد مطالعه در هفت روز"
                        />
                      </PanelState>
                    </section>

                    <section className="dash-panel" aria-labelledby="dash-lists-title">
                      <header className="dash-panel__head">
                        <h2 id="dash-lists-title" className="dash-panel__title">
                          <span className="dash-panel__title-icon"><Icon name="list" size={18} /></span>
                          فهرست‌های شخصی
                        </h2>
                        <button type="button" className="dash-panel__more" onClick={() => setView('lists')}>
                          مشاهده همه
                          <Icon name="chevronLeft" size={16} />
                        </button>
                      </header>
                      <PanelState state={lists} empty="هنوز فهرستی نساخته‌اید." icon="list">
                        <div>
                          {(lists.items || []).slice(0, 4).map((item, index) => {
                            const [icon, tone] = LIST_LOOKS[index % LIST_LOOKS.length]
                            return (
                              <button
                                key={item.id}
                                type="button"
                                className={`dash-listrow tone-${tone}`}
                                onClick={() => { setView('lists'); setShelfTab(`list:${item.id}`) }}
                              >
                                <span className="dash-listrow__icon"><Icon name={icon} size={20} /></span>
                                <span>
                                  <span className="dash-listrow__name" dir="auto">{item.name}</span>
                                  <span className="dash-listrow__count">{faNumber(item.resources_count)} کتاب</span>
                                </span>
                                <span className="dash-listrow__chev"><Icon name="chevronLeft" size={16} /></span>
                              </button>
                            )
                          })}
                        </div>
                      </PanelState>
                    </section>
                  </div>
                </div>
              )}

              {view === 'favorites' && (
                <section className="dash-panel">
                  <h2>علاقه‌مندی‌ها</h2>
                  <PanelState state={favorites} empty="هنوز کتابی به علاقه‌مندی‌ها اضافه نکرده‌اید." icon="heart">
                    <BookCarousel items={favorites.items || []} marked />
                  </PanelState>
                </section>
              )}

              {view === 'reading' && (
                <section className="dash-panel">
                  <h2>وضعیت مطالعه کتاب</h2>
                  <h3>در حال مطالعه</h3>
                  <PanelState state={reading} empty="موردی در حال مطالعه نیست.">
                    <BookCarousel items={reading.items || []} />
                  </PanelState>
                  <h3>مطالعه‌شده</h3>
                  <PanelState state={completed} empty="منبع مطالعه‌شده‌ای نیست." icon="check">
                    <BookCarousel items={completed.items || []} />
                  </PanelState>
                </section>
              )}

              {view === 'lists' && (
                <section className="dash-panel">
                  <h2>فهرست‌های شخصی</h2>
                  <PanelState state={lists} empty="هنوز فهرستی نساخته‌اید." icon="list">
                    <ul className="account-plist">
                      {(lists.items || []).map((item, index) => {
                        const [icon, tone] = LIST_LOOKS[index % LIST_LOOKS.length]
                        return (
                          <li key={item.id}>
                            <button type="button" className={`dash-listrow tone-${tone}`} onClick={() => setShelfTab(`list:${item.id}`)}>
                              <span className="dash-listrow__icon"><Icon name={icon} size={20} /></span>
                              <span>
                                <span className="dash-listrow__name" dir="auto">{item.name}</span>
                                <span className="dash-listrow__count">{faNumber(item.resources_count)} کتاب</span>
                              </span>
                              <span className="dash-listrow__chev"><Icon name="chevronLeft" size={16} /></span>
                            </button>
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={async () => {
                                if (!window.confirm(`فهرست «${item.name}» حذف شود؟`)) return
                                await deletePersonalList(item.id)
                                await refreshLists()
                              }}
                            >
                              حذف فهرست
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </PanelState>
                  {shelfTab.startsWith('list:') && (
                    <PanelState state={listBooks} empty="این فهرست منبع دیدنی ندارد.">
                      <BookCarousel items={listBooks.items || []} />
                    </PanelState>
                  )}
                  <form
                    className="account-inline"
                    onSubmit={async (event) => {
                      event.preventDefault()
                      setListError('')
                      try {
                        await createPersonalList(listName)
                        setListName('')
                        await refreshLists()
                      } catch (failure) {
                        const parsed = parseApiError(failure)
                        setListError(parsed.fieldErrors.name || parsed.formErrors[0] || parsed.message)
                      }
                    }}
                  >
                    <label>
                      نام فهرست تازه
                      <input value={listName} onChange={(event) => setListName(event.target.value)} />
                    </label>
                    <button type="submit" className="btn btn--primary btn--sm">ساخت فهرست</button>
                  </form>
                  {listError && <p className="form-alert" role="alert">{listError}</p>}
                </section>
              )}

              {view === 'stats' && (
                <section className="dash-panel">
                  <h2>آمار مطالعه</h2>
                  <p className="account-note">فقط تعداد مطالعه‌های موفق شمرده می‌شود. مدت مطالعه ذخیره نمی‌شود.</p>
                  <SmoothAreaChart data={chartData} unit="مطالعه" ariaLabel="نمودار تعداد مطالعه در هفت روز" />
                  {dashboard.status === 'success' && (
                    <p>مطالعه این هفته: {faNumber(dashboard.reads_this_week)}</p>
                  )}
                </section>
              )}

              {view === 'searches' && (
                <section className="dash-panel">
                  <h2>جست‌وجوهای ذخیره‌شده</h2>
                  <PanelState state={searches} empty="جست‌وجوی ذخیره‌شده‌ای ندارید." icon="search">
                    <ul className="account-searches">
                      {(searches.items || []).map((item) => (
                        <li key={item.id}>
                          <span dir="auto">{item.name}</span>
                          <span className="account-inline">
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={async () => {
                                try {
                                  const data = await runSavedSearch(item.id, { page_size: 10 })
                                  setRunResult({ name: item.name, count: data.count, results: data.results, error: '' })
                                } catch (failure) {
                                  setRunResult({ name: item.name, count: 0, results: [], error: parseApiError(failure).message })
                                }
                              }}
                            >
                              اجرای دوباره
                            </button>
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={async () => {
                                if (!window.confirm(`جست‌وجوی «${item.name}» حذف شود؟`)) return
                                await deleteSavedSearch(item.id)
                                const data = await listSavedSearches({ page_size: 20 })
                                setSearches({ status: 'success', items: data.results, empty: data.count === 0 })
                              }}
                            >
                              حذف
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </PanelState>
                  {runResult && (
                    <div>
                      <h3>نتیجه «{runResult.name}»</h3>
                      {runResult.error ? <p role="alert">{runResult.error}</p> : (
                        <>
                          <p>{faNumber(runResult.count)} منبع با دسترسی فعلی</p>
                          {runResult.results.length === 0
                            ? <EmptyState icon="search">با دسترسی فعلی نتیجه‌ای نیست.</EmptyState>
                            : <BookCarousel items={runResult.results} />}
                        </>
                      )}
                    </div>
                  )}
                </section>
              )}

              {view === 'settings' && (
                <>
                  <section className="dash-panel">
                    <h2>مشخصات حساب</h2>
                    <dl className="account-fields">
                      <div>
                        <dt>نام کاربری</dt>
                        <dd><bdi>{profile.username}</bdi></dd>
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
                  </section>
                  <section className="dash-panel">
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
                  </section>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function ProfileEditor({
  displayNameValue, setDisplayNameValue, profile, profileBusy, profileError,
  setProfileBusy, setProfileError, setProfile, setEditing, setAvatarUrl,
}) {
  return (
    <form
      className="dash-panel account-form"
      onSubmit={async (event) => {
        event.preventDefault()
        setProfileBusy(true)
        setProfileError('')
        try {
          const updated = await updateMe({ display_name: displayNameValue })
          setProfile(updated)
          setEditing(false)
        } catch (failure) {
          const parsed = parseApiError(failure)
          setProfileError(parsed.fieldErrors.display_name || parsed.message)
        } finally {
          setProfileBusy(false)
        }
      }}
    >
      <label>
        نام نمایشی
        <input value={displayNameValue} maxLength={50} onChange={(event) => setDisplayNameValue(event.target.value)} />
      </label>
      <label>
        عکس پروفایل
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={async (event) => {
            const file = event.target.files?.[0]
            if (!file) return
            setProfileBusy(true)
            setProfileError('')
            try {
              await uploadAvatar(file)
              const updated = await me()
              setProfile(updated)
              const blob = await getAvatar()
              setAvatarUrl((current) => {
                if (current) URL.revokeObjectURL(current)
                return URL.createObjectURL(blob)
              })
            } catch (failure) {
              setProfileError(parseApiError(failure).message)
            } finally {
              setProfileBusy(false)
            }
          }}
        />
      </label>
      {profile.has_avatar && (
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={profileBusy}
          onClick={async () => {
            setProfileBusy(true)
            try {
              await deleteAvatar()
              setProfile((current) => ({ ...current, has_avatar: false }))
              setAvatarUrl((current) => {
                if (current) URL.revokeObjectURL(current)
                return ''
              })
            } catch (failure) {
              setProfileError(parseApiError(failure).message)
            } finally {
              setProfileBusy(false)
            }
          }}
        >
          حذف عکس
        </button>
      )}
      {profileError && <p className="form-alert" role="alert">{profileError}</p>}
      <button type="submit" className="btn btn--primary" disabled={profileBusy}>ذخیره نام</button>
    </form>
  )
}
