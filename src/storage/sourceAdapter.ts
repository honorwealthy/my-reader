import { parseMultiFilesAsBook, parseSingleFile } from '../core/parser';
import { saveParsedBook } from './db';
import type { BookMeta } from '../types/reader';

/** 匯入單本書籍後的回傳結果 */
export interface ImportBookResult {
  book: BookMeta;
  isUpdate: boolean;
  previousChapterCount: number;
}

/**
 * 書籍來源適配器介面
 * 階段一（PWA）：由 WebFileSourceAdapter 實作手動挑選 .zip / .md / .txt 匯入
 * 階段二（原生 Android APK）：可無痛切換至 Capacitor SAF 資料夾掃描實作，不需改動任何閱讀介面
 */
export interface BookSourceAdapter {
  readonly mode: 'web-pwa' | 'native-folder';
  readonly supportsFolderScan: boolean;
  /** 將使用者挑選的檔案匯入離線書庫 */
  importSelectedFiles(
    files: File[],
    options?: { mergeAsSingleBook?: boolean; customTitle?: string }
  ): Promise<{ results: ImportBookResult[]; errors: string[] }>;
}

/** 階段一 PWA 實作：瀏覽器手動檔案匯入 + IndexedDB 離線儲存 */
export const webFileSourceAdapter: BookSourceAdapter = {
  mode: 'web-pwa',
  supportsFolderScan: false,

  async importSelectedFiles(files, options) {
    const results: ImportBookResult[] = [];
    const errors: string[] = [];

    if (files.length === 0) {
      return { results, errors };
    }

    // 若使用者選擇「多個散檔合併為同一本書」
    if (options?.mergeAsSingleBook) {
      try {
        const parsed = await parseMultiFilesAsBook(files, options.customTitle);
        const saved = await saveParsedBook(parsed);
        results.push(saved);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : '匯入多檔書籍失敗');
      }
      return { results, errors };
    }

    // 逐檔各自匯入成獨立書籍（支援一次選多個 .zip / .md / .txt）
    for (const file of files) {
      try {
        const parsed = await parseSingleFile(file);
        const saved = await saveParsedBook(parsed);
        results.push(saved);
      } catch (err) {
        errors.push(
          `${file.name}：${err instanceof Error ? err.message : '解析失敗'}`
        );
      }
    }

    return { results, errors };
  },
};
