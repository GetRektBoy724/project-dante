/**
 * Minimal Markdown renderer for the in-app documentation.
 *
 * The docs live once, in docs/usage.md: GitHub renders that file natively and
 * the site serves the same copy, so the two can never disagree. Only the
 * subset the document uses is supported (headings, fenced code, tables,
 * lists, rules, inline code/bold/links); anything else falls through as text.
 *
 * Input is HTML-escaped BEFORE any transformation, so document content can
 * never inject markup.
 */

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function inline(text: string): string {
  // text is already escaped
  return text
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
}

function isTableSeparator(line: string): boolean {
  return /^\|[\s:|-]+\|$/.test(line.trim()) && line.includes("-");
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

export function renderMarkdown(md: string): string {
  const lines = escapeHtml(md).split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.trim() === "") {
      i++;
      continue;
    }

    // fenced code block
    const fence = /^```(\w*)/.exec(line.trim());
    if (fence) {
      const lang = fence[1] ?? "";
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i]!.trim())) {
        body.push(lines[i]!);
        i++;
      }
      i++; // closing fence
      const cls = lang ? ` class="language-${lang}"` : "";
      out.push(`<pre><code${cls}>${body.join("\n")}</code></pre>`);
      continue;
    }

    // heading — a trailing {#id} (Pandoc attribute syntax) becomes the anchor
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const attr = /\{#([A-Za-z][\w-]*)\}\s*$/.exec(heading[2]!);
      const id = attr ? ` id="${attr[1]}"` : "";
      const text = attr ? heading[2]!.slice(0, attr.index) : heading[2]!;
      out.push(`<h${level}${id}>${inline(text.trimEnd())}</h${level}>`);
      i++;
      continue;
    }

    // horizontal rule
    if (/^\s*---+\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // table
    if (line.trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const head = cells(line);
      i += 2; // header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        rows.push(cells(lines[i]!));
        i++;
      }
      const headHtml = head.map((c) => `<th>${inline(c)}</th>`).join("");
      const bodyHtml = rows
        .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
        .join("");
      out.push(`<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`);
      continue;
    }

    // unordered list
    if (/^\s*-\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*-\s+/.test(lines[i]!)) {
        items.push(inline(lines[i]!.replace(/^\s*-\s+/, "")));
        i++;
        // continuation lines belong to the item
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !/^\s*-\s+/.test(lines[i]!)) {
          items[items.length - 1] += " " + inline(lines[i]!.trim());
          i++;
        }
      }
      out.push(`<ul>${items.map((t) => `<li>${t}</li>`).join("")}</ul>`);
      continue;
    }

    // paragraph (consecutive non-empty, non-structured lines)
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !/^```/.test(lines[i]!.trim()) &&
      !/^#{1,6}\s+/.test(lines[i]!) &&
      !/^\s*---+\s*$/.test(lines[i]!) &&
      !lines[i]!.trim().startsWith("|") &&
      !/^\s*-\s+/.test(lines[i]!)
    ) {
      para.push(lines[i]!.trim());
      i++;
    }
    if (para.length > 0) out.push(`<p>${inline(para.join(" "))}</p>`);
  }

  return out.join("\n");
}
