const DEFAULT_MESSAGES = {
  0: 'ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کنید.',
  401: 'برای ادامه باید وارد شوید.',
  403: 'شما اجازه دسترسی به این بخش را ندارید.',
  404: 'مورد درخواستی پیدا نشد.',
  429: 'تعداد درخواست‌ها زیاد است. کمی بعد تلاش کنید.',
  500: 'خطایی در سرور رخ داد. کمی بعد دوباره تلاش کنید.',
}

function defaultMessage(status) {
  if (status >= 500) return DEFAULT_MESSAGES[500]
  return DEFAULT_MESSAGES[status] || 'خطای ناشناخته رخ داد.'
}

/**
 * هر خطای axios (یا خطای mock) را به یک شکل ثابت تبدیل می‌کند:
 * {
 *   status,        // 0 = ارتباط قطع بود
 *   code,          // validation_error، forbidden، ... یا network_error / server_error
 *   message,       // پیام فارسی برای نمایش
 *   fieldErrors,   // { username: 'پیام' }  (اولین پیام هر فیلد)
 *   formErrors,    // پیام‌های غیرمرتبط با یک فیلد (non_field_errors)
 *   retryAfter,    // ثانیه، فقط در 429
 *   data,          // کل بدنه پاسخ (مثلاً existing_resource_id)
 * }
 */
export function parseApiError(error) {
  const response = error?.response

  if (!response) {
    return {
      status: 0,
      code: 'network_error',
      message: DEFAULT_MESSAGES[0],
      fieldErrors: {},
      formErrors: [],
      retryAfter: null,
      data: null,
    }
  }

  const status = response.status
  const data = response.data && typeof response.data === 'object' ? response.data : {}
  const { non_field_errors: formErrors = [], ...rawFields } = data.errors || {}

  const fieldErrors = {}
  for (const [field, messages] of Object.entries(rawFields)) {
    fieldErrors[field] = Array.isArray(messages) ? messages[0] : String(messages)
  }

  return {
    status,
    code: data.code || (status >= 500 ? 'server_error' : 'unknown'),
    message: data.message || defaultMessage(status),
    fieldErrors,
    formErrors,
    retryAfter: data.retry_after ?? null,
    data,
  }
}

/**
 * خطای درخواست blob: بدنه‌ی خطا هم blob می‌آید. اول text() و بعد JSON.parse
 * (قرارداد ۲.۱ بخش ۲)، سپس همان parseApiError.
 */
export async function parseFileError(error) {
  const data = error?.response?.data
  if (data && typeof data.text === 'function') {
    let parsed = {}
    try {
      const text = await data.text()
      if (text) parsed = JSON.parse(text)
    } catch {
      parsed = {}
    }
    return parseApiError({ response: { ...error.response, data: parsed } })
  }
  return parseApiError(error)
}

// پیام خطای خواندن یا دانلود: 404 همیشه «منبع پیدا نشد» است تا وجود منبع فاش نشود.
export function fileErrorMessage(parsed) {
  if (parsed.status === 404) return 'منبع پیدا نشد'
  if (parsed.code === 'throttled' && parsed.retryAfter) {
    return `تعداد درخواست‌ها زیاد است. ${parsed.retryAfter.toLocaleString('fa-IR')} ثانیه دیگر دوباره تلاش کنید.`
  }
  if (parsed.status === 400) {
    return parsed.formErrors[0] || Object.values(parsed.fieldErrors)[0] || parsed.message
  }
  return parsed.message
}

/**
 * پیام بالای فرم (خطای کلی). خطای فیلدها کنار خود فیلد نمایش داده می‌شود، نه اینجا.
 * اگر چیزی برای نمایش بالای فرم نباشد، رشته خالی برمی‌گرداند.
 */
export function formMessage(error) {
  if (error.formErrors.length > 0) return error.formErrors.join(' ')
  if (error.code === 'throttled' && error.retryAfter) {
    return `تعداد تلاش‌ها زیاد است. ${error.retryAfter.toLocaleString('fa-IR')} ثانیه دیگر دوباره تلاش کنید.`
  }
  if (Object.keys(error.fieldErrors).length > 0) return ''
  return error.message
}
