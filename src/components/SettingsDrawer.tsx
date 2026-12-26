import React from 'react';
import { RotateCcw, X } from 'lucide-react';
import { DEFAULT_SETTINGS, FONT_FAMILIES, THEME_LIST } from '../core/themes';
import type { FontFamilyId, ReaderSettings } from '../types/reader';

interface SettingsDrawerProps {
  settings: ReaderSettings;
  onUpdate: (patch: Partial<ReaderSettings>) => void;
  onClose: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  settings,
  onUpdate,
  onClose,
}) => {
  const fontIds: FontFamilyId[] = ['serif', 'sans', 'system'];

  return (
    <div className="drawer-backdrop light-backdrop" onClick={onClose}>
      <div
        className="bottom-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="排版與閱讀設定"
      >
        <div className="sheet-header">
          <h3>排版設定</h3>
          <div className="sheet-header-actions">
            <button
              type="button"
              className="text-btn"
              onClick={() => onUpdate(DEFAULT_SETTINGS)}
              title="還原預設排版"
            >
              <RotateCcw size={15} />
              重設
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="關閉設定"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="sheet-body">
          {/* 字型選擇 */}
          <div className="setting-group">
            <label className="setting-label">字型</label>
            <div className="segmented-control">
              {fontIds.map((fid) => (
                <button
                  key={fid}
                  type="button"
                  className={settings.fontFamily === fid ? 'active' : ''}
                  style={{ fontFamily: FONT_FAMILIES[fid].css }}
                  onClick={() => onUpdate({ fontFamily: fid })}
                >
                  {FONT_FAMILIES[fid].name}
                </button>
              ))}
            </div>
          </div>

          {/* 護眼主題 */}
          <div className="setting-group">
            <label className="setting-label">主題配色</label>
            <div className="theme-grid">
              {THEME_LIST.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`theme-chip ${settings.theme === t.id ? 'selected' : ''}`}
                  style={{ backgroundColor: t.bg, color: t.text }}
                  onClick={() => onUpdate({ theme: t.id })}
                >
                  {t.name}
                </button>
              ))}
            </div>
          </div>

          {/* 字體大小 */}
          <div className="setting-slider-row">
            <div className="setting-label-row">
              <span>字體大小</span>
              <span className="setting-val">{settings.fontSize} px</span>
            </div>
            <input
              type="range"
              min={14}
              max={28}
              step={1}
              value={settings.fontSize}
              onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
            />
          </div>

          {/* 行高 */}
          <div className="setting-slider-row">
            <div className="setting-label-row">
              <span>行距倍率</span>
              <span className="setting-val">{settings.lineHeight.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={1.5}
              max={2.3}
              step={0.05}
              value={settings.lineHeight}
              onChange={(e) => onUpdate({ lineHeight: Number(e.target.value) })}
            />
          </div>

          {/* 段落間距 */}
          <div className="setting-slider-row">
            <div className="setting-label-row">
              <span>段落留白</span>
              <span className="setting-val">
                {settings.paragraphSpacing.toFixed(2)} em
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={1.6}
              step={0.05}
              value={settings.paragraphSpacing}
              onChange={(e) =>
                onUpdate({ paragraphSpacing: Number(e.target.value) })
              }
            />
          </div>

          {/* 左右邊距 */}
          <div className="setting-slider-row">
            <div className="setting-label-row">
              <span>左右邊距</span>
              <span className="setting-val">{settings.marginX} px</span>
            </div>
            <input
              type="range"
              min={12}
              max={36}
              step={2}
              value={settings.marginX}
              onChange={(e) => onUpdate({ marginX: Number(e.target.value) })}
            />
          </div>

          {/* 切換開關列 */}
          <div className="setting-toggles">
            <label className="toggle-row">
              <span>首行縮排兩字</span>
              <input
                type="checkbox"
                checked={settings.textIndent}
                onChange={(e) => onUpdate({ textIndent: e.target.checked })}
              />
            </label>

            <label className="toggle-row">
              <span>翻頁平滑動畫</span>
              <input
                type="checkbox"
                checked={settings.pageAnimation}
                onChange={(e) => onUpdate({ pageAnimation: e.target.checked })}
              />
            </label>

            <label className="toggle-row">
              <span>顯示頁眉與頁碼</span>
              <input
                type="checkbox"
                checked={settings.showHeaderFooter}
                onChange={(e) =>
                  onUpdate({ showHeaderFooter: e.target.checked })
                }
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
