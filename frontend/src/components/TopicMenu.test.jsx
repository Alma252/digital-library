import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { expect, it } from 'vitest'
import TopicMenu from './TopicMenu.jsx'

function Destination() {
  const { search, hash } = useLocation()
  return <output>{new URLSearchParams(search).getAll('category').join(',') + hash}</output>
}

it('opens, searches normalized names, includes descendants and closes with Escape', async () => {
  render(<MemoryRouter><TopicMenu /><Destination /></MemoryRouter>)
  const menu = screen.getByRole('button', { name: 'دسته‌بندی‌ها' })
  await userEvent.click(menu)
  await userEvent.click(await screen.findByRole('link', { name: 'ادبیات' }))
  expect(screen.getByText('1,6,7,9#books')).toBeVisible()
  expect(menu).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(menu)
  await userEvent.type(screen.getByRole('searchbox'), 'كامپيوتر')
  expect(await screen.findByText('علوم کامپیوتر')).toBeVisible()
  expect(screen.queryByText('ادبیات')).toBeNull()
  await userEvent.keyboard('{Escape}')
  expect(menu).toHaveFocus()
  await userEvent.click(menu)
  await userEvent.click(await screen.findByRole('link', { name: 'شعر' }))
  expect(screen.getByText('7,9#books')).toBeVisible()
})
