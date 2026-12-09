// نقش‌های قرارداد API. اگر نقش ناشناخته بیاید، خود مقدار نمایش داده می‌شود.
export const ROLE_LABELS = { admin: 'مدیر', librarian: 'کتابدار', user: 'کاربر' }

export const roleLabel = (user) => ROLE_LABELS[user?.role] ?? user?.role ?? ''

// «کتابدار/مدیر» یعنی librarian یا admin
export const canManage = (user) => user?.role === 'admin' || user?.role === 'librarian'
export const isAdmin = (user) => user?.role === 'admin'
