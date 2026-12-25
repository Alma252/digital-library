import { useEffect, useState } from 'react'
import {
  addFavorite,
  addListResource,
  clearReading,
  listFavorites,
  listPersonalLists,
  listReading,
  removeFavorite,
  setReading,
} from '../api/account.js'
import { parseApiError } from '../utils/errors.js'

async function seenInPages(load, match) {
  for (let page = 1; page <= 40; page += 1) {
    const data = await load({ page, page_size: 50 })
    if (data.results.some(match)) return true
    if (!data.next) return false
  }
  return false
}

export default function ResourcePersonal({ resourceId }) {
  const [favorite, setFavorite] = useState(false)
  const [reading, setReadingStatus] = useState('')
  const [lists, setLists] = useState([])
  const [listId, setListId] = useState('')
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let ignore = false
    Promise.all([
      seenInPages(listFavorites, (item) => item.id === resourceId),
      seenInPages((params) => listReading({ ...params, status: 'reading' }), (item) => item.id === resourceId),
      seenInPages((params) => listReading({ ...params, status: 'completed' }), (item) => item.id === resourceId),
      listPersonalLists({ page_size: 50 }),
    ])
      .then(([isFavorite, isReading, isCompleted, listPage]) => {
        if (ignore) return
        setFavorite(isFavorite)
        setReadingStatus(isReading ? 'reading' : isCompleted ? 'completed' : '')
        setLists(listPage.results)
        setStatus('ready')
      })
      .catch((failure) => {
        if (ignore) return
        setError(parseApiError(failure).message)
        setStatus('error')
      })
    return () => {
      ignore = true
    }
  }, [resourceId])

  async function run(action) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (failure) {
      setError(parseApiError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  if (status === 'loading') {
    return <p className="detail__notice" role="status">در حال بارگذاری وضعیت شخصی…</p>
  }
  if (status === 'error' && !favorite && !reading && lists.length === 0) {
    return <p className="form-alert" role="alert">{error}</p>
  }

  return (
    <div className="detail__personal">
      <button
        type="button"
        className="btn btn--secondary btn--sm"
        disabled={busy}
        onClick={() => run(async () => {
          if (favorite) {
            await removeFavorite(resourceId)
            setFavorite(false)
            setNotice('از علاقه‌مندی‌ها برداشته شد.')
          } else {
            await addFavorite(resourceId)
            setFavorite(true)
            setNotice('به علاقه‌مندی‌ها اضافه شد.')
          }
        })}
      >
        {favorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}
      </button>

      <label>
        وضعیت مطالعه
        <select
          value={reading}
          disabled={busy}
          onChange={(event) => {
            const next = event.target.value
            run(async () => {
              if (!next) {
                await clearReading(resourceId)
                setReadingStatus('')
                setNotice('وضعیت مطالعه پاک شد.')
              } else {
                await setReading(resourceId, next)
                setReadingStatus(next)
                setNotice(next === 'reading' ? 'در حال مطالعه ثبت شد.' : 'مطالعه‌شده ثبت شد.')
              }
            })
          }}
        >
          <option value="">بدون وضعیت</option>
          <option value="reading">در حال مطالعه</option>
          <option value="completed">مطالعه‌شده</option>
        </select>
      </label>

      {lists.length > 0 && (
        <div className="account-inline">
          <label>
            افزودن به فهرست
            <select value={listId} onChange={(event) => setListId(event.target.value)} disabled={busy}>
              <option value="">انتخاب فهرست</option>
              {lists.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={busy || !listId}
            onClick={() => run(async () => {
              await addListResource(listId, resourceId)
              setNotice('به فهرست اضافه شد.')
            })}
          >
            افزودن
          </button>
        </div>
      )}

      {notice && <p className="detail__notice" role="status">{notice}</p>}
      {error && <p className="form-alert" role="alert">{error}</p>}
    </div>
  )
}
