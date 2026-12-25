import Discussion from '../components/Discussion.jsx'
import { bookDiscussion } from '../api/discussion.js'
import { Fragment, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import ResourceCover from '../components/ResourceCover.jsx'
import ResourceActions from '../components/ResourceActions.jsx'
import ResourcePersonal from '../components/ResourcePersonal.jsx'
import '../pages/account.css'
import { archiveResource, deleteResource, publishResource } from '../api/resources.js'
import { downloadResourceFile, saveBlob } from '../api/files.js'
import StateMessage from '../components/StateMessage.jsx'
import { useAuth } from '../context/useAuth.js'
import useResource from '../hooks/useResource.js'
import { faNumber, formatDate, formatFileSize } from '../utils/format.js'
import { fileErrorMessage, parseApiError, parseFileError } from '../utils/errors.js'
import { ACCESS_LABELS, CALENDAR_LABELS, FILE_TYPE_LABELS, LANGUAGE_LABELS, STATUS_LABELS, label } from '../utils/labels.js'
import '../components/forms.css'
import '../components/resource-detail.css'
import '../components/resource-list.css'

function Skeleton() {
  return (
    <div>
      <p role="status" className="visually-hidden">
        در حال بارگذاری جزئیات…
      </p>
      <div aria-hidden="true" className="detail__skeleton">
        <span className="skeleton skeleton--title" />
        <span className="skeleton skeleton--line" />
        <span className="skeleton skeleton--tags" />
        <span className="skeleton skeleton--line" />
      </div>
    </div>
  )
}

function ErrorState({ error, onRetry, isAuthenticated, backLink }) {
  // 403 و 404 عمداً یک پیام دارند تا وجود منبع محرمانه فاش نشود (ACL-12)
  if (error.status === 403 || error.status === 404) {
    return (
      <StateMessage
        title="منبع پیدا نشد"
        action={isAuthenticated ? backLink : <Link to="/login">برای ادامه وارد شوید</Link>}
      >
        این منبع وجود ندارد یا برای شما قابل نمایش نیست.
      </StateMessage>
    )
  }

  const offline = error.code === 'network_error'
  return (
    <StateMessage
      tone="error"
      title={offline ? 'ارتباط با سرور برقرار نشد' : 'مشکلی در سرور پیش آمد'}
      action={
        <button type="button" className="btn btn--secondary btn--sm" onClick={onRetry}>
          تلاش دوباره
        </button>
      }
    >
      {offline ? 'اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' : 'مشکل از شما نیست. کمی بعد دوباره تلاش کنید.'}
    </StateMessage>
  )
}

export default function ResourceDetail() {
  const { id } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { isAuthenticated, user } = useAuth()
  const { status, data: resource, error, reload } = useResource(id)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionLoading, setActionLoading] = useState(null)
  const [selectedFileId, setSelectedFileId] = useState(null)
  const [pendingAction, setPendingAction] = useState(null)
  const [lifecycleLoading, setLifecycleLoading] = useState(false)
  const [lifecycleError, setLifecycleError] = useState('')
  const [saveWarnings, setSaveWarnings] = useState(
    Array.isArray(location.state?.warnings) ? location.state.warnings : [],
  )

  function dismissWarnings() {
    setSaveWarnings([])
    if (!location.state?.warnings) return
    const nextState = { ...location.state }
    delete nextState.warnings
    navigate(location.pathname, {
      replace: true,
      state: Object.keys(nextState).length ? nextState : undefined,
    })
  }

  // «بازگشت» به همان فهرست با همان جست‌وجو، صفحه و فیلترها
  const backLink = (
    <Link to={{ pathname: '/', search: location.state?.listSearch || '' }} className="detail__back">
      بازگشت به فهرست منابع
    </Link>
  )

  async function confirmLifecycleAction() {
    if (!pendingAction || lifecycleLoading) return

    setLifecycleLoading(true)
    setLifecycleError('')

    try {
      if (pendingAction === 'publish') {
        await publishResource(id)
      } else if (pendingAction === 'archive') {
        await archiveResource(id)
      } else if (pendingAction === 'delete') {
        await deleteResource(id)
        navigate({ pathname: '/', search: location.state?.listSearch || '' })
        return
      }

      dismissWarnings()
      setPendingAction(null)
      reload()
    } catch (error) {
      const parsed = parseApiError(error)
      if (parsed.status === 403 && user?.role === 'librarian') {
        setLifecycleError('این منبع در محدوده‌ی مدیریت شما نیست.')
      } else {
        const details = [
          ...parsed.formErrors,
          ...Object.values(parsed.fieldErrors),
        ].filter(Boolean)

        setLifecycleError(details.length ? details.join(' ') : parsed.message)
      }
    } finally {
      setLifecycleLoading(false)
    }
  }

  let content
  if (status === 'loading') {
    content = <Skeleton />
  } else if (status === 'error') {
    content = <ErrorState error={error} onRetry={reload} isAuthenticated={isAuthenticated} backLink={backLink} />
  } else {
    const {
      title, authors, publisher, publication_year: year, calendar, language, categories, tags,
      keywords, description, isbn, status: resourceStatus, access_status: access,
      permissions, files, created_at: createdAt, can_manage: canManageField, cover_image: coverImage,
    } = resource

    const meta = [
      ['ناشر', publisher],
      ['سال انتشار', year ? `${faNumber(year)} (${label(CALENDAR_LABELS, calendar)})` : 'نامشخص'],
      ['زبان', label(LANGUAGE_LABELS, language)],
      ['دسته‌بندی', categories.map((category) => category.name).join('، ')],
      ['برچسب‌ها', (tags || []).map((tag) => tag.name).join('، ')],
      ['شابک (ISBN)', isbn],
      ['کلیدواژه‌ها', keywords],
      ['تاریخ ثبت', formatDate(createdAt)],
    ].filter(([, value]) => value)

    const isStaff = user?.role === 'admin' || user?.role === 'librarian'
    // can_manage از سرور می‌آید؛ اگر نبود (نسخه‌ی قدیمی‌تر سرور)، رفتار قبلی برای کارکنان حفظ می‌شود.
    const canManage = canManageField ?? isStaff
    const canPublish = canManage && ['draft', 'archived'].includes(resourceStatus)
    const canArchive = canManage && resourceStatus === 'published'
    const canDelete = user?.role === 'admin'

    const actionLabels = {
      publish: { question: 'آیا از انتشار این منبع مطمئن هستید؟', confirm: 'تأیید انتشار' },
      archive: { question: 'آیا از بایگانی این منبع مطمئن هستید؟', confirm: 'تأیید بایگانی' },
      delete: { question: 'آیا از حذف این منبع مطمئن هستید؟ این عملیات منبع را از فهرست خارج می‌کند.', confirm: 'تأیید حذف' },
    }

    const sortedFiles = [...files].sort((a, b) => a.id - b.id)
    const selectedFile = sortedFiles.find((file) => String(file.id) === String(selectedFileId)) ?? sortedFiles[0]
    const effectiveFileId = selectedFile?.id ?? null

    async function runAction(key) {
      if (actionLoading) return
      setNotice('')
      setActionError('')
      if (key === 'read' || key === 'preview') {
        const query = effectiveFileId != null ? `?file=${encodeURIComponent(effectiveFileId)}` : ''
        navigate(`/resources/${id}/${key}${query}`)
        return
      }
      if (key === 'download') {
        setActionLoading('download')
        try {
          const blob = await downloadResourceFile(id, effectiveFileId ?? undefined)
          saveBlob(blob, selectedFile?.original_name || `${title}.pdf`)
          setNotice('دانلود آغاز شد.')
        } catch (error) {
          setActionError(fileErrorMessage(await parseFileError(error)))
        } finally {
          setActionLoading(null)
        }
      }
    }

    content = (
      <>
        <header className="detail__header">
          {coverImage && <ResourceCover id={id} title={title} image={coverImage} className="detail__cover" />}
          <div className="detail__identity">
            <h1 dir="auto">{title}</h1>
            {canManage && (
              <Link className="detail__back" to={`/resources/${id}/edit`}>ویرایش منبع</Link>
            )}
            <p className="detail__authors">
              {authors.length > 0
                ? authors.map((author, index) => (
                    <Fragment key={author.id}>
                      {index > 0 && '، '}
                      <bdi>{author.name}</bdi>
                    </Fragment>
                  ))
                : 'نویسنده نامشخص'}
            </p>
            <ul className="resource-card__badges">
              <li className={`badge badge--access-${access}`}>{label(ACCESS_LABELS, access)}</li>
              {resourceStatus !== 'published' && <li className="badge badge--status">{label(STATUS_LABELS, resourceStatus)}</li>}
            </ul>
          </div>
        </header>

        <ResourceActions
          permissions={permissions}
          accessStatus={access}
          isAuthenticated={isAuthenticated}
          files={sortedFiles}
          selectedFileId={effectiveFileId}
          onSelectFile={setSelectedFileId}
          onAction={runAction}
          busyAction={actionLoading}
        />
        {isAuthenticated && <ResourcePersonal resourceId={id} />}
        {notice && (
          <p className="detail__notice" role="status">
            {notice}
          </p>
        )}
        {isStaff && !canManage && (
          <p className="detail__notice" role="status">
            این منبع در محدوده‌ی مدیریت شما نیست.
          </p>
        )}
        {actionError && (
          <p className="form-alert detail__action-error" role="alert">
            {actionError}
          </p>
        )}

        {(canPublish || canArchive || canDelete) && (
          <section className="lifecycle" aria-label="مدیریت چرخه عمر منبع">
            <h2 className="detail__heading">مدیریت منبع</h2>
            <div className="lifecycle__actions">
              {canPublish && (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    setLifecycleError('')
                    setPendingAction('publish')
                  }}
                  disabled={lifecycleLoading}
                >
                  انتشار منبع
                </button>
              )}
              {canArchive && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => {
                    setLifecycleError('')
                    setPendingAction('archive')
                  }}
                  disabled={lifecycleLoading}
                >
                  بایگانی منبع
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  className="btn btn--secondary lifecycle__delete"
                  onClick={() => {
                    setLifecycleError('')
                    setPendingAction('delete')
                  }}
                  disabled={lifecycleLoading}
                >
                  حذف منبع
                </button>
              )}
            </div>

            {pendingAction && (
              <div className="lifecycle__confirmation" aria-labelledby="lifecycle-confirm-title">
                <p id="lifecycle-confirm-title">{actionLabels[pendingAction].question}</p>
                <div className="lifecycle__actions">
                  <button
                    type="button"
                    className={`btn btn--primary${pendingAction === 'delete' ? ' lifecycle__confirm--danger' : ''}`}
                    onClick={confirmLifecycleAction}
                    disabled={lifecycleLoading}
                  >
                    {lifecycleLoading ? 'در حال انجام…' : actionLabels[pendingAction].confirm}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => {
                      setPendingAction(null)
                      setLifecycleError('')
                    }}
                    disabled={lifecycleLoading}
                  >
                    انصراف
                  </button>
                </div>
              </div>
            )}

            {lifecycleError && (
              <p className="form-alert lifecycle__error" role="alert">
                {lifecycleError}
              </p>
            )}
          </section>
        )}

        <dl className="detail__meta">
          {meta.map(([term, value]) => (
            <Fragment key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
        </dl>

        {description && (
          <section>
            <h2 className="detail__heading">توضیحات</h2>
            <p className="detail__description">{description}</p>
          </section>
        )}

        <section>
          <h2 className="detail__heading">فایل‌ها</h2>
          {files.length === 0 ? (
            <p className="detail__empty">برای این منبع فایلی ثبت نشده است.</p>
          ) : (
            <ul className="files">
              {files.map((file) => (
                <li key={file.id} className="files__item">
                  <bdi className="files__name" dir="ltr">
                    {file.original_name}
                  </bdi>
                  <span className="badge badge--format" dir="ltr">
                    {label(FILE_TYPE_LABELS, file.file_type)}
                  </span>
                  <span>{formatFileSize(file.size)}</span>
                  {file.processing_status !== 'ready' && <span className="badge badge--status">{file.processing_status}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </>
    )
  }

  return (
    <article aria-busy={status === 'loading'}>
      {status !== 'error' && backLink}
      {saveWarnings.length > 0 && status !== 'error' && (
        <div className="form-warning" role="status">
          <div className="form-warning__header">
            <p className="form-warning__title">هشدار منبع مشابه</p>
            <button type="button" className="form-warning__dismiss" onClick={dismissWarnings}>
              بستن
            </button>
          </div>
          <ul className="form-warning__list">
            {saveWarnings.map((warning) => (
              <li key={warning.code}>{warning.message}</li>
            ))}
          </ul>
        </div>
      )}
      {content}
      {resource?.status === "published" && <Discussion key={id + ":" + user?.id} id={id} request={bookDiscussion} />}
    </article>
  )
}
