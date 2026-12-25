// منوی داشبورد. هر آیتم فقط برای نقش‌هایی دیده می‌شود که access آن را بپذیرد.
// منطق نقش یک جا و در roles.js است.

import { canManage, isAdmin } from './roles.js'

const ANYONE = () => true

export const MENU_SECTIONS = [
  {
    id: 'library',
    title: 'کتابخانه',
    items: [
      { to: '/dashboard', label: 'پیشخوان', description: 'نمای کلی حساب شما', end: true, access: ANYONE },
      { to: '/', label: 'فهرست منابع', description: 'جست‌وجو و مطالعه منابع کتابخانه', end: true, access: ANYONE },
      { to: '/resources/new', label: 'ثبت منبع', description: 'افزودن منبع جدید و بارگذاری فایل', access: canManage },
      { to: '/panel/bulk', label: 'ثبت گروهی', description: 'افزودن گروهی منابع از فایل CSV', access: canManage },
    ],
  },
  {
    id: 'admin',
    title: 'مدیریت',
    items: [
      { to: '/dashboard/users', label: 'کاربران و نقش‌ها', description: 'مدیریت حساب‌ها و نقش‌ها', access: isAdmin },
      { to: '/dashboard/grants', label: 'مجوزهای اختصاصی', description: 'اعطا و لغو دسترسی به منابع محدود', access: isAdmin },
      { to: '/dashboard/activity', label: 'سابقه عملیات', description: 'سابقه انتشار، بایگانی و تغییر سیاست', access: isAdmin },
      { to: '/dashboard/categories', label: 'دسته‌بندی‌ها', description: 'مدیریت درخت دسته‌بندی‌ها', access: isAdmin },
      { to: '/dashboard/tags', label: 'برچسب‌ها', description: 'مدیریت برچسب‌های منابع', access: isAdmin },
      { to: '/dashboard/reports', label: 'گزارش‌ها', description: 'نمای کلی مصرف و پرمراجعه‌ترین منابع', access: isAdmin },
    ],
  },
  {
    id: 'account',
    title: 'حساب من',
    items: [
      { to: '/dashboard/account', label: 'حساب شخصی', description: 'داشبورد، علاقه‌مندی‌ها و اشتراک‌های شما', access: ANYONE },
      { to: '/change-password', label: 'تغییر رمز', description: 'به‌روزرسانی رمز عبور حساب', access: ANYONE },
    ],
  },
]

// بخش‌های منوی مخصوص نقش کاربر. برای مهمان چیزی برنمی‌گردد.
export function menuSectionsFor(user) {
  if (!user) return []
  return MENU_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => item.access(user)),
  })).filter((section) => section.items.length > 0)
}
