import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

interface SelectProps<T extends string> {
  id: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}

export function Select<T extends string>({ id, value, options, onChange, disabled = false }: SelectProps<T>) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const typedRef = useRef({ text: '', time: 0 });
  useEffect(() => {
    if (open) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, listId]);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  const choose = (index: number) => {
    if (disabled) return;
    onChange(options[index].value);
    setOpen(false);
    triggerRef.current?.focus();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
    if (event.key === 'Tab') { setOpen(false); return; }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open) choose(activeIndex);
      else { setActiveIndex(selectedIndex); setOpen(true); }
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
        : !open ? selectedIndex : (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      setActiveIndex(next); setOpen(true);
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const time = Date.now();
      const text = (time - typedRef.current.time < 700 ? typedRef.current.text : '') + event.key.toLowerCase();
      typedRef.current = { text, time };
      const match = options.findIndex((option) => option.label.toLowerCase().startsWith(text));
      if (match >= 0) { setActiveIndex(match); setOpen(true); }
    }
  };
  return (
    <div ref={rootRef} className="theme-select">
      <button ref={triggerRef} id={id} type="button" disabled={disabled} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined} className="theme-select-trigger"
        onKeyDown={handleKeyDown} onClick={() => { setActiveIndex(selectedIndex); setOpen(!open); }}>
        <span>{options[selectedIndex]?.label}</span><span aria-hidden="true" className="theme-select-chevron">⌄</span>
      </button>
      {open && <div id={listId} role="listbox" aria-labelledby={id} className="theme-select-options">
        {options.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option" aria-selected={value === option.value}
          className={`theme-select-option ${activeIndex === index ? 'is-active' : ''}`}
          onPointerMove={() => setActiveIndex(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
          <span>{option.label}</span>{value === option.value && <span aria-hidden="true">✓</span>}
        </div>)}
      </div>}
    </div>
  );
}
