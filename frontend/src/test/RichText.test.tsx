import { render, screen } from '@testing-library/react'
import { RichText } from '../components/chat/RichText'

describe('RichText', () => {
  it('renders bold text and lists', () => {
    const { container } = render(<RichText text={'Here are options:\n- **Dr. Chen** at 09:00\n- Dr. Okafor\n\n1. first\n2. second'} />)
    expect(screen.getByText('Dr. Chen').tagName).toBe('STRONG')
    expect(container.querySelectorAll('ul li')).toHaveLength(2)
    expect(container.querySelectorAll('ol li')).toHaveLength(2)
  })

  it('never renders raw HTML from model output', () => {
    const { container } = render(<RichText text={'<img src=x onerror="alert(1)"> <script>alert(1)</script>'} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('<img src=x')
  })
})
