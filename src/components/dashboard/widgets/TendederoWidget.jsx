import { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  Trash2,
  Send,
  X,
  Image as ImageIcon,
  FileText,
  Maximize2,
} from 'lucide-react';

function toFileUrl(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/');
  if (!normalized) return '';
  return normalized.startsWith('file://') ? normalized : `file:///${normalized}`;
}

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function TendederoWidget({ isFullscreen }) {
  const [captures, setCaptures] = useState([]);
  const [copiedId, setCopiedId] = useState(null);
  const [bolsaId, setBolsaId] = useState(null);
  const [lightboxItem, setLightboxItem] = useState(null);

  useEffect(() => {
    let mounted = true;
    window.electronAPI?.getTendederoCaptures?.().then((list) => {
      if (mounted && Array.isArray(list)) setCaptures(list);
    }).catch(() => {});

    const unsub = window.electronAPI?.onTendederoUpdated?.((list) => {
      if (mounted && Array.isArray(list)) {
        setCaptures(list);
        setLightboxItem((prev) => (prev ? list.find((c) => c.id === prev.id) || null : null));
      }
    });

    return () => {
      mounted = false;
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  useEffect(() => {
    if (!lightboxItem) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setLightboxItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxItem]);

  const handleCopy = async (id) => {
    const res = await window.electronAPI?.copyTendederoCapture?.(id);
    if (res?.ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1400);
    }
  };

  const handleSendToBolsa = async (id) => {
    const res = await window.electronAPI?.bolsaAddTendederoItem?.(id);
    if (res?.ok || res?.reason === 'DUPLICATE') {
      setBolsaId(id);
      setTimeout(() => setBolsaId((curr) => (curr === id ? null : curr)), 1400);
    }
  };

  const handleDelete = async (id) => {
    await window.electronAPI?.deleteTendederoCapture?.(id);
  };

  const handleClearAll = async () => {
    await window.electronAPI?.clearTendederoCaptures?.();
    setLightboxItem(null);
  };

  if (!isFullscreen) {
    const preview = captures.slice(0, 4);
    return (
      <div className="h-full flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between text-xs">
          <span className="text-white/60">Capturas recientes</span>
          <span className="px-2 py-0.5 rounded-full bg-electric-indigo/20 text-electric-indigo border border-electric-indigo/30 font-semibold text-[11px]">
            {captures.length}
          </span>
        </div>

        <div className="flex-1 min-h-0 flex items-center">
          {preview.length === 0 ? (
            <div className="w-full text-center text-xs text-white/45 py-2">
              Sin capturas en el tendedero.
            </div>
          ) : (
            <div className="w-full grid grid-cols-4 gap-1.5 h-full max-h-24">
              {preview.map((cap) => {
                const isCopied = copiedId === cap.id;
                return (
                  <button
                    key={cap.id}
                    type="button"
                    data-no-expand
                    onClick={() => handleCopy(cap.id)}
                    title="Click para copiar al portapapeles"
                    className="relative rounded-lg overflow-hidden bg-white/5 border border-white/10 hover:border-electric-indigo/60 transition-colors flex items-center justify-center group/thumb h-full min-h-[56px]"
                  >
                    {cap.kind === 'text' ? (
                      <div className="p-1.5 text-[10px] text-white/75 leading-tight line-clamp-3 text-left break-words">
                        {cap.text}
                      </div>
                    ) : (
                      <img
                        src={toFileUrl(cap.filePath)}
                        alt="Captura"
                        className="w-full h-full object-cover"
                      />
                    )}
                    <div
                      className={`absolute inset-0 flex items-center justify-center bg-black/60 transition-opacity ${
                        isCopied ? 'opacity-100' : 'opacity-0 group-hover/thumb:opacity-100'
                      }`}
                    >
                      {isCopied ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-white" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-white/40 pt-1 border-t border-white/5">
          <span>Click en captura para copiar</span>
          <span>24h TTL</span>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden relative">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-xl p-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="text-sm font-semibold text-white">
            Galería del Tendedero
          </span>
          <span className="px-2 py-0.5 rounded-full text-xs bg-electric-indigo/20 text-electric-indigo border border-electric-indigo/30 font-medium">
            {captures.length} {captures.length === 1 ? 'ítem' : 'ítems'}
          </span>
        </div>

        <button
          type="button"
          onClick={handleClearAll}
          disabled={captures.length === 0}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/10 text-rose-300 border border-rose-500/20 hover:bg-rose-500/20 transition-colors disabled:opacity-40"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Limpiar todo
        </button>
      </div>

      {/* Gallery */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">
        {captures.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-8 bg-white/5 border border-white/10 rounded-xl">
            <ImageIcon className="w-9 h-9 text-white/25 mb-2" />
            <p className="text-sm text-white/70 font-medium">No hay capturas guardadas</p>
            <p className="text-xs text-white/40 mt-1">
              Las capturas de pantalla y recortes de texto aparecerán aquí automáticamente.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 pb-2">
            {captures.map((cap) => {
              const isCopied = copiedId === cap.id;
              const isBolsa = bolsaId === cap.id;

              return (
                <div
                  key={cap.id}
                  className="bg-white/5 border border-white/10 rounded-xl overflow-hidden flex flex-col group"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxItem(cap)}
                    className="relative h-36 w-full bg-black/30 flex items-center justify-center overflow-hidden text-left"
                  >
                    {cap.kind === 'text' ? (
                      <div className="p-3 w-full h-full flex flex-col justify-between">
                        <div className="flex items-center gap-1.5 text-[11px] text-electric-indigo font-medium">
                          <FileText className="w-3.5 h-3.5" />
                          <span>Texto</span>
                        </div>
                        <p className="text-xs text-white/80 line-clamp-4 break-words">
                          {cap.text}
                        </p>
                      </div>
                    ) : (
                      <img
                        src={toFileUrl(cap.filePath)}
                        alt="Captura"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                      />
                    )}
                    <span className="absolute top-2 right-2 p-1 rounded-md bg-black/60 text-white/75 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Maximize2 className="w-3 h-3" />
                    </span>
                  </button>

                  <div className="p-2 flex items-center justify-between gap-1 border-t border-white/10 bg-white/[0.02]">
                    <span className="text-[11px] text-white/40 pl-1">
                      {formatTime(cap.createdAt)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(cap.id)}
                        title="Copiar"
                        className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-white/75 hover:bg-electric-indigo/20 hover:text-electric-indigo transition-colors"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendToBolsa(cap.id)}
                        title="Enviar a Bolsa"
                        className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-white/75 hover:bg-electric-indigo/20 hover:text-electric-indigo transition-colors"
                      >
                        {isBolsa ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Send className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(cap.id)}
                        title="Eliminar"
                        className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-white/60 hover:bg-rose-500/20 hover:text-rose-300 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Lightbox */}
      {lightboxItem && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-6"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="max-w-4xl w-full max-h-full bg-obsidian border border-white/15 rounded-2xl overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-white/5">
              <span className="text-xs text-white/70">
                {lightboxItem.kind === 'text' ? 'Recorte de texto' : 'Vista previa'} · {formatTime(lightboxItem.createdAt)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(lightboxItem.id)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-white/5 border border-white/10 text-white/80 hover:bg-white/10"
                >
                  {copiedId === lightboxItem.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  Copiar
                </button>
                <button
                  type="button"
                  onClick={() => handleSendToBolsa(lightboxItem.id)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-electric-indigo/20 border border-electric-indigo/30 text-electric-indigo hover:bg-electric-indigo hover:text-white"
                >
                  <Send className="w-3.5 h-3.5" />
                  Enviar a Bolsa
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxItem(null)}
                  className="p-1.5 rounded-lg bg-white/5 border border-white/10 text-white/70 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 flex-1 min-h-0 overflow-auto flex items-center justify-center bg-black/40">
              {lightboxItem.kind === 'text' ? (
                <pre className="w-full max-h-[65vh] overflow-auto text-sm text-white/90 whitespace-pre-wrap font-sans bg-white/5 border border-white/10 rounded-xl p-4">
                  {lightboxItem.text}
                </pre>
              ) : (
                <img
                  src={toFileUrl(lightboxItem.filePath)}
                  alt="Vista ampliada"
                  className="max-w-full max-h-[70vh] object-contain rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
