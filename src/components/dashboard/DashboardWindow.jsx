import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Check,
  Copy,
  Maximize,
  Minimize2,
  Minus,
  Monitor,
  Pencil,
  Plus,
  Square,
  X,
} from 'lucide-react';
import FloatingTopBar from '../FloatingTopBar';
import WidgetCard from './WidgetCard';
import AddWidgetModal from './AddWidgetModal';
import { FALLBACK_DEFAULT_WIDGETS, getWidgetMeta } from './widgetRegistry';
import { renderWidgetContent } from './widgets';

function formatClock(date) {
  return date.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export default function DashboardWindow() {
  const [widgets, setWidgets] = useState(FALLBACK_DEFAULT_WIDGETS);
  const [isEditing, setIsEditing] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [expandedWidgetId, setExpandedWidgetId] = useState(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [draggedId, setDraggedId] = useState(null);
  const [dragOverId, setDragOverId] = useState(null);

  const gridRef = useRef(null);

  // Live clock in titlebar
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Load initial dashboard config & listen for maximize state
  useEffect(() => {
    let active = true;
    const api = window.electronAPI;
    if (api?.getDashboardConfig) {
      api.getDashboardConfig().then((cfg) => {
        if (!active || !cfg) return;
        if (Array.isArray(cfg.widgets) && cfg.widgets.length > 0) {
          setWidgets(cfg.widgets);
        }
        if (cfg.bounds?.isMaximized !== undefined) {
          setIsMaximized(Boolean(cfg.bounds.isMaximized));
        }
      }).catch(() => {});
    }

    const unsubscribeMax = api?.onDashboardMaximized?.((val) => {
      setIsMaximized(Boolean(val));
    });
    const unsubscribeFull = api?.onDashboardFullscreen?.((val) => {
      setIsFullscreen(Boolean(val));
    });

    return () => {
      active = false;
      unsubscribeMax?.();
      unsubscribeFull?.();
    };
  }, []);

  // F11 toggles true fullscreen (hides Windows taskbar); Escape exits module fullscreen or window fullscreen
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'F11') {
        e.preventDefault();
        window.electronAPI?.toggleFullscreenDashboard?.();
      } else if (e.key === 'Escape') {
        if (expandedWidgetId) {
          setExpandedWidgetId(null);
        } else if (isFullscreen) {
          window.electronAPI?.toggleFullscreenDashboard?.();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedWidgetId, isFullscreen]);

  const persistWidgets = useCallback((nextWidgets) => {
    setWidgets(nextWidgets);
    window.electronAPI?.saveDashboardConfig?.({ widgets: nextWidgets });
  }, []);

  const handleAddWidget = (meta) => {
    const newWidget = {
      id: `${meta.type}-${Date.now()}`,
      type: meta.type,
      colSpan: meta.defaultColSpan,
      rowSpan: meta.defaultRowSpan,
      config: {},
    };
    persistWidgets([...widgets, newWidget]);
  };

  const handleRemoveWidget = (id) => {
    if (expandedWidgetId === id) {
      setExpandedWidgetId(null);
    }
    persistWidgets(widgets.filter((w) => w.id !== id));
  };

  const handleResizeWidget = (id, colSpan, rowSpan) => {
    const next = widgets.map((w) => (w.id === id ? { ...w, colSpan, rowSpan } : w));
    persistWidgets(next);
  };

  const handleUpdateWidgetConfig = (id, partialConfig) => {
    const next = widgets.map((w) =>
      w.id === id ? { ...w, config: { ...(w.config || {}), ...partialConfig } } : w
    );
    persistWidgets(next);
  };

  const handleDragStart = (e, id) => {
    setDraggedId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  };

  const handleDragOver = (e, targetId) => {
    e.preventDefault();
    if (draggedId && draggedId !== targetId) {
      setDragOverId(targetId);
    }
  };

  const handleDrop = (e, targetId) => {
    e.preventDefault();
    const sourceId = draggedId || e.dataTransfer.getData('text/plain');
    setDraggedId(null);
    setDragOverId(null);
    if (!sourceId || sourceId === targetId) return;

    const fromIndex = widgets.findIndex((w) => w.id === sourceId);
    const toIndex = widgets.findIndex((w) => w.id === targetId);
    if (fromIndex === -1 || toIndex === -1) return;

    const reordered = [...widgets];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);
    persistWidgets(reordered);
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDragOverId(null);
  };

  const expandedWidget = useMemo(
    () => widgets.find((w) => w.id === expandedWidgetId) || null,
    [widgets, expandedWidgetId]
  );

  const expandedMeta = expandedWidget ? getWidgetMeta(expandedWidget.type) : null;
  const ExpandedIcon = expandedMeta?.icon;

  return (
    <div className="h-screen w-screen bg-[#07080d] text-white flex flex-col overflow-hidden select-none relative">
      {/* iOS 27 Liquid Glass ambient background */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-24 -left-24 w-[42%] h-[42%] rounded-full bg-indigo-500/15 blur-[120px]" />
        <div className="absolute top-1/4 -right-24 w-[38%] h-[42%] rounded-full bg-cyan-500/12 blur-[120px]" />
        <div className="absolute -bottom-24 left-1/3 w-[40%] h-[36%] rounded-full bg-purple-600/12 blur-[120px]" />
      </div>

      {/* Custom Frameless Titlebar */}
      <header
        style={{ WebkitAppRegion: isFullscreen ? 'no-drag' : 'drag' }}
        className="relative z-20 h-12 px-4 flex items-center justify-between border-b border-white/10 bg-white/[0.04] backdrop-blur-2xl shrink-0 shadow-[inset_0_-1px_0_rgba(255,255,255,0.06)]"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-2.5 h-2.5 rounded-full bg-electric-indigo shadow-[0_0_10px_rgba(99,102,241,0.8)] shrink-0" />
          <span className="text-xs font-semibold tracking-wider uppercase text-white/90 truncate">
            MOUSE FIX · Centro de Control
          </span>
          <span className="text-xs font-mono text-white/45 px-2 py-0.5 rounded-md bg-white/5 border border-white/10">
            {formatClock(now)}
          </span>
        </div>

        <div
          style={{ WebkitAppRegion: 'no-drag' }}
          className="flex items-center gap-1.5"
        >
          <button
            type="button"
            onClick={() => window.electronAPI?.moveDashboardToOtherMonitor?.()}
            title="Mover al otro monitor"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white/75 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <Monitor className="w-3.5 h-3.5 text-electric-indigo" />
            <span>Monitor 2</span>
          </button>

          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white/85 hover:text-white bg-electric-indigo/15 hover:bg-electric-indigo/30 border border-electric-indigo/30 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Agregar</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsEditing((v) => !v);
              setExpandedWidgetId(null);
            }}
            className={[
              'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors',
              isEditing
                ? 'bg-electric-indigo text-white border-electric-indigo shadow-[0_0_15px_rgba(99,102,241,0.4)]'
                : 'text-white/75 hover:text-white bg-white/5 hover:bg-white/10 border-white/10',
            ].join(' ')}
          >
            {isEditing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
            <span>{isEditing ? 'Listo' : 'Editar Diseño'}</span>
          </button>

          <div className="w-px h-5 bg-white/10 mx-1" />

          <button
            type="button"
            onClick={() => window.electronAPI?.toggleFullscreenDashboard?.()}
            title={isFullscreen ? 'Salir de Pantalla Completa (F11)' : 'Pantalla Completa sin barra de Windows (F11)'}
            className={[
              'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors',
              isFullscreen
                ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40'
                : 'text-white/75 hover:text-white bg-white/5 hover:bg-white/10 border-white/10',
            ].join(' ')}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5" />}
            <span>{isFullscreen ? 'Salir Full' : 'Pantalla Completa'}</span>
          </button>

          <button
            type="button"
            onClick={() => window.electronAPI?.minimizeDashboard?.()}
            title="Minimizar"
            className="p-1.5 rounded-xl text-white/60 hover:text-white hover:bg-white/10 transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => window.electronAPI?.toggleMaximizeDashboard?.()}
            title={isMaximized ? 'Restaurar' : 'Maximizar'}
            className="p-1.5 rounded-xl text-white/60 hover:text-white hover:bg-white/10 transition-colors"
          >
            {isMaximized ? <Copy className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => window.electronAPI?.hideDashboard?.()}
            title="Cerrar"
            className="p-1.5 rounded-xl text-white/60 hover:text-rose-300 hover:bg-rose-500/20 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Content Area: Grid View <-> Fullscreen Module View */}
      <main className="flex-1 min-h-0 overflow-hidden relative">
        <AnimatePresence mode="wait">
          {expandedWidget ? (
            <motion.div
              key={`fullscreen-${expandedWidget.id}`}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="h-full flex flex-col p-4 overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
                <button
                  type="button"
                  onClick={() => setExpandedWidgetId(null)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-white/85 hover:text-white transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Volver al Dashboard</span>
                </button>

                <div className="flex items-center gap-2 text-sm font-semibold text-white/90">
                  {ExpandedIcon && (
                    <ExpandedIcon
                      className="w-4 h-4"
                      style={{ color: expandedMeta?.accentColor || '#6366f1' }}
                    />
                  )}
                  <span>{expandedMeta?.title || expandedWidget.type}</span>
                </div>

                <span className="text-[11px] text-white/40 hidden sm:inline">
                  Presioná Esc para volver
                </span>
              </div>

              <div className="flex-1 min-h-0 p-5 overflow-y-auto rounded-[26px] bg-white/[0.055] backdrop-blur-2xl border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)]">
                {renderWidgetContent(expandedWidget, {
                  isFullscreen: true,
                  onUpdateConfig: handleUpdateWidgetConfig,
                })}
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="dashboard-grid"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="h-full overflow-y-auto p-4"
            >
              {widgets.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center">
                  <p className="text-sm text-white/60 mb-3">
                    No hay widgets en el dashboard.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsAddModalOpen(true)}
                    className="premium-button text-xs"
                  >
                    + Agregar primer widget
                  </button>
                </div>
              ) : (
                <div
                  ref={gridRef}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
                    gridAutoRows: '130px',
                    gap: '12px',
                    gridAutoFlow: 'dense',
                  }}
                >
                  {widgets.map((widget) => (
                    <WidgetCard
                      key={widget.id}
                      widget={widget}
                      isEditing={isEditing}
                      gridRef={gridRef}
                      isDragging={draggedId === widget.id}
                      isDragOver={dragOverId === widget.id}
                      subtitle={widget.config?.name || widget.config?.city || undefined}
                      onExpand={(w) => setExpandedWidgetId(w.id)}
                      onRemove={handleRemoveWidget}
                      onResize={handleResizeWidget}
                      onDragStart={handleDragStart}
                      onDragOver={handleDragOver}
                      onDrop={handleDrop}
                      onDragEnd={handleDragEnd}
                    >
                      {renderWidgetContent(widget, {
                        isFullscreen: false,
                        onUpdateConfig: handleUpdateWidgetConfig,
                      })}
                    </WidgetCard>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Bottom iOS 27 Liquid Glass Taskbar Dock */}
      <FloatingTopBar embeddedBottomBar />

      <AddWidgetModal
        isOpen={isAddModalOpen}
        existingWidgets={widgets}
        onAdd={handleAddWidget}
        onClose={() => setIsAddModalOpen(false)}
      />
    </div>
  );
}
