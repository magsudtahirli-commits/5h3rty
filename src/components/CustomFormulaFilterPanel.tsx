import React, { useMemo, useState } from 'react';
import {
  CustomFilterComparator,
  CustomFilterOperand,
  CustomFilterOperator,
  CustomIndicatorFilter,
} from '../types/regularScreener';
import {
  CUSTOM_COMPARATOR_SYMBOLS,
  CUSTOM_METRIC_GROUPS,
  CUSTOM_OPERATOR_SYMBOLS,
  formatCustomFormula,
  REGULAR_SCREENER_METRICS,
} from '../engine/customFilterEngine';
import { Pencil, Plus, Trash2, X } from 'lucide-react';

interface CustomFormulaFilterPanelProps {
  filters: CustomIndicatorFilter[];
  onChange: (next: CustomIndicatorFilter[]) => void;
}

const inputCls =
  'w-full bg-[#181C27] border border-[#2A2E39] focus:border-[#2962FF] rounded px-2 py-1.5 text-[11.5px] text-[#F0F3FA] outline-none tabular-nums';
const labelCls = 'block text-[10px] font-medium text-[#868993] mb-0.5 whitespace-nowrap';

const NUMBER_KEY = '__number__';

interface QuickFormulaTemplate {
  label: string;
  draft: Omit<CustomIndicatorFilter, 'id' | 'enabled'>;
}

const QUICK_TEMPLATES: QuickFormulaTemplate[] = [
  {
    label: 'P/E ÷ Rev Growth',
    draft: {
      name: 'My PEG',
      left: { kind: 'metric', key: 'peRatio' },
      operator: 'div',
      right: { kind: 'metric', key: 'revenueGrowthPct' },
      comparator: 'lte',
      target: { kind: 'number', value: 1.5 },
    },
  },
  {
    label: 'EMA 20 − EMA 50',
    draft: {
      name: 'EMA Spread',
      left: { kind: 'metric', key: 'ema20' },
      operator: 'sub',
      right: { kind: 'metric', key: 'ema50' },
      comparator: 'gt',
      target: { kind: 'number', value: 0 },
    },
  },
  {
    label: 'Price ÷ EMA 200',
    draft: {
      name: 'vs EMA200',
      left: { kind: 'metric', key: 'price' },
      operator: 'div',
      right: { kind: 'metric', key: 'ema200' },
      comparator: 'gte',
      target: { kind: 'number', value: 1 },
    },
  },
  {
    label: 'Tech + Fund Score',
    draft: {
      name: 'Total Score',
      left: { kind: 'metric', key: 'techScore' },
      operator: 'add',
      right: { kind: 'metric', key: 'fundScore' },
      comparator: 'gte',
      target: { kind: 'number', value: 110 },
    },
  },
  {
    label: 'ROE + ROIC',
    draft: {
      name: 'Return Sum',
      left: { kind: 'metric', key: 'roePct' },
      operator: 'add',
      right: { kind: 'metric', key: 'roicPct' },
      comparator: 'gte',
      target: { kind: 'number', value: 30 },
    },
  },
  {
    label: 'Vol ÷ Avg Vol',
    draft: {
      name: 'Vol Ratio',
      left: { kind: 'metric', key: 'volume' },
      operator: 'div',
      right: { kind: 'metric', key: 'avgVolume' },
      comparator: 'gte',
      target: { kind: 'number', value: 1.5 },
    },
  },
];

function makeId(): string {
  return `cf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

interface OperandPickerProps {
  label: string;
  operand: CustomFilterOperand;
  onChange: (op: CustomFilterOperand) => void;
  availableCustom: CustomIndicatorFilter[];
  numberText: string;
  onNumberTextChange: (val: string) => void;
}

const OperandPicker: React.FC<OperandPickerProps> = ({
  label,
  operand,
  onChange,
  availableCustom,
  numberText,
  onNumberTextChange,
}) => {
  const selectValue = operand.kind === 'number' ? NUMBER_KEY : operand.key;

  return (
    <div className="min-w-0 flex-1">
      <label className={labelCls}>{label}</label>
      <div className="flex items-center gap-1">
        <select
          value={selectValue}
          onChange={(e) => {
            const v = e.target.value;
            if (v === NUMBER_KEY) {
              const parsed = Number(numberText);
              onChange({ kind: 'number', value: Number.isFinite(parsed) ? parsed : 0 });
            } else {
              onChange({ kind: 'metric', key: v });
            }
          }}
          className={inputCls}
        >
          <option value={NUMBER_KEY}>Custom # (number)</option>
          {availableCustom.length > 0 && (
            <optgroup label="Your Custom Indicators">
              {availableCustom.map((cf) => (
                <option key={cf.id} value={`custom:${cf.id}`}>
                  {cf.name}
                </option>
              ))}
            </optgroup>
          )}
          {CUSTOM_METRIC_GROUPS.map((group) => (
            <optgroup key={group} label={group}>
              {REGULAR_SCREENER_METRICS.filter((m) => m.group === group).map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {operand.kind === 'number' && (
          <input
            type="number"
            step="any"
            value={numberText}
            onChange={(e) => {
              const s = e.target.value;
              onNumberTextChange(s);
              const n = Number(s);
              if (s.trim() !== '' && Number.isFinite(n)) {
                onChange({ kind: 'number', value: n });
              }
            }}
            placeholder="0"
            className="w-20 shrink-0 bg-[#181C27] border border-[#2A2E39] focus:border-[#2962FF] rounded px-2 py-1.5 text-[11.5px] text-[#F0F3FA] outline-none tabular-nums"
          />
        )}
      </div>
    </div>
  );
};

export const CustomFormulaFilterPanel: React.FC<CustomFormulaFilterPanelProps> = ({
  filters,
  onChange,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [left, setLeft] = useState<CustomFilterOperand>({ kind: 'metric', key: 'peRatio' });
  const [leftNumText, setLeftNumText] = useState('1');
  const [operator, setOperator] = useState<CustomFilterOperator>('div');
  const [right, setRight] = useState<CustomFilterOperand>({ kind: 'metric', key: 'revenueGrowthPct' });
  const [rightNumText, setRightNumText] = useState('1');
  const [comparator, setComparator] = useState<CustomFilterComparator>('none');
  const [target, setTarget] = useState<CustomFilterOperand>({ kind: 'number', value: 1.5 });
  const [targetNumText, setTargetNumText] = useState('1.5');
  const [formError, setFormError] = useState<string | null>(null);

  // Only allow referencing custom indicators defined BEFORE the one being edited to prevent circular refs
  const availableCustom = useMemo(() => {
    if (!editingId) return filters;
    const idx = filters.findIndex((f) => f.id === editingId);
    return idx >= 0 ? filters.slice(0, idx) : filters;
  }, [filters, editingId]);

  const resetBuilder = () => {
    setEditingId(null);
    setName('');
    setLeft({ kind: 'metric', key: 'peRatio' });
    setLeftNumText('1');
    setOperator('div');
    setRight({ kind: 'metric', key: 'revenueGrowthPct' });
    setRightNumText('1');
    setComparator('none');
    setTarget({ kind: 'number', value: 1.5 });
    setTargetNumText('1.5');
    setFormError(null);
  };

  const loadIntoBuilder = (tpl: Omit<CustomIndicatorFilter, 'id' | 'enabled'>) => {
    setName(tpl.name);
    setLeft(tpl.left);
    setLeftNumText(tpl.left.kind === 'number' ? String(tpl.left.value) : '1');
    setOperator(tpl.operator);
    setRight(tpl.right);
    setRightNumText(tpl.right.kind === 'number' ? String(tpl.right.value) : '1');
    setComparator(tpl.comparator);
    setTarget(tpl.target);
    setTargetNumText(tpl.target.kind === 'number' ? String(tpl.target.value) : '0');
    setFormError(null);
  };

  const startEdit = (cf: CustomIndicatorFilter) => {
    setEditingId(cf.id);
    loadIntoBuilder({
      name: cf.name,
      left: cf.left,
      operator: cf.operator,
      right: cf.right,
      comparator: cf.comparator,
      target: cf.target,
    });
  };

  const handleSave = () => {
    const cleanLeft: CustomFilterOperand =
      left.kind === 'number' ? { kind: 'number', value: Number(leftNumText) } : left;
    const cleanRight: CustomFilterOperand =
      right.kind === 'number' ? { kind: 'number', value: Number(rightNumText) } : right;
    const cleanTarget: CustomFilterOperand =
      target.kind === 'number' ? { kind: 'number', value: Number(targetNumText) } : target;

    if (cleanLeft.kind === 'number' && !Number.isFinite(cleanLeft.value)) {
      setFormError('Enter a valid number for Indicator A.');
      return;
    }
    if (cleanRight.kind === 'number' && !Number.isFinite(cleanRight.value)) {
      setFormError('Enter a valid number for Indicator B.');
      return;
    }
    if (comparator !== 'none' && cleanTarget.kind === 'number' && !Number.isFinite(cleanTarget.value)) {
      setFormError('Enter a valid target number for the filter rule.');
      return;
    }
    if (left.kind === 'metric' && right.kind === 'metric' && operator === 'div' && left.key === right.key) {
      // Allowed, just pointless? Keep allowed cleanly.
    }

    const fallbackName = formatCustomFormula(
      { left: cleanLeft, operator, right: cleanRight, comparator: 'none', target: cleanTarget },
      availableCustom
    ).slice(0, 24);
    const finalName = name.trim().slice(0, 32) || fallbackName || 'Custom';

    setFormError(null);

    if (editingId) {
      onChange(
        filters.map((f) =>
          f.id === editingId
            ? {
                ...f,
                name: finalName,
                left: cleanLeft,
                operator,
                right: cleanRight,
                comparator,
                target: cleanTarget,
              }
            : f
        )
      );
      resetBuilder();
    } else {
      const next: CustomIndicatorFilter = {
        id: makeId(),
        name: finalName,
        enabled: true,
        left: cleanLeft,
        operator,
        right: cleanRight,
        comparator,
        target: cleanTarget,
      };
      onChange([...filters, next]);
      setName('');
    }
  };

  const toggleFilter = (id: string) => {
    onChange(filters.map((f) => (f.id === id ? { ...f, enabled: !f.enabled } : f)));
  };

  const removeFilter = (id: string) => {
    const refKey = `custom:${id}`;
    // If a later formula referenced this deleted indicator, disable that dependent item cleanly
    const next = filters
      .filter((f) => f.id !== id)
      .map((f) => {
        const usesDeleted =
          (f.left.kind === 'metric' && f.left.key === refKey) ||
          (f.right.kind === 'metric' && f.right.key === refKey) ||
          (f.target.kind === 'metric' && f.target.key === refKey);
        return usesDeleted ? { ...f, enabled: false } : f;
      });
    if (editingId === id) resetBuilder();
    onChange(next);
  };

  const previewText = formatCustomFormula(
    { left, operator, right, comparator, target },
    availableCustom
  );

  return (
    <div className="col-span-full flex flex-col gap-3">
      {/* Quick formula examples */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] uppercase tracking-wider text-[#5D606B] mr-1">Examples:</span>
        {QUICK_TEMPLATES.map((tpl) => (
          <button
            key={tpl.label}
            type="button"
            onClick={() => {
              setEditingId(null);
              loadIntoBuilder(tpl.draft);
            }}
            className="px-2 py-0.5 rounded bg-[#181C27] hover:bg-[#2A2E39] border border-[#2A2E39] text-[10.5px] text-[#B2B5BE] hover:text-[#F0F3FA] cursor-pointer transition-colors"
          >
            {tpl.label}
          </button>
        ))}
      </div>

      {/* Builder row: Indicator A [op] Indicator B = Custom Indicator Name */}
      <div className="bg-[#181C27]/70 border border-[#2A2E39] rounded-md p-2.5 flex flex-col gap-2.5">
        <div className="flex flex-col lg:flex-row lg:items-end gap-2">
          <OperandPicker
            label="Indicator A (or #)"
            operand={left}
            onChange={setLeft}
            availableCustom={availableCustom}
            numberText={leftNumText}
            onNumberTextChange={setLeftNumText}
          />

          {/* Operator Toggle Buttons (+, −, ×, ÷) */}
          <div className="shrink-0">
            <label className={labelCls}>Math</label>
            <div className="flex items-center gap-1">
              {(['add', 'sub', 'mul', 'div'] as CustomFilterOperator[]).map((op) => (
                <button
                  key={op}
                  type="button"
                  onClick={() => setOperator(op)}
                  title={
                    op === 'add'
                      ? 'Add (+)'
                      : op === 'sub'
                      ? 'Subtract (−)'
                      : op === 'mul'
                      ? 'Multiply (×)'
                      : 'Divide (÷)'
                  }
                  className={`w-8 h-[30px] rounded font-mono text-[14px] font-bold border cursor-pointer transition-colors ${
                    operator === op
                      ? 'bg-[#2962FF] border-[#2962FF] text-white'
                      : 'bg-[#131722] border-[#2A2E39] text-[#B2B5BE] hover:text-white hover:border-[#3A3F4B]'
                  }`}
                >
                  {CUSTOM_OPERATOR_SYMBOLS[op]}
                </button>
              ))}
            </div>
          </div>

          <OperandPicker
            label="Indicator B (or #)"
            operand={right}
            onChange={setRight}
            availableCustom={availableCustom}
            numberText={rightNumText}
            onNumberTextChange={setRightNumText}
          />

          <div className="hidden lg:flex items-center justify-center pb-1.5 text-[#868993] font-mono text-[16px] font-bold px-1">
            =
          </div>

          <div className="lg:w-44 shrink-0">
            <label className={labelCls}>Custom Indicator Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My Ratio"
              maxLength={32}
              className={inputCls}
            />
          </div>
        </div>

        {/* Optional Filter Condition + Save Button */}
        <div className="flex flex-col md:flex-row md:items-end gap-2 pt-2 border-t border-[#2A2E39]/70">
          <div className="md:w-40 shrink-0">
            <label className={labelCls}>Filter Condition (optional)</label>
            <select
              value={comparator}
              onChange={(e) => setComparator(e.target.value as CustomFilterComparator)}
              className={inputCls}
            >
              <option value="none">Column only (no filter)</option>
              <option value="gt">Greater than (&gt;)</option>
              <option value="gte">At least (≥)</option>
              <option value="lt">Less than (&lt;)</option>
              <option value="lte">At most (≤)</option>
              <option value="eq">Equals (=)</option>
              <option value="neq">Not equal (≠)</option>
            </select>
          </div>

          {comparator !== 'none' && (
            <OperandPicker
              label="Compare To (# or Indicator)"
              operand={target}
              onChange={setTarget}
              availableCustom={availableCustom}
              numberText={targetNumText}
              onNumberTextChange={setTargetNumText}
            />
          )}

          <div className="flex-1 min-w-0 flex items-center justify-between gap-2 md:justify-end">
            <span className="text-[10.5px] font-mono text-[#93C5FD] truncate" title={previewText}>
              {name.trim() ? `${name.trim()} = ` : 'Result = '}
              {previewText}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {editingId && (
                <button
                  type="button"
                  onClick={resetBuilder}
                  className="px-2.5 py-1.5 rounded bg-[#131722] hover:bg-[#2A2E39] border border-[#2A2E39] text-[11.5px] text-[#B2B5BE] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSave}
                className="px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1e53e5] text-white text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{editingId ? 'Save Changes' : 'Add Custom Filter'}</span>
              </button>
            </div>
          </div>
        </div>

        {formError && <p className="text-[11px] text-[#F23645]">{formError}</p>}
      </div>

      {/* Saved Custom Indicators List */}
      {filters.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {filters.map((cf) => (
            <div
              key={cf.id}
              className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-[11.5px] transition-colors ${
                cf.enabled
                  ? 'bg-[#181C27] border-[#2962FF]/45 text-[#F0F3FA]'
                  : 'bg-[#131722] border-[#2A2E39]/70 text-[#868993] opacity-75'
              }`}
            >
              <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                <input
                  type="checkbox"
                  checked={cf.enabled}
                  onChange={() => toggleFilter(cf.id)}
                  className="accent-[#2962FF] shrink-0"
                />
                <span className="font-semibold text-[#F0F3FA] truncate">{cf.name}</span>
                <span className="text-[#5D606B] font-mono">=</span>
                <span className="font-mono text-[#93C5FD] truncate">
                  {formatCustomFormula(cf, filters)}
                </span>
                {cf.comparator === 'none' && (
                  <span className="text-[10px] font-mono text-[#868993] px-1.5 py-0.5 rounded bg-[#131722] border border-[#2A2E39]">
                    Column
                  </span>
                )}
              </label>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => startEdit(cf)}
                  className="p-1 rounded hover:bg-[#2A2E39] text-[#868993] hover:text-white cursor-pointer"
                  title="Edit custom formula"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeFilter(cf.id)}
                  className="p-1 rounded hover:bg-[#F23645]/20 text-[#868993] hover:text-[#F23645] cursor-pointer"
                  title="Delete custom formula"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-[#5D606B]">
          Create custom math indicators by combining any two indicators (or numbers) with +, −, ×, or ÷. Each enabled custom indicator appears live as a sortable column in the table and can also filter stocks automatically.
        </p>
      )}
    </div>
  );
};
