import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { searchInBook } from '../storage/db';
import type { SearchMatch } from '../types/reader';

interface SearchDrawerProps {
  bookId: string;
  onClose: () => void;
  onJump: (chapterIndex: number, paragraphIndex: number) => void;
}

export const SearchDrawer: React.FC<SearchDrawerProps> = ({
  bookId,
  onClose,
  onJump,
}) => {
  const [query, setQuery] = useState<string>('');
  const [results, setResults] = useState<SearchMatch[]>([]);
  const [searching, setSearching] = useState<boolean>(false);

  // 輸入防抖搜尋
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const matches = await searchInBook(bookId, trimmed, 100);
        if (!cancelled) {
          setResults(matches);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [bookId, query]);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="side-drawer side-drawer-right"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="書內全文搜尋"
      >
        <div className="drawer-header">
          <div className="search-input-wrap">
            <Search size={17} className="search-icon" />
            <input
              type="search"
              autoFocus
              placeholder="搜尋全書關鍵字…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="關閉搜尋"
          >
            <X size={20} />
          </button>
        </div>

        <div className="drawer-scroll">
          {!query.trim() ? (
            <div className="drawer-empty">輸入關鍵字以搜尋全書段落</div>
          ) : searching ? (
            <div className="drawer-empty">搜尋中…</div>
          ) : results.length === 0 ? (
            <div className="drawer-empty">找不到包含「{query.trim()}」的內容</div>
          ) : (
            <>
              <div className="search-summary">
                找到 {results.length} 筆結果
                {results.length >= 100 ? '（顯示前 100 筆）' : ''}
              </div>
              {results.map((m, idx) => {
                const before = m.snippet.slice(0, m.matchStart);
                const hit = m.snippet.slice(m.matchStart, m.matchStart + m.matchLength);
                const after = m.snippet.slice(m.matchStart + m.matchLength);
                return (
                  <button
                    key={`${m.chapterIndex}-${m.paragraphIndex}-${idx}`}
                    type="button"
                    className="search-result-item"
                    onClick={() => onJump(m.chapterIndex, m.paragraphIndex)}
                  >
                    <div className="search-result-ch">{m.chapterTitle}</div>
                    <div className="search-result-snippet">
                      {before}
                      <mark>{hit}</mark>
                      {after}
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
