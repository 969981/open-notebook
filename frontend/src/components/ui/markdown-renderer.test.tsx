import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'

import { MarkdownRenderer } from './markdown-renderer'

// Render as a non-English UI: the compact citation label must follow the
// locale instead of hard-coding the marker word.
vi.mock('@/lib/hooks/use-translation', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      (
        {
          'common.source': 'Quelle',
          'common.note': 'Notiz',
          'common.insight': 'Erkenntnis',
        } as Record<string, string>
      )[key] ?? key,
    language: 'de-DE',
    setLanguage: vi.fn(),
  }),
}))

describe('MarkdownRenderer', () => {
  it('renders basic markdown', () => {
    const { container } = render(<MarkdownRenderer>{'# Title\n\nSome **bold** text'}</MarkdownRenderer>)
    expect(container.querySelector('h1')?.textContent).toBe('Title')
    expect(container.querySelector('strong')?.textContent).toBe('bold')
  })

  it('highlights fenced code blocks for registered languages', () => {
    const { container } = render(
      <MarkdownRenderer>{'```python\ndef hello():\n    return 42\n```'}</MarkdownRenderer>
    )
    // PrismLight emits token spans when the grammar is registered; a plain
    // fallback would leave the code block without any token markup.
    expect(container.querySelectorAll('span[class*="token"]').length).toBeGreaterThan(0)
  })

  it('falls back to plain text for unknown languages without crashing', () => {
    const { container } = render(
      <MarkdownRenderer>{'```notalanguage\nsome content\n```'}</MarkdownRenderer>
    )
    expect(container.textContent).toContain('some content')
  })

  it.each([
    ['Korean', '**요일(일)**입니다', '요일(일)'],
    ['Chinese', '**注意：**请先备份数据。', '注意：'],
    ['Japanese', '**この文は強調されます。**次の文。', 'この文は強調されます。'],
  ])('bolds %s text when ** sits between punctuation and a CJK letter', (_, source, bold) => {
    const { container } = render(<MarkdownRenderer>{source}</MarkdownRenderer>)
    expect(container.querySelector('strong')?.textContent).toBe(bold)
  })

  it('renders inline code without a highlighter block', () => {
    const { container } = render(<MarkdownRenderer>{'Use `npm ci` here'}</MarkdownRenderer>)
    expect(container.querySelector('code')?.textContent).toBe('npm ci')
    expect(container.querySelectorAll('span[class*="token"]').length).toBe(0)
  })

  it('does not render the Markdown again when only the parent re-renders', () => {
    let paragraphRenders = 0
    const components = {
      p: ({ children }: { children?: React.ReactNode }) => {
        paragraphRenders++
        return <p>{children}</p>
      },
    }
    const Parent = ({ tick }: { tick: number }) => (
      <div data-tick={tick}>
        <MarkdownRenderer components={components}>{'Some text'}</MarkdownRenderer>
      </div>
    )

    const { rerender } = render(<Parent tick={0} />)
    rerender(<Parent tick={1} />)
    expect(paragraphRenders).toBe(1)

    rerender(<Parent tick={2} />)
    expect(paragraphRenders).toBe(1)
  })
})

describe('MarkdownRenderer citations', () => {
  it('renders [source:id] / [note:id] as clickable citations and reports the target', () => {
    const onReferenceClick = vi.fn()
    const { container } = render(
      <MarkdownRenderer onReferenceClick={onReferenceClick}>
        {'Taken from [source:abc123] and [note:xyz].'}
      </MarkdownRenderer>
    )

    const buttons = [...container.querySelectorAll('button')]
    expect(buttons.map((button) => button.textContent)).toEqual(['[Quelle]', '[Notiz]'])

    fireEvent.click(buttons[1])
    expect(onReferenceClick).toHaveBeenCalledWith('note', 'xyz')
  })

  it('renders a citation as an inert marker (no dead #ref anchor) without a handler', () => {
    const { container } = render(<MarkdownRenderer>{'Taken from [source:abc123].'}</MarkdownRenderer>)

    expect(container.querySelector('a')).toBeNull()
    expect(container.textContent).toContain('[Quelle]')
    // The raw marker with its id must be gone - that is the bug being fixed.
    expect(container.textContent).not.toContain('abc123')
  })

  it('leaves citation markers inside code spans and code blocks untouched', () => {
    const { container } = render(
      <MarkdownRenderer onReferenceClick={vi.fn()}>
        {'`[source:abc123]`\n\n```\n[source:abc123]\n```'}
      </MarkdownRenderer>
    )

    expect(container.querySelector('button')).toBeNull()
    expect(container.textContent?.match(/\[source:abc123\]/g)).toHaveLength(2)
  })

  it('keeps a caller-supplied link component (the chat numbers its own citations)', () => {
    const customLink = ({ children }: { children?: React.ReactNode }) => (
      <a data-testid="custom-link">{children}</a>
    )
    const { container } = render(
      <MarkdownRenderer components={{ a: customLink }}>{'[source:abc123]'}</MarkdownRenderer>
    )

    expect(container.querySelector('[data-testid="custom-link"]')?.textContent).toBe('[source]')
  })

  it('renders the localized label through the real link component', () => {
    const { container } = render(
      <MarkdownRenderer onReferenceClick={vi.fn()}>
        {'Taken from [source:abc123], [note:xyz] and [source_insight:q1].'}
      </MarkdownRenderer>
    )

    expect([...container.querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      '[Quelle]',
      '[Notiz]',
      '[Erkenntnis]',
    ])
    // The marker that carries the type is consumed, not leaked into the DOM.
    expect(container.querySelector('[data-citation]')).toBeNull()
  })

  it('keeps the numbered label the chat builds (only plugin citations are localized)', () => {
    const { container } = render(
      <MarkdownRenderer onReferenceClick={vi.fn()}>{'[1](#ref-source-abc123)'}</MarkdownRenderer>
    )

    expect(container.querySelector('button')?.textContent).toBe('1')
  })

  it('still renders ordinary links as links', () => {
    const { container } = render(
      <MarkdownRenderer onReferenceClick={vi.fn()}>{'[docs](https://example.com)'}</MarkdownRenderer>
    )

    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe('https://example.com')
    // Default anchor behaviour is preserved: no forced new tab on surfaces
    // that never had one.
    expect(link?.getAttribute('target')).toBeNull()
    expect(link?.getAttribute('rel')).toBeNull()
  })
})
