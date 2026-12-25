import './avatar.css'

// عکس پروفایل در پاسخ کاربر آدرس ندارد. فقط has_avatar هست و تصویر از /auth/me/avatar/ گرفته می‌شود.
// اگر src آماده نباشد، حرف اول نام نشان داده می‌شود.
export const avatarOf = (user) => user?.avatar || user?.avatar_url || user?.photo || ''

export default function Avatar({ name = '', src = '', size = 40, className = '' }) {
  const initial = [...String(name).trim()][0]?.toUpperCase() ?? '؟'
  const style = { '--avatar-size': `${size}px` }
  if (src) {
    return <img className={`avatar ${className}`.trim()} src={src} alt="" style={style} />
  }
  return (
    <span className={`avatar ${className}`.trim()} style={style} aria-hidden="true">
      {initial}
    </span>
  )
}
