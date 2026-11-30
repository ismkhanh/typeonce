// Step 1: read a PDF with pdf.js. Keeps position and boldness for each text item,
// and the URL behind every link (a PDF often shows "Careem: rides, food, grocery"
// while the Play Store URL sits in a hidden link annotation).
import * as pdfjs from 'pdfjs-dist';
import type { PdfLink, TextItem } from './types';

export function setPdfWorker(url: string) {
  pdfjs.GlobalWorkerOptions.workerSrc = url;
}

export async function readPdf(data: ArrayBuffer): Promise<{ items: TextItem[]; links: PdfLink[] }> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const items: TextItem[] = [];
  const links: PdfLink[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    // Loading the operator list makes the real font names (for example "Calibri-Bold") available.
    try {
      await page.getOperatorList();
    } catch {
      /* fonts stay unknown; bold falls back to the style name */
    }
    const pageItems: TextItem[] = [];
    for (const it of content.items) {
      if (!('str' in it)) continue;
      let fontName = '';
      try {
        fontName = (page.commonObjs.get(it.fontName) as { name?: string } | undefined)?.name ?? '';
      } catch {
        fontName = '';
      }
      const style = (content.styles as Record<string, { fontFamily?: string }>)[it.fontName];
      const bold = /bold|black|heavy|semibold|demi/i.test(fontName) || /bold/i.test(style?.fontFamily ?? '');
      const item: TextItem = {
        text: it.str,
        x: it.transform[4],
        y: it.transform[5],
        width: it.width,
        height: it.height || Math.abs(it.transform[3]) || 10,
        bold,
        page: p,
        hasEOL: !!it.hasEOL,
      };
      pageItems.push(item);
    }
    items.push(...pageItems);
    try {
      const annotations = (await page.getAnnotations()) as { subtype?: string; url?: string; unsafeUrl?: string; rect?: number[] }[];
      for (const a of annotations) {
        const url = a.url ?? a.unsafeUrl;
        if (a.subtype !== 'Link' || !url || !a.rect || /^mailto:|^tel:/i.test(url)) continue;
        const [x1, y1, x2, y2] = a.rect;
        const inside = pageItems.filter((t) => t.text.trim() && t.x + t.width / 2 >= x1 - 2 && t.x + t.width / 2 <= x2 + 2 && t.y + t.height / 2 >= y1 - 3 && t.y <= y2 + 3);
        links.push({ url, text: inside.map((t) => t.text).join(' ').replace(/\s+/g, ' ').trim(), page: p });
      }
    } catch {
      /* no annotations */
    }
  }
  return { items, links };
}
