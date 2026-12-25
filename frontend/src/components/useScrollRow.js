import { useCallback, useEffect, useRef, useState } from 'react'

/** اسکرول افقی RTL، همان رفتار Shelf: scrollLeft منفی و حرکت بدون انیمیشن اگر reduced-motion باشد. */
export default function useScrollRow(watch) {
  const rowRef = useRef(null)
  const [canPrev, setCanPrev] = useState(false)
  const [canNext, setCanNext] = useState(false)

  const updateArrows = useCallback(() => {
    const row = rowRef.current
    if (!row) return
    const maxScroll = Math.max(0, row.scrollWidth - row.clientWidth)
    const position = Math.abs(row.scrollLeft)
    setCanPrev(position > 1)
    setCanNext(position < maxScroll - 1)
  }, [])

  useEffect(() => {
    updateArrows()
    const row = rowRef.current
    if (!row) return undefined
    row.addEventListener('scroll', updateArrows, { passive: true })
    window.addEventListener('resize', updateArrows)
    return () => {
      row.removeEventListener('scroll', updateArrows)
      window.removeEventListener('resize', updateArrows)
    }
  }, [watch, updateArrows])

  function scrollRow(direction) {
    const row = rowRef.current
    if (!row) return
    const rtl = window.getComputedStyle(row).direction === 'rtl'
    const amount = row.clientWidth * 0.8
    const sign = direction === 'next' ? (rtl ? -1 : 1) : rtl ? 1 : -1
    const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    row.scrollBy({ left: sign * amount, behavior: reduceMotion ? 'auto' : 'smooth' })
  }

  return { rowRef, canPrev, canNext, scrollRow }
}
