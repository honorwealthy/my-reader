import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Bookmark as BookmarkIcon,
  ChevronDown,
  ChevronRight,
  Trash2,
  X,
} from 'lucide-react';
import type { BookMeta, Bookmark, ChapterMeta } from '../types/reader';

interface TocDrawerProps {
  book: BookMeta;
  currentChapterIndex: number;
  bookmarks: Bookmark[];
  onClose: () => void;
  onSelectChapter: (index: number) => void;
  onSelectBookmark: (bookmark: Bookmark) => void;
  onRemoveBookmark: (bookmarkId: string) => void;
}

export const TocDrawer: React.FC<TocDrawerProps> = ({
  book,
  currentChapterIndex,
  bookmarks,
  onClose,
  onSelectChapter,
  onSelectBookmark,
  onRemoveBookmark,
}) => {
  const [tab, setTab] = useState<'toc' | 'bookmarks'>('toc');
  const [reversed, setReversed] = useState<boolean>(false);
  const [filterText, setFilterText] = useState<string>('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  // 開啟目錄時自動將目前章節捲動至視窗中央
  useEffect(() => {
    if (tab === 'toc' && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [tab]);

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

  // 依 group 將章節整理成兩層區塊（僅在書籍本身有分組且未倒序過濾時啟用折疊）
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

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="side-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="目錄與書籤"
      >
        <div className="drawer-header">
          <div className="drawer-book-title">{book.title}</div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="關閉目錄"
          >
            <X size={20} />
          </button>
        </div>

        <div className="drawer-tabs">
          <button
            type="button"
            className={tab === 'toc' ? 'active' : ''}
            onClick={() => setTab('toc')}
          >
            目錄（{book.chapterCount}）
          </button>
          <button
            type="button"
            className={tab === 'bookmarks' ? 'active' : ''}
            onClick={() => setTab('bookmarks')}
          >
            書籤（{bookmarks.length}）
          </button>
        </div>

        {tab === 'toc' ? (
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
        ) : (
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
