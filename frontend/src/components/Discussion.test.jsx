import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { AuthProvider } from '../context/AuthContext.jsx'
import { clearTokens, setTokens } from '../api/tokens.js'
import { bookDiscussion } from '../api/discussion.js'
import Discussion from './Discussion.jsx'

const id = '00000000-0000-4000-8000-000000000001'
function show(userId) {
  clearTokens()
  if (userId) setTokens({ access: 'mock-access-' + userId })
  return render(<MemoryRouter><AuthProvider><Discussion id={id} request={bookDiscussion} /></AuthProvider></MemoryRouter>)
}

it('persists a reader comment and marks the admin reply for a guest', async () => {
  const reader = show(3)
  await userEvent.type(await screen.findByLabelText('نظر شما'), 'فصل دوم را دوست داشتم')
  await userEvent.click(screen.getByText('ثبت نظر'))
  expect(await screen.findByText('فصل دوم را دوست داشتم')).toBeVisible()
  expect(screen.queryByText('پاسخ به نظر')).toBeNull()
  reader.unmount()
  const admin = show(1)
  await userEvent.click(await screen.findByText('پاسخ به نظر'))
  await userEvent.type(screen.getByLabelText(/پاسخ رسمی/), 'سپاس')
  await userEvent.click(screen.getByText('ارسال پاسخ'))
  expect(await screen.findByText('پاسخ مدیر')).toBeVisible()
  admin.unmount()
  show()
  expect((await screen.findByText('سپاس')).closest('.opinion')).toHaveClass('opinion--staff')
  expect(screen.queryByRole('textbox')).toBeNull()
})
