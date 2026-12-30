import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Trash2,
  X,
} from 'lucide-react';
import type { ReadingNote } from '../types/reader';

interface NoteEditorSheetProps {
  /** 所屬段落完整文字 */
  paragraphText: string;
  /** 所屬章節標題 */
  chapterTitle: string;
  /** 若為編輯既有筆記則傳入，新增時為 null */
  existingNote: ReadingNote | null;
  onSave: (payload: {
    startOffset: number | null;
    endOffset: number | null;
    selectedText: string;
    note: string;
  }) => Promise<void> | void;
  onDelete?: (noteId: string) => Promise<void> | void;
  onClose: () => void;
}

interface CharUnit {
  char: string;
  /** 對應原字串的 UTF-16 起始偏移 */
  utf16Start: number;
  /** 對應原字串的 UTF-16 結束偏移 */
  utf16End: number;
}

/** 將字串拆成字元陣列，同時保留精準 UTF-16 索引以相容 slice 與罕見字 */
function splitCharUnits(text: string): CharUnit[] {
  const units: CharUnit[] = [];
  let offset = 0;
  for (const ch of text) {
    units.push({
      char: ch,
      utf16Start: offset,
      utf16End: offset + ch.length,
    });
    offset += ch.length;
  }
  return units;
}

export const NoteEditorSheet: React.FC<NoteEditorSheetProps> = ({
  paragraphText,
  chapterTitle,
  existingNote,
  onSave,
  onDelete,
  onClose,
}) => {
  const charUnits = useMemo(() => splitCharUnits(paragraphText), [paragraphText]);

  // 依據既有筆記計算初始選取字元區間（0-based 字元索引，雙閉區間 [startIdx, endIdx]）
  const initialRange = useMemo((): { start: number; end: number } | null => {
    if (
      !existingNote ||
      existingNote.startOffset === null ||
      existingNote.endOffset === null
    ) {
      return null;
    }
    const startIdx = charUnits.findIndex(
      (u) => u.utf16Start >= existingNote.startOffset!
    );
    if (startIdx === -1) return null;
    let endIdx = startIdx;
    for (let i = startIdx; i < charUnits.length; i++) {
      if (charUnits[i].utf16End <= existingNote.endOffset!) {
        endIdx = i;
      } else {
        break;
      }
    }
    return { start: startIdx, end: endIdx };
  }, [existingNote, charUnits]);

  const [range, setRange] = useState<{ start: number; end: number } | null>(
    initialRange
  );
  const [noteText, setNoteText] = useState<string>(existingNote?.note ?? '');
  const [saving, setSaving] = useState<boolean>(false);

  // 觸控滑選狀態（支援拖曳滑過多個字，也支援先點起點再點終點）
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    anchorIdx: number;
    moved: boolean;
    prevRangeWasSingle: boolean;
    prevAnchor: number;
  }>({
    active: false,
    pointerId: -1,
    anchorIdx: -1,
    moved: false,
    prevRangeWasSingle: false,
    prevAnchor: -1,
  });

  const getCharIndexFromPoint = (clientX: number, clientY: number): number | null => {
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return null;
    const span = el.closest<HTMLElement>('[data-char-idx]');
    if (!span) return null;
    const idx = Number(span.dataset.charIdx);
    return Number.isNaN(idx) ? null : idx;
  };

  const handlePickerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const idx = getCharIndexFromPoint(e.clientX, e.clientY);
    if (idx === null) return;

    const prevWasSingle = Boolean(range && range.start === range.end);
    const prevAnchor = range ? range.start : -1;

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      anchorIdx: idx,
      moved: false,
      prevRangeWasSingle: prevWasSingle,
      prevAnchor,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略部分瀏覽器不支援 capture
    }

    // 若上一次剛點選了單一字且這次點了不同字，先保留待抬起或拖曳決定；否則立即標記目前起點
    if (!prevWasSingle || prevAnchor === idx) {
      setRange({ start: idx, end: idx });
    }
  };

  const handlePickerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragRef.current;
    if (!ds.active || ds.pointerId !== e.pointerId) return;
    const idx = getCharIndexFromPoint(e.clientX, e.clientY);
    if (idx === null) return;
    if (idx !== ds.anchorIdx) {
      ds.moved = true;
    }
    setRange({
      start: Math.min(ds.anchorIdx, idx),
      end: Math.max(ds.anchorIdx, idx),
    });
  };

  const handlePickerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragRef.current;
    if (!ds.active || ds.pointerId !== e.pointerId) return;
    ds.active = false;

    // 沒有拖曳、且前次剛好選了單一字時，第二次點擊另一字直接連成詞彙區間
    if (!ds.moved && ds.prevRangeWasSingle && ds.prevAnchor !== -1) {
      if (ds.anchorIdx === ds.prevAnchor) {
        setRange({ start: ds.anchorIdx, end: ds.anchorIdx });
      } else {
        setRange({
          start: Math.min(ds.prevAnchor, ds.anchorIdx),
          end: Math.max(ds.prevAnchor, ds.anchorIdx),
        });
      }
    }
  };

  // 起點／終點單字微調
  const nudgeStart = (delta: number) => {
    if (!range) return;
    const nextStart = Math.max(0, Math.min(range.end, range.start + delta));
    setRange({ start: nextStart, end: range.end });
  };

  const nudgeEnd = (delta: number) => {
    if (!range) return;
    const nextEnd = Math.max(
      range.start,
      Math.min(charUnits.length - 1, range.end + delta)
    );
    setRange({ start: range.start, end: nextEnd });
  };

  const selectedOffsets = useMemo(() => {
    if (!range || charUnits.length === 0) {
      return { startOffset: null, endOffset: null, selectedText: '' };
    }
    const startOffset = charUnits[range.start]?.utf16Start ?? 0;
    const endOffset = charUnits[range.end]?.utf16End ?? startOffset;
    return {
      startOffset,
      endOffset,
      selectedText: paragraphText.slice(startOffset, endOffset),
    };
  }, [range, charUnits, paragraphText]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave({
        startOffset: selectedOffsets.startOffset,
        endOffset: selectedOffsets.endOffset,
        selectedText: selectedOffsets.selectedText,
        note: noteText.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existingNote || !onDelete || saving) return;
    setSaving(true);
    try {
      await onDelete(existingNote.id);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div
        className="bottom-sheet note-editor-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={existingNote ? '編輯標記與備註' : '新增標記與備註'}
      >
        <div className="sheet-header">
          <div className="note-sheet-title-wrap">
            <h3>{existingNote ? '編輯標記' : '新增標記'}</h3>
            <span className="note-sheet-sub">{chapterTitle}</span>
          </div>
          <div className="sheet-header-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="關閉"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="sheet-body note-sheet-body">
          {/* 選詞提示與已選預覽列 */}
          <div className="word-picker-header">
            <span className="word-picker-hint">
              {selectedOffsets.selectedText
                ? `已選詞（${range ? range.end - range.start + 1 : 0} 字）：`
                : '滑過或點選頭尾字以標記特定詞句（不選則標記整段）'}
            </span>
            {range && (
              <button
                type="button"
                className="text-btn compact"
                onClick={() => setRange(null)}
              >
                <Eraser size={14} />
                改標整段
              </button>
            )}
          </div>

          {/* 自訂觸控滑選段落文字區（不彈系統複製氣泡，手機單手好滑選） */}
          <div
            className="word-picker-box"
            onPointerDown={handlePickerPointerDown}
            onPointerMove={handlePickerPointerMove}
            onPointerUp={handlePickerPointerUp}
            onPointerCancel={handlePickerPointerUp}
          >
            {charUnits.map((unit, idx) => {
              const isSelected = Boolean(
                range && idx >= range.start && idx <= range.end
              );
              const isStart = Boolean(range && idx === range.start);
              const isEnd = Boolean(range && idx === range.end);
              return (
                <span
                  key={idx}
                  data-char-idx={idx}
                  className={`picker-char ${isSelected ? 'selected' : ''} ${
                    isStart ? 'edge-start' : ''
                  } ${isEnd ? 'edge-end' : ''}`}
                >
                  {unit.char}
                </span>
              );
            })}
          </div>

          {/* 選取後的單字頭尾微調列 */}
          {range && (
            <div className="word-nudge-bar">
              <div className="word-nudge-group">
                <span>起點</span>
                <button
                  type="button"
                  className="nudge-btn"
                  disabled={range.start <= 0}
                  onClick={() => nudgeStart(-1)}
                  aria-label="起點左移一字"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="nudge-btn"
                  disabled={range.start >= range.end}
                  onClick={() => nudgeStart(1)}
                  aria-label="起點右移一字"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              <div className="word-selected-pill" title={selectedOffsets.selectedText}>
                「{selectedOffsets.selectedText}」
              </div>

              <div className="word-nudge-group">
                <span>終點</span>
                <button
                  type="button"
                  className="nudge-btn"
                  disabled={range.end <= range.start}
                  onClick={() => nudgeEnd(-1)}
                  aria-label="終點左移一字"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="nudge-btn"
                  disabled={range.end >= charUnits.length - 1}
                  onClick={() => nudgeEnd(1)}
                  aria-label="終點右移一字"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}

          {/* 自由備註輸入欄（簡潔無分類） */}
          <label className="note-textarea-field">
            <span>備註（選填）</span>
            <textarea
              rows={3}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="記錄覺得不順的地方或建議改法（留空也可直接存記號）…"
            />
          </label>

          {/* 底部動作按鈕列 */}
          <div className="note-sheet-actions">
            {existingNote && onDelete ? (
              <button
                type="button"
                className="modal-btn danger-outline"
                disabled={saving}
                onClick={handleDelete}
              >
                <Trash2 size={16} />
                刪除
              </button>
            ) : (
              <button
                type="button"
                className="modal-btn ghost"
                onClick={onClose}
              >
                取消
              </button>
            )}

            <button
              type="button"
              className="modal-btn primary flex-1"
              disabled={saving}
              onClick={handleSave}
            >
              {saving ? '儲存中…' : existingNote ? '儲存變更' : '儲存標記'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
