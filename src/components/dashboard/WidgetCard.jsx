import { useEffect, useRef, useState } from 'react';
import { GripVertical, Maximize2, X } from 'lucide-react';
import { getWidgetMeta } from './widgetRegistry';

const ROW_HEIGHT = 130;
const GRID_GAP = 12;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export default function WidgetCard({
  widget,
  isEditing,
  gridRef,
  isDragging,
  isDragOver,
  onExpand,
  onRemove,
  onResize,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  subtitle,
  children,
}) {
  const meta = getWidgetMeta(widget.type);
  const Icon = meta?.icon;
  const accentColor = meta?.accentColor || '#6366f1';
  const title = meta?.title || widget.type;

  const [resizingSpan, setResizingSpan] = useState(null);
  const resizingSpanRef = useRef(null);

  useEffect(() => {
    resizingSpanRef.current = resizingSpan;
  }, [resizingSpan]);

  const activeColSpan = resizingSpan ? resizingSpan.colSpan : widget.colSpan;
  const activeRowSpan = resizingSpan ? resizingSpan.rowSpan : widget.rowSpan;

  const handleCardClick = (e) => {
    if (isEditing || resizingSpan) return;
    if (e.target.closest('button, input, a, select, textarea, [data-no-expand]')) {
      return;
    }
    onExpand?.(widget);
  };

  const handleResizeMouseDown = (e) => {
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const startColSpan = widget.colSpan;
    const startRowSpan = widget.rowSpan;
    const gridWidth = gridRef?.current?.getBoundingClientRect().width || 1140;
    const colStep = gridWidth / 12;
    const rowStep = ROW_HEIGHT + GRID_GAP;

    const initial = { colSpan: startColSpan, rowSpan: startRowSpan };
    resizingSpanRef.current = initial;
    setResizingSpan(initial);

    const handleMouseMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const nextCol = clamp(Math.round(startColSpan + dx / colStep), 2, 12);
      const nextRow = clamp(Math.round(startRowSpan + dy / rowStep), 1, 6);
      const next = { colSpan: nextCol, rowSpan: nextRow };
      resizingSpanRef.current = next;
      setResizingSpan(next);
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      const finalSpan = resizingSpanRef.current;
      setResizingSpan(null);
      resizingSpanRef.current = null;
      if (finalSpan && (finalSpan.colSpan !== startColSpan || finalSpan.rowSpan !== startRowSpan)) {
        onResize?.(widget.id, finalSpan.colSpan, finalSpan.rowSpan);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  return (
    <div
      draggable={isEditing && !resizingSpan}
      onDragStart={(e) => isEditing && onDragStart?.(e, widget.id)}
      onDragOver={(e) => {
        if (!isEditing) return;
        e.preventDefault();
        onDragOver?.(e, widget.id);
      }}
      onDrop={(e) => isEditing && onDrop?.(e, widget.id)}
      onDragEnd={() => isEditing && onDragEnd?.()}
      onClick={handleCardClick}
      style={{
        gridColumn: `span ${activeColSpan} / span ${activeColSpan}`,
        gridRow: `span ${activeRowSpan} / span ${activeRowSpan}`,
      }}
      className={[
        'relative flex flex-col p-3.5 overflow-hidden select-none rounded-[24px] bg-white/[0.055] backdrop-blur-2xl border border-white/15 shadow-[0_14px_40px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.16)] transition-all duration-200 hover:border-white/25 hover:bg-white/[0.08]',
        !isEditing ? 'cursor-pointer group' : 'cursor-grab active:cursor-grabbing',
        isEditing ? 'border-electric-indigo/50 ring-1 ring-electric-indigo/30' : '',
        isDragging ? 'opacity-40 scale-[0.98]' : '',
        isDragOver ? 'border-electric-indigo ring-2 ring-electric-indigo/60 bg-indigo-glow' : '',
      ].join(' ')}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {isEditing && (
            <GripVertical className="w-3.5 h-3.5 text-white/40 shrink-0" />
          )}
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border border-white/10"
            style={{ backgroundColor: `${accentColor}20`, color: accentColor }}
          >
            {Icon && <Icon className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-white/90 truncate leading-tight">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[11px] text-white/50 truncate leading-tight">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0 relative z-10">
          {!isEditing && (
            <button
              type="button"
              data-no-expand="true"
              onClick={(e) => {
                e.stopPropagation();
                onExpand?.(widget);
              }}
              title="Expandir módulo"
              className="p-1.5 rounded-xl text-white/45 hover:text-white hover:bg-white/15 transition-colors opacity-70 group-hover:opacity-100"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            data-no-expand="true"
            onClick={(e) => {
              e.stopPropagation();
              onRemove?.(widget.id);
            }}
            title="Cerrar widget (podés rehabilitarlo en el Panel de Control)"
            className={[
              'p-1.5 rounded-xl transition-colors',
              isEditing
                ? 'text-rose-300 hover:text-rose-200 hover:bg-rose-400/25'
                : 'text-white/35 hover:text-rose-200 hover:bg-rose-400/25 opacity-0 group-hover:opacity-100',
            ].join(' ')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {children}
      </div>

      {/* Resize handle & live size pill in Edit Mode */}
      {isEditing && (
        <>
          {resizingSpan && (
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-electric-indigo text-white text-[11px] font-semibold shadow-lg pointer-events-none z-20">
              {activeColSpan} × {activeRowSpan}
            </div>
          )}
          <div
            data-no-expand
            onMouseDown={handleResizeMouseDown}
            title="Arrastrar para redimensionar"
            className="absolute bottom-1 right-1 w-5 h-5 flex items-end justify-end p-1 cursor-nwse-resize text-white/40 hover:text-electric-indigo transition-colors z-10"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
        </>
      )}
    </div>
  );
}
