import { useEffect, useState } from 'react';
import { LayoutDashboard, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { FALLBACK_DEFAULT_WIDGETS, WIDGET_LIST } from './dashboard/widgetRegistry';

export default function DashboardWidgetsTab() {
  const [widgets, setWidgets] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const api = window.electronAPI;
    api?.getDashboardConfig?.()
      .then((cfg) => {
        if (!active) return;
        setWidgets(Array.isArray(cfg?.widgets) ? cfg.widgets : FALLBACK_DEFAULT_WIDGETS);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const unsub = api?.onDashboardConfigUpdated?.((cfg) => {
      if (Array.isArray(cfg?.widgets)) {
        setWidgets(cfg.widgets);
      }
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  const saveWidgets = (next) => {
    setWidgets(next);
    window.electronAPI?.saveDashboardConfig?.({ widgets: next });
  };

  const toggleSingleton = (meta) => {
    const exists = widgets.some((w) => w.type === meta.type);
    if (exists) {
      saveWidgets(widgets.filter((w) => w.type !== meta.type));
    } else {
      saveWidgets([
        ...widgets,
        {
          id: `${meta.type}-${Date.now()}`,
          type: meta.type,
          colSpan: meta.defaultColSpan,
          rowSpan: meta.defaultRowSpan,
          config: {},
        },
      ]);
    }
  };

  const addWeatherInstance = (meta) => {
    saveWidgets([
      ...widgets,
      {
        id: `${meta.type}-${Date.now()}`,
        type: meta.type,
        colSpan: meta.defaultColSpan,
        rowSpan: meta.defaultRowSpan,
        config: {},
      },
    ]);
  };

  const removeWidgetById = (id) => {
    saveWidgets(widgets.filter((w) => w.id !== id));
  };

  const resetDefaults = () => {
    saveWidgets(FALLBACK_DEFAULT_WIDGETS.map((w) => ({ ...w, config: { ...(w.config || {}) } })));
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-white/50">
        Cargando configuración de widgets...
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto no-scrollbar pr-1 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl p-4">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <LayoutDashboard className="w-4 h-4 text-indigo-300" />
            Widgets del Centro de Control (Monitor 2)
          </h2>
          <p className="text-xs text-white/55 mt-0.5">
            Habilitá o deshabilitá los widgets que querés ver en el Dashboard. Los cambios se aplican en vivo.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetDefaults}
            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-white/75 hover:text-white flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restaurar por defecto</span>
          </button>
          <button
            type="button"
            onClick={() => window.electronAPI?.openDashboard?.()}
            className="px-3 py-1.5 rounded-xl bg-indigo-500/25 hover:bg-indigo-500/40 border border-indigo-400/40 text-xs font-semibold text-indigo-100 flex items-center gap-1.5 cursor-pointer"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Abrir Dashboard</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {WIDGET_LIST.map((meta) => {
          const Icon = meta.icon;
          const matching = widgets.filter((w) => w.type === meta.type);
          const enabled = matching.length > 0;

          return (
            <div
              key={meta.type}
              className={`rounded-2xl p-4 border transition-all flex flex-col justify-between gap-3 ${
                enabled
                  ? 'bg-white/[0.07] border-white/20'
                  : 'bg-white/[0.025] border-white/10 opacity-75'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border border-white/10"
                    style={{ backgroundColor: `${meta.accentColor}22`, color: meta.accentColor }}
                  >
                    {Icon && <Icon className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-white truncate">{meta.title}</h3>
                    <p className="text-[11px] text-white/50 line-clamp-2 mt-0.5">
                      {meta.description}
                    </p>
                  </div>
                </div>

                {meta.allowMultiple ? (
                  <button
                    type="button"
                    onClick={() => addWeatherInstance(meta)}
                    className="px-2.5 py-1 rounded-xl bg-sky-400/20 hover:bg-sky-400/35 border border-sky-300/35 text-[11px] font-semibold text-sky-100 flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Agregar</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleSingleton(meta)}
                    className={`w-10 h-5 rounded-full transition-colors relative shrink-0 cursor-pointer ${
                      enabled ? 'bg-indigo-500' : 'bg-white/15'
                    }`}
                    title={enabled ? 'Deshabilitar widget' : 'Habilitar widget'}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        enabled ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                )}
              </div>

              {meta.allowMultiple && matching.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-1">
                  {matching.map((w, idx) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between text-[11px] bg-white/5 rounded-lg px-2.5 py-1"
                    >
                      <span className="text-white/80 truncate">
                        {w.config?.name || w.config?.city || `Clima #${idx + 1} (Auto)`}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeWidgetById(w.id)}
                        className="text-white/45 hover:text-rose-300 p-0.5 cursor-pointer"
                        title="Quitar esta tarjeta de clima"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
