import type { RuntimeCanvasItem } from '../../domain/runtime';

const FONTS = [
  { label: 'Hand', value: 'Virgil, "Comic Sans MS", "Segoe Print", cursive' },
  { label: 'Sans', value: 'Inter, "Segoe UI", Arial, sans-serif' },
  { label: 'Mono', value: '"JetBrains Mono", "Fira Code", Consolas, monospace' },
  { label: 'Serif', value: 'Georgia, "Times New Roman", serif' }
];
const COLORS = [
  { label: 'Text color', value: 'var(--theme-fg)' },
  { label: 'Accent', value: 'var(--theme-accent)' },
  { label: 'Orange', value: '#f97316' },
  { label: 'Green', value: '#22c55e' },
  { label: 'Rose', value: '#f43f5e' }
];

interface TextToolbarProps {
  item: RuntimeCanvasItem;
  left: number;
  top: number;
  onChange: (patch: Partial<RuntimeCanvasItem>) => void;
  onEdit: () => void;
  onDelete: () => void;
}

export function TextToolbar({ item, left, top, onChange, onEdit, onDelete }: TextToolbarProps) {
  const control = 'h-7 border border-line-2 bg-panel px-2 text-[11px] text-fg transition-colors hover:border-accent-dim focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent';
  return (
    <div
      role="toolbar"
      aria-label="Text formatting"
      className="runtime-text-toolbar absolute z-50 w-[344px] max-w-[calc(100%-16px)] cursor-default rounded-[3px] border border-line-2 bg-panel p-2 text-fg shadow-lg"
      style={{ left, top }}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={(event) => event.stopPropagation()}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
    >
      <div className="flex items-center gap-1.5">
        <select aria-label="Font" className={`${control} min-w-0 flex-1`} value={item.fontFamily || FONTS[0].value} onChange={(event) => onChange({ fontFamily: event.target.value })}>
          {!FONTS.some((font) => font.value === item.fontFamily) && item.fontFamily && <option value={item.fontFamily}>Custom</option>}
          {FONTS.map((font) => <option key={font.label} value={font.value}>{font.label}</option>)}
        </select>
        <input aria-label="Font size" title="Font size" type="number" min={10} max={512} step={1} value={Math.round(item.fontSize || 28)} className={`${control} w-[62px] tabular-nums`} onChange={(event) => {
          const size = Number(event.target.value);
          if (Number.isFinite(size) && size >= 10) onChange({ fontSize: Math.min(512, size) });
        }} />
        <button type="button" className={control} onClick={onEdit} title="Edit text (double-click or Enter)">Edit</button>
        <button type="button" className={`${control} hover:text-err`} onClick={onDelete} aria-label="Delete text" title="Delete text">×</button>
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        {COLORS.map((color) => (
          <button type="button" key={color.value} aria-label={color.label} aria-pressed={(item.color || COLORS[0].value) === color.value} title={color.label}
            className={`h-5 w-5 shrink-0 rounded-[2px] border transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent ${(item.color || COLORS[0].value) === color.value ? 'border-accent ring-1 ring-accent ring-offset-1 ring-offset-panel' : 'border-line-2 hover:border-fg-mid'}`}
            style={{ background: color.value }} onClick={() => onChange({ color: color.value })} />
        ))}
        <input aria-label="Custom text color" title="Custom text color" type="color" value={item.color?.startsWith('#') ? item.color : '#ffffff'} onChange={(event) => onChange({ color: event.target.value })} className="h-5 w-6 cursor-pointer border border-line-2 bg-panel p-0 focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent" />
        <span className="ml-auto text-[10px] text-fg-mid">Drag edges to scale</span>
      </div>
    </div>
  );
}
