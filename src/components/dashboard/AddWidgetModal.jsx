import { AnimatePresence, motion } from 'framer-motion';
import { Check, Plus, X } from 'lucide-react';
import { WIDGET_LIST } from './widgetRegistry';

export default function AddWidgetModal({ isOpen, existingWidgets, onAdd, onClose }) {
  const existingTypes = new Set(existingWidgets.map((w) => w.type));

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="glass-card w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden bg-obsidian/95 border-white/15"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
              <div>
                <h2 className="text-base font-semibold text-white">Agregar Widget al Dashboard</h2>
                <p className="text-xs text-white/50 mt-0.5">
                  Elegí un módulo para sumar a tu tablero. Podés agregar múltiples ciudades de Clima.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-white/50 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
              {WIDGET_LIST.map((meta) => {
                const Icon = meta.icon;
                const alreadyAdded = existingTypes.has(meta.type);
                const disabled = !meta.allowMultiple && alreadyAdded;
                const isAnotherCity = meta.type === 'weather' && alreadyAdded;

                return (
                  <button
                    key={meta.type}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onAdd(meta);
                      onClose();
                    }}
                    className={[
                      'flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all',
                      disabled
                        ? 'bg-white/[0.02] border-white/5 opacity-50 cursor-not-allowed'
                        : 'bg-white/[0.04] border-white/10 hover:border-electric-indigo/60 hover:bg-electric-indigo/10 cursor-pointer',
                    ].join(' ')}
                  >
                    <div
                      className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border border-white/10"
                      style={{ backgroundColor: `${meta.accentColor}20`, color: meta.accentColor }}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-white truncate">{meta.title}</span>
                        {disabled ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-white/10 text-white/60 shrink-0">
                            <Check className="w-3 h-3" />
                            Ya agregado
                          </span>
                        ) : isAnotherCity ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/30 shrink-0">
                            <Plus className="w-3 h-3" />
                            Agregar otra ciudad
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-electric-indigo/20 text-electric-indigo shrink-0">
                            <Plus className="w-3 h-3" />
                            Agregar
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-white/50 mt-1 line-clamp-2">{meta.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
