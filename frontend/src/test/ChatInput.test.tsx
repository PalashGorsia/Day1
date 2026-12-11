import { fireEvent, render, screen } from '@testing-library/react'
import { ChatInput } from '../components/chat/ChatInput'

describe('ChatInput', () => {
  it('sends on Enter and keeps Shift+Enter for new lines', () => {
    const onSend = vi.fn()
    render(<ChatInput onSend={onSend} sendOnEnter placeholder="Type" />)
    const box = screen.getByLabelText('Message')
    fireEvent.change(box, { target: { value: 'Book a cardiologist' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledWith('Book a cardiologist')
    expect(box).toHaveValue('')
  })

  it('does not send blank messages or while disabled', () => {
    const onSend = vi.fn()
    const { rerender } = render(<ChatInput onSend={onSend} sendOnEnter placeholder="Type" />)
    fireEvent.click(screen.getByLabelText('Send message'))
    expect(onSend).not.toHaveBeenCalled()
    rerender(<ChatInput onSend={onSend} sendOnEnter disabled placeholder="Type" />)
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'hi' } })
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
  })
})
