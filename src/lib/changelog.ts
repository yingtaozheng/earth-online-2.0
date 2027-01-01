// Turns CHANGELOG.md into the HTML of the public "What's new" page (changelog.html), so players can read the
// release notes without going to GitHub. Only the Markdown the changelog uses: version headings, section
// headings, bullet lists, links, **bold** and `code`. The Unreleased section and link definitions are left out.

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text: string): string {
  return escape(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

/** "1.6.0" → "v1-6-0", the anchor Settings links to. */
export const versionAnchor = (version: string) => `v${version.replace(/\./g, '-')}`;

export function renderChangelog(markdown: string): string {
  const out: string[] = [];
  let inList = false;
  let skipping = true; // everything before the first released version (title, intro, Unreleased)
  const closeList = () => {
    if (inList) out.push('</ul>');
    inList = false;
  };
  for (const raw of markdown.split('\n')) {
    const line = raw.trimEnd();
    const version = line.match(/^## \[(\d+\.\d+\.\d+)\](?: - (\S+))?/);
    if (version) {
      closeList();
      skipping = false;
      const [, number, date] = version;
      out.push(`<h2 id="${versionAnchor(number)}">${number}${date ? ` <span class="meta">${escape(date)}</span>` : ''}</h2>`);
      continue;
    }
    if (line.startsWith('## ')) {
      closeList();
      skipping = true; // Unreleased
      continue;
    }
    if (skipping || /^\[[^\]]+\]:\s/.test(line)) continue;
    if (line.startsWith('### ')) {
      closeList();
      out.push(`<h3>${inline(line.slice(4))}</h3>`);
    } else if (/^[-*] /.test(line)) {
      if (!inList) out.push('<ul>');
      inList = true;
      out.push(`<li>${inline(line.slice(2))}</li>`);
    } else if (/^\s+\S/.test(raw) && inList) {
      out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`);
    } else if (line.trim()) {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    } else {
      closeList();
    }
  }
  closeList();
  return out.join('\n');
}
