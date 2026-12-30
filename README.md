# 墨流閱讀器（Inkflow Reader）

- **線上部署網址**：https://honorwealthy.github.io/my-reader/

專為繁體中文長篇文字檔打造的**離線左右翻頁 PWA 閱讀器**，適用於 Android Chrome、iOS Safari 與桌面瀏覽器，並預留未來透過 Capacitor 升級為原生 Android APK 的架構介面。

## 主要功能

- **多格式匯入（純本機離線儲存）**
  - `.zip` 書包（自動自然數字排序 `1-2` → `1-10`，支援選填 `book.json` 或子資料夾分組）
  - 單一 `.md` / `.txt`（以 `#` / `##` 標題自動切章，不依賴特定中文「章／節」字眼）
  - 多個散檔一次選取合併匯入
  - **同名書籍更新保留進度**：連載新增章節後重新匯入，自動更新章節並保留原閱讀進度與書籤
- **純橫排左右翻頁引擎**
  - 多欄精準分頁、不裁切半行字
  - 單手點擊熱區（左 30% 上一頁／中 40% 工具列／右 30% 下一頁）＋手指左右跟手滑動翻頁
  - 跨節無縫翻頁、段落級精準續讀（調整字級不跑位）
- **繁中護眼排版**
  - 宋體／黑體／系統字型、字級、行高、段落留白、左右邊距、首行縮排、翻頁動畫開關
  - 五套主題：白紙、暖米紙、竹青、深灰夜、純黑夜（OLED）
  - 場景分隔線（`---`）與引文區塊（`>`）專屬排版美化
- **輔助工具**
  - 目錄篩選與正倒序切換、書籤管理、書內全文關鍵字搜尋
  - **閱讀標記與校對筆記**：長按段落即可觸控滑選／點選特定詞句畫線並寫備註；支援點擊畫線檢視編輯、單筆刪除或清空全部，以及一鍵複製或匯出附原檔名的 Markdown 修正清單
  - 輕量 JSON 進度、書籤與筆記備份／還原

---

## 本機開發與操作指令

> Windows PowerShell 若停用 `.ps1` 執行原則，請改用 `npm.cmd` 取代 `npm`。

```powershell
# 啟動本機開發預覽（電腦與同 Wi-Fi 手機皆可開）
npm.cmd run dev

# 建置正式離線 PWA 版本（產出於 dist/）
npm.cmd run build

# 電腦端一鍵將散裝文字檔資料夾打包成單一 .zip 書包
npm.cmd run pack -- "D:\project\antigravity\novel\8 years old\譯稿" --title "書名"
```

---

## 部署至手機安裝為離線 App（免費）

> 託管僅上傳閱讀器空殼程式，你的所有書籍檔案**僅存於自己手機本機（IndexedDB）**，絕不上傳至任何伺服器。

### 方式一：GitHub Pages（只要有 GitHub 帳號即可，已內建自動部署）
1. 在 GitHub 建立一個新的 **Public** 空倉庫（例如 `reader`；放心，`.gitignore` 已排除所有書檔與 `.zip`，只會上傳閱讀器空殼程式）。
2. 在本專案目錄推送程式碼至 `main` 分支：
   ```powershell
   git init
   git branch -M main
   git add .
   git commit -m "初版：墨流離線閱讀器"
   git remote add origin https://github.com/<你的帳號>/<倉庫名>.git
   git push -u origin main
   ```
3. 進入 GitHub 倉庫頁面 → **Settings → Pages → Build and deployment → Source 選 `GitHub Actions`**。
4. 專案內的 `.github/workflows/deploy-pages.yml` 會自動建置並發佈（約 1 分鐘），完成後網址即為：
   `https://<你的帳號>.github.io/<倉庫名>/`
5. 手機以 Android Chrome 開啟網址 → 點右上角 **「安裝 App」**（或選單「安裝應用程式」）；iOS 以 Safari 開啟 →「分享」→「加入主畫面」。

### 方式二：Cloudflare Pages（可搭配 GitHub 私有倉庫）
1. 將本專案推送至 GitHub 私有倉庫（Private）。
2. 以 GitHub 帳號登入 Cloudflare Pages → 連結該倉庫：
   - Build command：`npm run build`
   - Build output directory：`dist`
3. 部署完成後，同樣以手機瀏覽器開啟網址並安裝至主畫面即可離線使用。
