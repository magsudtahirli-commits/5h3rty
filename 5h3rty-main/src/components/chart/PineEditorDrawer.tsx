import React, { useState } from 'react';
import { Code2, Eye, EyeOff, Play, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { PineIndicatorConfig } from '../../types/chartDrawings';
import { PINE_TEMPLATES, PineCompileResult } from '../../engine/pineScriptEngine';

interface PineEditorDrawerProps {
  open: boolean;
  onClose: () => void;
  scripts: PineIndicatorConfig[];
  compiledMap: Record<string, PineCompileResult>;
  editingId: string | null;
  draftTitle: string;
  draftCode: string;
  draftOverlay: boolean;
  draftError: string | null;
  onChangeTitle: (v: string) => void;
  onChangeCode: (v: string) => void;
  onChangeOverlay: (v: boolean) => void;
  onNewScript: () => void;
  onLoadTemplate: (templateId: string) => void;
  onRunSave: () => void;
  onEditScript: (cfg: PineIndicatorConfig) => void;
  onToggleScript: (id: string) => void;
  onDeleteScript: (id: string) => void;
  onAskAiForIndicator: (prompt: string) => void;
}

export const PineEditorDrawer: React.FC<PineEditorDrawerProps> = ({
  open,
  onClose,
  scripts,
  compiledMap,
  editingId,
  draftTitle,
  draftCode,
  draftOverlay,
  draftError,
  onChangeTitle,
  onChangeCode,
  onChangeOverlay,
  onNewScript,
  onLoadTemplate,
  onRunSave,
  onEditScript,
  onToggleScript,
  onDeleteScript,
  onAskAiForIndicator,
}) => {
  const [aiIdea, setAiIdea] = useState('');

  if (!open) return null;

  return (
    <div className="border-t border-[#2A2E39] bg-[#181C27] flex flex-col shrink-0 h-[270px]">
      {/* Header Bar */}
      <div className="px-3 py-1.5 border-b border-[#2A2E39] flex flex-wrap items-center justify-between gap-2 bg-[#141824]">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-[#2962FF]" />
          <span className="text-[12px] font-bold text-[#F0F3FA]">Pine Editor</span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#2962FF]/20 text-[#93C5FD]">v5</span>
          <input
            type="text"
            value={draftTitle}
            onChange={(e) => onChangeTitle(e.target.value)}
            placeholder="Indicator name..."
            className="bg-[#131722] border border-[#2A2E39] focus:border-[#2962FF] rounded px-2 py-0.5 text-[11.5px] text-[#F0F3FA] outline-none w-44"
          />
          <label className="inline-flex items-center gap-1 text-[11px] text-[#B2B5BE] cursor-pointer">
            <input
              type="checkbox"
              checked={draftOverlay}
              onChange={(e) => onChangeOverlay(e.target.checked)}
              className="accent-[#2962FF]"
            />
            <span>Overlay</span>
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) onLoadTemplate(e.target.value);
            }}
            className="bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 text-[11px] text-[#D1D4DC] outline-none cursor-pointer"
            title="Load a Pine Script template"
          >
            <option value="">Templates…</option>
            {PINE_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onNewScript}
            className="px-2 py-1 rounded bg-[#131722] hover:bg-[#1E222D] border border-[#2A2E39] text-[11px] text-[#D1D4DC] inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>New</span>
          </button>
          <button
            type="button"
            onClick={onRunSave}
            className="px-3 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-[11.5px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>{editingId ? 'Update on Chart' : 'Add to Chart'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#868993] hover:text-white cursor-pointer"
            title="Close Pine Editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Split: Code Editor + Saved Scripts Rail */}
      <div className="flex flex-1 min-h-0">
        <div className="flex-1 min-w-0 flex flex-col">
          <textarea
            value={draftCode}
            onChange={(e) => onChangeCode(e.target.value)}
            spellCheck={false}
            className="flex-1 w-full bg-[#131722] text-[#D1D4DC] font-mono text-[11.5px] leading-5 p-3 outline-none resize-none"
            placeholder={`//@version=5\nindicator("My Custom EMA", overlay=true)\nlen = input.int(21, "Length")\nplot(ta.ema(close, len), color=#22D3EE, linewidth=2)`}
          />
          {/* Footer: Compiler Error OR AI Prompt shortcut */}
          <div className="px-3 py-1.5 border-t border-[#2A2E39] bg-[#141824] flex items-center justify-between gap-2">
            {draftError ? (
              <span className="text-[11px] font-mono text-[#F23645] truncate">{draftError}</span>
            ) : (
              <span className="text-[10.5px] font-mono text-[#5D606B] truncate">
                Supports: ta.sma/ema/rma/wma/vwma/rsi/macd/bb/atr/stdev/stoch/cci/obv/supertrend/vwap/highest/lowest/crossover/crossunder · plot · hline · plotshape
              </span>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const q = aiIdea.trim();
                if (!q) return;
                onAskAiForIndicator(q);
                setAiIdea('');
              }}
              className="hidden lg:flex items-center gap-1 shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#2962FF]" />
              <input
                type="text"
                value={aiIdea}
                onChange={(e) => setAiIdea(e.target.value)}
                placeholder="Ask AI to write an indicator…"
                className="bg-[#131722] border border-[#2A2E39] focus:border-[#2962FF] rounded px-2 py-0.5 text-[11px] text-[#F0F3FA] outline-none w-52"
              />
              <button
                type="submit"
                className="px-2 py-0.5 rounded bg-[#2962FF]/20 hover:bg-[#2962FF]/35 text-[10.5px] font-semibold text-[#93C5FD] cursor-pointer"
              >
                Generate
              </button>
            </form>
          </div>
        </div>

        {/* Saved Custom Indicators Sidebar */}
        <div className="w-60 shrink-0 border-l border-[#2A2E39] bg-[#141824] flex flex-col">
          <div className="px-2.5 py-1.5 border-b border-[#2A2E39] text-[10.5px] font-bold uppercase text-[#868993]">
            My Indicators ({scripts.length})
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {scripts.length === 0 && (
              <div className="text-[11px] text-[#5D606B] px-1.5 py-2">
                No custom indicators yet. Pick a template, write Pine Script, or ask Chart AI to create one.
              </div>
            )}
            {scripts.map((sc) => {
              const comp = compiledMap[sc.id];
              return (
                <div
                  key={sc.id}
                  className={`px-2 py-1.5 rounded border text-[11px] flex items-center justify-between gap-1 ${
                    editingId === sc.id
                      ? 'bg-[#2962FF]/15 border-[#2962FF]/50 text-[#F0F3FA]'
                      : 'bg-[#131722] border-[#2A2E39] text-[#D1D4DC]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onEditScript(sc)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    title="Click to edit script"
                  >
                    <div className="font-medium truncate flex items-center gap-1">
                      {sc.createdBy === 'ai' && <Sparkles className="w-2.5 h-2.5 text-[#60A5FA] shrink-0" />}
                      <span className="truncate">{sc.title}</span>
                    </div>
                    <div className="text-[9.5px] font-mono text-[#5D606B]">
                      {sc.overlay ? 'Overlay' : 'Pane'}
                      {comp && !comp.ok ? ' · Error' : ''}
                    </div>
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleScript(sc.id)}
                      className="p-0.5 text-[#868993] hover:text-white cursor-pointer"
                      title={sc.visible ? 'Hide' : 'Show'}
                    >
                      {sc.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteScript(sc.id)}
                      className="p-0.5 text-[#868993] hover:text-[#F23645] cursor-pointer"
                      title="Delete indicator"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
