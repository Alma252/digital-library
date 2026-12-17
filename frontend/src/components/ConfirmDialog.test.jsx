import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ConfirmDialog from './ConfirmDialog.jsx'

describe('ConfirmDialog', () => {
  it('هنگام busy دکمه‌ی انصراف غیرفعال است و پنجره بسته نمی‌شود', async () => {
    const onCancel = vi.fn()
    render(
      <ConfirmDialog title="حذف" busy onConfirm={() => {}} onCancel={onCancel}>
        <p>متن تأیید</p>
      </ConfirmDialog>,
    )

    expect(screen.getByRole('button', { name: 'در حال انجام…' })).toBeDisabled()
    const cancel = screen.getByRole('button', { name: 'انصراف' })
    expect(cancel).toBeDisabled()
    await userEvent.click(cancel)
    expect(onCancel).not.toHaveBeenCalled()
  })
})
