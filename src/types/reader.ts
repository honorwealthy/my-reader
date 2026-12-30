// 閱讀器核心型別定義

/** 單一章節內的區塊元素型別 */
export type ContentBlockType =
  | 'heading1'
  | 'heading2'
  | 'paragraph'
  | 'divider'
  | 'quote';

/** 解析後的內文區塊 */
export interface ContentBlock {
  /** 章節內連續索引（用於段落級精準續讀與書籤定位） */
  index: number;
  type: ContentBlockType;
  text: string;
}

/** 章節中繼資料（存在 books 表內，書架與目錄載入輕量快速） */
export interface ChapterMeta {
  /** 章節唯一鍵值（來自原檔路徑或順序編號，用於同名更新時對齊進度） */
  key: string;
  /** 章節於本書中的 0-based 索引 */
  index: number;
  /** 目錄顯示標題（優先取第一行 # 標題，無則用檔名） */
  title: string;
  /** 可選分組名稱（來自 book.json、子資料夾或單檔 # / ## 階層） */
  group?: string;
  /** 本章字元數（用於計算全書精準百分比） */
  charCount: number;
  /** 本章起始字元於全書中的累積偏移量 */
  charOffset: number;
}

/** 完整章節資料（分開存於 chapters 表，閱讀該章時才讀取） */
export interface ChapterContent {
  /** 複合主鍵 `${bookId}::${index}` */
  id: string;
  bookId: string;
  index: number;
  key: string;
  title: string;
  blocks: ContentBlock[];
}

/** 書籍中繼資料（書架清單使用） */
export interface BookMeta {
  id: string;
  /** 標準化比對鍵（book.json 的 id 或標準化書名，供增量更新匹配） */
  bookKey: string;
  title: string;
  author?: string;
  /** 來源格式標籤 */
  sourceType: 'zip' | 'md' | 'txt' | 'folder';
  /** 書封色彩索引（依書名穩定雜湊決定） */
  coverColorIndex: number;
  totalChars: number;
  chapterCount: number;
  chapters: ChapterMeta[];
  createdAt: number;
  updatedAt: number;
}

/** 單本書籍的閱讀進度（精準記錄至段落索引） */
export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;
  /** 章節鍵值備份，更新書籍章節增減時仍可精準對齊 */
  chapterKey: string;
  /** 目前畫面第一段的 ContentBlock.index */
  paragraphIndex: number;
  /** 目前章節內頁碼比例（0~1，當段落很長跨頁時可輔助微調） */
  chapterPageRatio: number;
  /** 全書整體進度（0~1） */
  overallRatio: number;
  updatedAt: number;
}

/** 書籤資料 */
export interface Bookmark {
  id: string;
  bookId: string;
  chapterIndex: number;
  chapterKey: string;
  chapterTitle: string;
  paragraphIndex: number;
  /** 書籤位置摘錄文字 */
  excerpt: string;
  createdAt: number;
}

/** 閱讀標記與校對筆記（支援選詞畫線或整段標記＋自由備註） */
export interface ReadingNote {
  id: string;
  bookId: string;
  chapterIndex: number;
  /** 對應原始檔名或鍵值（例如 7-5.md），供重匯對齊與匯出修正清單使用 */
  chapterKey: string;
  chapterTitle: string;
  paragraphIndex: number;
  /** 標記當時的完整段落文字（供匯出上下文與原詞變更比對） */
  paragraphText: string;
  /** 選取字詞於該段落內的起始索引（若為 null 代表整段標記） */
  startOffset: number | null;
  /** 選取字詞於該段落內的結束索引（不含 endOffset；null 代表整段標記） */
  endOffset: number | null;
  /** 使用者選取的特定詞句（整段標記時為空字串） */
  selectedText: string;
  /** 使用者自由撰寫的備註（可留空） */
  note: string;
  /** 更新書籍後，若該段已找不到原標記詞句則為 true */
  textChanged?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** 內建五種護眼閱讀主題 */
export type ThemeId = 'paper' | 'warm' | 'green' | 'dark' | 'oled';

/** 閱讀字型選項 */
export type FontFamilyId = 'serif' | 'sans' | 'system';

/** 使用者排版與閱讀偏好設定 */
export interface ReaderSettings {
  theme: ThemeId;
  fontFamily: FontFamilyId;
  /** 字體大小（px，範圍 14~28） */
  fontSize: number;
  /** 行高倍率（範圍 1.5~2.3） */
  lineHeight: number;
  /** 段落間距（em，範圍 0.3~1.6） */
  paragraphSpacing: number;
  /** 左右頁邊距（px，範圍 12~36） */
  marginX: number;
  /** 首行縮排兩字（預設關閉，適合現代短段落小說） */
  textIndent: boolean;
  /** 左右翻頁平滑動畫（關閉則為電子紙般瞬間切換） */
  pageAnimation: boolean;
  /** 是否顯示頂部與底部微資訊列（章節名、頁碼、進度） */
  showHeaderFooter: boolean;
}

/** 選填的 book.json 規格（放於 ZIP 根目錄或資料夾內） */
export interface BookManifestJson {
  id?: string;
  title?: string;
  author?: string;
  chapters?: Array<{
    file: string;
    title?: string;
    group?: string;
  }>;
}

/** 解析完成待入庫的完整書籍結構 */
export interface ParsedBookData {
  bookKey: string;
  title: string;
  author?: string;
  sourceType: 'zip' | 'md' | 'txt' | 'folder';
  chapters: Array<{
    key: string;
    title: string;
    group?: string;
    blocks: ContentBlock[];
    charCount: number;
  }>;
}

/** 匯出／還原備份檔格式（方便跨裝置或將來移轉至原生 APK） */
export interface ReaderBackupPayload {
  version: 1;
  exportedAt: number;
  settings: ReaderSettings;
  books: Array<{
    bookKey: string;
    title: string;
    progress?: Omit<ReadingProgress, 'bookId'>;
    bookmarks: Array<Omit<Bookmark, 'id' | 'bookId'>>;
    notes?: Array<Omit<ReadingNote, 'id' | 'bookId'>>;
  }>;
}

/** 全文搜尋單筆命中結果 */
export interface SearchMatch {
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  /** 命中前後的上下文片段 */
  snippet: string;
  /** 關鍵字於 snippet 中的起始位置 */
  matchStart: number;
  matchLength: number;
}
