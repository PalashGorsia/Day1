import type { ReactNode } from 'react';

const inline = (text: string, key: string): ReactNode[] =>
  text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong> : part,
  );

/** Tiny, safe formatter: paragraphs, "- " bullet lists and **bold**. No HTML injection. */
export function renderText(text: string): ReactNode {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      const items = list;
      blocks.push(<ul key={`ul-${blocks.length}`}>{items.map((l, i) => <li key={i}>{inline(l, `li${i}`)}</li>)}</ul>);
      list = [];
    }
  };
  text.split('\n').forEach((line, i) => {
    const m = line.match(/^\s*[-•*]\s+(.*)$/);
    if (m) list.push(m[1] ?? '');
    else {
      flush();
      if (line.trim()) blocks.push(<p key={`p-${i}`}>{inline(line, `p${i}`)}</p>);
    }
  });
  flush();
  return blocks;
}
