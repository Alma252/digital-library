// برچسب‌های فارسی مقادیر قرارداد API. اگر مقدار ناشناخته بیاید، خود مقدار نمایش داده می‌شود.

export const LANGUAGE_LABELS = { fa: 'فارسی', en: 'انگلیسی' }
export const FILE_TYPE_LABELS = { pdf: 'PDF', epub: 'EPUB' }
export const CALENDAR_LABELS = { shamsi: 'شمسی', gregorian: 'میلادی' }
export const ACCESS_LABELS = { full: 'دسترسی کامل', partial: 'دسترسی محدود', none: 'بدون دسترسی' }
export const STATUS_LABELS = { draft: 'پیش‌نویس', published: 'منتشرشده', archived: 'بایگانی‌شده' }
export const SUBSCRIPTION_STATUS_LABELS = { active: 'فعال', expired: 'منقضی', cancelled: 'لغوشده' }

// مجوز اختصاصی (بخش ۲ قرارداد ۲.۰)
export const GRANT_OPERATION_LABELS = {
  view_info: 'دیدن اطلاعات',
  preview: 'پیش‌نمایش',
  read: 'مطالعه',
  download: 'دانلود',
}
export const GRANT_STATE_LABELS = {
  active: 'فعال',
  scheduled: 'زمان‌بندی‌شده',
  expired: 'منقضی',
  revoked: 'لغوشده',
}
export const GRANTEE_TYPE_LABELS = { user: 'کاربر', group: 'گروه' }
export const TARGET_TYPE_LABELS = { resource: 'منبع', category: 'دسته' }

export const label = (map, key) => map[key] ?? key
