import type { FontFamilyId, ReaderSettings, ThemeId } from '../types/reader';

/** 閱讀主題色票定義 */
export interface ThemePalette {
  id: ThemeId;
  name: string;
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceElevated: string;
  text: string;
  textMuted: string;
  accent: string;
  border: string;
  quoteBg: string;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  paper: {
    id: 'paper',
    name: '白紙',
    isDark: false,
    bg: '#FAF9F6',
    surface: '#FFFFFF',
    surfaceElevated: '#F2F0EB',
    text: '#222222',
    textMuted: '#757575',
    accent: '#9E4B2B',
    border: 'rgba(0, 0, 0, 0.08)',
    quoteBg: 'rgba(0, 0, 0, 0.035)',
  },
  warm: {
    id: 'warm',
    name: '暖米紙',
    isDark: false,
    bg: '#F4ECD8',
    surface: '#FAF4E4',
    surfaceElevated: '#EAE0C8',
    text: '#382E24',
    textMuted: '#7D6E5D',
    accent: '#A8522E',
    border: 'rgba(56, 46, 36, 0.11)',
    quoteBg: 'rgba(56, 46, 36, 0.05)',
  },
  green: {
    id: 'green',
    name: '竹青',
    isDark: false,
    bg: '#DCEAD9',
    surface: '#E7F2E5',
    surfaceElevated: '#CEE0CA',
    text: '#213224',
    textMuted: '#586E5C',
    accent: '#356E47',
    border: 'rgba(33, 50, 36, 0.11)',
    quoteBg: 'rgba(33, 50, 36, 0.05)',
  },
  dark: {
    id: 'dark',
    name: '深灰夜',
    isDark: true,
    bg: '#1D1E21',
    surface: '#26282C',
    surfaceElevated: '#303338',
    text: '#C6C9D0',
    textMuted: '#838894',
    accent: '#D28A5B',
    border: 'rgba(255, 255, 255, 0.09)',
    quoteBg: 'rgba(255, 255, 255, 0.05)',
  },
  oled: {
    id: 'oled',
    name: '純黑夜',
    isDark: true,
    bg: '#000000',
    surface: '#111214',
    surfaceElevated: '#1C1E22',
    text: '#9B9FA6',
    textMuted: '#636873',
    accent: '#C47D50',
    border: 'rgba(255, 255, 255, 0.1)',
    quoteBg: 'rgba(255, 255, 255, 0.06)',
  },
};

export const THEME_LIST: ThemePalette[] = [
  THEMES.paper,
  THEMES.warm,
  THEMES.green,
  THEMES.dark,
  THEMES.oled,
];

/** 繁體中文長文排版字型堆疊 */
export const FONT_FAMILIES: Record<FontFamilyId, { name: string; css: string }> = {
  serif: {
    name: '宋體',
    css: "'Noto Serif TC', 'Source Han Serif TC', 'Songti TC', 'PMingLiU', Georgia, serif",
  },
  sans: {
    name: '黑體',
    css: "'Noto Sans TC', 'Source Han Sans TC', 'PingFang TC', 'Microsoft JhengHei', sans-serif",
  },
  system: {
    name: '系統預設',
    css: "system-ui, -apple-system, 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif",
  },
};

/** 預設排版設定（針對繁中短段落長篇小說最佳化） */
export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'warm',
  fontFamily: 'serif',
  fontSize: 19,
  lineHeight: 1.85,
  paragraphSpacing: 0.85,
  marginX: 20,
  textIndent: false,
  pageAnimation: true,
  showHeaderFooter: true,
};

/** 莫蘭迪書布封面色票（依書名穩定雜湊分配） */
export const COVER_PALETTES = [
  { bg: '#4E5D6C', spine: '#374450', text: '#F4F1EA' },
  { bg: '#6E5549', spine: '#523E35', text: '#F7F2EA' },
  { bg: '#4C6458', spine: '#364A40', text: '#F1F5F0' },
  { bg: '#6A5B73', spine: '#4F4257', text: '#F5F1F7' },
  { bg: '#7D6346', spine: '#5E4831', text: '#FAF5EC' },
  { bg: '#4A5F75', spine: '#354659', text: '#F0F4F8' },
  { bg: '#785053', spine: '#5B3A3D', text: '#FAF2F2' },
  { bg: '#57665B', spine: '#3F4B43', text: '#F2F6F3' },
];

const THEME_CACHE_KEY = 'inkflow-theme-cache-v1';

/** 將主題套用至根節點 CSS 變數、系統色彩模式與行動裝置狀態列／底部導覽列色 */
export function applyThemeToDocument(themeId: ThemeId): void {
  const palette = THEMES[themeId] ?? THEMES.warm;
  const root = document.documentElement;
  root.style.setProperty('--bg', palette.bg);
  root.style.setProperty('--surface', palette.surface);
  root.style.setProperty('--surface-elevated', palette.surfaceElevated);
  root.style.setProperty('--text', palette.text);
  root.style.setProperty('--text-muted', palette.textMuted);
  root.style.setProperty('--accent', palette.accent);
  root.style.setProperty('--border', palette.border);
  root.style.setProperty('--quote-bg', palette.quoteBg);
  root.style.backgroundColor = palette.bg;
  root.style.colorScheme = palette.isDark ? 'dark' : 'light';
  root.dataset.theme = palette.id;

  if (document.body) {
    document.body.style.backgroundColor = palette.bg;
  }

  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', palette.bg);
  }
  const metaScheme = document.getElementById('meta-color-scheme');
  if (metaScheme) {
    metaScheme.setAttribute('content', palette.isDark ? 'dark' : 'light');
  }
  const metaApple = document.getElementById('meta-apple-status');
  if (metaApple) {
    metaApple.setAttribute('content', palette.isDark ? 'black-translucent' : 'default');
  }

  try {
    localStorage.setItem(
      THEME_CACHE_KEY,
      JSON.stringify({ id: palette.id, bg: palette.bg, isDark: palette.isDark })
    );
  } catch {
    // 忽略無痕模式儲存限制
  }
}
