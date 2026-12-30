import type { BookMeta, ReadingNote } from '../types/reader';

/** 段落渲染切分後的文字片段 */
export interface HighlightSegment {
  text: string;
  noteId?: string;
}

/**
 * 依據目前段落文字，重新校準一筆選詞筆記的 [start, end) 區間
 * 若原文更新後字元有平移，會自動尋找最接近原位置的相同詞句；找不到時回傳 null
 */
export function resolveNoteSpan(
  note: ReadingNote,
  paragraphText: string
): { start: number; end: number } | null {
  if (
    note.startOffset === null ||
    note.endOffset === null ||
    !note.selectedText
  ) {
    return null;
  }

  const len = paragraphText.length;
  const { startOffset, endOffset, selectedText } = note;

  // 1. 原偏移量完全吻合，直接採用
  if (
    startOffset >= 0 &&
    endOffset <= len &&
    endOffset > startOffset &&
    paragraphText.slice(startOffset, endOffset) === selectedText
  ) {
    return { start: startOffset, end: endOffset };
  }

  // 2. 原文微調造成偏移量平移時，在同段落內搜尋距離原位置最近的相同詞句
  let bestPos = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  let searchFrom = 0;

  while (searchFrom < len) {
    const hit = paragraphText.indexOf(selectedText, searchFrom);
    if (hit === -1) break;
    const dist = Math.abs(hit - startOffset);
    if (dist < bestDist) {
      bestDist = dist;
      bestPos = hit;
    }
    searchFrom = hit + 1;
  }

  if (bestPos !== -1) {
    return { start: bestPos, end: bestPos + selectedText.length };
  }

  return null;
}

/**
 * 將段落文字與該段所有選詞筆記切成連續無遺漏的文字片段陣列
 * 支援同一段多個畫線筆記，並安全處理任何重疊區間
 */
export function buildParagraphSegments(
  paragraphText: string,
  notes: ReadingNote[]
): HighlightSegment[] {
  const spans: Array<{
    start: number;
    end: number;
    noteId: string;
  }> = [];

  for (const n of notes) {
    const span = resolveNoteSpan(n, paragraphText);
    if (span) {
      spans.push({
        start: span.start,
        end: span.end,
        noteId: n.id,
      });
    }
  }

  if (spans.length === 0) {
    return [{ text: paragraphText }];
  }

  spans.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    return a.end - b.end;
  });

  const boundaries = new Set<number>([0, paragraphText.length]);
  for (const s of spans) {
    boundaries.add(s.start);
    boundaries.add(s.end);
  }
  const points = Array.from(boundaries).sort((a, b) => a - b);

  const segments: HighlightSegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i];
    const segEnd = points[i + 1];
    if (segEnd <= segStart) continue;

    const owner = spans.find((s) => s.start <= segStart && s.end >= segEnd);
    const slice = paragraphText.slice(segStart, segEnd);
    const prev = segments[segments.length - 1];
    if (prev && prev.noteId === owner?.noteId) {
      prev.text += slice;
    } else {
      segments.push({
        text: slice,
        noteId: owner?.noteId,
      });
    }
  }

  return segments;
}

/**
 * 將本書標記筆記整理成乾淨的 Markdown 修正清單（含章節標題與原檔名）
 */
export function formatNotesAsMarkdown(
  book: BookMeta,
  notes: ReadingNote[]
): string {
  const sorted = [...notes].sort((a, b) => {
    if (a.chapterIndex !== b.chapterIndex) return a.chapterIndex - b.chapterIndex;
    if (a.paragraphIndex !== b.paragraphIndex) {
      return a.paragraphIndex - b.paragraphIndex;
    }
    return (a.startOffset ?? 0) - (b.startOffset ?? 0);
  });

  const lines: string[] = [
    `# 《${book.title}》閱讀標記與校對筆記（共 ${sorted.length} 筆）`,
    '',
  ];

  let currentGroupKey = '';
  let indexInChapter = 0;

  for (const item of sorted) {
    const groupKey = `${item.chapterIndex}::${item.chapterKey}`;
    if (groupKey !== currentGroupKey) {
      if (currentGroupKey !== '') lines.push('');
      currentGroupKey = groupKey;
      indexInChapter = 0;
      const sourceLabel = item.chapterKey ? `（${item.chapterKey}）` : '';
      lines.push(`## ${item.chapterTitle}${sourceLabel}`);
    }

    indexInChapter++;
    const changedTag = item.textChanged ? '（原文已更動）' : '';

    if (item.selectedText) {
      lines.push(`${indexInChapter}. \`${item.selectedText}\`${changedTag}`);
    } else {
      lines.push(`${indexInChapter}. （整段標記）${changedTag}`);
    }

    lines.push(`   - 原文：${item.paragraphText}`);
    if (item.note.trim()) {
      lines.push(`   - 備註：${item.note.trim()}`);
    }
  }

  return lines.join('\n').trim() + '\n';
}
