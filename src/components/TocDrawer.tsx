import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Bookmark as BookmarkIcon,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Highlighter,
  Trash2,
  X,
} from 'lucide-react';
import { formatNotesAsMarkdown } from '../core/notes';
import type {
  BookMeta,
  Bookmark,
  ChapterMeta,
  ReadingNote,
} from '../types/reader';

interface TocDrawerProps {
  book: BookMeta;
  currentChapterIndex: number;
  bookmarks: Bookmark[];
  notes: ReadingNote[];
  onClose: () => void;
  onSelectChapter: (index: number) => void;
  onSelectBookmark: (bookmark: Bookmark) => void;
  onRemoveBookmark: (bookmarkId: string) => void;
  onSelectNote: (note: ReadingNote) => void;
  onEditNote: (note: ReadingNote) => void;
  onRemoveNote: (noteId: string) => void;
  onClearAllNotes: () => Promise<void> | void;
  onNotify: (message: string) => void;
}

/** 跨瀏覽器複製純文字（支援 HTTPS Clipboard API 與區網 HTTP 回退） */
async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 權限受限時改走下方備援
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const TocDrawer: React.FC<TocDrawerProps> = ({
  book,
  currentChapterIndex,
  bookmarks,
  notes,
  onClose,
  onSelectChapter,
  onSelectBookmark,
  onRemoveBookmark,
  onSelectNote,
  onEditNote,
  onRemoveNote,
  onClearAllNotes,
  onNotify,
}) => {
  const [tab, setTab] = useState<'toc' | 'notes' | 'bookmarks'>('toc');
  const [reversed, setReversed] = useState<boolean>(false);
  const [filterText, setFilterText] = useState<string>('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  // 開啟目錄時自動將目前章節捲動至視窗中央
  useEffect(() => {
    if (tab === 'toc' && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [tab]);

  // 切換分頁時重置二次確認狀態
  useEffect(() => {
    setConfirmClearAll(false);
  }, [tab, notes.length]);

  const hasGroups = useMemo(
    () => book.chapters.some((c) => Boolean(c.group)),
    [book.chapters]
  );

  const filteredChapters = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = q
      ? book.chapters.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.group && c.group.toLowerCase().includes(q))
        )
      : book.chapters;
    return reversed ? [...list].reverse() : list;
  }, [book.chapters, filterText, reversed]);

  const groupedSections = useMemo(() => {
    if (!hasGroups) return null;
    const sections: Array<{ group: string; items: ChapterMeta[] }> = [];
    for (const ch of filteredChapters) {
      const gName = ch.group || '其他';
      const last = sections[sections.length - 1];
      if (last && last.group === gName) {
        last.items.push(ch);
      } else {
        sections.push({ group: gName, items: [ch] });
      }
    }
    return sections;
  }, [hasGroups, filteredChapters]);

  const toggleGroup = (name: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const handleCopyNotes = async () => {
    if (notes.length === 0) return;
    const md = formatNotesAsMarkdown(book, notes);
    const ok = await copyTextToClipboard(md);
    onNotify(ok ? `已複製 ${notes.length} 筆筆記清單` : '複製失敗，請改用匯出 .md');
  };

  const handleExportNotes = () => {
    if (notes.length === 0) return;
    const md = formatNotesAsMarkdown(book, notes);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle = book.title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'book';
    a.href = url;
    a.download = `${safeTitle}-筆記清單.md`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`已匯出 ${notes.length} 筆筆記清單`);
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="side-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="目錄、筆記與書籤"
      >
        <div className="drawer-header">
          <div className="drawer-book-title">{book.title}</div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="關閉選單"
          >
            <X size={20} />
          </button>
        </div>

        <div className="drawer-tabs three-cols">
          <button
            type="button"
            className={tab === 'toc' ? 'active' : ''}
            onClick={() => setTab('toc')}
          >
            目錄（{book.chapterCount}）
          </button>
          <button
            type="button"
            className={tab === 'notes' ? 'active' : ''}
            onClick={() => setTab('notes')}
          >
            筆記（{notes.length}）
          </button>
          <button
            type="button"
            className={tab === 'bookmarks' ? 'active' : ''}
            onClick={() => setTab('bookmarks')}
          >
            書籤（{bookmarks.length}）
          </button>
        </div>

        {tab === 'toc' && (
          <>
            <div className="toc-toolbar">
              <input
                type="search"
                className="toc-filter-input"
                placeholder="篩選標題…"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
              />
              <button
                type="button"
                className={`icon-btn ${reversed ? 'active' : ''}`}
                onClick={() => setReversed((r) => !r)}
                title={reversed ? '目前：倒序' : '目前：正序'}
                aria-label="切換正序或倒序"
              >
                <ArrowDownUp size={18} />
              </button>
            </div>

            <div className="drawer-scroll">
              {filteredChapters.length === 0 ? (
                <div className="drawer-empty">找不到符合的章節標題</div>
              ) : groupedSections ? (
                groupedSections.map((sec) => {
                  const isCollapsed = Boolean(collapsedGroups[sec.group]);
                  return (
                    <div key={sec.group} className="toc-group">
                      <button
                        type="button"
                        className="toc-group-header"
                        onClick={() => toggleGroup(sec.group)}
                      >
                        {isCollapsed ? (
                          <ChevronRight size={16} />
                        ) : (
                          <ChevronDown size={16} />
                        )}
                        <span>{sec.group}</span>
                        <span className="toc-group-count">{sec.items.length}</span>
                      </button>
                      {!isCollapsed && (
                        <div className="toc-group-items">
                          {sec.items.map((ch) => {
                            const isCurrent = ch.index === currentChapterIndex;
                            return (
                              <button
                                key={ch.key + ch.index}
                                ref={isCurrent ? activeItemRef : null}
                                type="button"
                                className={`toc-item nested ${isCurrent ? 'current' : ''}`}
                                onClick={() => onSelectChapter(ch.index)}
                              >
                                <span className="toc-item-title">{ch.title}</span>
                                <span className="toc-item-meta">
                                  {Math.max(1, Math.round(ch.charCount / 100) / 10)}k 字
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                filteredChapters.map((ch) => {
                  const isCurrent = ch.index === currentChapterIndex;
                  return (
                    <button
                      key={ch.key + ch.index}
                      ref={isCurrent ? activeItemRef : null}
                      type="button"
                      className={`toc-item ${isCurrent ? 'current' : ''}`}
                      onClick={() => onSelectChapter(ch.index)}
                    >
                      <span className="toc-item-title">{ch.title}</span>
                      <span className="toc-item-meta">
                        {ch.charCount >= 1000
                          ? `${(ch.charCount / 1000).toFixed(1)}k`
                          : `${ch.charCount}字`}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </>
        )}

        {tab === 'notes' && (
          <>
            {notes.length > 0 && (
              <div className="notes-panel-toolbar">
                <div className="notes-filter-row">
                  <div className="notes-export-btns">
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={handleCopyNotes}
                      title="複製筆記清單"
                    >
                      <Copy size={14} />
                      複製清單
                    </button>
                    <button
                      type="button"
                      className="mini-action-btn"
                      onClick={handleExportNotes}
                      title="匯出 Markdown 修正清單"
                    >
                      <Download size={14} />
                      匯出 .md
                    </button>
                  </div>

                  {!confirmClearAll ? (
                    <button
                      type="button"
                      className="text-btn compact danger-text"
                      onClick={() => setConfirmClearAll(true)}
                    >
                      清空全部
                    </button>
                  ) : (
                    <div className="confirm-inline">
                      <button
                        type="button"
                        className="text-btn compact danger-solid"
                        onClick={() => {
                          setConfirmClearAll(false);
                          void onClearAllNotes();
                        }}
                      >
                        確定清空？
                      </button>
                      <button
                        type="button"
                        className="text-btn compact"
                        onClick={() => setConfirmClearAll(false)}
                      >
                        取消
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="drawer-scroll">
              {notes.length === 0 ? (
                <div className="drawer-empty">
                  <Highlighter size={28} opacity={0.45} />
                  <p>尚無閱讀標記與筆記</p>
                  <span>閱讀時長按任意段落，即可滑選字詞並寫下備註</span>
                </div>
              ) : (
                notes.map((item) => (
                  <div key={item.id} className="note-list-card">
                    <button
                      type="button"
                      className="note-list-main"
                      onClick={() => onSelectNote(item)}
                    >
                      <div className="note-list-head">
                        <span className="note-list-ch">{item.chapterTitle}</span>
                        {item.chapterKey && (
                          <span className="note-file-chip">{item.chapterKey}</span>
                        )}
                        {item.textChanged && (
                          <span className="note-changed-chip">原詞已更動</span>
                        )}
                      </div>

                      {item.selectedText ? (
                        <div className="note-list-quote">
                          <span className="note-list-highlight">
                            {item.selectedText}
                          </span>
                        </div>
                      ) : (
                        <div className="note-list-para">
                          {item.paragraphText}
                        </div>
                      )}

                      {item.selectedText && (
                        <div className="note-list-context">
                          {item.paragraphText}
                        </div>
                      )}

                      {item.note && (
                        <div className="note-list-memo">{item.note}</div>
                      )}
                    </button>

                    <div className="note-list-actions">
                      <button
                        type="button"
                        className="icon-btn small"
                        onClick={() => onEditNote(item)}
                        title="編輯標記與備註"
                        aria-label="編輯標記與備註"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn small"
                        onClick={() => onRemoveNote(item.id)}
                        title="刪除這筆筆記"
                        aria-label="刪除這筆筆記"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'bookmarks' && (
          <div className="drawer-scroll">
            {bookmarks.length === 0 ? (
              <div className="drawer-empty">
                <BookmarkIcon size={28} opacity={0.45} />
                <p>尚未加入書籤</p>
                <span>閱讀時點畫面中央並按右上角書籤即可收藏段落</span>
              </div>
            ) : (
              bookmarks.map((bm) => (
                <div key={bm.id} className="bookmark-card">
                  <button
                    type="button"
                    className="bookmark-main"
                    onClick={() => onSelectBookmark(bm)}
                  >
                    <div className="bookmark-ch">{bm.chapterTitle}</div>
                    <div className="bookmark-excerpt">{bm.excerpt}</div>
                    <div className="bookmark-time">
                      {new Date(bm.createdAt).toLocaleString('zh-TW', {
                        month: 'numeric',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="icon-btn bookmark-del"
                    onClick={() => onRemoveBookmark(bm.id)}
                    aria-label="刪除書籤"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
