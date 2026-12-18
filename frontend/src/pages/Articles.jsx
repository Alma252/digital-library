import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ArticleImageField from '../components/ArticleImageField.jsx'
import { articleImageUrl, articleDiscussion, deleteArticle, getArticle, listArticles, rateArticle, saveArticle } from '../api/articles.js'
import { listCategories } from '../api/resources.js'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import Discussion from '../components/Discussion.jsx'
import Pagination from '../components/Pagination.jsx'
import { useAuth } from '../context/useAuth.js'
import usePageData from '../hooks/usePageData.js'
import { parseApiError } from '../utils/errors.js'
import { faNumber, formatDate } from '../utils/format.js'
import { isAdmin } from '../utils/roles.js'
import './articles.css'

function Pending({ error, reload }) {
  if (!error) return <p role="status">در حال دریافت نوشته‌ها…</p>
  return <div role="alert">{error.message} <button className="btn btn--secondary" onClick={reload}>تلاش دوباره</button></div>
}

function Byline({ item }) {
  return <div className="journal__meta">
    <strong>{item.category_name || 'عمومی'}</strong>
    <bdi>{item.author}</bdi>
    <time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
  </div>
}

function Score({ item }) {
  return <span className="journal__score">
    <span aria-hidden="true">★ </span>
    {item.votes ? faNumber(Number(item.average.toFixed(1))) + ' از ۵ · ' + faNumber(item.votes) + ' رأی' : 'بدون امتیاز'}
  </span>
}

function Illustration({ id }) {
  return <svg className="journal__art" viewBox="0 0 160 140" aria-hidden="true"
    style={{ background: 'var(--cover-' + (id % 6 + 1) + ')' }}>
    <circle cx="123" cy="24" r="52" fill="white" opacity=".12" />
    <circle cx="12" cy="138" r="62" fill="white" opacity=".1" />
    <g fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M42 43v59h75V43M50 36q22 0 30 9 8-9 30-9v57q-20 0-30 7-10-7-30-7zM80 45v55" />
      <path d="M59 53l12 3m-12 8 12 3m-12 8 12 3m18-22 12-3m-12 14 12-3" opacity=".7" />
    </g>
  </svg>
}

function ArticlePhoto({ item, small = false }) {
  const src = articleImageUrl(small ? item.thumbnail_url : item.image_url)
  const [unavailable, setUnavailable] = useState(null)
  if (!src || unavailable === src) return small ? <Illustration id={item.id} /> : null
  return <img className={small ? 'journal__thumbnail' : 'journal__banner'}
    src={src} alt={small ? '' : 'تصویر مقاله «' + item.title + '»'}
    loading={small ? 'lazy' : 'eager'} decoding="async" onError={() => setUnavailable(src)} />
}

export function Articles() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const category = params.get('category') || ''
  const page = Math.max(1, Number(params.get('page')) || 1)
  const topics = usePageData(listCategories)
  const result = usePageData(listArticles, category, page)
  const { data } = result
  const filter = (value) => setParams(value ? { category: String(value) } : {})
  return <section className="journal">
    <header className="journal__head">
      <h1>نوشته</h1>
      {isAdmin(user) && <Link className="btn btn--primary" to="/articles/new">+ نوشتن مقاله</Link>}
    </header>
    <div className="journal__topics" role="group" aria-label="موضوع نوشته‌ها">
      <button aria-pressed={!category} onClick={() => filter('')}>همه</button>
      {topics.data?.map(c => <button key={c.id} aria-pressed={category === String(c.id)}
        onClick={() => filter(c.id)}>{c.name}</button>)}
      {topics.error && <button onClick={topics.reload}>دریافت دوباره موضوعات</button>}
    </div>
    {!data ? <Pending {...result} /> : <>
      {!data.count && <p className="journal__empty">
        {category ? 'هنوز در این موضوع مقاله‌ای منتشر نشده است.' : 'هنوز مقاله‌ای منتشر نشده است.'}
      </p>}
      {data.results.map(item => (
        <article className="journal__row" key={item.id}>
          <div>
            <Byline item={item} />
            <h2><Link to={'/articles/' + item.id}>{item.title}</Link></h2>
            <p>{item.excerpt}{item.excerpt.length === 180 && '…'}</p>
            <Score item={item} />
          </div>
          <ArticlePhoto item={item} small />
        </article>
      ))}
      <Pagination page={page} totalPages={data.total_pages} onChange={(next) => {
        setParams({ ...(category && { category }), page: String(next) })
        window.scrollTo({ top: 0 })
      }} />
    </>}
  </section>
}

function Stars({ article }) {
  const { user } = useAuth()
  const from = useLocation()
  const [item, setItem] = useState(article)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function vote(score) {
    setBusy(true)
    setError('')
    try {
      setItem(await rateArticle(article.id, score))
    } catch (reason) {
      setError(parseApiError(reason).message)
    } finally {
      setBusy(false)
    }
  }
  return <section className="journal__rate" aria-label="امتیاز مقاله">
    <div aria-live="polite">
      <Score item={item} />
      {item.my_score && <span> · امتیاز شما {faNumber(item.my_score)}</span>}
      {error && <p role="alert">{error}</p>}
    </div>
    {user ? <div className="journal__stars" role="group" aria-label="امتیاز شما">
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} aria-label={faNumber(n) + ' ستاره'} aria-pressed={item.my_score === n}
          className={n <= item.my_score ? 'lit' : ''} disabled={busy} onClick={() => vote(n)}>★</button>
      ))}
    </div> : <Link to="/login" state={{ from }}>برای امتیازدهی وارد شوید</Link>}
  </section>
}

function Reading({ id, user }) {
  const navigate = useNavigate()
  const result = usePageData(getArticle, id)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const item = result.data
  async function remove() {
    setBusy(true)
    try {
      await deleteArticle(id)
      navigate('/articles', { replace: true })
    } catch (reason) {
      setError(parseApiError(reason).message)
      setBusy(false)
      setConfirm(false)
    }
  }
  if (!item) return <Pending {...result} />
  return <article className="journal journal--read">
    <div className="journal__head">
      <Link to="/articles">همه نوشته‌ها</Link>
      {isAdmin(user) && <div>
        <Link className="btn btn--secondary" to={'/articles/' + id + '/edit'}>ویرایش مقاله</Link>
        <button className="btn btn--ghost" onClick={() => setConfirm(true)}>حذف مقاله</button>
      </div>}
    </div>
    {confirm && <ConfirmDialog title="حذف مقاله" danger busy={busy} confirmLabel="حذف دائمی"
      onCancel={() => setConfirm(false)} onConfirm={remove}>
      با حذف «{item.title}» تمام نظرها و امتیازهای آن هم حذف می‌شوند. ادامه می‌دهید؟
    </ConfirmDialog>}
    {error && <p role="alert">{error}</p>}
    <Byline item={item} />
    <h1>{item.title}</h1>
    <ArticlePhoto item={item} />
    <div className="journal__body">{item.body}</div>
    <Stars article={item} />
    <Discussion request={articleDiscussion} id={id} />
  </article>
}

export function ArticlePage() {
  const { id } = useParams()
  const { user, initializing } = useAuth()
  return initializing ? null : <Reading key={id + ':' + user?.id} id={id} user={user} />
}

function Editor({ item }) {
  const topics = usePageData(listCategories)
  const [picture, setPicture] = useState({})
  const [title, setTitle] = useState(item?.title || '')
  const [body, setBody] = useState(item?.body || '')
  const [category, setCategory] = useState(item?.category || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  async function submit(event) {
    event.preventDefault()
    if (busy || picture.error || !title.trim() || !body.trim()) return
    setBusy(true)
    try {
      const payload = { title: title.trim(), body: body.trim(), category: Number(category) || null }
      if (picture.file) payload.image = picture.file
      if (picture.remove) payload.remove_image = true
      const saved = await saveArticle(item?.id, payload)
      navigate('/articles/' + saved.id, { replace: true })
    } catch (reason) {
      const { message, fieldErrors } = parseApiError(reason)
      setError(Object.values(fieldErrors)[0] || message)
      setBusy(false)
    }
  }
  return <form className="journal journal__editor" onSubmit={submit}>
    <h1>{item ? 'ویرایش مقاله' : 'نوشتن مقاله'}</h1>
    <label>عنوان مقاله
      <input className="field__input" value={title} required maxLength={180} onChange={e => setTitle(e.target.value)} />
    </label>
    <label>موضوع
      <select className="field__input" disabled={!topics.data} value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">عمومی</option>
        {topics.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </label>
    {topics.error && <button type="button" className="btn btn--secondary" onClick={topics.reload}>دریافت دوباره موضوعات</button>}
    <ArticleImageField current={articleImageUrl(item?.image_url)} picture={picture} disabled={busy}
      onChange={next => { setPicture(next); setError('') }} />
    <label>متن مقاله
      <textarea className="field__input" rows={14} required value={body} maxLength={50000}
        onChange={e => setBody(e.target.value)} />
    </label>
    {error && <p role="alert">{error}</p>}
    <div>
      <button className="btn btn--primary" type="submit" disabled={busy || Boolean(picture.error) || !title.trim() || !body.trim()}>
        {busy ? 'در حال ذخیره…' : item ? 'ذخیره تغییرات' : 'انتشار مقاله'}
      </button>
      <Link className="btn btn--ghost" to={item ? '/articles/' + item.id : '/articles'}>انصراف</Link>
    </div>
  </form>
}

function EditExisting({ id }) {
  const result = usePageData(getArticle, id)
  return result.data ? <Editor item={result.data} /> : <Pending {...result} />
}

export function ArticleEditor() {
  const { id } = useParams()
  return id ? <EditExisting key={id} id={id} /> : <Editor />
}
