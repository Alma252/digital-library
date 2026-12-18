import usePageData from '../hooks/usePageData.js'
import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { parseApiError } from '../utils/errors.js'
import { faNumber, formatDateTime } from '../utils/format.js'
import { isAdmin } from '../utils/roles.js'
import Pagination from './Pagination.jsx'
import './discussion.css'

function Message({ item }) {
  return (
    <div className={'opinion' + (item.is_admin ? ' opinion--staff' : '')}>
      <div className="opinion__line">
        <bdi>{item.author}</bdi>
        <span>{item.is_admin ? (item.parent ? 'پاسخ مدیر' : 'مدیر') : 'کاربر'}</span>
        <time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time>
      </div>
      <p dir="auto">{item.body}</p>
    </div>
  )
}

function Composer({ parent, onSend, onCancel }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await onSend({ body: text.trim(), parent: parent?.id ?? null })
      setText('')
    } catch (reason) {
      const parsed = parseApiError(reason)
      setError(parsed.fieldErrors.body || parsed.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="discussion__form" onSubmit={submit}>
      <label>
        {parent ? 'پاسخ رسمی به ' + parent.author : 'نظر شما'}
        <textarea required maxLength={1500} rows={3} value={text} disabled={busy}
          placeholder={parent ? 'پاسخ خود را بنویسید…' : 'دیدگاه خود را با دیگر خوانندگان به اشتراک بگذارید…'}
          onChange={(event) => setText(event.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div>
        <small>{faNumber(text.length)} از ۱۵۰۰</small>
        {parent && <button type="button" className="btn btn--ghost" disabled={busy} onClick={onCancel}>انصراف</button>}
        <button type="submit" className="btn btn--primary" disabled={busy || !text.trim()}>
          {busy ? 'در حال ارسال…' : parent ? 'ارسال پاسخ' : 'ثبت نظر'}
        </button>
      </div>
    </form>
  )
}

export default function Discussion({ id, request }) {
  const { user } = useAuth()
  const location = useLocation()
  const [page, setPage] = useState(1)
  const [reply, setReply] = useState(null)
  const { data, error, reload } = usePageData(request, id, page)

  async function send(payload) {
    await request(id, page, payload)
    setReply(null)
    if (!payload.parent) setPage(1)
    reload()
  }

  return (
    <section className="discussion" aria-label="گفت‌وگو">
      <h2>دیدگاه خوانندگان {data && <small>{faNumber(data.count)}</small>}</h2>
      {user ? <Composer onSend={send} /> : (
        <p><Link to="/login" state={{ from: location }}>برای ثبت نظر وارد شوید</Link></p>
      )}
      {error ? <p>دیدگاه‌ها دریافت نشد. <button className="btn btn--secondary" onClick={reload}>تلاش دوباره</button></p>
        : !data ? <p>در حال دریافت دیدگاه‌ها…</p>
        : !data.count && <p>هنوز نظری ثبت نشده است.</p>}
      {data?.results.map((item) => (
        <div key={item.id} className="discussion__thread">
          <Message item={item} />
          {item.replies.map((answer) => <Message key={answer.id} item={answer} />)}
          {isAdmin(user) && (reply === item.id
            ? <Composer parent={item} onSend={send} onCancel={() => setReply(null)} />
            : <button type="button" className="btn btn--ghost btn--sm" onClick={() => setReply(item.id)}>پاسخ به نظر</button>)}
        </div>
      ))}
      {data && <Pagination page={page} totalPages={data.total_pages} onChange={(next) => {
        setReply(null)
        setPage(next)
      }} />}
    </section>
  )
}
