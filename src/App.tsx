import React, { useCallback, useEffect, useState } from 'react';
import { applyThemeToDocument, DEFAULT_SETTINGS, THEMES } from './core/themes';
import {
  deleteBook,
  getBookMeta,
  getReaderSettings,
  listLibrary,
  renameBook,
  requestPersistentStorage,
  saveReaderSettings,
} from './storage/db';
import type { BookMeta, ReaderSettings, ReadingProgress } from './types/reader';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';

/** Android Chrome PWA 安裝事件型別 */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const App: React.FC = () => {
  const [books, setBooks] = useState<BookMeta[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, ReadingProgress>>({});
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [activeBook, setActiveBook] = useState<BookMeta | null>(null);
  const [ready, setReady] = useState<boolean>(false);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  const refreshLibrary = useCallback(async () => {
    const data = await listLibrary();
    setBooks(data.books);
    setProgressMap(data.progressMap);
  }, []);

  const reloadSettings = useCallback(async () => {
    const saved = await getReaderSettings();
    setSettings(saved);
    applyThemeToDocument(saved.theme);
  }, []);

  // 啟動初始化：載入設定、書架，並申請本機持久化儲存
  useEffect(() => {
    (async () => {
      await Promise.all([reloadSettings(), refreshLibrary(), requestPersistentStorage()]);
      setReady(true);
    })();
  }, [reloadSettings, refreshLibrary]);

  // 監聽 Android Chrome PWA 安裝提示事件
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleUpdateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      applyThemeToDocument(next.theme);
      void saveReaderSettings(next);
      return next;
    });
  }, []);

  const handleToggleDarkTheme = useCallback(() => {
    const isDark = THEMES[settings.theme]?.isDark ?? false;
    handleUpdateSettings({ theme: isDark ? 'warm' : 'dark' });
  }, [settings.theme, handleUpdateSettings]);

  const handleOpenBook = useCallback(async (book: BookMeta) => {
    const fresh = (await getBookMeta(book.id)) ?? book;
    setActiveBook(fresh);
  }, []);

  const handleBackToLibrary = useCallback(async () => {
    setActiveBook(null);
    await refreshLibrary();
  }, [refreshLibrary]);

  const handleRenameBook = useCallback(
    async (bookId: string, newTitle: string) => {
      await renameBook(bookId, newTitle);
      await refreshLibrary();
    },
    [refreshLibrary]
  );

  const handleDeleteBook = useCallback(
    async (bookId: string) => {
      await deleteBook(bookId);
      await refreshLibrary();
    },
    [refreshLibrary]
  );

  if (!ready) {
    return <div className="app-boot">載入墨流閱讀器…</div>;
  }

  if (activeBook) {
    return (
      <ReaderView
        key={activeBook.id}
        book={activeBook}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onBackToLibrary={handleBackToLibrary}
      />
    );
  }

  return (
    <LibraryView
      books={books}
      progressMap={progressMap}
      settings={settings}
      canInstallPwa={Boolean(installPrompt)}
      onInstallPwa={handleInstallPwa}
      onOpenBook={handleOpenBook}
      onRefreshLibrary={refreshLibrary}
      onRenameBook={handleRenameBook}
      onDeleteBook={handleDeleteBook}
      onToggleDarkTheme={handleToggleDarkTheme}
      onSettingsReloaded={reloadSettings}
    />
  );
};

export default App;
