import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import ePub from 'epubjs'
import StateMessage from '../components/StateMessage.jsx'
import { useAuth } from '../context/useAuth.js'
import useResource from '../hooks/useResource.js'
import { previewResourceFile, readResourceFile } from '../api/files.js'
import { faNumber } from '../utils/format.js'
import { fileErrorMessage, parseFileError } from '../utils/errors.js'
import { FILE_TYPE_LABELS, label } from '../utils/labels.js'
import '../components/forms.css'
import '../components/resource-detail.css'

function EpubReader({ url, ariaLabel }) {
  const containerRef = useRef(null)
  const renditionRef = useRef(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!url || !containerRef.current) return undefined
    let cancelled = false
    let rendition
    let book
    const fail = () => {
      if (!cancelled) setError('نمایش فایل EPUB ممکن نشد.')
    }
    try {
      // آدرس blob پسوند ندارد؛ بدون openAs، epubjs آن را پوشه فرض می‌کند.
      book = ePub(url, { openAs: 'epub' })
      rendition = book.renderTo(containerRef.current, {
        width: '100%',
        height: '100%',
        flow: 'paginated',
      })
      renditionRef.current = rendition
      Promise.resolve(rendition.display())
        .then(() => {
          if (!cancelled) setReady(true)
        })
        .catch(fail)
    } catch {
      Promise.resolve().then(fail)
    }

    return () => {
      cancelled = true
      renditionRef.current = null
      try {
        rendition?.destroy?.()
      } catch {
        // نادیده گرفتن خطای پاک‌سازی
      }
      try {
        book?.destroy?.()
      } catch {
        // نادیده گرفتن خطای پاک‌سازی
      }
    }
  }, [url])

  function turn(direction) {
    const rendition = renditionRef.current
    if (!rendition) return
    if (direction === 'prev') rendition.prev?.()
    else rendition.next?.()
  }

  if (error) {
    return (
      <p className="form-alert reader__error" role="alert">
        {error}
      </p>
    )
  }

  return (
    <section className="reader__epub" aria-label={ariaLabel}>
      <div className="reader__controls">
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => turn('next')}>
          صفحه بعد
        </button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => turn('prev')}>
          صفحه قبل
        </button>
        {!ready && <span role="status">در حال آماده‌سازی کتاب…</span>}
      </div>
      <div className="reader__epub-view" ref={containerRef} />
    </section>
  )
}

// صفحه‌ی مطالعه؛ با preview همان نمایشگر، فقط بخش پیش‌نمایشی را از سرور می‌گیرد.
export default function ResourceRead({ preview = false }) {
  const { id } = useParams()
  const { isAuthenticated } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const {
    status: resourceStatus,
    data: resource,
    error: resourceError,
    reload: reloadResource,
  } = useResource(id)

  const fileParam = searchParams.has('file') ? searchParams.get('file') : undefined
  const [attempt, setAttempt] = useState(0)
  const [fileState, setFileState] = useState({ key: null, status: 'loading', blob: null, url: '', error: null })
  const currentKey = `${preview}|${id}|${fileParam ?? ''}|${attempt}`

  useEffect(() => {
    if (resourceStatus !== 'success') return undefined
    let ignore = false
    let createdUrl = ''
    const request = preview
      ? previewResourceFile(id, fileParam)
      : readResourceFile(id, fileParam).then((blob) => ({ blob }))
    request
      .then(({ blob, pages, totalPages }) => {
        if (ignore) return
        createdUrl = URL.createObjectURL(blob)
        setFileState({ key: currentKey, status: 'success', blob, url: createdUrl, pages, totalPages, error: null })
      })
      .catch(async (error) => {
        const parsed = await parseFileError(error)
        if (!ignore) setFileState({ key: currentKey, status: 'error', blob: null, url: '', error: parsed })
      })
    return () => {
      ignore = true
      if (createdUrl) URL.revokeObjectURL(createdUrl)
    }
  }, [resourceStatus, id, fileParam, currentKey, preview])

  const fileSettled = fileState.key === currentKey
  const fileStatus = fileSettled ? fileState.status : 'loading'
  const fileError = fileSettled ? fileState.error : null
  const blob = fileSettled ? fileState.blob : null
  const objectUrl = fileSettled ? fileState.url : ''
  const previewPages = fileSettled ? fileState.pages : null
  const previewTotalPages = fileSettled ? fileState.totalPages : null

  const backToDetail = (
    <Link to={`/resources/${id}`} className="detail__back">
      بازگشت به جزئیات منبع
    </Link>
  )

  if (resourceStatus === 'loading') {
    return (
      <article aria-busy="true">
        {backToDetail}
        <p role="status" className="visually-hidden">
          در حال بارگذاری…
        </p>
      </article>
    )
  }

  if (resourceStatus === 'error') {
    if (resourceError.status === 403 || resourceError.status === 404) {
      return (
        <article>
          {backToDetail}
          <StateMessage
            title="منبع پیدا نشد"
            action={isAuthenticated ? backToDetail : <Link to="/login">برای ادامه وارد شوید</Link>}
          >
            این منبع وجود ندارد یا برای شما قابل نمایش نیست.
          </StateMessage>
        </article>
      )
    }
    const offline = resourceError.code === 'network_error'
    return (
      <article>
        {backToDetail}
        <StateMessage
          tone="error"
          title={offline ? 'ارتباط با سرور برقرار نشد' : 'مشکلی در سرور پیش آمد'}
          action={
            <button type="button" className="btn btn--secondary btn--sm" onClick={reloadResource}>
              تلاش دوباره
            </button>
          }
        >
          {offline ? 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' : 'مشکل از شما نیست. کمی بعد دوباره تلاش کنید.'}
        </StateMessage>
      </article>
    )
  }

  const files = [...(resource.files || [])].sort((a, b) => a.id - b.id)
  const selectedFile = fileParam !== undefined
    ? files.find((file) => String(file.id) === String(fileParam))
    : files[0]
  const fileType = selectedFile?.file_type
    || resource.file_type
    || (blob?.type?.includes('epub') ? 'epub' : 'pdf')
  // تلاش دوباره فقط وقتی معنی دارد که خطا موقت باشد: شبکه، ۵xx یا ۴۲۹.
  const canRetry = Boolean(fileError) && (
    fileError.code === 'network_error' ||
    fileError.status === 0 ||
    fileError.status === 429 ||
    fileError.status >= 500
  )

  return (
    <article className="reader">
      {backToDetail}
      <header className="reader__header">
        <h1 dir="auto">{resource.title}</h1>
        {selectedFile && (
          <p className="reader__file">
            <bdi dir="ltr">{selectedFile.original_name}</bdi>
            <span className="badge badge--format" dir="ltr">
              {label(FILE_TYPE_LABELS, selectedFile.file_type)}
            </span>
          </p>
        )}
        {files.length > 1 && (
          <label className="actions__file">
            <span>فایل</span>
            <select
              value={fileParam ?? String(files[0]?.id ?? '')}
              onChange={(event) => setSearchParams({ file: event.target.value }, { replace: true })}
            >
              {files.map((file) => (
                <option key={file.id} value={file.id}>
                  {file.original_name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {fileStatus === 'loading' && (
        <p role="status" className="reader__status">
          در حال بارگذاری فایل…
        </p>
      )}

      {fileStatus === 'error' && fileError && (
        <StateMessage
          tone="error"
          // preview_unavailable هم ۴۰۴ است ولی ربطی به مجوز یا نبودن منبع ندارد
          title={fileError.code === 'preview_unavailable' ? fileError.message : fileErrorMessage(fileError)}
          action={
            canRetry ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setAttempt((count) => count + 1)}
              >
                تلاش دوباره
              </button>
            ) : undefined
          }
        >
          {fileError.code === 'network_error'
            ? 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.'
            : null}
        </StateMessage>
      )}

      {preview && fileStatus === 'success' && (
        <p className="reader__hint">
          پیش‌نمایش: این فقط بخشی از فایل است.
          {previewPages && previewTotalPages
            ? ` (${faNumber(previewPages)} صفحه از ${faNumber(previewTotalPages)} صفحه)`
            : null}
        </p>
      )}

      {fileStatus === 'success' && blob && (
        fileType === 'epub' ? (
          objectUrl ? (
            <EpubReader url={objectUrl} ariaLabel={preview ? 'پیش‌نمایش کتاب' : 'مطالعه کتاب'} />
          ) : (
            <p role="status">در حال آماده‌سازی کتاب…</p>
          )
        ) : (
          <section className="reader__pdf" aria-label={preview ? 'پیش‌نمایش فایل' : 'مطالعه فایل'}>
            {objectUrl ? (
              <>
                <iframe
                  className="reader__frame"
                  title={`${preview ? 'پیش‌نمایش' : 'مطالعه'} ${selectedFile?.original_name || resource.title}`}
                  src={objectUrl}
                />
                <p className="reader__hint">
                  اگر فایل نمایش داده نشد،{' '}
                  <a href={objectUrl} target="_blank" rel="noreferrer">
                    آن را در تب جدید باز کنید
                  </a>
                  .
                </p>
              </>
            ) : (
              <p role="status">در حال آماده‌سازی فایل…</p>
            )}
          </section>
        )
      )}
    </article>
  )
}
