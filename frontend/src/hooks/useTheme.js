import { useCallback, useEffect, useState } from 'react'

const KEY = 'theme'
const QUERY = '(prefers-color-scheme: dark)'

function readChoice() {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

// در jsdom (تست‌ها) matchMedia وجود ندارد
const getMedia = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(QUERY) : null)

export default function useTheme() {
  // choice: انتخاب کاربر؛ null یعنی هنوز انتخاب نکرده و تم سیستم اعمال می‌شود
  const [choice, setChoice] = useState(readChoice)
  const [systemDark, setSystemDark] = useState(() => getMedia()?.matches ?? false)

  useEffect(() => {
    const media = getMedia()
    if (!media) return undefined
    const onChange = (event) => setSystemDark(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    const root = document.documentElement
    if (choice) root.setAttribute('data-theme', choice)
    else root.removeAttribute('data-theme')
    try {
      if (choice) localStorage.setItem(KEY, choice)
    } catch {
      // حالت خصوصی مرورگر: فقط ذخیره نمی‌شود
    }
  }, [choice])

  const theme = choice ?? (systemDark ? 'dark' : 'light')
  const toggle = useCallback(() => setChoice(theme === 'dark' ? 'light' : 'dark'), [theme])

  return { theme, toggle }
}