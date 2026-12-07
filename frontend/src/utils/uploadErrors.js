import { parseApiError } from './errors.js'
import { formatFileSize } from './format.js'

const first = (value) => (Array.isArray(value) ? value[0] : value)

/**
 * خطای آپلود را به { message, existingId } تبدیل می‌کند.
 * existingId فقط در 409 (duplicate_file) پر می‌شود.
 */
export function describeUploadError(error) {
  const parsed = parseApiError(error)
  const body = parsed.data || {}

  if (parsed.status === 409) {
    return {
      message: 'این فایل قبلاً در سامانه ثبت شده است.',
      existingId: body.existing_resource_id ?? body.errors?.existing_resource_id ?? null,
    }
  }
  if (parsed.status === 413) {
    const max = body.max_size_bytes
    return {
      message: max
        ? `حجم فایل بیشتر از سقف مجاز (${formatFileSize(max)}) است.`
        : 'حجم فایل بیشتر از سقف مجاز است.',
      existingId: null,
    }
  }
  if (parsed.status === 415) {
    return { message: 'فقط فایل‌های PDF و EPUB پذیرفته می‌شوند.', existingId: null }
  }

  const fileError = first(parsed.fieldErrors.file) ?? first(body.file) ?? first(body.errors?.file)
  return { message: fileError || parsed.message, existingId: null }
}