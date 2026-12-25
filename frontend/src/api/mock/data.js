// داده ساختگی. شکل همه چیز دقیقاً مطابق docs/api-contract.md (نسخه ۲.۰) است.

// این کاربران داده‌ی نمونه‌ی mock هستند و با حساب‌های دموی بک‌اند (admin_demo، librarian_demo،
// user_demo و subscriber_demo با رمز Demo@12345 در seed_demo) یکی نیستند؛ رمز آن‌ها همان است
// که در فیلد password آمده و ستون «رمز» page‌ی ورود هم همین را نشان می‌دهد.
export const users = [
  { id: 1, username: 'admin', email: 'admin@example.com', password: 'admin1234', role: 'admin', is_active: true, date_joined: '2026-09-01T08:00:00Z', last_login: '2026-12-10T08:00:00Z' },
  { id: 2, username: 'librarian', email: 'librarian@example.com', password: 'lib12345', role: 'librarian', is_active: true, date_joined: '2026-09-05T08:00:00Z', last_login: '2026-12-08T08:00:00Z' },
  { id: 3, username: 'user', email: 'user@example.com', password: 'user1234', role: 'user', is_active: true, date_joined: '2026-10-01T08:00:00Z', last_login: null },
  // مثل seed واقعی، subscriber_demo عضو گروه «پژوهشگران» (id 1) است؛ grant و اشتراک نمونه به همین id 4 و 5 بسته‌اند
  { id: 4, username: 'subscriber_demo', email: 'subscriber_demo@example.com', password: 'demo1234', role: 'user', is_active: true, group_ids: [1], date_joined: '2026-10-05T08:00:00Z', last_login: null },
  { id: 5, username: 'restricted_demo', email: 'restricted_demo@example.com', password: 'demo1234', role: 'user', is_active: true, date_joined: '2026-10-07T08:00:00Z', last_login: null },
  // حساب superuser مثل بک‌اند با نقش admin نمایش داده می‌شود و از مسیر /users/ تغییرپذیر نیست
  { id: 6, username: 'superadmin', email: 'superadmin@example.com', password: 'super12345', role: 'admin', is_active: true, is_superuser: true, date_joined: '2026-08-20T08:00:00Z', last_login: '2026-12-01T08:00:00Z' },
  // کتابدار محدودشده به دسته‌ی «ادبیات» (و زیرشاخه‌هایش)؛ کتابدار id 2 بدون محدودیت است.
  { id: 7, username: 'librarian_scoped', email: 'librarian_scoped@example.com', password: 'lib12345', role: 'librarian', is_active: true, date_joined: '2026-09-06T08:00:00Z', last_login: '2026-12-09T08:00:00Z' },
]

// محدوده‌ی مدیریت کتابدار (بخش ۵ قرارداد ۲.۱). نبودن ردیف یعنی بدون محدودیت.
export const librarianScopes = [
  { user_id: 7, category_ids: [1] },
]

// parent شناسه‌ی والد یا null است؛ مثل GET /categories/ قرارداد ۲.۱
export const categories = [
  { id: 1, name: 'ادبیات', parent: null },
  { id: 2, name: 'تاریخ', parent: null },
  { id: 3, name: 'علوم کامپیوتر', parent: null },
  { id: 4, name: 'فلسفه', parent: null },
  { id: 5, name: 'علوم پایه', parent: null },
  { id: 6, name: 'رمان', parent: 1 },
  { id: 7, name: 'شعر', parent: 1 },
  { id: 8, name: 'تاریخ معاصر', parent: 2 },
  { id: 9, name: 'شعر معاصر', parent: 7 },
  { id: 10, name: 'هوش مصنوعی', parent: 3 },
]

export const tags = [
  { id: 1, name: 'آموزشی' },
  { id: 2, name: 'تاریخی' },
  { id: 3, name: 'علمی' },
  { id: 4, name: 'ادبی' },
]

export const authors = [
  { id: 1, name: 'سارا محمدی' },
  { id: 2, name: 'علی رضایی' },
  { id: 3, name: 'مریم کریمی' },
  { id: 4, name: 'حسین احمدی' },
  { id: 5, name: 'نگار صادقی' },
  { id: 6, name: 'Daniel Brooks' },
]

const catById = (id) => categories.find((c) => c.id === id)
const categoryRef = (category) => (category ? { id: category.id, name: category.name } : null)
const authorsByIds = (ids) => ids.map((id) => authors.find((a) => a.id === id))

// access_policy (قرارداد ۱.۴): public، registered، subscription، restricted، confidential
const base = [
  ['تاریخ معاصر ایران', [2], [1], 1395, 'shamsi', 'fa', 'pdf', 'public'],
  ['مبانی مهندسی نرم‌افزار', [3], [2, 3], 1400, 'shamsi', 'fa', 'pdf', 'public'],
  ['فلسفه علم برای همه', [4, 5], [4], 1398, 'shamsi', 'fa', 'epub', 'public'],
  ['پایگاه داده‌ها: از صفر تا صد', [3], [3], 1401, 'shamsi', 'fa', 'pdf', 'registered'],
  ['شعر و جامعه در قرن بیستم', [1], [5], 1392, 'shamsi', 'fa', 'epub', 'public'],
  ['Software Engineering Fundamentals', [3], [6], 2019, 'gregorian', 'en', 'pdf', 'public'],
  ['ریاضیات گسسته', [5, 3], [2], 1399, 'shamsi', 'fa', 'pdf', 'subscription'],
  ['سفرنامه‌های دوره قاجار', [2], [1, 4], 1385, 'shamsi', 'fa', 'pdf', 'public'],
  ['Learning React Step by Step', [3], [6], 2022, 'gregorian', 'en', 'epub', 'public'],
  ['مقدمه‌ای بر منطق', [4], [5], 1394, 'shamsi', 'fa', 'pdf', 'restricted'],
  ['فیزیک عمومی ۱', [5], [3, 4], 1397, 'shamsi', 'fa', 'pdf', 'public'],
  ['نقد ادبی معاصر', [1], [1], 1396, 'shamsi', 'fa', 'epub', 'confidential'],
  ['شبکه‌های کامپیوتری', [3], [2], 1402, 'shamsi', 'fa', 'pdf', 'public'],
]

function build(index) {
  const [title, categoryIds, authorIds, year, calendar, language, fileType, policy] = base[index % base.length]
  const round = Math.floor(index / base.length)
  const n = index + 1
  const hasExtractedText = n === 3
  const { id: creatorId, username } = users.find((user) => user.role === 'librarian')
  const status = n === 9 || n === 18 ? 'draft' : n === 23 ? 'archived' : 'published'

  const tagIds = n % 2 === 0 ? [1] : n % 3 === 0 ? [2, 3] : n === 1 ? [4] : []

  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title: round === 0 ? title : `${title} (ویرایش ${round + 1})`,
    authors: authorsByIds(authorIds),
    publisher: 'انتشارات نمونه',
    publication_year: year + round,
    calendar,
    language,
    categories: categoryIds.map(catById).map(categoryRef).filter(Boolean),
    tag_ids: tagIds,
    keywords: 'کلیدواژه، نمونه',
    description: 'خلاصه‌ای از محتوای این منبع. این متن ساختگی است.',
    isbn: '',
    status,
    access_policy: policy,
    created_by: { id: creatorId, username },
    files: [
      {
        id: n,
        version_id: n,
        uploaded_at: '2026-11-20T10:30:00Z',
        extraction_status: hasExtractedText ? 'done' : 'pending',
        extraction_error: '',
        extracted_at: hasExtractedText ? '2026-11-20T10:35:00Z' : null,
        original_name: `book-${n}.${fileType}`,
        file_type: fileType,
        size: 1048576 * (1 + (n % 7)),
        processing_status: 'ready',
        is_current: true,
      },
    ],
    file_type: fileType,
    // متن نمونه برای تست جست‌وجوی in_text
    extracted_text: hasExtractedText ? 'در این فصل نسبت فلسفه‌ی علم و شناخت بررسی می‌شود.' : '',
    created_at: '2026-11-20T10:30:00Z',
    updated_at: '2026-11-20T10:30:00Z',
    cover_image: `/api/resources/00000000-0000-4000-8000-${String(n).padStart(12, '0')}/cover/`,
  }
}

// ۲۶ منبع (۳ صفحه با page_size پیش‌فرض ۱۰)
export const resources = Array.from({ length: 26 }, (_, i) => build(i))

// منبع حذف‌شده‌ی نمونه (حذف نرم) برای فهرست «حذف‌شده‌ها» و حذف دائمی (بخش ۳ قرارداد ۲.۱)
resources.push({
  id: '00000000-0000-4000-8000-000000000999',
  title: 'منبع حذف‌شده',
  authors: [{ id: 1, name: 'سارا محمدی' }],
  publisher: 'انتشارات نمونه',
  publication_year: 1390,
  calendar: 'shamsi',
  language: 'fa',
  categories: [{ id: 1, name: 'ادبیات' }],
  tag_ids: [],
  keywords: '',
  description: '',
  isbn: '',
  status: 'published',
  access_policy: 'public',
  created_by: { id: 2, username: 'librarian' },
  files: [],
  file_type: null,
  extracted_text: '',
  created_at: '2026-11-20T10:30:00Z',
  updated_at: '2026-12-12T16:10:00Z',
  is_deleted: true,
  deleted_at: '2026-12-12T16:10:00Z',
})

// اشتراک‌های نمونه برای صفحه‌ی «حساب و اشتراک» (قرارداد بخش ۱)
// status ذخیره‌شده می‌ماند؛ وضعیت مؤثر در handlers محاسبه می‌شود.
// گروه‌ها فقط در پنل جنگو ساخته می‌شوند؛ endpoint مدیریت گروه نداریم (بخش ۲ قرارداد).
export const groups = [{ id: 1, name: 'پژوهشگران' }]

const resourceId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// تاریخ مجوزها نسبت به زمان اجرا ساخته می‌شود تا با گذشت زمان تست‌ها نشکنند.
const daysFromNow = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()

// رویدادهای استفاده‌ی نمونه برای گزارش‌ها (بخش ۶ قرارداد ۲.۱).
// [شماره منبع، نوع، موفق، شناسه کاربر (یا مهمان)، چند روز پیش]
const usageSeed = [
  [1, 'page_view', true, null, 1],
  [1, 'page_view', true, 3, 2],
  [2, 'page_view', true, 3, 3],
  [3, 'page_view', true, 4, 5],
  [3, 'page_view', true, null, 6],
  [5, 'page_view', true, 3, 10],
  [7, 'page_view', true, 3, 15],
  [12, 'page_view', true, 4, 20],
  [1, 'read', true, 3, 1],
  [1, 'read', true, 4, 2],
  [12, 'read', true, 4, 12],
  [2, 'read', false, 3, 4],
  [1, 'download', true, 3, 1],
  [1, 'download', true, null, 3],
  [2, 'download', true, 4, 7],
  [12, 'download', true, 4, 13],
  [3, 'download', false, 3, 8],
  [4, 'page_view', true, null, 45],
  [4, 'download', true, 4, 60],
  [4, 'read', true, 4, 50],
]

export const usageEvents = usageSeed.map(([resourceNumber, kind, success, userId, daysAgo], index) => ({
  id: index + 1,
  resource_id: resourceId(resourceNumber),
  kind,
  success,
  user_id: userId,
  created_at: daysFromNow(-daysAgo),
}))

// مجوزهای اختصاصی نمونه (بخش ۲ قرارداد). شناسه‌ها تخت ذخیره می‌شوند و
// handlers آن‌ها را به شکل grantee/target خوانا برمی‌گرداند، مثل بک‌اند.
// مجوز ۵ منقضی، ۲ لغوشده، ۱۰ زمان‌بندی‌شده و بقیه فعال‌اند.
export const grants = [
  {
    id: 5,
    user_id: 1,
    group_id: null,
    resource_id: null,
    category_id: 5,
    operation: 'download',
    valid_from: null,
    valid_until: daysFromNow(-45),
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-60),
  },
  {
    id: 4,
    user_id: null,
    group_id: 1,
    resource_id: null,
    category_id: 4,
    operation: 'read',
    valid_from: null,
    valid_until: null,
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-20),
  },
  {
    id: 3,
    user_id: 3,
    group_id: null,
    resource_id: resourceId(10),
    category_id: null,
    operation: 'read',
    valid_from: null,
    valid_until: daysFromNow(45),
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-10),
  },
  {
    id: 2,
    user_id: 3,
    group_id: null,
    resource_id: resourceId(12),
    category_id: null,
    operation: 'view_info',
    valid_from: null,
    valid_until: null,
    revoked_at: daysFromNow(-15),
    granted_by: 1,
    created_at: daysFromNow(-25),
  },
  {
    id: 6,
    user_id: 5,
    group_id: null,
    resource_id: resourceId(12),
    category_id: null,
    operation: 'read',
    valid_from: null,
    valid_until: daysFromNow(30),
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-12),
  },
  {
    id: 7,
    user_id: 4,
    group_id: null,
    resource_id: resourceId(12),
    category_id: null,
    operation: 'view_info',
    valid_from: null,
    valid_until: daysFromNow(30),
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-13),
  },
  // دو مجوز جدا روی یک منبع محرمانه دیگر ← read و download با هم، access_status = full
  {
    id: 8,
    user_id: 5,
    group_id: null,
    resource_id: resourceId(25),
    category_id: null,
    operation: 'read',
    valid_from: null,
    valid_until: daysFromNow(30),
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-11),
  },
  {
    id: 9,
    user_id: 5,
    group_id: null,
    resource_id: resourceId(25),
    category_id: null,
    operation: 'download',
    valid_from: null,
    valid_until: daysFromNow(30),
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-14),
  },
  // مجوز زمان‌بندی‌شده: تا valid_from نرسیده اثری ندارد
  {
    id: 10,
    user_id: 4,
    group_id: null,
    resource_id: resourceId(12),
    category_id: null,
    operation: 'download',
    valid_from: daysFromNow(20),
    valid_until: null,
    revoked_at: null,
    granted_by: 1,
    created_at: daysFromNow(-90),
  },
]

// پوشش طرح‌ها برای شبیه‌سازی اشتراک؛ بک‌اند همین را از Plan.covered_categories می‌خواند.
// تنها منبع نام و پوشش طرح‌ها همین آرایه است؛ اشتراک‌ها فقط plan_id را نگه می‌دارند.
export const plans = [
  { id: 1, name: 'طرح ماهانه', is_active: true, category_ids: [1], resource_ids: [] },
  { id: 2, name: 'طرح سالانه', is_active: true, category_ids: [2], resource_ids: [] },
  { id: 3, name: 'طرح اشتراک پژوهش', is_active: true, category_ids: [5], resource_ids: [] },
]

// سابقه‌ی عملیات (بخش ۴ قرارداد ۲.۰). actor_id خالی یعنی «سیستم».
// note فقط متن ساده است؛ رمز، توکن و متن فایل محرمانه اینجا نمی‌آید.
export const activityLog = [
  { id: 17, created_at: '2026-12-13T09:15:00Z', actor_id: 2, action: 'resource.publish', target_type: 'resource', target_id: resourceId(1), result: 'success', note: '' },
  { id: 16, created_at: '2026-12-13T09:20:00Z', actor_id: 1, action: 'resource.update_policy', target_type: 'resource', target_id: resourceId(3), result: 'success', note: 'public → restricted' },
  { id: 15, created_at: '2026-12-12T18:05:00Z', actor_id: 2, action: 'resource.publish', target_type: 'resource', target_id: resourceId(9), result: 'failure', note: 'file، access_policy' },
  { id: 14, created_at: '2026-12-12T17:40:00Z', actor_id: 2, action: 'resource.archive', target_type: 'resource', target_id: resourceId(5), result: 'success', note: '' },
  { id: 13, created_at: '2026-12-12T16:10:00Z', actor_id: 1, action: 'resource.delete', target_type: 'resource', target_id: resourceId(12), result: 'success', note: '' },
  // اجرای استخراج با worker انجام می‌شود؛ پس actor ندارد و «سیستم» نمایش داده می‌شود.
  { id: 12, created_at: '2026-12-12T12:00:00Z', actor_id: null, action: 'file.extract', target_type: 'file', target_id: '5', result: 'success', note: 'متن استخراج شد.' },
  { id: 11, created_at: '2026-12-11T10:30:00Z', actor_id: 1, action: 'user.create', target_type: 'user', target_id: '5', result: 'success', note: '' },
  { id: 10, created_at: '2026-12-11T10:45:00Z', actor_id: 1, action: 'user.change_role', target_type: 'user', target_id: '3', result: 'success', note: 'user → librarian' },
  { id: 9, created_at: '2026-12-10T14:00:00Z', actor_id: 1, action: 'user.deactivate', target_type: 'user', target_id: '3', result: 'success', note: '' },
  { id: 8, created_at: '2026-12-10T14:20:00Z', actor_id: 1, action: 'user.activate', target_type: 'user', target_id: '3', result: 'success', note: '' },
  { id: 7, created_at: '2026-12-09T11:00:00Z', actor_id: 1, action: 'plan.create', target_type: 'plan', target_id: '1', result: 'success', note: '' },
  { id: 6, created_at: '2026-12-09T11:30:00Z', actor_id: 1, action: 'plan.update', target_type: 'plan', target_id: '1', result: 'success', note: 'duration_days: 30 → 31' },
  { id: 5, created_at: '2026-12-08T09:00:00Z', actor_id: 1, action: 'subscription.activate', target_type: 'subscription', target_id: '7', result: 'failure', note: 'plan_id' },
  { id: 4, created_at: '2026-12-08T09:10:00Z', actor_id: 1, action: 'subscription.renew', target_type: 'subscription', target_id: '7', result: 'success', note: '' },
  { id: 3, created_at: '2026-12-07T16:00:00Z', actor_id: 1, action: 'subscription.cancel', target_type: 'subscription', target_id: '5', result: 'success', note: '' },
  { id: 2, created_at: '2026-12-07T15:00:00Z', actor_id: 1, action: 'grant.create', target_type: 'grant', target_id: '4', result: 'success', note: '' },
  { id: 1, created_at: '2026-12-06T13:00:00Z', actor_id: 1, action: 'grant.revoke', target_type: 'grant', target_id: '2', result: 'success', note: '' },
]

export const subscriptions = [
  {
    id: 7,
    user_id: 3,
    plan_id: 1,
    status: 'active',
    start_date: daysFromNow(-10),
    end_date: daysFromNow(20),
  },
  {
    id: 5,
    user_id: 3,
    plan_id: 2,
    status: 'active',
    start_date: daysFromNow(-400),
    end_date: daysFromNow(-30),
  },
  {
    id: 8,
    user_id: 1,
    plan_id: 2,
    status: 'active',
    start_date: daysFromNow(-100),
    end_date: daysFromNow(265),
  },
  {
    id: 9,
    user_id: 4,
    plan_id: 3,
    status: 'active',
    start_date: daysFromNow(-5),
    end_date: daysFromNow(25),
  },
]
