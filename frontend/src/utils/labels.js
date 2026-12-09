// برچسب‌های فارسی مقادیر قرارداد API. اگر مقدار ناشناخته بیاید، خود مقدار نمایش داده می‌شود.

export const LANGUAGE_LABELS = { fa: 'فارسی', en: 'انگلیسی' }
export const FILE_TYPE_LABELS = { pdf: 'PDF', epub: 'EPUB' }
export const CALENDAR_LABELS = { shamsi: 'شمسی', gregorian: 'میلادی' }
export const ACCESS_LABELS = { full: 'دسترسی کامل', partial: 'دسترسی محدود', none: 'بدون دسترسی' }
export const STATUS_LABELS = { draft: 'پیش‌نویس', published: 'منتشرشده', archived: 'بایگانی‌شده' }
export const SUBSCRIPTION_STATUS_LABELS = { active: 'فعال', expired: 'منقضی', cancelled: 'لغوشده' }

export const ACCESS_POLICY_LABELS = {
  public: 'عمومی',
  registered: 'کاربران ثبت‌نام‌شده',
  subscription: 'طرح اشتراک',
  restricted: 'اختصاصی',
  confidential: 'محرمانه',
  // مقدار قدیمی داده‌ی نمونه تا وقتی mock به قرارداد ۱.۴ منتقل شود
  members: 'کاربران ثبت‌نام‌شده',
}

// وضعیت استخراج متن (بخش ۶ قرارداد ۲.۰)
export const EXTRACTION_STATUS_LABELS = {
  pending: 'در صف',
  processing: 'در حال پردازش',
  done: 'انجام شد',
  failed: 'ناموفق',
  no_text: 'بدون متن',
  no_file: 'بدون فایل',
}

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
export const TARGET_TYPE_LABELS = {
  resource: 'منبع',
  category: 'دسته',
  user: 'کاربر',
  plan: 'طرح',
  subscription: 'اشتراک',
  grant: 'مجوز',
  file: 'فایل',
}

// سابقه‌ی عملیات (بخش ۴ قرارداد ۲.۰)
export const ACTIVITY_RESULT_LABELS = { success: 'موفق', failure: 'ناموفق' }
export const ACTIVITY_ACTION_LABELS = {
  'resource.publish': 'انتشار منبع',
  'resource.archive': 'بایگانی منبع',
  'resource.delete': 'حذف منبع',
  'resource.update_policy': 'تغییر سیاست دسترسی',
  'file.extract': 'استخراج متن فایل',
  'user.create': 'ساخت کاربر',
  'user.change_role': 'تغییر نقش کاربر',
  'user.deactivate': 'غیرفعال‌کردن کاربر',
  'user.activate': 'فعال‌کردن کاربر',
  'plan.create': 'ساخت طرح',
  'plan.update': 'ویرایش طرح',
  'subscription.activate': 'فعال‌سازی اشتراک',
  'subscription.renew': 'تمدید اشتراک',
  'subscription.cancel': 'لغو اشتراک',
  'grant.create': 'اعطای مجوز',
  'grant.revoke': 'لغو مجوز',
}

export const label = (map, key) => map[key] ?? key
