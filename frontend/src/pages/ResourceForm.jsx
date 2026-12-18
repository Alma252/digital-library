import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { createResource, getResource, listAuthors, listCategories, listSimilarResources, listTags, updateResource, uploadResourceCover, uploadResourceFile } from '../api/resources.js'
import ResourceCover from '../components/ResourceCover.jsx'
import ResourceFileField from '../components/ResourceFileField.jsx'
import { useAuth } from '../context/useAuth.js'
import { buildCategoryTree, expandCategoryIds, flattenCategoryTree } from '../utils/categoryTree.js'
import { parseApiError } from '../utils/errors.js'
import { ALLOWED_EXTENSIONS } from '../utils/uploadConfig.js'
import { describeUploadError } from '../utils/uploadErrors.js'
import { STATUS_LABELS, label } from '../utils/labels.js'
import '../components/forms.css'
import '../components/resource-form.css'
import '../components/resource-list.css'

const EMPTY_SIMILAR = { title_matches: [], isbn_matches: [] }

const EMPTY = {
  title: '', publisher: '', author_ids: [], category_ids: [], tag_ids: [], language: 'fa',
  publication_year: '', calendar: '', description: '', keywords: '', isbn: '',
  access_policy: 'public',
}

const LANGUAGES = [{ value: 'fa', label: 'فارسی' }, { value: 'en', label: 'انگلیسی' }]
const POLICIES = [
  { value: 'public', label: 'عمومی' },
  { value: 'registered', label: 'کاربران ثبت‌نام‌شده' },
  { value: 'subscription', label: 'اشتراک' },
  { value: 'restricted', label: 'اختصاصی' },
  { value: 'confidential', label: 'محرمانه' },
]

const FIELD_LABELS = {
  title: 'عنوان', publisher: 'ناشر', author_ids: 'نویسندگان',
  category_ids: 'دسته‌بندی‌ها', tag_ids: 'برچسب‌ها', language: 'زبان', publication_year: 'سال انتشار',
  calendar: 'تقویم', description: 'توضیحات', keywords: 'کلیدواژه‌ها',
  isbn: 'شابک', access_policy: 'سیاست دسترسی',
}

function resourceValues(resource) {
  return {
    title: resource.title || '', publisher: resource.publisher || '',
    author_ids: (resource.authors || []).map((item) => item.id),
    category_ids: (resource.categories || []).map((item) => item.id),
    tag_ids: (resource.tags || []).map((item) => item.id),
    language: resource.language || 'fa', publication_year: resource.publication_year ?? '',
    calendar: resource.calendar || '', description: resource.description || '',
    keywords: resource.keywords || '', isbn: resource.isbn || '',
    access_policy: resource.access_policy || 'public',
  }
}

function sameValue(left, right) {
  if (Array.isArray(left)) {
    return left.length === right.length && left.every((item) => right.includes(item))
  }
  return String(left) === String(right)
}

function CoverPreview({ file }) {
  const previewRef = useRef(null)
  useEffect(() => {
    const node = previewRef.current
    const url = URL.createObjectURL(file)
    node.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <img ref={previewRef} className="resource-card__cover" alt="پیش‌نمایش تصویر جلد" />
}

export default function ResourceForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const navUploadError = location.state?.uploadError ?? null
  const { user } = useAuth()
  const editing = Boolean(id)
  const allowed = user?.role === 'admin' || user?.role === 'librarian'
  const [values, setValues] = useState(EMPTY)
  const [original, setOriginal] = useState(EMPTY)
  const [needsReload, setNeedsReload] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [conflictingFields, setConflictingFields] = useState([])
  const [updatedAt, setUpdatedAt] = useState(null)
  const [authors, setAuthors] = useState([])
  const [categories, setCategories] = useState([])
  const [tagOptions, setTagOptions] = useState([])
  const [knownTags, setKnownTags] = useState({})
  const [tagSearch, setTagSearch] = useState('')
  const [tagSearchFailed, setTagSearchFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [file, setFile] = useState(null)
  const [fileError, setFileError] = useState(navUploadError)
  const [fileInvalid, setFileInvalid] = useState(false)
  const [cover, setCover] = useState(null)
  const [coverImage, setCoverImage] = useState(null)
  const [coverError, setCoverError] = useState('')
  const [draftId, setDraftId] = useState(null)
  const [currentFiles, setCurrentFiles] = useState([])
  const [similar, setSimilar] = useState(EMPTY_SIMILAR)
  const [similarFailed, setSimilarFailed] = useState(false)
  const [savedWarnings, setSavedWarnings] = useState(
    Array.isArray(location.state?.warnings) ? location.state.warnings : [],
  )
  const [notManageable, setNotManageable] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([listAuthors(), listCategories(), editing ? getResource(id) : Promise.resolve(null)])
      .then(([authorRows, categoryRows, resource]) => {
        if (!active) return
        setAuthors(authorRows)
        setCategories(categoryRows)
        setKnownTags(Object.fromEntries((resource?.tags || []).map((item) => [item.id, item])))
        setCurrentFiles(resource?.files || [])
        setUpdatedAt(resource?.updated_at ?? null)
        setFile(null)
        setCover(null)
        setCoverImage(resource?.cover_image ?? null)
        setCoverError('')
        setDraftId(null)
        setFileInvalid(false)
        setFileError(navUploadError)
        const initial = resource ? resourceValues(resource) : EMPTY
        setOriginal(initial)
        setValues(initial)
        setNotManageable(Boolean(resource && resource.can_manage === false))
        setNeedsReload(false)
        setConflictingFields([])
      })
      .catch((error) => {
        if (active) setFormError(parseApiError(error).message || 'دریافت اطلاعات فرم ناموفق بود.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [editing, id, navUploadError])

  // جست‌وجوی برچسب برای فرم (بخش ۱ قرارداد ۲.۱): GET /tags/?search=
  useEffect(() => {
    if (!allowed) return undefined
    let active = true
    const timer = setTimeout(() => {
      const query = tagSearch.trim()
      listTags(query ? { search: query } : undefined)
        .then((rows) => {
          if (!active) return
          const list = Array.isArray(rows) ? rows : []
          setTagOptions(list)
          setTagSearchFailed(false)
          if (list.length) {
            setKnownTags((current) => ({ ...current, ...Object.fromEntries(list.map((tag) => [tag.id, tag])) }))
          }
        })
        .catch(() => {
          if (active) setTagSearchFailed(true)
        })
    }, 200)
    return () => { active = false; clearTimeout(timer) }
  }, [allowed, tagSearch])

  useEffect(() => {
    if (!allowed) return undefined
    const title = values.title.trim()
    const isbn = values.isbn.trim()
    if (!title && !isbn) return undefined
    let active = true
    const timer = setTimeout(() => {
      const params = { title, isbn }
      if (editing) params.exclude = id
      listSimilarResources(params)
        .then((data) => {
          if (!active) return
          setSimilar(data || EMPTY_SIMILAR)
          setSimilarFailed(false)
        })
        .catch(() => {
          if (!active) return
          setSimilar(EMPTY_SIMILAR)
          setSimilarFailed(true)
        })
    }, 350)
    return () => { active = false; clearTimeout(timer) }
  }, [allowed, editing, id, values.title, values.isbn])

  const warningItems = useMemo(() => {
    const items = []
    const titleMatches = similar?.title_matches || []
    const isbnMatches = similar?.isbn_matches || []
    if (titleMatches.length) {
      items.push({ code: 'similar_title', message: 'منبعی با عنوان مشابه وجود دارد.', matches: titleMatches })
    }
    if (isbnMatches.length) {
      items.push({ code: 'similar_isbn', message: 'منبعی با شابک مشابه وجود دارد.', matches: isbnMatches })
    }
    for (const warning of savedWarnings) {
      if (!items.some((item) => item.code === warning.code)) {
        items.push({ code: warning.code, message: warning.message, matches: [] })
      }
    }
    return items
  }, [similar, savedWarnings])

  const selectedAuthors = useMemo(() => new Set(values.author_ids), [values.author_ids])
  const selectedCategories = useMemo(() => new Set(values.category_ids), [values.category_ids])
  const originalCategoryIds = useMemo(() => new Set(original.category_ids), [original.category_ids])
  const categoryOptions = useMemo(
    () => flattenCategoryTree(buildCategoryTree(categories)),
    [categories],
  )
  // محدوده‌ی کتابدار محدودشده: دسته‌های انتخابی + نوادگان. null یعنی بدون محدودیت.
  const scopeCategoryIds = useMemo(() => {
    if (user?.scope_restricted !== true) return null
    const direct = (user.scope_categories || []).map((category) => category.id)
    return expandCategoryIds(direct, categories)
  }, [user, categories])
  const categoryDisabled = (categoryId) =>
    scopeCategoryIds !== null &&
    !scopeCategoryIds.has(categoryId) &&
    !originalCategoryIds.has(categoryId)
  const selectedTags = useMemo(() => new Set(values.tag_ids), [values.tag_ids])
  const visibleTags = useMemo(() => {
    const merged = new Map()
    for (const id of values.tag_ids) {
      merged.set(id, knownTags[id] || { id, name: `#${id}` })
    }
    for (const tag of tagOptions) {
      if (!merged.has(tag.id)) merged.set(tag.id, tag)
    }
    return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name, 'fa') || a.id - b.id)
  }, [values.tag_ids, knownTags, tagOptions])

  function update(name, value) {
    setValues((current) => ({ ...current, [name]: value }))
    setErrors((current) => ({ ...current, [name]: undefined }))
    if (name === 'title' || name === 'isbn') {
      setSavedWarnings([])
      const nextTitle = name === 'title' ? value.trim() : values.title.trim()
      const nextIsbn = name === 'isbn' ? value.trim() : values.isbn.trim()
      if (!nextTitle && !nextIsbn) {
        setSimilar(EMPTY_SIMILAR)
        setSimilarFailed(false)
      }
    }
  }

  function toggle(name, currentSet, value) {
    const next = new Set(currentSet)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    update(name, [...next])
  }

  function handleFile(event) {
    const picked = event.target.files?.[0] || null
    setFileError(null)
    setFileInvalid(false)

    if (picked && !ALLOWED_EXTENSIONS.some((ext) => picked.name.toLowerCase().endsWith(ext))) {
      event.target.value = ''
      setFile(null)
      setFileInvalid(true)
      setFileError({ message: 'فقط فایل‌های PDF و EPUB پذیرفته می‌شوند.', existingId: null })
      return
    }
    setFile(picked)
  }

  function handleFileCancel() {
    if (!fileInvalid) return
    setFile(null)
    setFileInvalid(false)
    setFileError(null)
  }

  async function reloadResource() {
    setReloading(true)
    try {
      const latest = await getResource(id || draftId)
      const serverValues = resourceValues(latest)
      const merged = { ...serverValues }
      const conflicts = []
      for (const field of Object.keys(EMPTY)) {
        if (sameValue(values[field], original[field])) continue
        merged[field] = values[field]
        if (!sameValue(serverValues[field], original[field]) && !sameValue(serverValues[field], values[field])) {
          conflicts.push(field)
        }
      }
      setValues(merged)
      setOriginal(serverValues)
      setNotManageable(Boolean(latest && latest.can_manage === false))
      setUpdatedAt(latest.updated_at)
      setCurrentFiles(latest.files || [])
      setCoverImage(latest.cover_image ?? null)
      setConflictingFields(conflicts)
      setNeedsReload(false)
      setErrors({})
      setFormError('')
    } catch (error) {
      setFormError(parseApiError(error).message || 'بارگذاری دوبارهٔ منبع ناموفق بود.')
    } finally {
      setReloading(false)
    }
  }

  function useServerValues() {
    setValues((current) => ({
      ...current,
      ...Object.fromEntries(conflictingFields.map((field) => [field, original[field]])),
    }))
    setConflictingFields([])
  }

  function selectCover(event) {
    const selected = event.target.files?.[0]
    event.target.value = ''
    if (!selected) return
    if (!selected.size || !/\.(?:jpe?g|png|webp)$/i.test(selected.name)) {
      setCoverError('یک تصویر JPG، PNG یا WebP انتخاب کنید.')
      return
    }
    if (selected.size > 5 * 1024 * 1024) {
      setCoverError('حجم تصویر جلد باید حداکثر ۵ مگابایت باشد.')
      return
    }
    setCover(selected)
    setCoverError('')
  }

  async function submit(event) {
    event.preventDefault()
    if (saving || reloading || needsReload || conflictingFields.length) return
    setFormError('')

    if (fileInvalid) {
      // خطای فایل می‌ماند و چیزی ارسال نمی‌شود
      document.getElementById('resource-file')?.focus()
      return
    }
    setFileError(null)
    setCoverError('')

    const nextErrors = {}
    if (!values.title.trim()) nextErrors.title = ['عنوان الزامی است.']
    if (values.publication_year && (!/^\d{1,4}$/.test(String(values.publication_year)) || Number(values.publication_year) < 1)) {
      nextErrors.publication_year = ['سال انتشار باید عددی معتبر باشد.']
    }
    if (Boolean(values.publication_year) !== Boolean(values.calendar)) {
      nextErrors.calendar = ['سال انتشار و نوع تقویم باید با هم وارد شوند.']
    }
    if (Object.keys(nextErrors).length) { setErrors(nextErrors); return }

    const payload = {
      ...values,
      title: values.title.trim(),
      publication_year: values.publication_year ? Number(values.publication_year) : null,
    }
    setSaving(true)
    setSavedWarnings([])
    let resourceId = id || draftId
    let responseWarnings = []

    try {
      if (resourceId) {
        const changes = Object.fromEntries(
          Object.entries(payload).filter(([field, value]) => {
            const previous = field === 'publication_year' ? original[field] || null : original[field]
            return !sameValue(value, previous)
          }),
        )
        const updated = await updateResource(resourceId, { ...changes, updated_at: updatedAt })
        responseWarnings = Array.isArray(updated?.warnings) ? updated.warnings : []
        if (updated?.updated_at) {
          setUpdatedAt(updated.updated_at)
          setOriginal(resourceValues(updated))
        }
      } else {
        const created = await createResource(payload)
        resourceId = created.id
        setDraftId(resourceId)
        setUpdatedAt(created.updated_at)
        setOriginal(resourceValues(created))
        responseWarnings = Array.isArray(created?.warnings) ? created.warnings : []
      }
    } catch (error) {
      const parsed = parseApiError(error)
      if (resourceId && parsed.status === 409 && parsed.code === 'edit_conflict') setNeedsReload(true)
      setErrors(parsed.fieldErrors || {})
      if (parsed.status === 403) {
        setFormError('این منبع در محدوده‌ی مدیریت شما نیست.')
      } else {
        setFormError(parsed.message || 'ذخیره اطلاعات انجام نشد. ورودی‌ها را بررسی کنید.')
      }
      setSaving(false)
      return
    }

    if (cover) {
      try {
        const updatedCover = await uploadResourceCover(resourceId, cover)
        setCover(null)
        setCoverImage(updatedCover.cover_image)
        setUpdatedAt(updatedCover.updated_at)
      } catch (error) {
        const parsed = parseApiError(error)
        setCoverError(parsed.fieldErrors.cover || parsed.message || 'بارگذاری تصویر جلد ناموفق بود.')
        setSavedWarnings(responseWarnings)
        setSaving(false)
        return
      }
    }

    if (file) {
      try {
        await uploadResourceFile(resourceId, file)
      } catch (error) {
        const uploadError = describeUploadError(error)
        setSaving(false)
        setSavedWarnings(responseWarnings)
        if (editing) {
          setFileError(uploadError)
        } else {
          // منبع draft ساخته شده؛ به ویرایش همان می‌رویم تا تلاش دوباره منبع تکراری نسازد
          navigate(`/resources/${resourceId}/edit`, {
            replace: true,
            state: { uploadError: { ...uploadError, draftSaved: true }, warnings: responseWarnings },
          })
        }
        return
      }
    }

    // صفحه‌ی جزئیات خودش دوباره منبع را می‌گیرد، پس files[] به‌روز نمایش داده می‌شود
    navigate(`/resources/${resourceId}`, {
      replace: true,
      state: responseWarnings.length ? { warnings: responseWarnings } : undefined,
    })
  }

  if (!allowed) return <section><h1>دسترسی غیرمجاز</h1><p>ثبت و ویرایش منابع فقط برای کتابدار و مدیر فعال است.</p><Link to="/">بازگشت به فهرست</Link></section>
  if (loading) return <p role="status" className="page-status">در حال دریافت اطلاعات فرم…</p>
  if (notManageable) {
    return (
      <section className="resource-form-page">
        <Link to={`/resources/${id}`}>بازگشت</Link>
        <h1>ویرایش منبع</h1>
        <p className="form-alert" role="alert">این منبع در محدوده‌ی مدیریت شما نیست.</p>
      </section>
    )
  }

  return (
    <section className="resource-form-page">
      <Link to={editing ? `/resources/${id}` : '/'}>بازگشت</Link>
      <h1>{editing ? 'ویرایش منبع' : 'ثبت منبع جدید'}</h1>
      <p className="auth__note">اطلاعات منبع را وارد کنید. فایل منبع را هم می‌توانید همین‌جا بارگذاری کنید (اختیاری).</p>
      {formError && <p className="form-alert" role="alert">{formError}</p>}
      {warningItems.length > 0 && (
        <div className="form-warning" role="status">
          {warningItems.map((item) => (
            <div key={item.code}>
              <p>{item.message}</p>
              {item.matches.length > 0 && (
                <ul className="form-warning__list">
                  {item.matches.map((match) => (
                    <li key={match.id}>
                      <Link to={`/resources/${match.id}`}>{match.title}</Link>
                      {match.status && ` (${label(STATUS_LABELS, match.status)})`}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          <p className="form-warning__hint">این هشدار مانع ذخیره نیست.</p>
        </div>
      )}
      {similarFailed && (
        <p className="field__hint" role="status">بررسی مشابه ممکن نشد.</p>
      )}
      {needsReload && (
        <button type="button" className="btn" onClick={reloadResource} disabled={reloading}>
          {reloading ? 'در حال بارگذاری…' : 'بارگذاری دوبارهٔ منبع'}
        </button>
      )}
      {conflictingFields.length > 0 && (
        <div>
          <p role="alert">این فیلدها هم در فرم شما و هم در نسخهٔ سرور تغییر کرده‌اند: {conflictingFields.map((field) => FIELD_LABELS[field]).join('، ')}</p>
          <button type="button" className="btn" onClick={useServerValues}>استفاده از مقادیر سرور برای این فیلدها</button>
          <button type="button" className="btn" onClick={() => setConflictingFields([])}>نگه داشتن مقادیر فرم برای این فیلدها</button>
        </div>
      )}
      <form className="auth resource-form" onSubmit={submit} noValidate inert={reloading}>
        <div className="field">
          <label className="field__label" htmlFor="resource-title">عنوان *</label>
          <input id="resource-title" className="field__input" value={values.title} onChange={(e) => update('title', e.target.value)} aria-invalid={Boolean(errors.title)} />
          {errors.title && <p className="field__error">{errors.title}</p>}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="resource-publisher">ناشر</label>
          <input id="resource-publisher" className="field__input" value={values.publisher} onChange={(e) => update('publisher', e.target.value)} />
        </div>
        <fieldset className="field resource-form__choices">
          <legend className="field__label">نویسندگان</legend>
          {authors.map((author) => <label key={author.id}><input type="checkbox" checked={selectedAuthors.has(author.id)} onChange={() => toggle('author_ids', selectedAuthors, author.id)} /> {author.name}</label>)}
          {authors.length === 0 && <span>نویسنده‌ای ثبت نشده است.</span>}
        </fieldset>
        <fieldset className="field resource-form__choices">
          <legend className="field__label">دسته‌بندی‌ها</legend>
          {scopeCategoryIds !== null && (
            <p className="field__hint">
              فقط دسته‌های داخل محدوده‌ی شما قابل انتخاب‌اند. دسته‌های بیرون از محدوده که از قبل روی
              منبع بوده‌اند می‌مانند و می‌توانید حذفشان کنید.
            </p>
          )}
          {categoryOptions.map((category) => {
            const disabled = categoryDisabled(category.id)
            const existingOutside = scopeCategoryIds !== null &&
              !scopeCategoryIds.has(category.id) &&
              originalCategoryIds.has(category.id)
            return (
              <label
                key={category.id}
                style={{ marginInlineStart: `${category.depth * 18}px` }}
              >
                <input
                  type="checkbox"
                  checked={selectedCategories.has(category.id)}
                  disabled={disabled}
                  onChange={() => toggle('category_ids', selectedCategories, category.id)}
                />
                {category.name}
                {existingOutside && <span className="field__hint"> (خارج از محدوده)</span>}
              </label>
            )
          })}
          {categories.length === 0 && <span>دسته‌بندی‌ای ثبت نشده است.</span>}
          {errors.category_ids && <p className="field__error">{errors.category_ids}</p>}
        </fieldset>
        <fieldset className="field resource-form__choices">
          <legend className="field__label">برچسب‌ها</legend>
          <div className="field">
            <label className="field__label" htmlFor="resource-tag-search">جست‌وجوی برچسب</label>
            <input
              id="resource-tag-search"
              className="field__input"
              type="search"
              placeholder="نام برچسب"
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
            />
          </div>
          {visibleTags.map((tag) => <label key={tag.id}><input type="checkbox" checked={selectedTags.has(tag.id)} onChange={() => toggle('tag_ids', selectedTags, tag.id)} /> {tag.name}</label>)}
          {tagSearchFailed && <p className="field__hint" role="status">جست‌وجوی برچسب ممکن نشد.</p>}
          {!tagSearchFailed && visibleTags.length === 0 && <span>برچسبی ثبت نشده است.</span>}
          {errors.tag_ids && <p className="field__error">{errors.tag_ids}</p>}
        </fieldset>
        <div className="field">
          <label className="field__label" htmlFor="resource-language">زبان</label>
          <select id="resource-language" className="field__input" value={values.language} onChange={(e) => update('language', e.target.value)}>{LANGUAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
        </div>
        <div className="resource-form__row">
          <div className="field">
            <label className="field__label" htmlFor="resource-year">سال انتشار</label>
            <input id="resource-year" inputMode="numeric" className="field__input" value={values.publication_year} onChange={(e) => update('publication_year', e.target.value)} />
            {errors.publication_year && <p className="field__error">{errors.publication_year}</p>}
          </div>
          <div className="field">
            <label className="field__label" htmlFor="resource-calendar">تقویم</label>
            <select id="resource-calendar" className="field__input" value={values.calendar} onChange={(e) => update('calendar', e.target.value)}><option value="">انتخاب کنید</option><option value="shamsi">شمسی</option><option value="gregorian">میلادی</option></select>
            {errors.calendar && <p className="field__error">{errors.calendar}</p>}
          </div>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="resource-description">توضیحات و خلاصه</label>
          <textarea id="resource-description" className="field__input" rows="4" value={values.description} onChange={(e) => update('description', e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="resource-keywords">کلیدواژه‌ها</label>
          <input id="resource-keywords" className="field__input" value={values.keywords} onChange={(e) => update('keywords', e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="resource-isbn">شابک (ISBN)</label>
          <input id="resource-isbn" className="field__input" dir="ltr" value={values.isbn} onChange={(e) => update('isbn', e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="resource-policy">سیاست دسترسی</label>
          <select id="resource-policy" className="field__input" value={values.access_policy} onChange={(e) => update('access_policy', e.target.value)}>{POLICIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="resource-cover">تصویر جلد (اختیاری)</label>
          {cover ? <CoverPreview file={cover} /> : coverImage && (
            <ResourceCover id={id || draftId} title={values.title} image={coverImage} />
          )}
          <input id="resource-cover" type="file" className="field__input"
            accept=".jpg,.jpeg,.png,.webp" onChange={selectCover} disabled={saving}
            aria-describedby="resource-cover-help" />
          <p id="resource-cover-help" className="field__hint">JPG، PNG یا WebP تا ۵ مگابایت</p>
          {cover && (
            <button type="button" className="btn" disabled={saving}
              onClick={() => { setCover(null); setCoverError('') }}>
              لغو انتخاب تصویر
            </button>
          )}
          {coverError && <p className="field__error" role="alert">{coverError}</p>}
        </div>
        <ResourceFileField
          editing={editing}
          files={currentFiles}
          error={fileError}
          disabled={saving}
          onChange={handleFile}
          onCancel={handleFileCancel}
        />
        <button type="submit" className="btn btn--primary btn--block" disabled={saving || reloading || needsReload || conflictingFields.length > 0}>{saving ? 'در حال ذخیره…' : editing || draftId ? 'ذخیره تغییرات' : 'ثبت منبع'}</button>
      </form>
    </section>
  )
}