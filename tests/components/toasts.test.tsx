// @vitest-environment jsdom
// Messages: each has its words by themselves (what screen readers and tests look for) and can be closed by hand.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Toasts, toast } from '../../src/ui'

afterEach(cleanup)

it('closes one message and leaves the others', () => {
  render(<Toasts />)
  act(() => { toast('First.'); toast('Second.') })
  expect(screen.getByText('First.')).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: 'Close this message' })[0])
  expect(screen.queryByText('First.')).toBeNull()
  expect(screen.getByText('Second.')).toBeTruthy()
})
