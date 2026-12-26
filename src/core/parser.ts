import JSZip from 'jszip';
import type {
  BookManifestJson,
  ContentBlock,
  ParsedBookData,
} from '../types/reader';

const SUPPORTED_TEXT_EXT = /\.(md|markdown|txt)$/i;

/**
 * 自然數字排序比較函式
 * 確保 1-2.md 排在 1-10.md 之前，不受一般字典序干擾
 */
export function naturalCompare(a: string, b: string): number {
  const tokensA = a.split(/(\d+)/);
  const tokensB = b.split(/(\d+)/);
  const len = Math.max(tokensA.length, tokensB.length);

  for (let i = 0; i < len; i++) {
    const partA = tokensA[i];
    const partB = tokensB[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;

    const isNumA = /^\d+$/.test(partA);
    const isNumB = /^\d+$/.test(partB);

    if (isNumA && isNumB) {
      const diff = Number(partA) - Number(partB);
      if (diff !== 0) return diff;
      // 數值相同時（如 01 與 1），以原字串長度穩定排序
      if (partA.length !== partB.length) return partA.length - partB.length;
    } else {
      const cmp = partA.localeCompare(partB, 'zh-Hant');
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

/** 去除副檔名，取得乾淨的檔名 */
export function stripExtension(filename: string): string {
  const base = filename.split('/').pop() ?? filename;
  return base.replace(/\.[^.]+$/, '').trim() || '未命名文件';
}

/** 依書名產生穩定的 bookKey（供同名更新對齊用） */
export function normalizeBookKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[\\/:*?"<>|]/g, '');
}

/** 依書名雜湊出穩定的封面色彩索引 */
export function hashStringToIndex(str: string, modulo: number): number {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % modulo;
}

/**
 * 將位元組解碼為文字
 * 優先嘗試嚴格 UTF-8，若含舊檔編碼則依序回退 UTF-16LE / Big5
 */
export function decodeBytes(bytes: Uint8Array): string {
  // 偵測 UTF-16 BOM
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes).replace(/^\uFEFF/, '');
    }
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.replace(/^\uFEFF/, '');
  } catch {
    // 非標準 UTF-8 時嘗試繁中常見的 Big5
    try {
      return new TextDecoder('big5').decode(bytes).replace(/^\uFEFF/, '');
    } catch {
      return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    }
  }
}

/** 判斷單行是否為 Markdown 場景分隔線（--- / *** / ___） */
function isDividerLine(trimmed: string): boolean {
  return /^([-*_])\s*\1\s*\1[\s\-*_]*$/.test(trimmed);
}

/**
 * 將單一章節純文字解析為結構化 ContentBlock[]
 * 支援：# 主標題、## 副標題、--- 場景分隔線、> 引文區塊、空行分段
 */
export function parseSectionBlocks(
  rawText: string,
  fallbackHeading?: string
): { blocks: ContentBlock[]; extractedTitle?: string; charCount: number } {
  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const rawBlocks: Array<{ type: ContentBlock['type']; text: string }> = [];
  let extractedTitle: string | undefined;

  let paraBuffer: string[] = [];
  let quoteBuffer: string[] = [];

  const flushParagraph = () => {
    if (paraBuffer.length === 0) return;
    // 若連續多行沒空行，每行獨立成段較符合中文小說排版習慣
    for (const line of paraBuffer) {
      const cleaned = line.trim();
      if (cleaned) {
        rawBlocks.push({ type: 'paragraph', text: cleaned });
      }
    }
    paraBuffer = [];
  };

  const flushQuote = () => {
    if (quoteBuffer.length === 0) return;
    const joined = quoteBuffer.join('\n').trim();
    if (joined) {
      rawBlocks.push({ type: 'quote', text: joined });
    }
    quoteBuffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed === '') {
      flushParagraph();
      flushQuote();
      continue;
    }

    // 引用區塊（> 開頭）
    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      flushParagraph();
      quoteBuffer.push(quoteMatch[1]);
      continue;
    } else {
      flushQuote();
    }

    // 一級標題（# 標題）
    const h1Match = /^#\s+(.+)$/.exec(trimmed);
    if (h1Match) {
      flushParagraph();
      const titleText = h1Match[1].trim();
      if (!extractedTitle) extractedTitle = titleText;
      rawBlocks.push({ type: 'heading1', text: titleText });
      continue;
    }

    // 二級標題（## 標題）
    const h2Match = /^##+\s+(.+)$/.exec(trimmed);
    if (h2Match) {
      flushParagraph();
      const titleText = h2Match[1].trim();
      if (!extractedTitle) extractedTitle = titleText;
      rawBlocks.push({ type: 'heading2', text: titleText });
      continue;
    }

    // 場景分隔線
    if (isDividerLine(trimmed)) {
      flushParagraph();
      rawBlocks.push({ type: 'divider', text: '' });
      continue;
    }

    paraBuffer.push(trimmed);
  }

  flushParagraph();
  flushQuote();

  // 若整節沒有標題區塊但有 fallbackHeading，補上主標題讓開頭版面完整
  if (
    fallbackHeading &&
    (rawBlocks.length === 0 ||
      (rawBlocks[0].type !== 'heading1' && rawBlocks[0].type !== 'heading2'))
  ) {
    rawBlocks.unshift({ type: 'heading1', text: fallbackHeading });
  }

  let charCount = 0;
  const blocks: ContentBlock[] = rawBlocks.map((b, idx) => {
    charCount += b.text.length;
    return { index: idx, type: b.type, text: b.text };
  });

  return { blocks, extractedTitle, charCount };
}

/**
 * 解析單一 .md 或 .txt 檔案為完整書籍結構
 * 完全依賴 Markdown 的 # / ## 標題切分章節，不寫死「章／節」等特定字詞
 */
export function parseSingleTextBook(
  filename: string,
  rawText: string,
  sourceType: 'md' | 'txt'
): ParsedBookData {
  const defaultTitle = stripExtension(filename);
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  // 統計 H1（# ）與 H2（## ）出現位置
  const h1Indices: number[] = [];
  const h2Indices: number[] = [];
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (/^#\s+.+/.test(trimmed)) h1Indices.push(idx);
    else if (/^##\s+.+/.test(trimmed)) h2Indices.push(idx);
  });

  let bookTitle = defaultTitle;
  const chapters: ParsedBookData['chapters'] = [];

  // 情況 1：只有一個開頭的 # 當總書名，底下有多個 ## 作為各章節
  if (h1Indices.length === 1 && h2Indices.length >= 2 && h1Indices[0] < h2Indices[0]) {
    bookTitle = lines[h1Indices[0]].trim().replace(/^#\s+/, '').trim() || defaultTitle;
    const preText = lines.slice(h1Indices[0] + 1, h2Indices[0]).join('\n').trim();
    if (preText) {
      const parsed = parseSectionBlocks(preText, '前言');
      chapters.push({
        key: 'preface',
        title: '前言',
        blocks: parsed.blocks,
        charCount: parsed.charCount,
      });
    }

    for (let i = 0; i < h2Indices.length; i++) {
      const start = h2Indices[i];
      const end = i + 1 < h2Indices.length ? h2Indices[i + 1] : lines.length;
      const chunk = lines.slice(start, end).join('\n');
      const secTitle = lines[start].trim().replace(/^##\s+/, '').trim();
      // 將每章的 ## 升格為主標題顯示
      const upgraded = chunk.replace(/^\s*##\s+/, '# ');
      const parsed = parseSectionBlocks(upgraded, secTitle);
      chapters.push({
        key: `sec-${i + 1}`,
        title: secTitle,
        blocks: parsed.blocks,
        charCount: parsed.charCount,
      });
    }
  }
  // 情況 2：有多個 # 標題，且每個 # 下面以 ## 分節（兩層樹狀結構）
  else if (h1Indices.length >= 2 && h2Indices.length >= h1Indices.length) {
    // 檢查是否每個 H1 與下一個 H2 之間沒有大量正文（代表 H1 是純分組大標）
    const h1IsGroup = h1Indices.every((h1Idx) => {
      const nextH2 = h2Indices.find((h2Idx) => h2Idx > h1Idx);
      if (nextH2 === undefined) return false;
      const between = lines.slice(h1Idx + 1, nextH2).join('').trim();
      return between.length < 80;
    });

    if (h1IsGroup) {
      let currentGroup = '';
      let h1Ptr = 0;
      for (let i = 0; i < h2Indices.length; i++) {
        const start = h2Indices[i];
        while (h1Ptr < h1Indices.length && h1Indices[h1Ptr] < start) {
          currentGroup = lines[h1Indices[h1Ptr]].trim().replace(/^#\s+/, '').trim();
          h1Ptr++;
        }
        const nextBoundaryCandidates = [
          i + 1 < h2Indices.length ? h2Indices[i + 1] : lines.length,
          h1Ptr < h1Indices.length ? h1Indices[h1Ptr] : lines.length,
        ];
        const end = Math.min(...nextBoundaryCandidates);
        const secTitle = lines[start].trim().replace(/^##\s+/, '').trim();
        const chunk = lines.slice(start, end).join('\n').replace(/^\s*##\s+/, '# ');
        const parsed = parseSectionBlocks(chunk, secTitle);
        chapters.push({
          key: `${currentGroup}/${secTitle}-${i + 1}`,
          title: secTitle,
          group: currentGroup || undefined,
          blocks: parsed.blocks,
          charCount: parsed.charCount,
        });
      }
    } else {
      // H1 本身就是各章節，內部的 H2 保留為副標題
      splitByH1(lines, h1Indices, chapters);
    }
  }
  // 情況 3：標準多個 # 標題，每個 # 切為一章
  else if (h1Indices.length >= 1) {
    splitByH1(lines, h1Indices, chapters);
  }
  // 情況 4：完全沒有 # 標題的純文字檔，整篇作為單章
  else {
    const parsed = parseSectionBlocks(normalized, defaultTitle);
    chapters.push({
      key: 'single',
      title: defaultTitle,
      blocks: parsed.blocks,
      charCount: parsed.charCount,
    });
  }

  return {
    bookKey: normalizeBookKey(bookTitle),
    title: bookTitle,
    sourceType,
    chapters,
  };
}

function splitByH1(
  lines: string[],
  h1Indices: number[],
  out: ParsedBookData['chapters']
): void {
  // 若第一個 # 之前還有非空文字，收為「序」
  const preText = lines.slice(0, h1Indices[0]).join('\n').trim();
  if (preText) {
    const parsed = parseSectionBlocks(preText, '序');
    out.push({
      key: 'preface',
      title: '序',
      blocks: parsed.blocks,
      charCount: parsed.charCount,
    });
  }

  for (let i = 0; i < h1Indices.length; i++) {
    const start = h1Indices[i];
    const end = i + 1 < h1Indices.length ? h1Indices[i + 1] : lines.length;
    const secTitle = lines[start].trim().replace(/^#\s+/, '').trim();
    const chunk = lines.slice(start, end).join('\n');
    const parsed = parseSectionBlocks(chunk, secTitle);
    out.push({
      key: `ch-${i + 1}-${secTitle}`,
      title: secTitle,
      blocks: parsed.blocks,
      charCount: parsed.charCount,
    });
  }
}

/** 過濾 ZIP 或資料夾中的系統隱藏垃圾檔 */
function isIgnoredPath(path: string): boolean {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0) return true;
  for (const part of parts) {
    if (
      part === '__MACOSX' ||
      part.startsWith('.') ||
      part === 'Thumbs.db' ||
      part === 'desktop.ini'
    ) {
      return true;
    }
  }
  return false;
}

/** 兼容所有行動瀏覽器與 WebView 的位元組讀取函式 */
async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('讀取檔案失敗'));
    reader.readAsArrayBuffer(file);
  });
}

/** 檢查位元組開頭是否為 ZIP 壓縮檔簽章（PK\x03\x04 或空壓縮檔 PK\x05\x06） */
function hasZipMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

/**
 * 解析 .zip 書包（內含多散檔 .md/.txt 與選填 book.json）
 */
export async function parseZipBook(
  file: File,
  preloadedBuffer?: ArrayBuffer
): Promise<ParsedBookData> {
  const buffer = preloadedBuffer ?? (await readFileAsArrayBuffer(file));
  const zip = await JSZip.loadAsync(buffer);

  // 收集所有有效檔案路徑
  const allEntries: Array<{ rawPath: string; entry: JSZip.JSZipObject }> = [];
  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    if (isIgnoredPath(relativePath)) return;
    allEntries.push({ rawPath: relativePath.replace(/\\/g, '/'), entry });
  });

  if (allEntries.length === 0) {
    throw new Error('壓縮檔內沒有可讀取的文字檔');
  }

  // 若所有檔案都包在同一個最外層資料夾下（例如直接壓整個「譯稿/」資料夾），自動剝離外層路徑
  const firstSegments = new Set(
    allEntries.map((item) => {
      const idx = item.rawPath.indexOf('/');
      return idx === -1 ? '' : item.rawPath.slice(0, idx);
    })
  );
  let stripPrefix = '';
  if (firstSegments.size === 1) {
    const onlySeg = Array.from(firstSegments)[0];
    if (onlySeg) {
      stripPrefix = `${onlySeg}/`;
    }
  }

  const normalizedEntries = allEntries.map((item) => ({
    path: stripPrefix ? item.rawPath.slice(stripPrefix.length) : item.rawPath,
    entry: item.entry,
  }));

  const defaultTitle = stripExtension(file.name);

  // 檢查是否附帶選填的 book.json
  const manifestItem = normalizedEntries.find(
    (item) => item.path.toLowerCase() === 'book.json'
  );
  let manifest: BookManifestJson | null = null;
  if (manifestItem) {
    try {
      const manifestBytes = await manifestItem.entry.async('uint8array');
      const manifestText = decodeBytes(manifestBytes);
      manifest = JSON.parse(manifestText) as BookManifestJson;
    } catch {
      // book.json 格式異常時平滑降級為自動解析，不中斷匯入
      manifest = null;
    }
  }

  const fileMap = new Map<string, JSZip.JSZipObject>();
  for (const item of normalizedEntries) {
    fileMap.set(item.path, item.entry);
  }

  const chapters: ParsedBookData['chapters'] = [];

  // 1. 優先使用 book.json 定義的章節順序與分組
  if (manifest?.chapters && manifest.chapters.length > 0) {
    for (const ch of manifest.chapters) {
      const normalizedTarget = ch.file.replace(/\\/g, '/').replace(/^\.\//, '');
      const entry = fileMap.get(normalizedTarget);
      if (!entry) continue;
      const bytes = await entry.async('uint8array');
      const text = decodeBytes(bytes);
      const fallbackTitle = ch.title || stripExtension(normalizedTarget);
      const parsed = parseSectionBlocks(text, fallbackTitle);
      chapters.push({
        key: normalizedTarget,
        title: ch.title || parsed.extractedTitle || fallbackTitle,
        group: ch.group || undefined,
        blocks: parsed.blocks,
        charCount: parsed.charCount,
      });
    }
  }

  // 2. 若無 book.json 或清單為空，自動收集所有 .md / .txt 並做自然數字排序
  if (chapters.length === 0) {
    const textEntries = normalizedEntries
      .filter((item) => SUPPORTED_TEXT_EXT.test(item.path))
      .sort((a, b) => naturalCompare(a.path, b.path));

    if (textEntries.length === 0) {
      throw new Error('壓縮檔內找不到 .md 或 .txt 檔案');
    }

    // 偵測是否存在子資料夾，若有則以子資料夾名稱作為目錄分組
    const hasSubfolders = textEntries.some((item) => item.path.includes('/'));

    for (const item of textEntries) {
      const bytes = await item.entry.async('uint8array');
      const text = decodeBytes(bytes);
      const fallbackTitle = stripExtension(item.path);
      const parsed = parseSectionBlocks(text, fallbackTitle);

      let group: string | undefined;
      if (hasSubfolders) {
        const slashIdx = item.path.indexOf('/');
        group = slashIdx > 0 ? item.path.slice(0, slashIdx) : '其他';
      }

      chapters.push({
        key: item.path,
        title: parsed.extractedTitle || fallbackTitle,
        group,
        blocks: parsed.blocks,
        charCount: parsed.charCount,
      });
    }
  }

  const bookTitle = manifest?.title?.trim() || defaultTitle;
  const bookKey = manifest?.id?.trim() || normalizeBookKey(bookTitle);

  return {
    bookKey,
    title: bookTitle,
    author: manifest?.author?.trim() || undefined,
    sourceType: 'zip',
    chapters,
  };
}

/**
 * 將多個手動選取的散檔（.md / .txt，可選含 book.json）組裝成一本書
 */
export async function parseMultiFilesAsBook(
  files: File[],
  customTitle?: string
): Promise<ParsedBookData> {
  const validFiles = files.filter((f) => !isIgnoredPath(f.name));
  const manifestFile = validFiles.find((f) => f.name.toLowerCase() === 'book.json');
  let manifest: BookManifestJson | null = null;
  if (manifestFile) {
    try {
      const bytes = new Uint8Array(await readFileAsArrayBuffer(manifestFile));
      manifest = JSON.parse(decodeBytes(bytes)) as BookManifestJson;
    } catch {
      manifest = null;
    }
  }

  const textFiles = validFiles.filter((f) => SUPPORTED_TEXT_EXT.test(f.name));
  if (textFiles.length === 0) {
    throw new Error('選取的檔案中沒有 .md 或 .txt 文字檔');
  }

  const fileByName = new Map<string, File>();
  for (const f of textFiles) {
    fileByName.set(f.name, f);
  }

  const chapters: ParsedBookData['chapters'] = [];

  if (manifest?.chapters && manifest.chapters.length > 0) {
    for (const ch of manifest.chapters) {
      const baseName = ch.file.split(/[\\/]/).pop() ?? ch.file;
      const f = fileByName.get(baseName);
      if (!f) continue;
      const text = decodeBytes(new Uint8Array(await readFileAsArrayBuffer(f)));
      const fallbackTitle = ch.title || stripExtension(f.name);
      const parsed = parseSectionBlocks(text, fallbackTitle);
      chapters.push({
        key: f.name,
        title: ch.title || parsed.extractedTitle || fallbackTitle,
        group: ch.group || undefined,
        blocks: parsed.blocks,
        charCount: parsed.charCount,
      });
    }
  }

  if (chapters.length === 0) {
    const sorted = [...textFiles].sort((a, b) => naturalCompare(a.name, b.name));
    for (const f of sorted) {
      const text = decodeBytes(new Uint8Array(await readFileAsArrayBuffer(f)));
      const fallbackTitle = stripExtension(f.name);
      const parsed = parseSectionBlocks(text, fallbackTitle);
      chapters.push({
        key: f.name,
        title: parsed.extractedTitle || fallbackTitle,
        blocks: parsed.blocks,
        charCount: parsed.charCount,
      });
    }
  }

  const bookTitle =
    customTitle?.trim() ||
    manifest?.title?.trim() ||
    stripExtension(textFiles[0].name);
  const bookKey = manifest?.id?.trim() || normalizeBookKey(bookTitle);

  return {
    bookKey,
    title: bookTitle,
    author: manifest?.author?.trim() || undefined,
    sourceType: 'folder',
    chapters,
  };
}

/** 通用單檔入口：同時依副檔名、MIME 與檔案檔頭自動辨識 ZIP / MD / TXT */
export async function parseSingleFile(file: File): Promise<ParsedBookData> {
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const buffer = await readFileAsArrayBuffer(file);
  const bytes = new Uint8Array(buffer);

  if (lower.endsWith('.zip') || mime.includes('zip') || hasZipMagicBytes(bytes)) {
    return parseZipBook(file, buffer);
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || mime.includes('markdown')) {
    return parseSingleTextBook(file.name, decodeBytes(bytes), 'md');
  }
  if (lower.endsWith('.txt') || mime.startsWith('text/')) {
    return parseSingleTextBook(file.name, decodeBytes(bytes), 'txt');
  }

  // 若 Android 內容挑選器回傳缺少副檔名的純文字檔（前段不含二進位 NUL 位元組），嘗試作為文字解析
  const sampleLen = Math.min(bytes.length, 2048);
  let looksBinary = false;
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) {
      looksBinary = true;
      break;
    }
  }
  if (!looksBinary && sampleLen > 0) {
    return parseSingleTextBook(file.name, decodeBytes(bytes), 'md');
  }

  throw new Error(`不支援的檔案格式：${file.name || '未知檔案'}（請選擇 .zip、.md 或 .txt）`);
}
