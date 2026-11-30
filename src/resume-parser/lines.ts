// Steps 1 and 2: turn PDF text items (or plain text) into lines.
// Our own implementation of the published OpenResume approach, under Apache-2.0.
import type { Line, TextItem } from './types';

/**
 * Join text items into lines, the way people read a resume.
 * A new line starts when pdf.js marks an end of line or the item moves down the page.
 * Pieces that sit close together (a phone number split in three) are joined without a space.
 */
export function linesFromItems(items: TextItem[]): Line[] {
  const real = items.filter((i) => i.text.trim() || i.hasEOL);
  if (!real.length) return [];
  const textItems = real.filter((i) => i.text.trim() && !i.bold);
  const chars = textItems.reduce((n, i) => n + i.text.length, 0);
  const avgCharWidth = chars ? textItems.reduce((w, i) => w + i.width, 0) / chars : 5;

  type Run = { items: TextItem[]; y: number; page: number; height: number };
  const runs: Run[] = [];
  let cur: Run | null = null;
  let breakNext = false;
  for (const it of real) {
    const sameLine = cur && !breakNext && it.page === cur.page && Math.abs(it.y - cur.y) <= Math.max(2, cur.height * 0.5);
    if (!sameLine) {
      if (it.text.trim()) {
        cur = { items: [it], y: it.y, page: it.page, height: it.height || 10 };
        runs.push(cur);
      } else cur = null;
    } else if (it.text.trim()) cur!.items.push(it);
    breakNext = it.hasEOL;
  }

  const lines: Line[] = [];
  let prev: Run | null = null;
  for (const run of runs) {
    const sorted = [...run.items].sort((a, b) => a.x - b.x);
    let text = '';
    let pieces = 0;
    let lastEnd = -Infinity;
    for (const it of sorted) {
      const gap = it.x - lastEnd;
      if (text && gap > avgCharWidth * 0.5 && !text.endsWith(' ') && !it.text.startsWith(' ')) {
        text += ' ';
        pieces++;
      } else if (!text) pieces = 1;
      text += it.text;
      lastEnd = it.x + it.width;
    }
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const letters = sorted.filter((i) => i.text.trim());
    lines.push({
      text: clean,
      bold: letters.length > 0 && letters.every((i) => i.bold),
      gapAbove: prev && prev.page === run.page ? Math.max(0, prev.y - run.y) : 0,
      page: run.page,
      singleItem: pieces <= 1,
    });
    prev = run;
  }
  return lines;
}

/** Plain text input (pasted or .txt). Blank lines count as a bigger gap. */
export function linesFromText(text: string): Line[] {
  const out: Line[] = [];
  let blank = 0;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    // In a short header line, a wide gap separates columns ("DHL Supply Chain      Jebel Ali, UAE").
    const short = raw.trim().split(/\s+/).length <= 16 && !/^\s*[\u25CF\u2022*\-]/.test(raw);
    const t = (short ? raw.trim().replace(/\s{3,}(?![|\u2022\u00B7])(?<![|\u2022\u00B7]\s{3,})/g, ' | ') : raw).replace(/\s+/g, ' ').trim();
    if (!t) {
      blank++;
      continue;
    }
    out.push({ text: t, bold: false, gapAbove: 12 + blank * 12, page: 1, singleItem: true });
    blank = 0;
  }
  return out;
}
