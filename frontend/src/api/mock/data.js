// داده ساختگی. شکل همه چیز دقیقاً مطابق docs/api-contract.md (نسخه ۱.۲) است.

export const users = [
  { id: 1, username: 'admin', email: 'admin@example.com', password: 'admin1234', role: 'admin', is_active: true, date_joined: '2026-09-01T08:00:00Z', last_login: '2026-12-10T08:00:00Z' },
  { id: 2, username: 'librarian', email: 'librarian@example.com', password: 'lib12345', role: 'librarian', is_active: true, date_joined: '2026-09-05T08:00:00Z', last_login: '2026-12-08T08:00:00Z' },
  { id: 3, username: 'user', email: 'user@example.com', password: 'user1234', role: 'user', is_active: true, date_joined: '2026-10-01T08:00:00Z', last_login: null },
  // حساب superuser مثل بک‌اند با نقش admin نمایش داده می‌شود و از مسیر /users/ تغییرپذیر نیست
  { id: 4, username: 'superadmin', email: 'superadmin@example.com', password: 'super12345', role: 'admin', is_active: true, is_superuser: true, date_joined: '2026-08-20T08:00:00Z', last_login: '2026-12-01T08:00:00Z' },
]

export const categories = [
  { id: 1, name: 'ادبیات' },
  { id: 2, name: 'تاریخ' },
  { id: 3, name: 'علوم کامپیوتر' },
  { id: 4, name: 'فلسفه' },
  { id: 5, name: 'علوم پایه' },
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
  const status = n === 9 || n === 18 ? 'draft' : n === 23 ? 'archived' : 'published'

  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title: round === 0 ? title : `${title} (ویرایش ${round + 1})`,
    authors: authorsByIds(authorIds),
    publisher: 'انتشارات نمونه',
    publication_year: year + round,
    calendar,
    language,
    categories: categoryIds.map(catById),
    keywords: 'کلیدواژه، نمونه',
    description: 'خلاصه‌ای از محتوای این منبع. این متن ساختگی است.',
    isbn: '',
    status,
    access_policy: policy,
        files: [
      {
        id: n,
        original_name: `book-${n}.${fileType}`,
        file_type: fileType,
        size: 1048576 * (1 + (n % 7)),
        processing_status: 'ready',
        is_current: true,
      },
    ],
    file_type: fileType,
    // فقط چند منبع متن استخراج‌شده دارند تا جست‌وجوی in_text قابل آزمایش باشد
    extracted_text: n === 3 ? 'در این فصل نسبت فلسفه‌ی علم و شناخت بررسی می‌شود.' : '',
    created_at: '2026-11-20T10:30:00Z',
    updated_at: '2026-11-20T10:30:00Z',
  }
}

// ۲۶ منبع (۳ صفحه با page_size پیش‌فرض ۱۰)
export const resources = Array.from({ length: 26 }, (_, i) => build(i))

// اشتراک‌های نمونه برای صفحه‌ی «حساب و اشتراک» (قرارداد بخش ۱)
// status ذخیره‌شده می‌ماند؛ وضعیت مؤثر در handlers محاسبه می‌شود.
// گروه‌ها فقط در پنل جنگو ساخته می‌شوند؛ endpoint مدیریت گروه نداریم (بخش ۲ قرارداد).
export const groups = [{ id: 1, name: 'پژوهشگران' }]

const resourceId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// تاریخ مجوزها نسبت به زمان اجرا ساخته می‌شود تا با گذشت زمان تست‌ها نشکنند.
const daysFromNow = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()

// مجوزهای اختصاصی نمونه (بخش ۲ قرارداد). شناسه‌ها تخت ذخیره می‌شوند و
// handlers آن‌ها را به شکل grantee/target خوانا برمی‌گرداند، مثل بک‌اند.
// مجوز ۵ منقضی، ۴ زمان‌بندی‌شده، ۳ فعال و ۲ لغوشده است.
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
    valid_from: daysFromNow(60),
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
]

export const subscriptions = [
  {
    id: 7,
    user_id: 3,
    plan: { id: 1, name: 'طرح ماهانه' },
    status: 'active',
    start_date: '2026-11-21T00:00:00Z',
    end_date: '2026-12-21T00:00:00Z',
  },
  {
    id: 5,
    user_id: 3,
    plan: { id: 2, name: 'طرح سالانه' },
    status: 'active',
    start_date: '2025-01-01T00:00:00Z',
    end_date: '2026-01-01T00:00:00Z',
  },
  {
    id: 8,
    user_id: 1,
    plan: { id: 2, name: 'طرح سالانه' },
    status: 'active',
    start_date: '2026-06-01T00:00:00Z',
    end_date: '2027-06-01T00:00:00Z',
  },
]
