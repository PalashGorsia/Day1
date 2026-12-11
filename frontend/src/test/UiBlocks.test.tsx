import { fireEvent, render, screen } from '@testing-library/react'
import { UiBlockRenderer } from '../components/chat/blocks/UiBlockRenderer'

const appointment = {
  id: 1, appointmentCode: 'APT-ABCD2345', status: 'BOOKED', doctorId: 3, doctorName: 'Dr. Sarah Chen', specialization: 'Cardiology',
  consultationFee: 150, date: '2026-12-14', startTime: '09:30', endTime: '10:00', patientName: 'Pat Smith', patientPhone: '+1 555', createdAt: '', updatedAt: '',
}

describe('UiBlockRenderer', () => {
  it('shows a booking confirmation with the real appointment id', () => {
    render(<UiBlockRenderer block={{ type: 'appointment_confirmation', data: { action: 'booked', appointment } }} onAction={() => {}} />)
    expect(screen.getByText('Appointment booked')).toBeInTheDocument()
    expect(screen.getByText('APT-ABCD2345')).toBeInTheDocument()
    expect(screen.getByText('Dr. Sarah Chen')).toBeInTheDocument()
  })

  it('turns a slot click into a natural-language message', () => {
    const onAction = vi.fn()
    render(
      <UiBlockRenderer
        block={{ type: 'slot_picker', data: { doctorId: 3, doctorName: 'Dr. Sarah Chen', consultationFee: 150, days: [{ date: '2026-12-14', dayOfWeek: 'MONDAY', slots: [{ start: '09:00', end: '09:30' }, { start: '10:30', end: '11:00' }] }] } }}
        onAction={onAction}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '10:30' }))
    expect(onAction).toHaveBeenCalledWith("I'd like the 10:30 slot on 2026-12-14 with Dr. Sarah Chen (doctor #3).")
  })

  it('disables ordering out-of-stock products', () => {
    const onAction = vi.fn()
    const product = (id: number, stock: number) => ({ id, name: `Bouquet ${id}`, description: '', categoryId: 1, categoryName: 'Roses', price: 50, bouquet: true, occasions: ['birthday'], stock, reorderLevel: 5, inStock: stock > 0, active: true })
    render(<UiBlockRenderer block={{ type: 'product_list', data: { products: [product(1, 0), product(2, 9)], currency: 'USD' } }} onAction={onAction} />)
    const buttons = screen.getAllByRole('button', { name: 'Add to order' })
    expect(buttons[0]).toBeDisabled()
    fireEvent.click(buttons[1])
    expect(onAction).toHaveBeenCalledWith("I'd like 1 × Bouquet 2 (product #2).")
    expect(screen.getByText('Out of stock')).toBeInTheDocument()
  })

  it('ignores unknown block types', () => {
    const { container } = render(<UiBlockRenderer block={{ type: 'something_else', data: {} }} onAction={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })
})
