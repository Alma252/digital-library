// منوی داشبورد. هر آیتم فقط برای نقش‌های فهرست‌شده دیده می‌شود.
// نقش‌ها از قرارداد API: admin، librarian، user.

const ALL = ['admin', 'librarian', 'user']

export const MENU_SECTIONS = [
  {
    id: 'library',
    title: 'کتابخانه',
    items: [
      { to: '/dashboard', label: 'پیشخوان', description: 'نمای کلی حساب شما', end: true, roles: ALL },
      { to: '/', label: 'فهرست منابع', description: 'جست‌وجو و مطالعه منابع کتابخانه', end: true, roles: ALL },
      { to: '/resources/new', label: 'ثبت منبع', description: 'افزودن منبع جدید و بارگذاری فایل', roles: ['admin', 'librarian'] },
    ],
  },
  {
    id: 'admin',
    title: 'مدیریت',
    items: [
      { to: '/dashboard/users', label: 'کاربران و نقش‌ها', description: 'مدیریت حساب‌ها و نقش‌ها', roles: ['admin'] },
      { to: '/dashboard/activity', label: 'لاگ عملیات', description: 'سابقه انتشار، بایگانی و تغییر سیاست', roles: ['admin'] },
    ],
  },
  {
    id: 'account',
    title: 'حساب من',
    items: [{ to: '/change-password', label: 'تغییر رمز', description: 'به‌روزرسانی رمز عبور حساب', roles: ALL }],
  },
]

// بخش‌های منوی مخصوص نقش کاربر. برای مهمان چیزی برنمی‌گردد.
export function menuSectionsFor(user) {
  if (!user) return []
  return MENU_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => item.roles.includes(user.role)),
  })).filter((section) => section.items.length > 0)
}
