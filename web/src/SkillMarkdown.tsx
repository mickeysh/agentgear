import type { ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Match inline code (`...`), bold (**...**), or links ([label](url))
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      out.push(text.slice(last, m.index));
    }
    if (m[1] !== undefined) {
      out.push(
        <code className="md-inline-code" key={`c-${key++}`}>
          {m[1]}
        </code>
      );
    } else if (m[2] !== undefined) {
      out.push(
        <strong className="md-strong" key={`b-${key++}`}>
          {m[2]}
        </strong>
      );
    } else if (m[3] !== undefined && m[4] !== undefined) {
      out.push(
        <a className="md-link" key={`a-${key++}`} href={m[4]} target="_blank" rel="noreferrer">
          {m[3]}
        </a>
      );
    }
    last = m.index + m[0].length;
  }

  if (last < text.length) {
    out.push(text.slice(last));
  }
  return out;
}

function stripFrontmatter(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n[\s\S]*?\n---\n?([\s\S]*)$/);
  return (match ? match[1] : normalized).trim();
}

export function SkillMarkdown({ content }: { content: string }) {
  const body = stripFrontmatter(content);
  const lines = body.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // consume closing ```
      blocks.push(
        <pre className="code-box" key={`pre-${key++}`}>
          {codeLines.join('\n')}
        </pre>
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const cls = level === 1 ? 'md-h1' : level === 2 ? 'md-h2' : 'md-h3';
      blocks.push(
        <div className={cls} key={`h-${key++}`}>
          {renderInline(heading[2].trim())}
        </div>
      );
      i++;
      continue;
    }

    // Unordered or ordered list block (including indented sub-items)
    if (/^\s*(?:[-*]|\d+\.)\s+/.test(line)) {
      const items: Array<{ indent: number; ordered: boolean; text: string }> = [];
      while (i < lines.length && /^\s*(?:[-*]|\d+\.)\s+/.test(lines[i])) {
        const lm = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
        if (lm) {
          items.push({ indent: lm[1].length, ordered: /\d+\./.test(lm[2]), text: lm[3] });
        }
        i++;
      }
      blocks.push(
        <ul className="md-list" key={`ul-${key++}`}>
          {items.map((item, idx) => (
            <li
              key={idx}
              className={item.indent >= 2 ? 'md-li-nested' : 'md-li'}
              style={item.indent >= 2 ? { marginLeft: Math.min(item.indent * 8, 32) } : undefined}
            >
              {renderInline(item.text)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*(?:[-*]|\d+\.)\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p className="md-p" key={`p-${key++}`}>
        {renderInline(paraLines.join(' '))}
      </p>
    );
  }

  return <div className="md-view">{blocks}</div>;
}
