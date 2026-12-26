#!/usr/bin/env node
/**
 * 墨流閱讀器 — 電腦端一鍵打包工具
 * 將散裝 .md / .txt 資料夾打包成單一 .zip 書包（可選自動生成 book.json 目錄索引）
 *
 * 用法範例：
 *   npm run pack -- "D:\project\antigravity\novel\8 years old\譯稿"
 *   npm run pack -- "D:\project\antigravity\novel\8 years old\譯稿" --title "我的書名" --out "D:\output\book.zip"
 *   npm run pack -- "D:\path\to\folder" --no-json
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

const SUPPORTED_EXT = /\.(md|markdown|txt)$/i;
const GENERIC_DIR_NAMES = new Set(['譯稿', '原稿', '正文', 'chapters', 'text', 'md', 'txt', 'src']);

/** 自然數字排序 */
function naturalCompare(a, b) {
  const tokensA = a.split(/(\d+)/);
  const tokensB = b.split(/(\d+)/);
  const len = Math.max(tokensA.length, tokensB.length);
  for (let i = 0; i < len; i++) {
    const partA = tokensA[i];
    const partB = tokensB[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;
    const isNumA = /^\d+$/.test(partA);
    const isNumB = /^\d+$/.test(partB);
    if (isNumA && isNumB) {
      const diff = Number(partA) - Number(partB);
      if (diff !== 0) return diff;
      if (partA.length !== partB.length) return partA.length - partB.length;
    } else {
      const cmp = partA.localeCompare(partB, 'zh-Hant');
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

/** 遞迴收集資料夾內所有 .md / .txt 檔案 */
async function collectTextFiles(rootDir, currentDir = rootDir) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectTextFiles(rootDir, fullPath);
      results.push(...nested);
    } else if (entry.isFile() && SUPPORTED_EXT.test(entry.name)) {
      const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      results.push({ fullPath, rel });
    }
  }
  return results;
}

/** 從內容擷取第一個 # 標題 */
function extractFirstHeading(text, fallback) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^#+\s+(.+)$/.exec(trimmed);
    if (match) return match[1].trim();
    break;
  }
  return fallback;
}

/** 簡易命令列參數解析 */
function parseArgs(argv) {
  const args = {
    sourceDir: '',
    title: '',
    author: '',
    out: '',
    includeJson: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--title' && argv[i + 1]) {
      args.title = argv[++i];
    } else if (token === '--author' && argv[i + 1]) {
      args.author = argv[++i];
    } else if (token === '--out' && argv[i + 1]) {
      args.out = argv[++i];
    } else if (token === '--no-json') {
      args.includeJson = false;
    } else if (!token.startsWith('--') && !args.sourceDir) {
      args.sourceDir = token;
    }
  }
  return args;
}

function sanitizeFileName(name) {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'book';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.sourceDir) {
    console.log('用法：npm run pack -- "<文字檔資料夾路徑>" [--title "書名"] [--author "作者"] [--out "輸出.zip"] [--no-json]');
    process.exit(1);
  }

  const resolvedSource = path.resolve(args.sourceDir);
  const stat = await fs.stat(resolvedSource).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    console.error(`找不到指定的資料夾：${resolvedSource}`);
    process.exit(1);
  }

  const files = await collectTextFiles(resolvedSource);
  if (files.length === 0) {
    console.error(`資料夾內沒有找到任何 .md 或 .txt 檔案：${resolvedSource}`);
    process.exit(1);
  }

  files.sort((a, b) => naturalCompare(a.rel, b.rel));

  // 自動推斷書名：若目標資料夾名稱是「譯稿」等泛稱，優先改取上一層資料夾名稱
  const baseName = path.basename(resolvedSource);
  const parentName = path.basename(path.dirname(resolvedSource));
  const inferredTitle =
    GENERIC_DIR_NAMES.has(baseName.toLowerCase()) && parentName
      ? parentName
      : baseName;
  const bookTitle = args.title.trim() || inferredTitle;
  const bookId = bookTitle
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[\\/:*?"<>|]/g, '');

  const hasSubfolders = files.some((f) => f.rel.includes('/'));
  const zip = new JSZip();
  const chapters = [];

  for (const item of files) {
    const contentBuf = await fs.readFile(item.fullPath);
    const contentText = contentBuf.toString('utf8');
    const fallbackTitle = path.basename(item.rel).replace(/\.[^.]+$/, '');
    const heading = extractFirstHeading(contentText, fallbackTitle);

    zip.file(item.rel, contentBuf);

    const chapterEntry = {
      file: item.rel,
      title: heading,
    };
    if (hasSubfolders) {
      const slashIdx = item.rel.indexOf('/');
      chapterEntry.group = slashIdx > 0 ? item.rel.slice(0, slashIdx) : '其他';
    }
    chapters.push(chapterEntry);
  }

  if (args.includeJson) {
    const manifest = {
      id: bookId,
      title: bookTitle,
      ...(args.author.trim() ? { author: args.author.trim() } : {}),
      chapters,
    };
    zip.file('book.json', JSON.stringify(manifest, null, 2));
  }

  const defaultOutDir = path.resolve(process.cwd(), 'packed-books');
  const outPath = args.out
    ? path.resolve(args.out)
    : path.join(defaultOutDir, `${sanitizeFileName(bookTitle)}.zip`);

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  await fs.writeFile(outPath, zipBuffer);

  console.log(`打包完成！`);
  console.log(`  書名：${bookTitle}`);
  console.log(`  章節數：${chapters.length} 節`);
  console.log(`  內含 book.json：${args.includeJson ? '是' : '否'}`);
  console.log(`  輸出位置：${outPath}`);
}

main().catch((err) => {
  console.error('打包過程發生錯誤：', err);
  process.exit(1);
});
