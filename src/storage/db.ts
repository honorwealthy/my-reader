import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { COVER_PALETTES, DEFAULT_SETTINGS } from '../core/themes';
import { hashStringToIndex } from '../core/parser';
import { resolveNoteSpan } from '../core/notes';
import type {
  BookMeta,
  Bookmark,
  ChapterContent,
  ChapterMeta,
  ParsedBookData,
  ReaderBackupPayload,
  ReaderSettings,
  ReadingNote,
  ReadingProgress,
  SearchMatch,
} from '../types/reader';

const DB_NAME = 'inkflow-reader-db';
const DB_VERSION = 2;

interface ReaderDBSchema extends DBSchema {
  books: {
    key: string;
    value: BookMeta;
    indexes: { 'by-bookKey': string; 'by-updatedAt': number };
  };
  chapters: {
    key: string;
    value: ChapterContent;
    indexes: { 'by-bookId': string };
  };
  progress: {
    key: string;
    value: ReadingProgress;
  };
  bookmarks: {
    key: string;
    value: Bookmark;
    indexes: { 'by-bookId': string };
  };
  notes: {
    key: string;
    value: ReadingNote;
    indexes: { 'by-bookId': string };
  };
  settings: {
    key: string;
    value: ReaderSettings;
  };
}

let dbPromise: Promise<IDBPDatabase<ReaderDBSchema>> | null = null;

function getDB(): Promise<IDBPDatabase<ReaderDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<ReaderDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('books')) {
          const store = db.createObjectStore('books', { keyPath: 'id' });
          store.createIndex('by-bookKey', 'bookKey', { unique: false });
          store.createIndex('by-updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('chapters')) {
          const store = db.createObjectStore('chapters', { keyPath: 'id' });
          store.createIndex('by-bookId', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains('progress')) {
          db.createObjectStore('progress', { keyPath: 'bookId' });
        }
        if (!db.objectStoreNames.contains('bookmarks')) {
          const store = db.createObjectStore('bookmarks', { keyPath: 'id' });
          store.createIndex('by-bookId', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains('notes')) {
          const store = db.createObjectStore('notes', { keyPath: 'id' });
          store.createIndex('by-bookId', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
      },
    });
  }
  return dbPromise;
}

/** 請求瀏覽器持久化儲存權限，降低離線書籍遭系統回收機率 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

/** 產生唯一識別碼 */
function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 取得所有書架書籍與各自進度（依最近閱讀／更新時間排序） */
export async function listLibrary(): Promise<{
  books: BookMeta[];
  progressMap: Record<string, ReadingProgress>;
}> {
  const db = await getDB();
  const [books, progressList] = await Promise.all([
    db.getAll('books'),
    db.getAll('progress'),
  ]);

  const progressMap: Record<string, ReadingProgress> = {};
  for (const p of progressList) {
    progressMap[p.bookId] = p;
  }

  // 最近讀過或最近匯入的排前面
  books.sort((a, b) => {
    const timeA = Math.max(a.updatedAt, progressMap[a.id]?.updatedAt ?? 0);
    const timeB = Math.max(b.updatedAt, progressMap[b.id]?.updatedAt ?? 0);
    return timeB - timeA;
  });

  return { books, progressMap };
}

/** 取得單本書籍的中繼資料 */
export async function getBookMeta(bookId: string): Promise<BookMeta | undefined> {
  const db = await getDB();
  return db.get('books', bookId);
}

/**
 * 儲存或增量更新一本書籍
 * 若書架已有相同 bookKey 的書籍，會更新章節內容並完整保留閱讀進度與書籤
 */
export async function saveParsedBook(parsed: ParsedBookData): Promise<{
  book: BookMeta;
  isUpdate: boolean;
  previousChapterCount: number;
}> {
  const db = await getDB();
  const now = Date.now();

  const existingList = await db.getAllFromIndex('books', 'by-bookKey', parsed.bookKey);
  const existing = existingList[0];
  const bookId = existing ? existing.id : generateId();
  const previousChapterCount = existing ? existing.chapterCount : 0;

  let runningOffset = 0;
  const chaptersMeta: ChapterMeta[] = parsed.chapters.map((ch, idx) => {
    const meta: ChapterMeta = {
      key: ch.key,
      index: idx,
      title: ch.title,
      group: ch.group,
      charCount: ch.charCount,
      charOffset: runningOffset,
    };
    runningOffset += ch.charCount;
    return meta;
  });

  const bookMeta: BookMeta = {
    id: bookId,
    bookKey: parsed.bookKey,
    title: parsed.title,
    author: parsed.author,
    sourceType: parsed.sourceType,
    coverColorIndex:
      existing?.coverColorIndex ??
      hashStringToIndex(parsed.title, COVER_PALETTES.length),
    totalChars: runningOffset,
    chapterCount: chaptersMeta.length,
    chapters: chaptersMeta,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  const tx = db.transaction(
    ['books', 'chapters', 'progress', 'bookmarks', 'notes'],
    'readwrite'
  );

  // 若為更新舊書，先清掉舊章節紀錄避免殘留多餘章節
  if (existing) {
    const oldKeys = await tx.objectStore('chapters').index('by-bookId').getAllKeys(bookId);
    for (const k of oldKeys) {
      await tx.objectStore('chapters').delete(k);
    }
  }

  // 寫入新書中繼資料與所有章節內容
  await tx.objectStore('books').put(bookMeta);
  for (let i = 0; i < parsed.chapters.length; i++) {
    const ch = parsed.chapters[i];
    const chapterRecord: ChapterContent = {
      id: `${bookId}::${i}`,
      bookId,
      index: i,
      key: ch.key,
      title: ch.title,
      blocks: ch.blocks,
    };
    await tx.objectStore('chapters').put(chapterRecord);
  }

  // 若為更新舊書，智慧對齊舊進度與書籤至新章節索引
  if (existing) {
    const keyToIndex = new Map<string, number>();
    chaptersMeta.forEach((c) => keyToIndex.set(c.key, c.index));

    const oldProgress = await tx.objectStore('progress').get(bookId);
    if (oldProgress) {
      const mappedIndex =
        keyToIndex.get(oldProgress.chapterKey) ??
        Math.min(oldProgress.chapterIndex, Math.max(0, chaptersMeta.length - 1));
      const mappedChapter = chaptersMeta[mappedIndex];
      const overallRatio =
        runningOffset > 0 && mappedChapter
          ? Math.min(
              1,
              (mappedChapter.charOffset +
                mappedChapter.charCount * oldProgress.chapterPageRatio) /
                runningOffset
            )
          : 0;
      await tx.objectStore('progress').put({
        ...oldProgress,
        chapterIndex: mappedIndex,
        chapterKey: mappedChapter?.key ?? oldProgress.chapterKey,
        overallRatio,
      });
    }

    const oldBookmarks = await tx
      .objectStore('bookmarks')
      .index('by-bookId')
      .getAll(bookId);
    for (const bm of oldBookmarks) {
      const mappedIndex =
        keyToIndex.get(bm.chapterKey) ??
        Math.min(bm.chapterIndex, Math.max(0, chaptersMeta.length - 1));
      const mappedChapter = chaptersMeta[mappedIndex];
      if (mappedChapter) {
        await tx.objectStore('bookmarks').put({
          ...bm,
          chapterIndex: mappedIndex,
          chapterTitle: mappedChapter.title,
        });
      }
    }

    // 同步對齊閱讀筆記至新版章節與段落，並偵測原標記詞句是否已在原稿修改
    const oldNotes = await tx
      .objectStore('notes')
      .index('by-bookId')
      .getAll(bookId);
    for (const note of oldNotes) {
      const mappedIndex =
        keyToIndex.get(note.chapterKey) ??
        Math.min(note.chapterIndex, Math.max(0, chaptersMeta.length - 1));
      const mappedChapter = chaptersMeta[mappedIndex];
      const newChapterContent = parsed.chapters[mappedIndex];
      if (!mappedChapter || !newChapterContent) continue;

      let nextParagraphIndex = Math.min(
        note.paragraphIndex,
        Math.max(0, newChapterContent.blocks.length - 1)
      );
      let nextStart = note.startOffset;
      let nextEnd = note.endOffset;
      let textChanged = false;

      if (note.selectedText) {
        // 先找原本段落，找不到再到同章節其他段落搜尋相同詞句
        const targetBlock = newChapterContent.blocks[nextParagraphIndex];
        let matchedSpan = targetBlock
          ? resolveNoteSpan(note, targetBlock.text)
          : null;

        if (!matchedSpan) {
          for (const blk of newChapterContent.blocks) {
            if (!blk.text) continue;
            const span = resolveNoteSpan(note, blk.text);
            if (span) {
              matchedSpan = span;
              nextParagraphIndex = blk.index;
              break;
            }
          }
        }

        if (matchedSpan) {
          nextStart = matchedSpan.start;
          nextEnd = matchedSpan.end;
          textChanged = false;
        } else {
          textChanged = true;
        }
      } else {
        const exactIdx = newChapterContent.blocks.findIndex(
          (b) => b.text === note.paragraphText
        );
        if (exactIdx !== -1) {
          nextParagraphIndex = exactIdx;
          textChanged = false;
        } else {
          textChanged = true;
        }
      }

      await tx.objectStore('notes').put({
        ...note,
        chapterIndex: mappedIndex,
        chapterKey: mappedChapter.key,
        chapterTitle: mappedChapter.title,
        paragraphIndex: nextParagraphIndex,
        startOffset: nextStart,
        endOffset: nextEnd,
        textChanged,
      });
    }
  }

  await tx.done;

  return {
    book: bookMeta,
    isUpdate: Boolean(existing),
    previousChapterCount,
  };
}

/** 重新命名書籍 */
export async function renameBook(bookId: string, newTitle: string): Promise<BookMeta | null> {
  const db = await getDB();
  const book = await db.get('books', bookId);
  if (!book) return null;
  const trimmed = newTitle.trim();
  if (!trimmed) return book;
  const updated: BookMeta = {
    ...book,
    title: trimmed,
    updatedAt: Date.now(),
  };
  await db.put('books', updated);
  return updated;
}

/** 刪除書籍及其所有章節、進度、書籤與筆記 */
export async function deleteBook(bookId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(
    ['books', 'chapters', 'progress', 'bookmarks', 'notes'],
    'readwrite'
  );
  await tx.objectStore('books').delete(bookId);
  await tx.objectStore('progress').delete(bookId);

  const chapterKeys = await tx.objectStore('chapters').index('by-bookId').getAllKeys(bookId);
  for (const k of chapterKeys) {
    await tx.objectStore('chapters').delete(k);
  }
  const bookmarkKeys = await tx.objectStore('bookmarks').index('by-bookId').getAllKeys(bookId);
  for (const k of bookmarkKeys) {
    await tx.objectStore('bookmarks').delete(k);
  }
  const noteKeys = await tx.objectStore('notes').index('by-bookId').getAllKeys(bookId);
  for (const k of noteKeys) {
    await tx.objectStore('notes').delete(k);
  }
  await tx.done;
}

/** 讀取單一章節內文 */
export async function getChapterContent(
  bookId: string,
  chapterIndex: number
): Promise<ChapterContent | undefined> {
  const db = await getDB();
  return db.get('chapters', `${bookId}::${chapterIndex}`);
}

/** 取得與儲存閱讀進度 */
export async function getReadingProgress(
  bookId: string
): Promise<ReadingProgress | undefined> {
  const db = await getDB();
  return db.get('progress', bookId);
}

export async function saveReadingProgress(progress: ReadingProgress): Promise<void> {
  const db = await getDB();
  await db.put('progress', progress);
}

/** 書籤存取操作 */
export async function listBookmarks(bookId: string): Promise<Bookmark[]> {
  const db = await getDB();
  const list = await db.getAllFromIndex('bookmarks', 'by-bookId', bookId);
  list.sort((a, b) => b.createdAt - a.createdAt);
  return list;
}

export async function addBookmark(
  data: Omit<Bookmark, 'id' | 'createdAt'>
): Promise<Bookmark> {
  const db = await getDB();
  const bookmark: Bookmark = {
    ...data,
    id: generateId(),
    createdAt: Date.now(),
  };
  await db.put('bookmarks', bookmark);
  return bookmark;
}

export async function removeBookmark(bookmarkId: string): Promise<void> {
  const db = await getDB();
  await db.delete('bookmarks', bookmarkId);
}

/** 閱讀標記與筆記存取操作 */
export async function listNotes(bookId: string): Promise<ReadingNote[]> {
  const db = await getDB();
  const list = await db.getAllFromIndex('notes', 'by-bookId', bookId);
  list.sort((a, b) => {
    if (a.chapterIndex !== b.chapterIndex) return a.chapterIndex - b.chapterIndex;
    if (a.paragraphIndex !== b.paragraphIndex) {
      return a.paragraphIndex - b.paragraphIndex;
    }
    return (a.startOffset ?? 0) - (b.startOffset ?? 0);
  });
  return list;
}

export async function addNote(
  data: Omit<ReadingNote, 'id' | 'createdAt' | 'updatedAt'>
): Promise<ReadingNote> {
  const db = await getDB();
  const now = Date.now();
  const record: ReadingNote = {
    ...data,
    id: generateId(),
    createdAt: now,
    updatedAt: now,
  };
  await db.put('notes', record);
  return record;
}

export async function updateNote(note: ReadingNote): Promise<ReadingNote> {
  const db = await getDB();
  const updated: ReadingNote = {
    ...note,
    updatedAt: Date.now(),
  };
  await db.put('notes', updated);
  return updated;
}

export async function removeNote(noteId: string): Promise<void> {
  const db = await getDB();
  await db.delete('notes', noteId);
}

export async function clearBookNotes(bookId: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('notes', 'readwrite');
  const keys = await tx.store.index('by-bookId').getAllKeys(bookId);
  for (const k of keys) {
    await tx.store.delete(k);
  }
  await tx.done;
}

/** 閱讀設定存取 */
export async function getReaderSettings(): Promise<ReaderSettings> {
  const db = await getDB();
  const saved = await db.get('settings', 'user-settings');
  return saved ? { ...DEFAULT_SETTINGS, ...saved } : { ...DEFAULT_SETTINGS };
}

export async function saveReaderSettings(settings: ReaderSettings): Promise<void> {
  const db = await getDB();
  await db.put('settings', settings, 'user-settings');
}

/**
 * 書內全文搜尋（跨章節搜尋，回傳上下文片段）
 */
export async function searchInBook(
  bookId: string,
  rawQuery: string,
  maxResults = 80
): Promise<SearchMatch[]> {
  const query = rawQuery.trim();
  if (!query) return [];

  const db = await getDB();
  const chapters = await db.getAllFromIndex('chapters', 'by-bookId', bookId);
  chapters.sort((a, b) => a.index - b.index);

  const lowerQuery = query.toLowerCase();
  const matches: SearchMatch[] = [];

  for (const ch of chapters) {
    for (const block of ch.blocks) {
      if (!block.text) continue;
      const lowerText = block.text.toLowerCase();
      let searchFrom = 0;

      while (searchFrom < lowerText.length) {
        const hit = lowerText.indexOf(lowerQuery, searchFrom);
        if (hit === -1) break;

        const ctxStart = Math.max(0, hit - 16);
        const ctxEnd = Math.min(block.text.length, hit + query.length + 28);
        const prefix = ctxStart > 0 ? '…' : '';
        const suffix = ctxEnd < block.text.length ? '…' : '';
        const snippet = prefix + block.text.slice(ctxStart, ctxEnd) + suffix;

        matches.push({
          chapterIndex: ch.index,
          chapterTitle: ch.title,
          paragraphIndex: block.index,
          snippet,
          matchStart: prefix.length + (hit - ctxStart),
          matchLength: query.length,
        });

        if (matches.length >= maxResults) {
          return matches;
        }
        searchFrom = hit + query.length;
      }
    }
  }

  return matches;
}

/** 匯出設定、閱讀進度、書籤與筆記的輕量備份檔（不含書籍原文） */
export async function exportBackup(): Promise<ReaderBackupPayload> {
  const db = await getDB();
  const [settings, books, progressList, bookmarks, notes] = await Promise.all([
    getReaderSettings(),
    db.getAll('books'),
    db.getAll('progress'),
    db.getAll('bookmarks'),
    db.getAll('notes'),
  ]);

  const progressByBook = new Map<string, ReadingProgress>();
  progressList.forEach((p) => progressByBook.set(p.bookId, p));

  const bookmarksByBook = new Map<string, Bookmark[]>();
  for (const bm of bookmarks) {
    const arr = bookmarksByBook.get(bm.bookId) ?? [];
    arr.push(bm);
    bookmarksByBook.set(bm.bookId, arr);
  }

  const notesByBook = new Map<string, ReadingNote[]>();
  for (const n of notes) {
    const arr = notesByBook.get(n.bookId) ?? [];
    arr.push(n);
    notesByBook.set(n.bookId, arr);
  }

  return {
    version: 1,
    exportedAt: Date.now(),
    settings,
    books: books.map((book) => {
      const p = progressByBook.get(book.id);
      const bms = bookmarksByBook.get(book.id) ?? [];
      const bookNotes = notesByBook.get(book.id) ?? [];
      return {
        bookKey: book.bookKey,
        title: book.title,
        progress: p
          ? {
              chapterIndex: p.chapterIndex,
              chapterKey: p.chapterKey,
              paragraphIndex: p.paragraphIndex,
              chapterPageRatio: p.chapterPageRatio,
              overallRatio: p.overallRatio,
              updatedAt: p.updatedAt,
            }
          : undefined,
        bookmarks: bms.map((b) => ({
          chapterIndex: b.chapterIndex,
          chapterKey: b.chapterKey,
          chapterTitle: b.chapterTitle,
          paragraphIndex: b.paragraphIndex,
          excerpt: b.excerpt,
          createdAt: b.createdAt,
        })),
        notes: bookNotes.map((n) => ({
          chapterIndex: n.chapterIndex,
          chapterKey: n.chapterKey,
          chapterTitle: n.chapterTitle,
          paragraphIndex: n.paragraphIndex,
          paragraphText: n.paragraphText,
          startOffset: n.startOffset,
          endOffset: n.endOffset,
          selectedText: n.selectedText,
          note: n.note,
          textChanged: n.textChanged,
          createdAt: n.createdAt,
          updatedAt: n.updatedAt,
        })),
      };
    }),
  };
}

/** 還原備份檔（自動依 bookKey 對應目前書架上的書籍，向後相容不含筆記的舊備份） */
export async function importBackup(
  payload: ReaderBackupPayload
): Promise<{
  matchedBooks: number;
  restoredBookmarks: number;
  restoredNotes: number;
}> {
  if (!payload || payload.version !== 1 || !Array.isArray(payload.books)) {
    throw new Error('備份檔案格式不正確');
  }

  const db = await getDB();
  if (payload.settings) {
    await saveReaderSettings({ ...DEFAULT_SETTINGS, ...payload.settings });
  }

  const currentBooks = await db.getAll('books');
  const byKey = new Map<string, BookMeta>();
  currentBooks.forEach((b) => byKey.set(b.bookKey, b));

  let matchedBooks = 0;
  let restoredBookmarks = 0;
  let restoredNotes = 0;

  for (const entry of payload.books) {
    const target = byKey.get(entry.bookKey);
    if (!target) continue;
    matchedBooks++;

    const keyToIdx = new Map<string, number>();
    target.chapters.forEach((c) => keyToIdx.set(c.key, c.index));

    if (entry.progress) {
      const idx =
        keyToIdx.get(entry.progress.chapterKey) ??
        Math.min(entry.progress.chapterIndex, Math.max(0, target.chapterCount - 1));
      await saveReadingProgress({
        ...entry.progress,
        bookId: target.id,
        chapterIndex: idx,
      });
    }

    const existingBms = await listBookmarks(target.id);
    const existingSet = new Set(
      existingBms.map((b) => `${b.chapterIndex}::${b.paragraphIndex}`)
    );

    for (const bm of entry.bookmarks ?? []) {
      const idx =
        keyToIdx.get(bm.chapterKey) ??
        Math.min(bm.chapterIndex, Math.max(0, target.chapterCount - 1));
      const dedupKey = `${idx}::${bm.paragraphIndex}`;
      if (existingSet.has(dedupKey)) continue;
      existingSet.add(dedupKey);
      await addBookmark({
        bookId: target.id,
        chapterIndex: idx,
        chapterKey: bm.chapterKey,
        chapterTitle: target.chapters[idx]?.title ?? bm.chapterTitle,
        paragraphIndex: bm.paragraphIndex,
        excerpt: bm.excerpt,
      });
      restoredBookmarks++;
    }

    const existingNotes = await listNotes(target.id);
    const existingNoteSet = new Set(
      existingNotes.map(
        (n) =>
          `${n.chapterIndex}::${n.paragraphIndex}::${n.startOffset ?? -1}::${n.endOffset ?? -1}::${n.note}`
      )
    );

    for (const n of entry.notes ?? []) {
      const idx =
        keyToIdx.get(n.chapterKey) ??
        Math.min(n.chapterIndex, Math.max(0, target.chapterCount - 1));
      const dedupKey = `${idx}::${n.paragraphIndex}::${n.startOffset ?? -1}::${n.endOffset ?? -1}::${n.note}`;
      if (existingNoteSet.has(dedupKey)) continue;
      existingNoteSet.add(dedupKey);
      await addNote({
        bookId: target.id,
        chapterIndex: idx,
        chapterKey: n.chapterKey,
        chapterTitle: target.chapters[idx]?.title ?? n.chapterTitle,
        paragraphIndex: n.paragraphIndex,
        paragraphText: n.paragraphText,
        startOffset: n.startOffset,
        endOffset: n.endOffset,
        selectedText: n.selectedText,
        note: n.note,
        textChanged: n.textChanged,
      });
      restoredNotes++;
    }
  }

  return { matchedBooks, restoredBookmarks, restoredNotes };
}
