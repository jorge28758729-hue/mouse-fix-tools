import { createElement } from 'react';
import { getWidgetMeta } from '../widgetRegistry';

export function renderWidgetContent({ widget, isFullscreen }) {
  const meta = getWidgetMeta(widget.type);
  const Icon = meta?.icon;
  const accentColor = meta?.accentColor || '#6366f1';

  if (isFullscreen) {
    return createElement(
      'div',
      { className: 'h-full flex flex-col items-center justify-center text-center p-8' },
      createElement(
        'div',
        {
          className: 'w-16 h-16 rounded-2xl flex items-center justify-center mb-4 border border-white/10',
          style: { backgroundColor: `${accentColor}20`, color: accentColor },
        },
        Icon ? createElement(Icon, { className: 'w-8 h-8' }) : null
      ),
      createElement(
        'h2',
        { className: 'text-2xl font-semibold text-white mb-2' },
        meta?.title || widget.type
      ),
      createElement(
        'p',
        { className: 'text-sm text-white/60 max-w-md' },
        meta?.description || 'Vista detallada del módulo.'
      ),
      createElement(
        'div',
        { className: 'mt-6 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-white/50' },
        `ID: ${widget.id} · ${widget.colSpan}×${widget.rowSpan}`
      )
    );
  }

  return createElement(
    'div',
    { className: 'h-full flex flex-col justify-between' },
    createElement(
      'p',
      { className: 'text-xs text-white/60 line-clamp-3' },
      meta?.description || 'Módulo del dashboard'
    ),
    createElement(
      'div',
      { className: 'flex items-center justify-between text-[11px] text-white/40 pt-2 border-t border-white/5' },
      createElement('span', null, widget.config?.city ? widget.config.city : 'Click para expandir'),
      createElement('span', null, `${widget.colSpan}×${widget.rowSpan}`)
    )
  );
}
