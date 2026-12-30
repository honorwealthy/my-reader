import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  List,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { buildParagraphSegments } from '../core/notes';
import { FONT_FAMILIES, THEME_LIST } from '../core/themes';
import {
  addBookmark,
  addNote,
  clearBookNotes,
  getChapterContent,
  getReadingProgress,
  listBookmarks,
  listNotes,
  removeBookmark,
  removeNote,
  saveReadingProgress,
  updateNote,
} from '../storage/db';
import type {
  BookMeta,
  Bookmark,
  ChapterContent,
  ReaderSettings,
  ReadingNote,
  ReadingProgress,
} from '../types/reader';
import { NoteEditorSheet } from './NoteEditorSheet';
import { SearchDrawer } from './SearchDrawer';
import { SettingsDrawer } from './SettingsDrawer';
import { TocDrawer } from './TocDrawer';

interface ReaderViewProps {
  book: BookMeta;
  settings: ReaderSettings;
  onUpdateSettings: (patch: Partial<ReaderSettings>) => void;
  onBackToLibrary: () => void;
}

/** 切章時的初始定位目標 */
type PageAnchor =
  | { kind: 'start' }
  | { kind: 'end' }
  | { kind: 'paragraph'; paragraphIndex: number; fallbackRatio?: number };

/** 跨節連續翻頁過渡狀態（舊頁與新頁同步推移，達成無斷層翻頁感） */
interface ChapterSlideState {
  dir: 'next' | 'prev';
  phase: 'prepare' | 'animating';
  startDrag: number;
  outgoingChapter: ChapterContent;
  outgoingTranslateX: number;
  outgoingNotesByPara: Map<number, ReadingNote[]>;
}

/** 開啟標記與備註編輯抽屜時的目標狀態 */
interface NoteEditorTarget {
  chapterIndex: number;
  chapterKey: string;
  chapterTitle: string;
  paragraphIndex: number;
  paragraphText: string;
  existingNote: ReadingNote | null;
}

const TAP_GUIDE_STORAGE_KEY = 'inkflow-seen-tap-guide-v1';
const PAGE_TURN_DURATION_MS = 220;
const LONG_PRESS_DURATION_MS = 380;

interface ChapterArticleProps {
  chapter: ChapterContent;
  settings: ReaderSettings;
  pageMetrics: {
    pageWidth: number;
    columnGap: number;
    marginX: number;
    height: number;
  };
  notesByPara: Map<number, ReadingNote[]>;
  articleRef?: React.RefObject<HTMLElement | null>;
}

/** 依據該段筆記繪製帶有畫線標記的文字內容 */
function renderHighlightedText(
  text: string,
  paraNotes: ReadingNote[] | undefined
): React.ReactNode {
  if (!paraNotes || paraNotes.length === 0) return text;
  const segments = buildParagraphSegments(text, paraNotes);
  if (segments.length === 1 && !segments[0].noteId) return text;

  return segments.map((seg, i) =>
    seg.noteId ? (
      <mark
        key={`${seg.noteId}-${i}`}
        data-note-id={seg.noteId}
        className="reader-note-mark"
      >
        {seg.text}
      </mark>
    ) : (
      <React.Fragment key={i}>{seg.text}</React.Fragment>
    )
  );
}

/** 單一章節多欄排版渲染元件（當前頁與跨節離場快照共用，確保像素完全一致） */
const ChapterArticle: React.FC<ChapterArticleProps> = React.memo(
  ({ chapter, settings, pageMetrics, notesByPara, articleRef }) => (
    <article
      ref={articleRef}
      className={`reader-columns ${settings.textIndent ? 'has-indent' : ''}`}
      style={
        {
          marginLeft: `${pageMetrics.marginX}px`,
          width: `${pageMetrics.pageWidth}px`,
          height: `${pageMetrics.height}px`,
          columnWidth: `${pageMetrics.pageWidth}px`,
          columnCount: 1,
          columnGap: `${pageMetrics.columnGap}px`,
          fontFamily: FONT_FAMILIES[settings.fontFamily].css,
          fontSize: `${settings.fontSize}px`,
          lineHeight: settings.lineHeight,
          '--para-gap': `${settings.paragraphSpacing}em`,
        } as React.CSSProperties
      }
    >
      {chapter.blocks.map((block) => {
        const paraNotes = notesByPara.get(block.index);
        const wholeParaNote = paraNotes?.find((n) => n.startOffset === null);
        const paraClass = wholeParaNote ? 'has-para-note' : '';
        const paraNoteId = wholeParaNote?.id;

        if (block.type === 'heading1') {
          return (
            <h1
              key={block.index}
              data-p-idx={block.index}
              data-para-note-id={paraNoteId}
              className={`reader-h1 ${paraClass}`}
            >
              {renderHighlightedText(block.text, paraNotes)}
            </h1>
          );
        }
        if (block.type === 'heading2') {
          return (
            <h2
              key={block.index}
              data-p-idx={block.index}
              data-para-note-id={paraNoteId}
              className={`reader-h2 ${paraClass}`}
            >
              {renderHighlightedText(block.text, paraNotes)}
            </h2>
          );
        }
        if (block.type === 'divider') {
          return (
            <div
              key={block.index}
              data-p-idx={block.index}
              className="reader-divider"
              aria-hidden="true"
            >
              <span>✦</span>
              <span>✦</span>
              <span>✦</span>
            </div>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote
              key={block.index}
              data-p-idx={block.index}
              data-para-note-id={paraNoteId}
              className={`reader-quote ${paraClass}`}
            >
              {renderHighlightedText(block.text, paraNotes)}
            </blockquote>
          );
        }
        return (
          <p
            key={block.index}
            data-p-idx={block.index}
            data-para-note-id={paraNoteId}
            className={`reader-p ${paraClass}`}
          >
            {renderHighlightedText(block.text, paraNotes)}
          </p>
        );
      })}
    </article>
  )
);

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  settings,
  onUpdateSettings,
  onBackToLibrary,
}) => {
  const [chapterIndex, setChapterIndex] = useState<number | null>(null);
  const activeChapterIndex = chapterIndex ?? 0;
  const [chapter, setChapter] = useState<ChapterContent | null>(null);
  const [loadingChapter, setLoadingChapter] = useState<boolean>(true);
  const [showSlowLoading, setShowSlowLoading] = useState<boolean>(false);
  const [layoutReady, setLayoutReady] = useState<boolean>(false);

  const [currentPage, setCurrentPage] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [currentParagraphIdx, setCurrentParagraphIdx] = useState<number>(0);

  // 僅在同章節內翻頁或拖曳回彈時開啟軌道動畫，徹底杜絕跨章倒帶回第一頁的視覺現象
  const [animateTrack, setAnimateTrack] = useState<boolean>(false);
  // 跨節連續滑頁過渡層狀態
  const [chapterSlide, setChapterSlide] = useState<ChapterSlideState | null>(null);

  // 控制列、首次手勢指引、功能抽屜與標記編輯狀態
  const [chromeVisible, setChromeVisible] = useState<boolean>(false);
  const [showTapGuide, setShowTapGuide] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TAP_GUIDE_STORAGE_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const [activeDrawer, setActiveDrawer] = useState<
    'none' | 'toc' | 'settings' | 'search'
  >('none');
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [notes, setNotes] = useState<ReadingNote[]>([]);
  const [noteEditor, setNoteEditor] = useState<NoteEditorTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // 舞台實測尺寸（由 ResizeObserver 即時維護）
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  // 手指跟手拖曳偏移量
  const [dragOffset, setDragOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const stageRef = useRef<HTMLElement | null>(null);
  const columnsRef = useRef<HTMLElement | null>(null);
  const pendingAnchorRef = useRef<PageAnchor | null>({ kind: 'start' });
  const pendingSlideRef = useRef<boolean>(false);
  const currentParagraphRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);
  const slideEndTimerRef = useRef<number | null>(null);
  const slideRaf1Ref = useRef<number | null>(null);
  const slideRaf2Ref = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  // 觸控追蹤資料（整合左右翻頁與長按段落選詞）
  const pointerStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    dragging: boolean;
    lockedVertical: boolean;
    longPressed: boolean;
    hitNoteId: string | null;
    hitParaNoteId: string | null;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    startTime: 0,
    dragging: false,
    lockedVertical: false,
    longPressed: false,
    hitNoteId: null,
    hitParaNoteId: null,
  });

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const dismissTapGuide = useCallback(() => {
    setShowTapGuide(false);
    try {
      localStorage.setItem(TAP_GUIDE_STORAGE_KEY, '1');
    } catch {
      // 忽略無痕模式寫入限制
    }
  }, []);

  /** 清除進行中的跨節滑動動畫與計時器 */
  const clearChapterSlide = useCallback(() => {
    pendingSlideRef.current = false;
    if (slideEndTimerRef.current) {
      window.clearTimeout(slideEndTimerRef.current);
      slideEndTimerRef.current = null;
    }
    if (slideRaf1Ref.current) {
      window.cancelAnimationFrame(slideRaf1Ref.current);
      slideRaf1Ref.current = null;
    }
    if (slideRaf2Ref.current) {
      window.cancelAnimationFrame(slideRaf2Ref.current);
      slideRaf2Ref.current = null;
    }
    setChapterSlide(null);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 1800);
  }, []);

  // 元件卸載時清除所有計時器
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      clearChapterSlide();
      clearLongPressTimer();
    };
  }, [clearChapterSlide, clearLongPressTimer]);

  // 初次開啟本書：讀取進度、書籤與筆記（chapterIndex 由 null → 目標章節，保證第 0 章必定觸發載入）
  useEffect(() => {
    let cancelled = false;
    clearChapterSlide();
    setAnimateTrack(false);
    setChapterIndex(null);
    setChapter(null);
    setLoadingChapter(true);
    setLayoutReady(false);

    (async () => {
      const [savedProgress, savedBookmarks, savedNotes] = await Promise.all([
        getReadingProgress(book.id),
        listBookmarks(book.id),
        listNotes(book.id),
      ]);
      if (cancelled) return;

      setBookmarks(savedBookmarks);
      setNotes(savedNotes);

      const startChapterIdx = savedProgress
        ? Math.min(
            Math.max(0, savedProgress.chapterIndex),
            Math.max(0, book.chapterCount - 1)
          )
        : 0;

      pendingAnchorRef.current = savedProgress
        ? {
            kind: 'paragraph',
            paragraphIndex: savedProgress.paragraphIndex,
            fallbackRatio: savedProgress.chapterPageRatio,
          }
        : { kind: 'start' };

      currentParagraphRef.current = savedProgress?.paragraphIndex ?? 0;
      setChapterIndex(startChapterIdx);
    })();

    return () => {
      cancelled = true;
    };
  }, [book.id, book.chapterCount, clearChapterSlide]);

  // 載入指定章節內容（僅在超過 150ms 時才顯示載入中，避免高速跨章翻頁時視覺閃爍）
  useEffect(() => {
    if (chapterIndex === null) return;
    let cancelled = false;
    setAnimateTrack(false);
    setLoadingChapter(true);
    setLayoutReady(false);
    const slowTimer = window.setTimeout(() => {
      if (!cancelled) setShowSlowLoading(true);
    }, 150);

    (async () => {
      const data = await getChapterContent(book.id, chapterIndex);
      if (cancelled) return;
      window.clearTimeout(slowTimer);
      setShowSlowLoading(false);
      setChapter(data ?? null);
      setLoadingChapter(false);
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
    };
  }, [book.id, chapterIndex]);

  // 將目前章節的所有筆記依 paragraphIndex 分組，供內文畫線渲染使用
  const currentChapterNotesByPara = useMemo(() => {
    const map = new Map<number, ReadingNote[]>();
    for (const n of notes) {
      if (n.chapterIndex !== activeChapterIndex) continue;
      const arr = map.get(n.paragraphIndex);
      if (arr) arr.push(n);
      else map.set(n.paragraphIndex, [n]);
    }
    return map;
  }, [notes, activeChapterIndex]);

  const notesById = useMemo(() => {
    const map = new Map<string, ReadingNote>();
    notes.forEach((n) => map.set(n.id, n));
    return map;
  }, [notes]);

  // 監測舞台實際像素尺寸（旋轉螢幕、安全區變化、頁首尾開關皆自動同步）
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      setStageSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h }
      );
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 計算分頁幾何尺寸：確保每頁跨距 stride 嚴格等於 stageWidth，零累積誤差
  const pageMetrics = useMemo(() => {
    const safeWidth = Math.max(240, stageSize.width);
    const safeHeight = Math.max(200, stageSize.height);
    const maxMargin = Math.floor((safeWidth - 180) / 2);
    const marginX = Math.max(8, Math.min(settings.marginX, maxMargin));
    const pageWidth = safeWidth - marginX * 2;
    const columnGap = marginX * 2;
    const stride = pageWidth + columnGap; // 等於 safeWidth
    return { pageWidth, columnGap, stride, marginX, height: safeHeight };
  }, [stageSize.width, stageSize.height, settings.marginX]);

  /** 依據目前頁碼反查畫面上第一個可見段落的索引 */
  const findFirstParagraphOnPage = useCallback(
    (pageIdx: number): number => {
      const cols = columnsRef.current;
      if (!cols || pageMetrics.stride <= 0) return 0;

      const colsRect = cols.getBoundingClientRect();
      const pageStart = pageIdx * pageMetrics.stride - 4;
      const pageEnd = (pageIdx + 1) * pageMetrics.stride - 4;
      const blocks = cols.querySelectorAll<HTMLElement>('[data-p-idx]');

      for (const el of blocks) {
        const rects = el.getClientRects();
        for (let r = 0; r < rects.length; r++) {
          const relLeft = rects[r].left - colsRect.left;
          if (relLeft >= pageStart && relLeft < pageEnd) {
            return Number(el.dataset.pIdx ?? 0);
          }
        }
      }
      return 0;
    },
    [pageMetrics.stride]
  );

  /** 依據段落索引計算該段落起始位於第幾頁 */
  const findPageOfParagraph = useCallback(
    (paragraphIdx: number, maxPages: number): number => {
      const cols = columnsRef.current;
      if (!cols || pageMetrics.stride <= 0) return 0;

      const target = cols.querySelector<HTMLElement>(`[data-p-idx="${paragraphIdx}"]`);
      if (!target) return 0;

      const colsRect = cols.getBoundingClientRect();
      const rects = target.getClientRects();
      const firstRect = rects.length > 0 ? rects[0] : target.getBoundingClientRect();
      const relLeft = firstRect.left - colsRect.left;
      const page = Math.floor((relLeft + 4) / pageMetrics.stride);
      return Math.max(0, Math.min(maxPages - 1, page));
    },
    [pageMetrics.stride]
  );

  /** 重新量測本章總頁數並精準套用定位錨點（不觸發軌道倒帶動畫） */
  const measureAndAnchor = useCallback(
    (explicitAnchor?: PageAnchor) => {
      const cols = columnsRef.current;
      if (!cols || !chapter || stageSize.width <= 0 || stageSize.height <= 0) return;

      const colsRect = cols.getBoundingClientRect();
      const blocks = cols.querySelectorAll<HTMLElement>('[data-p-idx]');
      let maxRelLeft = 0;

      const scanStart = Math.max(0, blocks.length - 6);
      for (let i = scanStart; i < blocks.length; i++) {
        const rects = blocks[i].getClientRects();
        for (let r = 0; r < rects.length; r++) {
          const rect = rects[r];
          if (rect.width === 0 && rect.height === 0) continue;
          const relLeft = rect.left - colsRect.left;
          if (relLeft > maxRelLeft) {
            maxRelLeft = relLeft;
          }
        }
      }

      const calculatedTotal = Math.max(
        1,
        Math.floor((maxRelLeft + 4) / pageMetrics.stride) + 1
      );
      setTotalPages(calculatedTotal);

      const anchor = explicitAnchor ?? pendingAnchorRef.current;
      pendingAnchorRef.current = null;

      let targetPage = 0;
      if (!anchor) {
        targetPage = findPageOfParagraph(currentParagraphRef.current, calculatedTotal);
      } else if (anchor.kind === 'start') {
        targetPage = 0;
      } else if (anchor.kind === 'end') {
        targetPage = calculatedTotal - 1;
      } else if (anchor.kind === 'paragraph') {
        targetPage = findPageOfParagraph(anchor.paragraphIndex, calculatedTotal);
        if (targetPage === 0 && anchor.paragraphIndex === 0 && anchor.fallbackRatio) {
          targetPage = Math.min(
            calculatedTotal - 1,
            Math.round(anchor.fallbackRatio * (calculatedTotal - 1))
          );
        }
      }

      setAnimateTrack(false);
      setCurrentPage(targetPage);
      const visiblePara = findFirstParagraphOnPage(targetPage);
      currentParagraphRef.current = visiblePara;
      setCurrentParagraphIdx(visiblePara);
      setLayoutReady(true);

      if (pendingSlideRef.current) {
        pendingSlideRef.current = false;
        slideRaf1Ref.current = window.requestAnimationFrame(() => {
          slideRaf2Ref.current = window.requestAnimationFrame(() => {
            setChapterSlide((prev) =>
              prev ? { ...prev, phase: 'animating' } : null
            );
            slideEndTimerRef.current = window.setTimeout(() => {
              setChapterSlide(null);
            }, PAGE_TURN_DURATION_MS + 25);
          });
        });
      }
    },
    [
      chapter,
      stageSize.width,
      stageSize.height,
      pageMetrics.stride,
      findFirstParagraphOnPage,
      findPageOfParagraph,
    ]
  );

  // 每當章節、舞台尺寸或排版設定變動時重新分頁並精準停回原段落
  useLayoutEffect(() => {
    if (loadingChapter || !chapter || stageSize.width <= 0) return;
    measureAndAnchor();
  }, [
    loadingChapter,
    chapter,
    stageSize.width,
    stageSize.height,
    settings.fontFamily,
    settings.fontSize,
    settings.lineHeight,
    settings.paragraphSpacing,
    settings.marginX,
    settings.textIndent,
    measureAndAnchor,
  ]);

  // 等待雲端中文字型載入完成後再校準一次分頁
  useEffect(() => {
    if (!document.fonts || loadingChapter || !chapter) return;
    let cancelled = false;
    document.fonts.ready.then(() => {
      if (!cancelled) {
        measureAndAnchor();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [settings.fontFamily, loadingChapter, chapter, measureAndAnchor]);

  // 計算全書百分比進度
  const overallRatio = useMemo(() => {
    const chMeta = book.chapters[activeChapterIndex];
    if (!chMeta || book.totalChars <= 0) return 0;
    const pageRatio = totalPages <= 1 ? 1 : (currentPage + 1) / totalPages;
    const readChars = chMeta.charOffset + chMeta.charCount * pageRatio;
    return Math.min(1, Math.max(0, readChars / book.totalChars));
  }, [book.chapters, book.totalChars, activeChapterIndex, currentPage, totalPages]);

  // 每次換頁或換章後持久化進度至 IndexedDB
  useEffect(() => {
    if (!layoutReady || !chapter || chapterIndex === null) return;
    const chMeta = book.chapters[chapterIndex];
    if (!chMeta) return;

    const pIdx = findFirstParagraphOnPage(currentPage);
    currentParagraphRef.current = pIdx;
    setCurrentParagraphIdx(pIdx);

    const progress: ReadingProgress = {
      bookId: book.id,
      chapterIndex,
      chapterKey: chMeta.key,
      paragraphIndex: pIdx,
      chapterPageRatio: totalPages <= 1 ? 0 : currentPage / (totalPages - 1),
      overallRatio,
      updatedAt: Date.now(),
    };

    saveReadingProgress(progress).catch(() => {
      // 忽略偶發背景寫入錯誤
    });
  }, [
    layoutReady,
    chapter,
    book.id,
    book.chapters,
    chapterIndex,
    currentPage,
    totalPages,
    overallRatio,
    findFirstParagraphOnPage,
  ]);

  // 切章共用函式
  const jumpToChapter = useCallback(
    (
      targetIdx: number,
      anchor: PageAnchor = { kind: 'start' },
      slideOption?: { dir: 'next' | 'prev'; startDrag: number }
    ) => {
      if (targetIdx < 0 || targetIdx >= book.chapterCount) return;

      if (targetIdx === chapterIndex && chapter) {
        clearChapterSlide();
        measureAndAnchor(anchor);
        return;
      }

      if (slideOption && settings.pageAnimation && chapter) {
        clearChapterSlide();
        pendingSlideRef.current = true;
        setChapterSlide({
          dir: slideOption.dir,
          phase: 'prepare',
          startDrag: slideOption.startDrag,
          outgoingChapter: chapter,
          outgoingTranslateX: -currentPage * pageMetrics.stride,
          outgoingNotesByPara: currentChapterNotesByPara,
        });
      } else {
        clearChapterSlide();
      }

      setAnimateTrack(false);
      pendingAnchorRef.current = anchor;
      setChapterIndex(targetIdx);
    },
    [
      book.chapterCount,
      chapterIndex,
      chapter,
      currentPage,
      pageMetrics.stride,
      settings.pageAnimation,
      currentChapterNotesByPara,
      clearChapterSlide,
      measureAndAnchor,
    ]
  );

  // 下一頁／上一頁（同章與跨節皆呈現一致的連續左／右換頁手感）
  const goNextPage = useCallback(
    (startDrag = 0) => {
      if (!layoutReady || chapterIndex === null) return;
      if (currentPage < totalPages - 1) {
        clearChapterSlide();
        setAnimateTrack(settings.pageAnimation);
        setCurrentPage((p) => p + 1);
      } else if (chapterIndex < book.chapterCount - 1) {
        jumpToChapter(
          chapterIndex + 1,
          { kind: 'start' },
          { dir: 'next', startDrag }
        );
      } else {
        if (startDrag !== 0) setAnimateTrack(settings.pageAnimation);
        showToast('已讀完全書');
      }
    },
    [
      layoutReady,
      currentPage,
      totalPages,
      chapterIndex,
      book.chapterCount,
      settings.pageAnimation,
      clearChapterSlide,
      jumpToChapter,
      showToast,
    ]
  );

  const goPrevPage = useCallback(
    (startDrag = 0) => {
      if (!layoutReady || chapterIndex === null) return;
      if (currentPage > 0) {
        clearChapterSlide();
        setAnimateTrack(settings.pageAnimation);
        setCurrentPage((p) => p - 1);
      } else if (chapterIndex > 0) {
        jumpToChapter(
          chapterIndex - 1,
          { kind: 'end' },
          { dir: 'prev', startDrag }
        );
      } else {
        if (startDrag !== 0) setAnimateTrack(settings.pageAnimation);
        showToast('已是本書第一頁');
      }
    },
    [
      layoutReady,
      currentPage,
      chapterIndex,
      settings.pageAnimation,
      clearChapterSlide,
      jumpToChapter,
      showToast,
    ]
  );

  /** 針對指定段落或既有筆記開啟選詞／備註抽屜 */
  const openNoteEditorForParagraph = useCallback(
    (paragraphIdx: number, existingNote: ReadingNote | null = null) => {
      if (!chapter || chapterIndex === null) return;
      const block = chapter.blocks.find((b) => b.index === paragraphIdx);
      if (!block || !block.text.trim()) return;
      const chMeta = book.chapters[chapterIndex];
      setChromeVisible(false);
      setNoteEditor({
        chapterIndex,
        chapterKey: chMeta?.key ?? chapter.key,
        chapterTitle: chMeta?.title ?? chapter.title,
        paragraphIndex: block.index,
        paragraphText: block.text,
        existingNote,
      });
    },
    [chapter, chapterIndex, book.chapters]
  );

  /** 從筆記清單直接編輯任一章節的既有筆記 */
  const openNoteEditorForExisting = useCallback(
    async (note: ReadingNote) => {
      setActiveDrawer('none');
      setChromeVisible(false);
      // 優先讀取該章節目前最新段落文字，若已更動仍保留原存段落供檢視
      let latestText = note.paragraphText;
      const chContent = await getChapterContent(book.id, note.chapterIndex);
      const latestBlock = chContent?.blocks.find(
        (b) => b.index === note.paragraphIndex
      );
      if (latestBlock && latestBlock.text.trim()) {
        latestText = latestBlock.text;
      }
      setNoteEditor({
        chapterIndex: note.chapterIndex,
        chapterKey: note.chapterKey,
        chapterTitle: note.chapterTitle,
        paragraphIndex: note.paragraphIndex,
        paragraphText: latestText,
        existingNote: note,
      });
    },
    [book.id]
  );

  // 鍵盤快速翻頁
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (noteEditor) {
        if (e.key === 'Escape') setNoteEditor(null);
        return;
      }
      if (showTapGuide) {
        dismissTapGuide();
        return;
      }
      if (activeDrawer !== 'none') {
        if (e.key === 'Escape') setActiveDrawer('none');
        return;
      }
      if (e.key === 'Escape' && chromeVisible) {
        setChromeVisible(false);
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        setChromeVisible(false);
        goNextPage();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setChromeVisible(false);
        goPrevPage();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    noteEditor,
    showTapGuide,
    dismissTapGuide,
    activeDrawer,
    chromeVisible,
    goNextPage,
    goPrevPage,
  ]);

  // 指標與手勢事件處理（左右滑動翻頁 + 左中右點擊熱區 + 長按段落選詞做筆記）
  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (activeDrawer !== 'none' || showTapGuide || noteEditor) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // 避開螢幕最左緣 16px，避免與 iOS Safari 邊緣返回手勢衝突
    if (e.pointerType === 'touch' && e.clientX < 16) return;

    const targetEl = e.target as HTMLElement | null;
    const markEl = targetEl?.closest<HTMLElement>('[data-note-id]');
    const blockEl = targetEl?.closest<HTMLElement>('[data-p-idx]');
    const hitNoteId = markEl?.dataset.noteId ?? null;
    const hitParaNoteId = blockEl?.dataset.paraNoteId ?? null;
    const hitParaIdx =
      blockEl && !blockEl.classList.contains('reader-divider')
        ? Number(blockEl.dataset.pIdx)
        : null;

    pointerStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      dragging: false,
      lockedVertical: false,
      longPressed: false,
      hitNoteId,
      hitParaNoteId,
    };

    clearLongPressTimer();
    if (!chromeVisible && hitParaIdx !== null && !Number.isNaN(hitParaIdx)) {
      longPressTimerRef.current = window.setTimeout(() => {
        const ps = pointerStateRef.current;
        if (!ps.active || ps.dragging || ps.lockedVertical) return;
        ps.longPressed = true;
        ps.active = false;

        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(16);
          } catch {
            // 忽略裝置不支援震動
          }
        }

        // 若正好長按在某筆既有標記詞上，直接編輯該筆；否則對此段落新增標記
        const existing = hitNoteId ? notesById.get(hitNoteId) ?? null : null;
        openNoteEditorForParagraph(hitParaIdx, existing);
      }, LONG_PRESS_DURATION_MS);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const ps = pointerStateRef.current;
    if (!ps.active || ps.pointerId !== e.pointerId || ps.lockedVertical) return;

    const dx = e.clientX - ps.startX;
    const dy = e.clientY - ps.startY;

    // 只要手指移動超過 8px 立刻取消長按計時，確保左右滑動翻頁手感完全零延遲
    if (Math.hypot(dx, dy) > 8) {
      clearLongPressTimer();
    }

    if (!ps.dragging) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
        ps.lockedVertical = true;
        return;
      }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        ps.dragging = true;
        clearChapterSlide();
        setIsDragging(true);
        if (chromeVisible) setChromeVisible(false);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 忽略部分瀏覽器不支援 capture
        }
      }
    }

    if (ps.dragging) {
      const isAtVeryStart = activeChapterIndex === 0 && currentPage === 0 && dx > 0;
      const isAtVeryEnd =
        activeChapterIndex === book.chapterCount - 1 &&
        currentPage === totalPages - 1 &&
        dx < 0;
      const damped = isAtVeryStart || isAtVeryEnd ? dx * 0.28 : dx;
      setDragOffset(damped);
    }
  };

  const handlePointerUpOrCancel = (
    e: React.PointerEvent<HTMLElement>,
    cancelled: boolean
  ) => {
    clearLongPressTimer();
    const ps = pointerStateRef.current;
    if (!ps.active || ps.pointerId !== e.pointerId) return;
    ps.active = false;

    if (ps.longPressed) return;

    const dx = e.clientX - ps.startX;
    const elapsed = Math.max(1, performance.now() - ps.startTime);

    if (ps.dragging) {
      const currentDrag = dragOffset;
      setIsDragging(false);
      setDragOffset(0);
      if (!cancelled) {
        const velocity = Math.abs(dx) / elapsed;
        const threshold = Math.min(72, pageMetrics.stride * 0.18);
        if (dx < -threshold || (dx < -22 && velocity > 0.35)) {
          goNextPage(currentDrag);
          return;
        } else if (dx > threshold || (dx > 22 && velocity > 0.35)) {
          goPrevPage(currentDrag);
          return;
        }
      }
      setAnimateTrack(settings.pageAnimation);
      return;
    }

    if (cancelled || ps.lockedVertical) return;

    // 工具列展開時，輕點先收合工具列
    if (chromeVisible) {
      setChromeVisible(false);
      return;
    }

    // 若直接輕點在已畫線的標記詞上，優先開啟該筆筆記檢視／編輯
    if (ps.hitNoteId) {
      const existing = notesById.get(ps.hitNoteId);
      if (existing) {
        openNoteEditorForParagraph(existing.paragraphIndex, existing);
        return;
      }
    }

    // 若點在整段標記的左側細豎線區域（左 26px 內），同樣直接開啟該整段筆記編輯
    if (ps.hitParaNoteId) {
      const targetEl = e.target as HTMLElement | null;
      const blockEl = targetEl?.closest<HTMLElement>('[data-para-note-id]');
      if (blockEl) {
        const blockRect = blockEl.getBoundingClientRect();
        if (e.clientX - blockRect.left <= 26) {
          const existing = notesById.get(ps.hitParaNoteId);
          if (existing) {
            openNoteEditorForParagraph(existing.paragraphIndex, existing);
            return;
          }
        }
      }
    }

    // 輕點左中右熱區（左 30% 上一頁／中 40% 工具列／右 30% 下一頁）
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);

    if (relX < 0.3) {
      goPrevPage();
    } else if (relX > 0.7) {
      goNextPage();
    } else {
      // 若點擊中央剛好點在帶整段標記線的段落最左側邊緣，或一般中央喚出工具列
      setChromeVisible(true);
    }
  };

  // 桌面滑鼠右鍵快捷選詞／手機長按抑制瀏覽器系統右鍵選單
  const handleStageContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault();
    if (activeDrawer !== 'none' || showTapGuide || noteEditor) return;
    const targetEl = e.target as HTMLElement | null;
    const markEl = targetEl?.closest<HTMLElement>('[data-note-id]');
    const blockEl = targetEl?.closest<HTMLElement>('[data-p-idx]');
    if (!blockEl || blockEl.classList.contains('reader-divider')) return;
    const pIdx = Number(blockEl.dataset.pIdx);
    if (Number.isNaN(pIdx)) return;
    const existing = markEl?.dataset.noteId
      ? notesById.get(markEl.dataset.noteId) ?? null
      : null;
    openNoteEditorForParagraph(pIdx, existing);
  };

  // 書籤邏輯
  const currentBookmark = useMemo(() => {
    return bookmarks.find(
      (b) =>
        b.chapterIndex === activeChapterIndex &&
        Math.abs(b.paragraphIndex - currentParagraphIdx) <= 1
    );
  }, [bookmarks, activeChapterIndex, currentParagraphIdx]);

  const handleToggleBookmark = async () => {
    if (!chapter || chapterIndex === null) return;
    if (currentBookmark) {
      await removeBookmark(currentBookmark.id);
      setBookmarks((prev) => prev.filter((b) => b.id !== currentBookmark.id));
      showToast('已移除書籤');
    } else {
      const chMeta = book.chapters[chapterIndex];
      const block =
        chapter.blocks.find((b) => b.index >= currentParagraphIdx && b.text.trim()) ??
        chapter.blocks[0];
      const excerpt = (block?.text ?? chapter.title).slice(0, 60);
      const created = await addBookmark({
        bookId: book.id,
        chapterIndex,
        chapterKey: chMeta?.key ?? chapter.key,
        chapterTitle: chMeta?.title ?? chapter.title,
        paragraphIndex: currentParagraphIdx,
        excerpt,
      });
      setBookmarks((prev) => [created, ...prev]);
      showToast('已加入書籤');
    }
  };

  const handleRemoveBookmarkById = async (id: string) => {
    await removeBookmark(id);
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  };

  // 筆記 CRUD 與清空
  const handleSaveNote = async (payload: {
    startOffset: number | null;
    endOffset: number | null;
    selectedText: string;
    note: string;
  }) => {
    if (!noteEditor) return;

    if (noteEditor.existingNote) {
      const updated = await updateNote({
        ...noteEditor.existingNote,
        paragraphText: noteEditor.paragraphText,
        startOffset: payload.startOffset,
        endOffset: payload.endOffset,
        selectedText: payload.selectedText,
        note: payload.note,
        textChanged: false,
      });
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      setNoteEditor(null);
      showToast('已更新標記');
    } else {
      const created = await addNote({
        bookId: book.id,
        chapterIndex: noteEditor.chapterIndex,
        chapterKey: noteEditor.chapterKey,
        chapterTitle: noteEditor.chapterTitle,
        paragraphIndex: noteEditor.paragraphIndex,
        paragraphText: noteEditor.paragraphText,
        startOffset: payload.startOffset,
        endOffset: payload.endOffset,
        selectedText: payload.selectedText,
        note: payload.note,
      });
      setNotes((prev) => {
        const next = [...prev, created];
        next.sort((a, b) => {
          if (a.chapterIndex !== b.chapterIndex) {
            return a.chapterIndex - b.chapterIndex;
          }
          if (a.paragraphIndex !== b.paragraphIndex) {
            return a.paragraphIndex - b.paragraphIndex;
          }
          return (a.startOffset ?? 0) - (b.startOffset ?? 0);
        });
        return next;
      });
      setNoteEditor(null);
      showToast('已儲存標記');
    }
  };

  const handleDeleteNoteById = async (noteId: string) => {
    await removeNote(noteId);
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
    setNoteEditor((cur) => (cur?.existingNote?.id === noteId ? null : cur));
    showToast('已刪除標記');
  };

  const handleClearAllNotes = async () => {
    if (notes.length === 0) return;
    await clearBookNotes(book.id);
    setNotes([]);
    showToast('已清空本書全部筆記');
  };

  const currentChapterMeta = book.chapters[activeChapterIndex];
  const translateX = -currentPage * pageMetrics.stride + dragOffset;

  // 計算跨節滑動過渡時「新章節層」與「離場舊章節層」的位移與動畫樣式
  let incomingLayerX = 0;
  let outgoingLayerX = 0;
  const slideAnimating = chapterSlide?.phase === 'animating';

  if (chapterSlide) {
    if (chapterSlide.phase === 'prepare') {
      outgoingLayerX = chapterSlide.startDrag;
      incomingLayerX =
        (chapterSlide.dir === 'next' ? pageMetrics.stride : -pageMetrics.stride) +
        chapterSlide.startDrag;
    } else {
      outgoingLayerX =
        chapterSlide.dir === 'next' ? -pageMetrics.stride : pageMetrics.stride;
      incomingLayerX = 0;
    }
  }

  return (
    <div className="reader-shell">
      {/* 頂部極簡微資訊列 */}
      {settings.showHeaderFooter && (
        <header className="reader-micro-header">
          <span className="reader-micro-title">
            {currentChapterMeta?.title ?? book.title}
          </span>
          {currentBookmark && (
            <BookmarkCheck size={14} className="reader-micro-bm-icon" />
          )}
        </header>
      )}

      {/* 核心左右翻頁舞台 */}
      <main
        ref={stageRef}
        className="reader-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => handlePointerUpOrCancel(e, false)}
        onPointerCancel={(e) => handlePointerUpOrCancel(e, true)}
        onContextMenu={handleStageContextMenu}
      >
        {/* 跨節離場舊頁快照層 */}
        {chapterSlide && (
          <div
            className="reader-slide-layer reader-outgoing-layer"
            aria-hidden="true"
            style={{
              transform: `translate3d(${outgoingLayerX}px, 0, 0)`,
              transition: slideAnimating
                ? `transform ${PAGE_TURN_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                : 'none',
            }}
          >
            <div
              className="reader-track"
              style={{
                transform: `translate3d(${chapterSlide.outgoingTranslateX}px, 0, 0)`,
              }}
            >
              <ChapterArticle
                chapter={chapterSlide.outgoingChapter}
                settings={settings}
                pageMetrics={pageMetrics}
                notesByPara={chapterSlide.outgoingNotesByPara}
              />
            </div>
          </div>
        )}

        {/* 目前章節主頁層 */}
        {loadingChapter ? (
          !chapterSlide && showSlowLoading ? (
            <div className="reader-loading">載入章節中…</div>
          ) : null
        ) : !chapter ? (
          <div className="reader-loading">此章節沒有可顯示的內容</div>
        ) : (
          <div
            className="reader-slide-layer"
            style={{
              opacity: layoutReady ? 1 : 0,
              transform: chapterSlide
                ? `translate3d(${incomingLayerX}px, 0, 0)`
                : 'none',
              transition: slideAnimating
                ? `transform ${PAGE_TURN_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                : 'none',
            }}
          >
            <div
              className="reader-track"
              style={{
                transform: `translate3d(${translateX}px, 0, 0)`,
                transition:
                  !isDragging && animateTrack && settings.pageAnimation && layoutReady
                    ? `transform ${PAGE_TURN_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                    : 'none',
              }}
            >
              <ChapterArticle
                chapter={chapter}
                settings={settings}
                pageMetrics={pageMetrics}
                notesByPara={currentChapterNotesByPara}
                articleRef={columnsRef}
              />
            </div>
          </div>
        )}

        {/* 首次進入閱讀器的一次性點擊區域提示 */}
        {showTapGuide && layoutReady && (
          <div
            className="tap-guide-overlay"
            onClick={(e) => {
              e.stopPropagation();
              dismissTapGuide();
            }}
          >
            <div className="tap-guide-zone side">
              <ChevronLeft size={26} />
              <span>上一頁</span>
            </div>
            <div className="tap-guide-zone center">
              <List size={26} />
              <strong>點此喚出選單</strong>
              <small>目錄・筆記・書籤・排版</small>
            </div>
            <div className="tap-guide-zone side">
              <ChevronRight size={26} />
              <span>下一頁</span>
            </div>
            <div className="tap-guide-dismiss">
              輕點任意處開始閱讀（長按段落可選詞做筆記）
            </div>
          </div>
        )}
      </main>

      {/* 底部極簡微資訊列 */}
      {settings.showHeaderFooter && (
        <footer className="reader-micro-footer">
          <span>
            {currentPage + 1} / {totalPages}
          </span>
          <span>{(overallRatio * 100).toFixed(1)}%</span>
        </footer>
      )}

      {/* 輕提示氣泡 */}
      {toast && <div className="reader-toast">{toast}</div>}

      {/* 頂部浮動工具列（點螢幕中央喚出） */}
      <div className={`reader-top-bar ${chromeVisible ? 'open' : ''}`}>
        <button
          type="button"
          className="icon-btn"
          onClick={onBackToLibrary}
          aria-label="返回書架"
        >
          <ArrowLeft size={21} />
        </button>
        <div className="reader-top-meta">
          <div className="reader-top-book">{book.title}</div>
          <div className="reader-top-ch">
            {currentChapterMeta?.title}（{activeChapterIndex + 1}/{book.chapterCount}）
          </div>
        </div>
        <button
          type="button"
          className={`icon-btn ${currentBookmark ? 'active' : ''}`}
          onClick={handleToggleBookmark}
          aria-label={currentBookmark ? '移除書籤' : '加入書籤'}
        >
          {currentBookmark ? <BookmarkCheck size={20} /> : <BookmarkIcon size={20} />}
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => {
            setChromeVisible(false);
            setActiveDrawer('search');
          }}
          aria-label="書內搜尋"
        >
          <Search size={20} />
        </button>
      </div>

      {/* 底部浮動控制列 */}
      <div className={`reader-bottom-bar ${chromeVisible ? 'open' : ''}`}>
        <div className="reader-progress-row">
          <button
            type="button"
            className="text-step-btn"
            disabled={activeChapterIndex <= 0}
            onClick={() => jumpToChapter(activeChapterIndex - 1, { kind: 'start' })}
          >
            <ChevronLeft size={16} />
            上一節
          </button>

          <div className="reader-slider-wrap">
            <input
              type="range"
              min={0}
              max={Math.max(0, totalPages - 1)}
              value={currentPage}
              disabled={totalPages <= 1}
              onChange={(e) => {
                setAnimateTrack(false);
                setCurrentPage(Number(e.target.value));
              }}
              aria-label="本章頁碼進度"
            />
            <span className="reader-slider-label">
              第 {currentPage + 1} / {totalPages} 頁
            </span>
          </div>

          <button
            type="button"
            className="text-step-btn"
            disabled={activeChapterIndex >= book.chapterCount - 1}
            onClick={() => jumpToChapter(activeChapterIndex + 1, { kind: 'start' })}
          >
            下一節
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="reader-quick-themes">
          {THEME_LIST.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`theme-chip ${settings.theme === t.id ? 'selected' : ''}`}
              style={{ backgroundColor: t.bg, color: t.text }}
              onClick={() => onUpdateSettings({ theme: t.id })}
            >
              {t.name}
            </button>
          ))}
        </div>

        <div className="reader-actions-row">
          <button
            type="button"
            className="bar-action-btn"
            onClick={() => {
              setChromeVisible(false);
              setActiveDrawer('toc');
            }}
          >
            <List size={20} />
            <span>目錄・筆記</span>
          </button>

          <button
            type="button"
            className="bar-action-btn"
            onClick={() => {
              setChromeVisible(false);
              setActiveDrawer('settings');
            }}
          >
            <SlidersHorizontal size={20} />
            <span>排版設定</span>
          </button>
        </div>
      </div>

      {/* 目錄、書籤與筆記側邊抽屜 */}
      {activeDrawer === 'toc' && (
        <TocDrawer
          book={book}
          currentChapterIndex={activeChapterIndex}
          bookmarks={bookmarks}
          notes={notes}
          onClose={() => setActiveDrawer('none')}
          onSelectChapter={(idx) => {
            setActiveDrawer('none');
            jumpToChapter(idx, { kind: 'start' });
          }}
          onSelectBookmark={(bm) => {
            setActiveDrawer('none');
            jumpToChapter(bm.chapterIndex, {
              kind: 'paragraph',
              paragraphIndex: bm.paragraphIndex,
            });
          }}
          onRemoveBookmark={handleRemoveBookmarkById}
          onSelectNote={(n) => {
            setActiveDrawer('none');
            jumpToChapter(n.chapterIndex, {
              kind: 'paragraph',
              paragraphIndex: n.paragraphIndex,
            });
          }}
          onEditNote={openNoteEditorForExisting}
          onRemoveNote={handleDeleteNoteById}
          onClearAllNotes={handleClearAllNotes}
          onNotify={showToast}
        />
      )}

      {/* 排版設定底部抽屜 */}
      {activeDrawer === 'settings' && (
        <SettingsDrawer
          settings={settings}
          onUpdate={onUpdateSettings}
          onClose={() => setActiveDrawer('none')}
        />
      )}

      {/* 書內全文搜尋抽屜 */}
      {activeDrawer === 'search' && (
        <SearchDrawer
          bookId={book.id}
          onClose={() => setActiveDrawer('none')}
          onJump={(chIdx, pIdx) => {
            setActiveDrawer('none');
            jumpToChapter(chIdx, { kind: 'paragraph', paragraphIndex: pIdx });
          }}
        />
      )}

      {/* 選詞標記與備註底部卡片 */}
      {noteEditor && (
        <NoteEditorSheet
          paragraphText={noteEditor.paragraphText}
          chapterTitle={noteEditor.chapterTitle}
          existingNote={noteEditor.existingNote}
          onSave={handleSaveNote}
          onDelete={noteEditor.existingNote ? handleDeleteNoteById : undefined}
          onClose={() => setNoteEditor(null)}
        />
      )}
    </div>
  );
};
