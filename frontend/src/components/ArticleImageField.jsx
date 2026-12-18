import { useEffect, useRef } from 'react'

const formats = ['image/jpeg', 'image/png', 'image/webp']

function LocalPreview({ file }) {
  const ref = useRef(null)
  useEffect(() => {
    const url = URL.createObjectURL(file)
    ref.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <img ref={ref} alt="پیش‌نمایش تصویر انتخاب‌شده" />
}

export default function ArticleImageField({ current, picture, onChange, disabled }) {
  const picker = useRef(null)
  function select(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!formats.includes(file.type) || !file.size) {
      onChange({ error: 'یک فایل تصویری JPG، PNG یا WebP انتخاب کنید.' })
    } else if (file.size > 5 * 1024 * 1024) {
      onChange({ error: 'حجم تصویر نباید بیشتر از ۵ مگابایت باشد.' })
    } else {
      onChange({ file })
    }
  }

  return <fieldset className="journal-image" disabled={disabled}>
    <legend>تصویر شاخص <small>(اختیاری)</small></legend>
    {picture.file ? <LocalPreview file={picture.file} />
      : current && !picture.remove && <img src={current} alt="تصویر فعلی مقاله" />}
    <div>
      <input type="file" ref={picker} hidden accept={formats.join(',')} onChange={select}
        aria-label="تصویر شاخص مقاله" />
      <button type="button" className="btn btn--secondary" onClick={() => picker.current.click()}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <circle cx="8.5" cy="9" r="1.5" />
          <path d="m4 18 5-5 3 3 4-5 5 6" />
        </svg>
        {(picture.file || (current && !picture.remove)) ? 'تغییر تصویر' : 'انتخاب تصویر'}
      </button>
      {picture.file || picture.error || picture.remove
        ? <button type="button" className="btn btn--ghost" onClick={() => onChange({})}>
            {picture.remove ? 'بازگرداندن تصویر' : 'لغو انتخاب'}
          </button>
        : current && <button type="button" className="btn btn--ghost" onClick={() => onChange({ remove: true })}>
            حذف تصویر
          </button>}
    </div>
    {picture.file && <small><bdi>{picture.file.name}</bdi></small>}
    {picture.remove && <small role="status">تصویر با ذخیرهٔ تغییرات حذف می‌شود.</small>}
    {picture.error && <p role="alert">{picture.error}</p>}
    <small>JPG، PNG یا WebP تا ۵ مگابایت و ۲۰ مگاپیکسل. برای نمایش بهتر، عکس افقی ۱۶ به ۹ انتخاب کنید.</small>
  </fieldset>
}
