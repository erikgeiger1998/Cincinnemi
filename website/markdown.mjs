// A small Markdown renderer for the project's own README and guides, so that the website
// shows exactly what they say and cannot drift away from them. It understands what those
// files use: headings, paragraphs, lists, tables, code blocks, links, bold and inline code.

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The anchor GitHub gives a heading, so that links written for GitHub keep working. */
export const slug = (text) =>
  text
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');

export function createRenderer({ repo, pages }) {
  /** Points a link written for GitHub at the right place on the website or on GitHub. */
  const link = (target) => {
    if (/^(https?:|mailto:|#)/.test(target)) return target;
    const [path, hash] = target.split('#');
    const page = pages[path];
    if (page) return hash ? `${page}#${hash}` : page;
    return `${repo}/blob/main/${path}${hash ? `#${hash}` : ''}`;
  };

  const inline = (text) =>
    text
      .split(/(`[^`]+`)/)
      .map((part, index) => {
        if (index % 2) return `<code>${escape(part.slice(1, -1))}</code>`;
        return escape(part)
          .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
          .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,:;]|$)/g, '$1<em>$2</em>')
          .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label, target) => `<a href="${escape(link(target))}">${label}</a>`);
      })
      .join('');

  /** Turns Markdown into HTML. `shift` moves every heading that many levels up the page. */
  function render(markdown, { shift = 0 } = {}) {
    const lines = markdown.replace(/\r/g, '').split('\n');
    const out = [];
    const used = new Map();
    let i = 0;
    const startsBlock = (line, next) =>
      /^(```|#{1,6}\s|\s*[-*]\s|\s*\d+\.\s|<)/.test(line) || (/^\|/.test(line) && /^\|[\s:|-]+$/.test(next ?? ''));

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      if (line.startsWith('```')) {
        const code = [];
        i++;
        while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
        i++;
        out.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);
        continue;
      }
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        const level = Math.min(6, Math.max(2, heading[1].length - shift));
        let id = slug(heading[2]);
        const seen = used.get(id) ?? 0;
        used.set(id, seen + 1);
        if (seen) id += `-${seen + 1}`;
        out.push(`<h${level} id="${id}">${inline(heading[2])}</h${level}>`);
        i++;
        continue;
      }
      if (/^\|/.test(line) && /^\|[\s:|-]+$/.test(lines[i + 1] ?? '')) {
        const cells = (row) => row.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]));
        out.push(
          `<table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${rows
            .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table>`,
        );
        continue;
      }
      const list = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
      if (list) {
        const ordered = /\d/.test(list[2]);
        const start = ordered ? Number(list[2].replace('.', '')) : 1;
        const items = [];
        while (i < lines.length) {
          const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
          if (!item || /\d/.test(item[2]) !== ordered) break;
          let text = item[3];
          i++;
          // Lines that are indented further belong to the same item.
          while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s/.test(lines[i])) text += ` ${lines[i++].trim()}`;
          items.push(`<li>${inline(text)}</li>`);
        }
        out.push(ordered ? `<ol${start > 1 ? ` start="${start}"` : ''}>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
        continue;
      }
      if (line.startsWith('<')) {
        // Raw HTML in the README, such as its centred logo, is for GitHub's page only.
        while (i < lines.length && lines[i].trim()) i++;
        continue;
      }
      const paragraph = [];
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) paragraph.push(lines[i++].trim());
      if (!paragraph.length) paragraph.push(lines[i++].trim());
      out.push(`<p>${inline(paragraph.join(' '))}</p>`);
    }
    return out.join('\n');
  }

  /** Splits a document into its sections by heading, keeping the Markdown of each. */
  function sections(markdown, level) {
    const found = [];
    let current = null;
    let fenced = false;
    for (const line of markdown.replace(/\r/g, '').split('\n')) {
      if (line.startsWith('```')) fenced = !fenced;
      const match = !fenced && new RegExp(`^#{${level}}\\s+(.*)$`).exec(line);
      if (match) {
        current = { title: match[1].trim(), lines: [] };
        found.push(current);
      } else if (current) current.lines.push(line);
    }
    return found.map((section) => ({ title: section.title, body: section.lines.join('\n').trim() }));
  }

  return { render, sections, inline };
}
