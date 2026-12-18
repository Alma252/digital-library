import { describe, expect, it, vi } from 'vitest'
import { saveBlob } from './files.js'

describe('saveBlob', () => {
  it('object URL را بعد از ۱۰۰۰ میلی‌ثانیه آزاد می‌کند', () => {
    vi.useFakeTimers()
    URL.createObjectURL = vi.fn(() => 'blob:download')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      saveBlob(new Blob(['x'], { type: 'application/pdf' }), 'book.pdf')
      expect(click).toHaveBeenCalledOnce()
      expect(URL.revokeObjectURL).not.toHaveBeenCalled()
      vi.advanceTimersByTime(999)
      expect(URL.revokeObjectURL).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:download')
    } finally {
      click.mockRestore()
      vi.useRealTimers()
    }
  })
})
