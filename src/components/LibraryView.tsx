import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  Edit3,
  FolderPlus,
  Loader2,
  MoreVertical,
  Moon,
  Plus,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { COVER_PALETTES, THEMES } from '../core/themes';
import { stripExtension } from '../core/parser';
import { exportBackup, importBackup } from '../storage/db';
import { webFileSourceAdapter } from '../storage/sourceAdapter';
import type {
  BookMeta,
  ReaderBackupPayload,
  ReaderSettings,
  ReadingProgress,
} from '../types/reader';

interface LibraryViewProps {
  books: BookMeta[];
  progressMap: Record<string, ReadingProgress>;
  settings: ReaderSettings;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onOpenBook: (book: BookMeta) => void;
  onRefreshLibrary: () => Promise<void>;
  onRenameBook: (bookId: string, newTitle: string) => Promise<void>;
  onDeleteBook: (bookId: string) => Promise<void>;
  onToggleDarkTheme: () => void;
  onSettingsReloaded: () => Promise<void>;
}

/** 格式化字數顯示（例如 180709 → 18.1 萬字） */
function formatChars(count: number): string {
  if (count >= 10000) {
    return `${(count / 10000).toFixed(1)} 萬字`;
  }
  if (count >= 1000) {
    return `${(count / 1000).toFixed(1)}k 字`;
  }
  return `${count} 字`;
}

/** 格式化上次閱讀時間 */
function formatRelativeTime(ts?: number): string {
  if (!ts) return '尚未開始';
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '剛剛';
  if (mins < 60) return `${mins} 分鐘前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小時前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(ts).toLocaleDateString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
  });
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  books,
  progressMap,
  settings,
  canInstallPwa,
  onInstallPwa,
  onOpenBook,
  onRefreshLibrary,
  onRenameBook,
  onDeleteBook,
  onToggleDarkTheme,
  onSettingsReloaded,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  type ImportPhase = 'idle' | 'picking' | 'importing';
  const [importPhase, setImportPhase] = useState<ImportPhase>('idle');
  const importPhaseRef = useRef<ImportPhase>('idle');
  const pickFallbackTimerRef = useRef<number | null>(null);
  const pickNoBlurTimerRef = useRef<number | null>(null);
  const pickWindowBlurredRef = useRef<boolean>(false);

  const [dragActive, setDragActive] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);

  // 多個散檔匯入時，詢問使用者是要合併為同一本書還是各自獨立
  const [pendingMultiFiles, setPendingMultiFiles] = useState<File[] | null>(null);
  const [mergeTitle, setMergeTitle] = useState<string>('');

  // 書籍卡片操作選單與對話框狀態
  const [menuBookId, setMenuBookId] = useState<string | null>(null);
  const [renamingBook, setRenamingBook] = useState<BookMeta | null>(null);
  const [renameInput, setRenameInput] = useState<string>('');
  const [deletingBook, setDeletingBook] = useState<BookMeta | null>(null);
  const [backupModalOpen, setBackupModalOpen] = useState<boolean>(false);

  const isDark = THEMES[settings.theme]?.isDark ?? false;
  const isBusy = importPhase !== 'idle';

  const clearPickTimers = useCallback(() => {
    if (pickFallbackTimerRef.current !== null) {
      window.clearTimeout(pickFallbackTimerRef.current);
      pickFallbackTimerRef.current = null;
    }
    if (pickNoBlurTimerRef.current !== null) {
      window.clearTimeout(pickNoBlurTimerRef.current);
      pickNoBlurTimerRef.current = null;
    }
  }, []);

  const updateImportPhase = useCallback(
    (next: ImportPhase) => {
      importPhaseRef.current = next;
      setImportPhase(next);
      if (next !== 'picking') {
        clearPickTimers();
      }
    },
    [clearPickTimers]
  );

  // 監聽檔案挑選器 cancel 事件與視窗重新聚焦保底，取消選檔時立即解鎖按鈕且永不卡死
  useEffect(() => {
    const input = fileInputRef.current;

    const handleCancel = () => {
      if (importPhaseRef.current === 'picking') {
        updateImportPhase('idle');
      }
    };

    const handleBlur = () => {
      if (importPhaseRef.current === 'picking') {
        pickWindowBlurredRef.current = true;
        if (pickNoBlurTimerRef.current !== null) {
          window.clearTimeout(pickNoBlurTimerRef.current);
          pickNoBlurTimerRef.current = null;
        }
      }
    };

    const scheduleReturnUnlock = () => {
      if (importPhaseRef.current !== 'picking') return;
      if (pickFallbackTimerRef.current !== null) {
        window.clearTimeout(pickFallbackTimerRef.current);
      }
      // 預留 1 秒等待系統將選取的大檔送達 change 事件；若無任何回應則視為取消並自動解鎖
      pickFallbackTimerRef.current = window.setTimeout(() => {
        if (importPhaseRef.current === 'picking') {
          updateImportPhase('idle');
        }
      }, 1000);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        scheduleReturnUnlock();
      }
    };

    input?.addEventListener('cancel', handleCancel);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', scheduleReturnUnlock);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearPickTimers();
      input?.removeEventListener('cancel', handleCancel);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', scheduleReturnUnlock);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [clearPickTimers, updateImportPhase]);

  /** 按下匯入按鈕時立即鎖定並開啟系統檔案挑選器 */
  const triggerFilePick = () => {
    if (importPhaseRef.current !== 'idle') return;
    pickWindowBlurredRef.current = false;
    updateImportPhase('picking');
    // 若極端情況下系統未開啟挑選器（頁面未失焦），1.2 秒後自動復原避免卡鎖
    pickNoBlurTimerRef.current = window.setTimeout(() => {
      if (importPhaseRef.current === 'picking' && !pickWindowBlurredRef.current) {
        updateImportPhase('idle');
      }
    }, 1200);
    fileInputRef.current?.click();
  };

  const showBanner = (type: 'info' | 'error', text: string) => {
    setBannerMsg({ type, text });
    // 成功通知自動收合；錯誤通知保留讓使用者有足夠時間閱讀
    if (type === 'info') {
      window.setTimeout(() => {
        setBannerMsg((cur) => (cur?.text === text ? null : cur));
      }, 4500);
    }
  };

  /** 執行實際匯入（先讓瀏覽器繪製鎖定與轉圈畫面，再執行解壓與入庫） */
  const runImport = async (
    files: File[],
    options?: { mergeAsSingleBook?: boolean; customTitle?: string }
  ) => {
    updateImportPhase('importing');
    // 讓瀏覽器先完成一幀重繪，確保「匯入中…」與禁用樣式立即顯示
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        window.setTimeout(resolve, 0);
      });
    });

    try {
      const { results, errors } = await webFileSourceAdapter.importSelectedFiles(
        files,
        options
      );
      await onRefreshLibrary();

      if (results.length > 0) {
        const summary = results
          .map((r) =>
            r.isUpdate
              ? `已更新《${r.book.title}》（共 ${r.book.chapterCount} 節，進度已保留）`
              : `已加入《${r.book.title}》（${r.book.chapterCount} 節）`
          )
          .join('；');
        showBanner('info', summary);
      }
      if (errors.length > 0) {
        showBanner('error', errors.join('；'));
      }
    } catch (err) {
      showBanner(
        'error',
        `匯入發生錯誤：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      updateImportPhase('idle');
    }
  };

  /** 處理使用者選取或拖入的檔案清單 */
  const handleIncomingFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) {
      updateImportPhase('idle');
      return;
    }

    const allPlainTexts =
      files.length > 1 &&
      files.every((f) => /\.(md|markdown|txt|json)$/i.test(f.name));

    // 若一次選取多個散裝文字檔（非 zip），先解除選檔鎖定並詢問是否合併為一本書
    if (allPlainTexts) {
      updateImportPhase('idle');
      setPendingMultiFiles(files);
      setMergeTitle(stripExtension(files[0].name));
      return;
    }

    await runImport(files);
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    clearPickTimers();
    // 先同步複製檔案清單再清空 input，避免部分行動瀏覽器過早釋放 FileList
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (picked.length > 0) {
      await handleIncomingFiles(picked);
    } else {
      updateImportPhase('idle');
    }
  };

  const handleExportBackup = async () => {
    try {
      const payload = await exportBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      a.href = url;
      a.download = `inkflow-backup-${dateStr}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupModalOpen(false);
      showBanner('info', '已匯出進度、書籤、筆記與排版設定備份檔');
    } catch {
      showBanner('error', '匯出備份失敗');
    }
  };

  const handleImportBackupChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const payload = JSON.parse(text) as ReaderBackupPayload;
      const res = await importBackup(payload);
      await Promise.all([onRefreshLibrary(), onSettingsReloaded()]);
      setBackupModalOpen(false);
      showBanner(
        'info',
        `還原完成：比對成功 ${res.matchedBooks} 本書，匯入 ${res.restoredBookmarks} 筆書籤、${res.restoredNotes} 筆筆記`
      );
    } catch (err) {
      showBanner(
        'error',
        err instanceof Error ? err.message : '還原備份失敗，請確認檔案格式'
      );
    }
  };

  // 最近正在讀的一本書（若有進度則在頂部顯示快捷繼續閱讀卡片）
  const recentBook = useMemo(() => {
    if (books.length === 0) return null;
    const withProgress = books.filter((b) => Boolean(progressMap[b.id]));
    if (withProgress.length === 0) return null;
    return withProgress[0];
  }, [books, progressMap]);

  return (
    <div
      className={`library-shell ${dragActive ? 'drag-active' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer.files?.length) {
          void handleIncomingFiles(e.dataTransfer.files);
        }
      }}
      onClick={() => {
        if (menuBookId) setMenuBookId(null);
      }}
    >
      {/* 隱藏檔案挑選器：使用標準非媒體 MIME 類型，避免 Android Chrome 跳出拍照／錄音權限，同時確保 .zip / .md / .txt 可正常選取 */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="text/*,application/zip,application/x-zip-compressed,application/octet-stream,application/json"
        className="sr-only-input"
        onChange={handleFileInputChange}
      />
      <input
        ref={backupInputRef}
        type="file"
        accept="application/json,text/plain,application/octet-stream"
        className="sr-only-input"
        onChange={handleImportBackupChange}
      />

      {/* 頂部導覽列 */}
      <header className="library-header">
        <div className="library-brand">
          <BookOpen size={22} className="brand-icon" />
          <h1>墨流閱讀</h1>
        </div>
        <div className="library-header-actions">
          {canInstallPwa && (
            <button
              type="button"
              className="pill-btn accent"
              onClick={onInstallPwa}
            >
              <Download size={15} />
              安裝 App
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setBackupModalOpen(true)}
            title="進度備份與還原"
            aria-label="進度備份與還原"
          >
            <Upload size={19} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleDarkTheme}
            title={isDark ? '切換日間主題' : '切換夜間主題'}
            aria-label={isDark ? '切換日間主題' : '切換夜間主題'}
          >
            {isDark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          <button
            type="button"
            className="pill-btn primary"
            disabled={isBusy}
            onClick={triggerFilePick}
          >
            {isBusy ? (
              <Loader2 size={16} className="spin-icon" />
            ) : (
              <Plus size={16} />
            )}
            {importPhase === 'picking'
              ? '選檔中…'
              : importPhase === 'importing'
                ? '匯入中…'
                : '匯入書籍'}
          </button>
        </div>
      </header>

      {/* 狀態訊息橫幅 */}
      {bannerMsg && (
        <div className={`library-banner ${bannerMsg.type}`}>
          <span>{bannerMsg.text}</span>
          <button
            type="button"
            className="icon-btn small"
            onClick={() => setBannerMsg(null)}
            aria-label="關閉訊息"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <main className="library-content">
        {books.length === 0 ? (
          <section className="library-empty">
            <div className="empty-book-graphic">
              <FolderPlus size={44} strokeWidth={1.5} />
            </div>
            <h2>書架還是空的</h2>
            <p>
              匯入 <code>.zip</code> 書包、單一 <code>.md</code> 或{' '}
              <code>.txt</code> 即可離線閱讀。
              <br />
              所有檔案皆儲存在本機裝置，不需連網也能順暢翻頁。
            </p>
            <button
              type="button"
              className="cta-import-btn"
              disabled={isBusy}
              onClick={triggerFilePick}
            >
              {isBusy ? (
                <Loader2 size={18} className="spin-icon" />
              ) : (
                <Plus size={18} />
              )}
              {importPhase === 'picking'
                ? '選檔中…'
                : importPhase === 'importing'
                  ? '匯入中…'
                  : '選擇檔案匯入'}
            </button>
            <div className="empty-tips">
              <span>支援自然數字排序（1-2 排在 1-10 前）</span>
              <span>支援以 # 標題自動生成目錄</span>
              <span>同名書籍重新匯入將自動保留閱讀進度</span>
            </div>
          </section>
        ) : (
          <>
            {/* 繼續閱讀快捷卡片 */}
            {recentBook && (
              <section className="continue-section">
                <div className="section-caption">繼續閱讀</div>
                <div
                  className="continue-card"
                  onClick={() => onOpenBook(recentBook)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onOpenBook(recentBook);
                  }}
                >
                  <BookCoverMini book={recentBook} />
                  <div className="continue-info">
                    <div className="continue-title">{recentBook.title}</div>
                    <div className="continue-ch">
                      {
                        recentBook.chapters[
                          progressMap[recentBook.id]?.chapterIndex ?? 0
                        ]?.title
                      }
                    </div>
                    <div className="progress-bar-row">
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.round(
                              (progressMap[recentBook.id]?.overallRatio ?? 0) * 100
                            )}%`,
                          }}
                        />
                      </div>
                      <span className="progress-pct">
                        {((progressMap[recentBook.id]?.overallRatio ?? 0) * 100).toFixed(
                          1
                        )}
                        %
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* 全部書籍清單 */}
            <section className="books-section">
              <div className="section-caption">
                全部書籍（{books.length}）
              </div>
              <div className="book-list">
                {books.map((book) => {
                  const prog = progressMap[book.id];
                  const pct = prog ? prog.overallRatio * 100 : 0;
                  const chTitle = prog
                    ? book.chapters[prog.chapterIndex]?.title
                    : book.chapters[0]?.title;

                  return (
                    <article
                      key={book.id}
                      className="book-card"
                      onClick={() => onOpenBook(book)}
                    >
                      <BookCoverMini book={book} />
                      <div className="book-card-body">
                        <div className="book-card-top">
                          <h3 className="book-card-title">{book.title}</h3>
                          <div className="book-menu-anchor">
                            <button
                              type="button"
                              className="icon-btn small"
                              aria-label="書籍選項"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuBookId((cur) =>
                                  cur === book.id ? null : book.id
                                );
                              }}
                            >
                              <MoreVertical size={17} />
                            </button>
                            {menuBookId === book.id && (
                              <div
                                className="book-popover"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuBookId(null);
                                    setRenamingBook(book);
                                    setRenameInput(book.title);
                                  }}
                                >
                                  <Edit3 size={15} />
                                  重新命名
                                </button>
                                <button
                                  type="button"
                                  className="danger"
                                  onClick={() => {
                                    setMenuBookId(null);
                                    setDeletingBook(book);
                                  }}
                                >
                                  <Trash2 size={15} />
                                  刪除書籍
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="book-card-sub">
                          <span className="format-badge">
                            {book.sourceType.toUpperCase()}
                          </span>
                          <span>{book.chapterCount} 節</span>
                          <span>·</span>
                          <span>{formatChars(book.totalChars)}</span>
                          <span>·</span>
                          <span>{formatRelativeTime(prog?.updatedAt)}</span>
                        </div>

                        <div className="book-card-ch">
                          {prog ? `讀至：${chTitle ?? ''}` : `首章：${chTitle ?? ''}`}
                        </div>

                        <div className="progress-bar-row">
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{ width: `${Math.min(100, Math.round(pct))}%` }}
                            />
                          </div>
                          <span className="progress-pct">
                            {prog ? `${pct.toFixed(1)}%` : '未讀'}
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </main>

      {/* 拖曳檔案提示層 */}
      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-overlay-box">
            <FolderPlus size={40} />
            <p>放開滑鼠以匯入書籍（.zip / .md / .txt）</p>
          </div>
        </div>
      )}

      {/* 多散檔合併確認彈窗 */}
      {pendingMultiFiles && (
        <div className="modal-backdrop" onClick={() => setPendingMultiFiles(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>匯入 {pendingMultiFiles.length} 個文字檔</h3>
            <p className="modal-desc">
              偵測到你一次選取了多個散裝文字檔，請問要如何匯入？
            </p>
            <label className="modal-field">
              <span>合併成同一本書時的書名</span>
              <input
                type="text"
                value={mergeTitle}
                onChange={(e) => setMergeTitle(e.target.value)}
                placeholder="輸入書名"
              />
            </label>
            <div className="modal-actions stacked">
              <button
                type="button"
                className="modal-btn primary"
                onClick={() => {
                  const files = pendingMultiFiles;
                  const title = mergeTitle;
                  setPendingMultiFiles(null);
                  void runImport(files, {
                    mergeAsSingleBook: true,
                    customTitle: title,
                  });
                }}
              >
                合併成一本書（自動自然排序）
              </button>
              <button
                type="button"
                className="modal-btn"
                onClick={() => {
                  const files = pendingMultiFiles;
                  setPendingMultiFiles(null);
                  void runImport(files, { mergeAsSingleBook: false });
                }}
              >
                各自作為獨立書籍匯入
              </button>
              <button
                type="button"
                className="modal-btn ghost"
                onClick={() => setPendingMultiFiles(null)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 重新命名對話框 */}
      {renamingBook && (
        <div className="modal-backdrop" onClick={() => setRenamingBook(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>重新命名書籍</h3>
            <label className="modal-field">
              <span>新書名</span>
              <input
                type="text"
                autoFocus
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && renameInput.trim()) {
                    void onRenameBook(renamingBook.id, renameInput).then(() =>
                      setRenamingBook(null)
                    );
                  }
                }}
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="modal-btn ghost"
                onClick={() => setRenamingBook(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="modal-btn primary"
                disabled={!renameInput.trim()}
                onClick={async () => {
                  await onRenameBook(renamingBook.id, renameInput);
                  setRenamingBook(null);
                }}
              >
                儲存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 刪除書籍確認對話框 */}
      {deletingBook && (
        <div className="modal-backdrop" onClick={() => setDeletingBook(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>刪除書籍</h3>
            <p className="modal-desc">
              確定要從本機書架刪除《{deletingBook.title}》嗎？相關的閱讀進度與書籤也會一併移除（不會影響手機原始檔案）。
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="modal-btn ghost"
                onClick={() => setDeletingBook(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="modal-btn danger"
                onClick={async () => {
                  await onDeleteBook(deletingBook.id);
                  setDeletingBook(null);
                }}
              >
                確認刪除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 備份與還原彈窗 */}
      {backupModalOpen && (
        <div className="modal-backdrop" onClick={() => setBackupModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>進度、書籤與筆記備份</h3>
            <p className="modal-desc">
              匯出輕量的 JSON 備份檔（包含排版設定、每本書的閱讀進度、書籤與閱讀筆記，不含書籍原文），方便跨裝置或在將來升級原生 App 時無痛移轉紀錄。
            </p>
            <div className="modal-actions stacked">
              <button
                type="button"
                className="modal-btn primary"
                onClick={handleExportBackup}
              >
                <Download size={16} />
                匯出備份檔（.json）
              </button>
              <button
                type="button"
                className="modal-btn"
                onClick={() => backupInputRef.current?.click()}
              >
                <Upload size={16} />
                從備份檔還原紀錄
              </button>
              <button
                type="button"
                className="modal-btn ghost"
                onClick={() => setBackupModalOpen(false)}
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** 素雅紙質書封元件 */
const BookCoverMini: React.FC<{ book: BookMeta }> = ({ book }) => {
  const palette =
    COVER_PALETTES[book.coverColorIndex % COVER_PALETTES.length] ??
    COVER_PALETTES[0];
  return (
    <div
      className="book-cover"
      style={{ backgroundColor: palette.bg, color: palette.text }}
      aria-hidden="true"
    >
      <div className="book-cover-spine" style={{ backgroundColor: palette.spine }} />
      <div className="book-cover-text">{book.title.slice(0, 12)}</div>
    </div>
  );
};
