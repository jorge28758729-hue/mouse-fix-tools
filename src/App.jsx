import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  MousePointer2, Settings2, Plus, Trash2, Settings, Monitor, Zap, Cpu, Check, X,
  Keyboard, AppWindow, Globe, ArrowLeft, ArrowRight, XCircle, Search, MousePointerClick,
  Camera, Activity, AlertTriangle, Layers, BatteryCharging, Film, Hand, LayoutDashboard
} from 'lucide-react';
import WallpaperTab from './components/WallpaperTab';
import FloatingBarTab from './components/FloatingBarTab';
import DashboardWidgetsTab from './components/DashboardWidgetsTab';

function extractButtonBindings(config) {
  if (!config || typeof config !== 'object') return {};
  if (!config || typeof config !== 'object') return {};
  const bindings = {};
  for (const [key, val] of Object.entries(config)) {
    if (val && typeof val === 'object' && val.type) {
      bindings[key] = val;
    }
  }
  return bindings;
}

const ACTION_TYPES = [
  { id: 'shortcut', name: 'Atajo de Teclado', icon: Keyboard, color: 'blue', category: 'basic' },
  { id: 'open-app', name: 'Abrir Aplicación', icon: AppWindow, color: 'purple', category: 'basic' },
  { id: 'browser-back', name: 'Navegador: Atrás', icon: ArrowLeft, color: 'emerald', category: 'basic' },
  { id: 'browser-forward', name: 'Navegador: Adelante', icon: ArrowRight, color: 'emerald', category: 'basic' },
  { id: 'close-window', name: 'Cerrar Ventana', icon: XCircle, color: 'red', category: 'basic' },
  { id: 'copilot', name: 'Microsoft Copilot', icon: Globe, color: 'cyan', category: 'basic' },
];

const SYSTEM_ACTIONS = [
  { id: 'mission-control', name: 'Mission Control (Todas las ventanas)', icon: Monitor },
  { id: 'app-expose', name: 'App Exposé (Ventanas de esta app)', icon: Monitor },
  { id: 'desktop', name: 'Mostrar Escritorio', icon: Zap },
  { id: 'launchpad', name: 'Launchpad', icon: Settings },
  { id: 'copy', name: 'Copiar (⌘-C)', icon: Check },
  { id: 'paste', name: 'Pegar (⌘-V)', icon: Plus },
  { id: 'app-switcher', name: 'Selector de Apps (⌘-Tab)', icon: Keyboard },
  { id: 'next-space', name: 'Espacio Siguiente', icon: ArrowRight },
  { id: 'prev-space', name: 'Espacio Anterior', icon: ArrowLeft },
  { id: 'mute', name: 'Silenciar Sonido', icon: XCircle },
  { id: 'vol-up', name: 'Subir Volumen', icon: Plus },
  { id: 'vol-down', name: 'Bajar Volumen', icon: Trash2 },
  { id: 'screenshot', name: 'Capturar Pantalla (Clipboard)', icon: Camera },
  { id: 'spotlight', name: 'Buscador Spotlight', icon: Search },
  { id: 'force-quit', name: 'Forzar Salida / Procesos', icon: Cpu },
  { id: 'apps-folder', name: 'Carpeta de Aplicaciones', icon: AppWindow },
];

const KEY_NAMES = {
  36: 'Enter', 49: 'Espacio', 53: 'Esc', 48: 'Tab', 117: 'Borrar', 
  123: '←', 124: '→', 125: '↓', 126: '↑', 24: '=', 27: '-', 
  33: '[', 30: ']', 41: ';', 39: '\'', 43: ',', 47: '.', 44: '/', 50: '`', 42: '\\'
};

const INTERACTION_TYPES = [
  { id: 'single', name: 'Un Clic' },
  { id: 'double', name: 'Doble Clic' },
  { id: 'hold', name: 'Mantener Presionado' },
  { id: 'gest-up', name: 'Mantener + Mover Arriba' },
  { id: 'gest-down', name: 'Mantener + Mover Abajo' },
  { id: 'gest-left', name: 'Mantener + Mover Izquierda' },
  { id: 'gest-right', name: 'Mantener + Mover Derecha' },
];

const MODIFIER_OPTIONS = [
  { id: 'cmd', name: '⌘ Cmd' },
  { id: 'shift', name: '⇧ Shift' },
  { id: 'alt', name: '⌥ Alt' },
  { id: 'ctrl', name: '⌃ Ctrl' },
];

const App = () => {
  const [buttons, setButtons] = useState({});
  const [activeSection, setActiveSection] = useState('mouse');
  const [isDetecting, setIsDetecting] = useState(false);
  const [detectedButton, setDetectedButton] = useState(null);
  const [status, setStatus] = useState('Verificando...');
  const [appName, setAppName] = useState('MOUSE FIX');
  const [invertScroll, setInvertScroll] = useState(false);
  const [autoStart, setAutoStart] = useState(false);
  const [showMenuBarMonitor, setShowMenuBarMonitor] = useState(true);
  const [enableTendedero, setEnableTendedero] = useState(true);
  const [batteryMode, setBatteryMode] = useState('menubar');
  const [floatingBar, setFloatingBar] = useState({
    enabled: true,
    alwaysVisible: false,
    triggerKey: 'ralt',
    edgeHover: true,
    position: 'top',
    tendederoPosition: 'top',
    showStartButton: true,
    showFavorites: true,
    showOpenWindows: true,
    webShowFavorites: true,
    webShowOpenWindows: true,
    hoverAnimation: 'levitate',
    clickAnimation: 'fireworks',
    opacity: 0.82,
    accentColor: '#22d3ee',
    favorites: [],
  });
  
  // Modal State
  const [showConfig, setShowConfig] = useState(false);
  const [selectedInteraction, setSelectedInteraction] = useState('single');
  const [selectedModifiers, setSelectedModifiers] = useState([]);
  const [appSearch, setAppSearch] = useState('');
  const [availableApps, setAvailableApps] = useState([]);
  const [isLoadingApps, setIsLoadingApps] = useState(false);
  
  // Recorder State
  const [isRecording, setIsRecording] = useState(false);
  const [recordedKeys, setRecordedKeys] = useState(null);

  const MODIFIERS_RAW = {
    COMMAND: 1048576,
    SHIFT: 131072,
    ALT: 524288,
    CONTROL: 262144,
  };

  useEffect(() => {
    if (!window.electronAPI) return;
    window.electronAPI.getAppStatus().then((res) => {
      setStatus(`v${res.version} - Estable`);
      setButtons(extractButtonBindings(res.config));
      setAppName(res.appName || 'MOUSE FIX');
      setInvertScroll(res.invertScroll || false);
      setAutoStart(res.autoStart || false);
      setShowMenuBarMonitor(res.showMenuBarMonitor !== false);
      setEnableTendedero(res.enableTendedero !== false);
      setBatteryMode(res.batteryMode || 'menubar');
      if (res.floatingBar) setFloatingBar(res.floatingBar);
    });

    const offBarSettings = window.electronAPI.onBarSettingsUpdated?.((settings) => {
      if (typeof settings?.showMenuBarMonitor === 'boolean') {
        setShowMenuBarMonitor(settings.showMenuBarMonitor);
      }
      if (typeof settings?.enableTendedero === 'boolean') {
        setEnableTendedero(settings.enableTendedero);
      }
      if (typeof settings?.batteryMode === 'string') {
        setBatteryMode(settings.batteryMode);
      }
    });

    return () => {
      if (offBarSettings) offBarSettings();
    };
  }, []);

  useEffect(() => {
    if (!window.electronAPI) return;
    const removeListener = window.electronAPI.onNativeEvent((event) => {
      if (isDetecting && (event.type === 'button-down' || event.type === 'key-down')) {
        const hasButton = typeof event.button === 'number';
        const buttonId = event.buttonId || (hasButton ? `mouse-${event.button}` : `key-${event.keyCode}`);
        const mouseNames = { 2: 'Botón Central (Rueda)', 3: 'Botón Lateral 1 (Atrás)', 4: 'Botón Lateral 2 (Adelante)' };
        let buttonName = hasButton
          ? mouseNames[event.button] || `Botón ${event.button}`
          : `Tecla ${KEY_NAMES[event.keyCode] || event.keyCode}`;

        if (buttonId === 'copilot-button') {
          buttonName = 'Botón Copilot';
        }

        setDetectedButton({ id: buttonId, name: buttonName });
        setIsDetecting(false);
        setShowConfig(true);
      }

      if (isRecording && event.type === 'key-down') {
        const mods = [];
        if (event.flags & MODIFIERS_RAW.COMMAND) mods.push('win');
        if (event.flags & MODIFIERS_RAW.SHIFT) mods.push('shift');
        if (event.flags & MODIFIERS_RAW.ALT) mods.push('alt');
        if (event.flags & MODIFIERS_RAW.CONTROL) mods.push('ctrl');

        const keyName =
          KEY_NAMES[event.keyCode] ||
          (event.keyCode >= 65 && event.keyCode <= 90 ? String.fromCharCode(event.keyCode) : `VK${event.keyCode}`);
        const display = [...mods, keyName].map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join(' + ');

        setRecordedKeys({ keyCode: event.keyCode, modifiers: mods, display });
        setIsRecording(false);
      }
    });

    const handleWindowMouseDown = (e) => {
      if (!isDetecting) return;
      // Map browser mouse button (1 = middle, 3 = back/X1, 4 = forward/X2) to native IDs
      const map = { 1: 2, 3: 3, 4: 4 };
      const nativeBtn = map[e.button];
      if (nativeBtn === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      const mouseNames = { 2: 'Botón Central (Rueda)', 3: 'Botón Lateral 1 (Atrás)', 4: 'Botón Lateral 2 (Adelante)' };
      setDetectedButton({ id: `mouse-${nativeBtn}`, name: mouseNames[nativeBtn] || `Botón ${nativeBtn}` });
      setIsDetecting(false);
      setShowConfig(true);
    };

    window.addEventListener('mousedown', handleWindowMouseDown, true);

    return () => {
      removeListener();
      window.removeEventListener('mousedown', handleWindowMouseDown, true);
    };
  }, [isDetecting, isRecording]);

  useEffect(() => {
    if (showConfig && isLoadingApps === false) {
      setIsLoadingApps(true);
      window.electronAPI.listApps().then(apps => {
        setAvailableApps(apps);
        setIsLoadingApps(false);
      });
    }
  }, [showConfig]);

  const saveConfig = (newButtons) => {
    setButtons(newButtons);
    if (window.electronAPI) {
      window.electronAPI.saveButtonConfig(newButtons);
    }
  };

  const handleToggleInvertScroll = (enabled) => {
    setInvertScroll(enabled);
    if (window.electronAPI) {
      window.electronAPI.setInvertScroll(enabled);
    }
  };

  const handleToggleAutoStart = (enabled) => {
    setAutoStart(enabled);
    if (window.electronAPI) {
      window.electronAPI.setAutoStart(enabled);
    }
  };

  const handleToggleMenuBarMonitor = (enabled) => {
    setShowMenuBarMonitor(enabled);
    window.electronAPI?.setBarSettings?.({ showMenuBarMonitor: enabled });
  };

  const handleChangeBatteryMode = (mode) => {
    setBatteryMode(mode);
    window.electronAPI?.setBarSettings?.({ batteryMode: mode });
  };

  const handleToggleTendedero = (enabled) => {
    setEnableTendedero(enabled);
    window.electronAPI?.setBarSettings?.({ enableTendedero: enabled });
  };

  const removeButton = (key) => {
    const newButtons = { ...buttons };
    delete newButtons[key];
    saveConfig(newButtons);
  };

  const assignAction = (action) => {
    const mods = [...selectedModifiers].sort().join('+');
    const key = `${detectedButton.id}:${selectedInteraction}${mods ? ':' + mods : ''}`;
    
    const finalAction = recordedKeys && action.id === 'shortcut' 
      ? { ...action, keyCode: recordedKeys.keyCode, modifiers: recordedKeys.modifiers, name: recordedKeys.display, type: 'shortcut' }
      : action;

    const newButtons = { 
      ...buttons, 
      [key]: { 
        ...finalAction, 
        modifiers: selectedModifiers,
        interaction: selectedInteraction,
        buttonName: detectedButton.name
      } 
    };
    
    saveConfig(newButtons);
    closeModal();
  };

  const closeModal = () => {
    setShowConfig(false);
    setDetectedButton(null);
    setSelectedInteraction('single');
    setSelectedModifiers([]);
    setAppSearch('');
    setIsRecording(false);
    setRecordedKeys(null);
  };

  const toggleModifier = (mod) => {
    if (selectedModifiers.includes(mod)) {
      setSelectedModifiers(selectedModifiers.filter(m => m !== mod));
    } else {
      setSelectedModifiers([...selectedModifiers, mod]);
    }
  };

  const filteredApps = availableApps.filter(app => 
    app.name.toLowerCase().includes(appSearch.toLowerCase())
  );

  return (
    <div className="flex h-screen bg-[#050505] text-white p-8 flex-col font-sans overflow-hidden select-none">
      <div className="fixed top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600/10 blur-[120px] rounded-full pointer-events-none" />
      <div className="fixed bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-600/10 blur-[120px] rounded-full pointer-events-none" />

      <header className="flex justify-between items-center mb-8 relative z-10">
        <div>
          <motion.h1 
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-4xl font-black uppercase tracking-tighter bg-gradient-to-r from-blue-400 to-indigo-500 bg-clip-text text-transparent"
          >
            TOOL FIX
          </motion.h1>
        </div>
        
        <div className="flex items-center gap-4">
          {/* Toggles Group */}
          <div className="flex items-center gap-2 p-1 bg-white/5 border border-white/10 rounded-2xl backdrop-blur-md">
            <div className="flex items-center gap-2 px-3 py-1.5 hover:bg-white/5 rounded-xl transition-colors">
              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest">Scroll</span>
              <button 
                onClick={() => handleToggleInvertScroll(!invertScroll)}
                className={`w-8 h-4 rounded-full transition-colors relative ${invertScroll ? 'bg-blue-600' : 'bg-white/10'}`}
              >
                <motion.div animate={{ x: invertScroll ? 18 : 2 }} className="w-3 h-3 bg-white rounded-full mt-0.5" />
              </button>
            </div>
            <div className="w-px h-4 bg-white/10" />
            <div className="flex items-center gap-2 px-3 py-1.5 hover:bg-white/5 rounded-xl transition-colors">
              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest">Inicio</span>
              <button 
                onClick={() => handleToggleAutoStart(!autoStart)}
                className={`w-8 h-4 rounded-full transition-colors relative ${autoStart ? 'bg-purple-600' : 'bg-white/10'}`}
              >
                <motion.div animate={{ x: autoStart ? 18 : 2 }} className="w-3 h-3 bg-white rounded-full mt-0.5" />
              </button>
            </div>
          </div>

          <button 
            onClick={() => window.electronAPI.openAccessibilitySettings()}
            className="px-4 py-2 bg-white/5 border border-white/10 rounded-xl flex items-center gap-2 backdrop-blur-md hover:bg-white/10 transition-all group"
          >
            <Settings size={14} className="opacity-40" />
            <span className="text-[10px] font-bold text-white/60 uppercase tracking-wider">Permisos</span>
          </button>

          <div className="px-4 py-2 bg-white/5 border border-white/10 rounded-xl flex items-center gap-2 backdrop-blur-md">
            <div className="w-2 h-2 rounded-full bg-green-500 shadow-[0_0_10px_rgba(34,197,94,0.5)]" />
            <span className="text-[10px] font-bold text-white/60 uppercase tracking-wider">{status}</span>
          </div>
        </div>
      </header>

      <div className="flex items-center gap-2 mb-5 relative z-10 shrink-0">
        <div className="inline-flex p-1 bg-white/5 border border-white/10 rounded-2xl gap-1 backdrop-blur-md">
          <button
            onClick={() => setActiveSection('mouse')}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
              activeSection === 'mouse'
                ? 'bg-blue-600/25 text-blue-300 border border-blue-400/30'
                : 'text-white/50 hover:text-white/80'
            }`}
          >
            <MousePointer2 size={14} />
            Mouse & Barra
          </button>
          <button
            onClick={() => setActiveSection('wallpaper')}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
              activeSection === 'wallpaper'
                ? 'bg-indigo-600/25 text-indigo-300 border border-indigo-400/30'
                : 'text-white/50 hover:text-white/80'
            }`}
          >
            <Film size={14} />
            Fondo de Video
          </button>
          <button
            onClick={() => setActiveSection('floatingbar')}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
              activeSection === 'floatingbar'
                ? 'bg-cyan-600/25 text-cyan-300 border border-cyan-400/30'
                : 'text-white/50 hover:text-white/80'
            }`}
          >
            <Layers size={14} />
            Barra Flotante
          </button>
          <button
            onClick={() => setActiveSection('dashboard')}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
              activeSection === 'dashboard'
                ? 'bg-purple-500/25 text-purple-200 border border-purple-400/35'
                : 'text-white/50 hover:text-white/80'
            }`}
          >
            <LayoutDashboard size={14} />
            Widgets Dashboard
          </button>
        </div>
        <button
          onClick={() => window.electronAPI?.openDashboard?.()}
          className="px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all bg-indigo-500/20 hover:bg-indigo-500/35 text-indigo-200 border border-indigo-400/30 cursor-pointer"
          title="Abrir ventana de Centro de Control para segundo monitor"
        >
          <LayoutDashboard size={14} />
          Dashboard Monitor 2
        </button>
      </div>

      {activeSection === 'wallpaper' ? (
        <main className="flex-1 overflow-hidden flex flex-col relative z-10 min-h-0">
          <WallpaperTab />
        </main>
      ) : activeSection === 'dashboard' ? (
        <main className="flex-1 overflow-hidden flex flex-col relative z-10 min-h-0">
          <DashboardWidgetsTab />
        </main>
      ) : activeSection === 'floatingbar' ? (
        <main className="flex-1 overflow-hidden flex flex-col relative z-10 min-h-0">
          <FloatingBarTab
            config={floatingBar}
            onUpdate={async (partial) => {
              const next = { ...floatingBar, ...partial };
              setFloatingBar(next);
              const res = await window.electronAPI?.setFloatingBarConfig?.(next);
              if (res?.config) setFloatingBar(res.config);
            }}
          />
        </main>
      ) : (
      <main className="flex-1 overflow-hidden flex flex-col space-y-6 relative z-10 shrink-0">
        <section className="shrink-0">
          <motion.div 
            whileHover={{ scale: 1.005 }}
            className={`
              p-1 rounded-[2.5rem] bg-gradient-to-br from-white/10 to-transparent transition-all duration-500
              ${isDetecting ? 'from-blue-500/50 shadow-[0_0_40px_rgba(37,99,235,0.2)]' : ''}
            `}
          >
            <div className="bg-[#0a0a0a] p-8 rounded-[2.4rem] border border-white/5 flex items-center justify-between">
              <div className="flex items-center gap-6">
                <div className={`
                  w-16 h-16 rounded-3xl flex items-center justify-center transition-all duration-500
                  ${isDetecting ? 'bg-blue-600 shadow-[0_0_30px_rgba(37,99,235,0.4)] rotate-12' : 'bg-white/5'}
                `}>
                  <MousePointerClick className={isDetecting ? 'text-white' : 'text-blue-500'} size={32} />
                </div>
                <div>
                  <h2 className="text-xl font-bold">Personalizar Mouse</h2>
                  <p className="text-sm opacity-50">Pulsa cualquier botón para mapear una nueva función.</p>
                </div>
              </div>
              
              <button
                onClick={() => { setIsDetecting(true); setDetectedButton(null); }}
                disabled={isDetecting}
                className={`
                  px-8 py-4 rounded-2xl font-bold transition-all
                  ${isDetecting 
                    ? 'bg-blue-600/20 text-blue-400 cursor-wait border border-blue-500/30' 
                    : 'bg-blue-600 hover:bg-blue-500 shadow-lg shadow-blue-600/20 active:scale-95'}
                `}
              >
                {isDetecting ? 'Escuchando...' : 'Detectar Botón'}
              </button>
            </div>
          </motion.div>
        </section>

        <section className="shrink-0">
          <div className="bg-[#0a0a0a] px-6 py-4 rounded-3xl border border-white/10 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center">
                  <Activity size={20} className="text-cyan-400" />
                </div>
                <div>
                  <h3 className="text-sm font-bold tracking-tight">Monitor de Sistema (en Barra Flotante)</h3>
                  <p className="text-[11px] text-white/45">Elige si mostrar los recursos del sistema en la barra flotante y cuáles ver.</p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-2 px-3 py-1.5 bg-white/5 border border-white/10 rounded-xl">
                  <span className="text-[9px] font-black uppercase text-white/50 tracking-widest">Recursos en Barra</span>
                  <button
                    onClick={() => handleToggleMenuBarMonitor(!showMenuBarMonitor)}
                    className={`w-8 h-4 rounded-full transition-colors relative ${showMenuBarMonitor ? 'bg-cyan-500' : 'bg-white/10'}`}
                  >
                    <motion.div animate={{ x: showMenuBarMonitor ? 18 : 2 }} className="w-3 h-3 bg-white rounded-full mt-0.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 px-3 py-1.5 bg-white/5 border border-white/10 rounded-xl">
                  <Camera size={12} className="text-cyan-400/70" />
                  <span className="text-[9px] font-black uppercase text-white/50 tracking-widest">Tendedero</span>
                  <button
                    onClick={() => handleToggleTendedero(!enableTendedero)}
                    className={`w-8 h-4 rounded-full transition-colors relative ${enableTendedero ? 'bg-cyan-500' : 'bg-white/10'}`}
                  >
                    <motion.div animate={{ x: enableTendedero ? 18 : 2 }} className="w-3 h-3 bg-white rounded-full mt-0.5" />
                  </button>
                </div>
              </div>
            </div>

            {showMenuBarMonitor && (
              <div className="flex items-center justify-between gap-4 pt-2 border-t border-white/5">
                <div className="flex items-center gap-2 text-xs text-white/65">
                  <BatteryCharging size={14} className="text-emerald-400" />
                  <span className="font-semibold">Recursos visibles en la barra</span>
                </div>

                <div className="flex items-center gap-1.5">
                  {[
                    { id: 'net', label: 'Red ↓/↑' },
                    { id: 'cpu', label: 'CPU %' },
                    { id: 'ram', label: 'RAM %' },
                    { id: 'battery', label: 'Batería %' },
                  ].map((res) => {
                    const active = floatingBar?.metrics?.[res.id] !== false;
                    return (
                      <button
                        key={res.id}
                        onClick={async () => {
                          const nextMetrics = {
                            net: true,
                            cpu: true,
                            ram: true,
                            battery: true,
                            ...(floatingBar?.metrics || {}),
                            [res.id]: !active,
                          };
                          const nextFb = { ...floatingBar, metrics: nextMetrics };
                          setFloatingBar(nextFb);
                          const resp = await window.electronAPI?.setFloatingBarConfig?.(nextFb);
                          if (resp?.config) setFloatingBar(resp.config);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all border ${
                          active
                            ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                            : 'bg-white/5 border-white/10 text-white/45 hover:text-white'
                        }`}
                      >
                        {res.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="space-y-4 flex-1 flex flex-col min-h-0">
          <div className="flex justify-between items-center px-2 shrink-0">
            <h3 className="text-[10px] font-black text-white/30 uppercase tracking-[0.2em]">Funciones Guardadas</h3>
            <span className="text-[10px] opacity-20 font-bold uppercase">{Object.keys(buttons).length} Activas</span>
          </div>
          
          <div className="grid grid-cols-1 gap-4 overflow-y-auto pr-2 custom-scrollbar pb-10">
            <AnimatePresence mode="popLayout">
              {Object.entries(buttons).map(([key, action]) => (
                <motion.div
                  key={key}
                  layout
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  className="group bg-white/5 hover:bg-white/[0.08] p-5 rounded-3xl border border-white/5 hover:border-white/10 flex items-center justify-between transition-all backdrop-blur-sm"
                >
                  <div className="flex items-center gap-5">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500/20 to-purple-500/20 flex items-center justify-center border border-white/5">
                      {key.includes('copilot') ? <Globe size={20} className="text-cyan-400" /> : <Zap size={20} className="text-blue-400" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="text-xs font-black text-blue-400 uppercase tracking-tighter">
                          {action.buttonName || (key.startsWith('copilot') ? 'Botón Copilot' : key.split(':')[0])}
                        </span>
                        <span className="text-[10px] font-bold text-white/40 uppercase">
                          • {INTERACTION_TYPES.find(i => i.id === action.interaction)?.name || 'Clic'}
                        </span>
                        {action.modifiers?.length > 0 && (
                          <span className="px-1.5 py-0.5 bg-white/10 rounded text-[9px] font-bold text-white/60">
                            {action.modifiers.join(' + ')}
                          </span>
                        )}
                      </div>
                      <div className="font-bold text-lg leading-tight tracking-tight">{action.name || action.value}</div>
                    </div>
                  </div>
                  
                  <button 
                    onClick={() => removeButton(key)}
                    className="p-3 bg-red-500/10 hover:bg-red-500/20 text-red-500 rounded-xl opacity-0 group-hover:opacity-100 transition-all"
                  >
                    <Trash2 size={18} />
                  </button>
                </motion.div>
              ))}

              {Object.keys(buttons).length === 0 && !isDetecting && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 0.3 }} className="py-20 text-center border-2 border-dashed border-white/5 rounded-[3rem]">
                  <Plus size={48} className="mx-auto mb-4" />
                  <p className="font-medium italic">No hay funciones asignadas</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>
      </main>
      )}

      <AnimatePresence>
        {showConfig && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-6 backdrop-blur-3xl bg-black/80">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="bg-[#0a0a0a] w-full max-w-4xl rounded-[4rem] border border-white/10 shadow-[0_0_100px_rgba(0,0,0,0.5)] overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="p-10 border-b border-white/5 bg-white/[0.02]">
                <div className="flex justify-between items-start">
                  <div>
                    <h2 className="text-4xl font-black mb-1">{detectedButton?.name}</h2>
                    <p className="text-sm opacity-40 uppercase font-bold tracking-[0.3em]">Asignación de Comandos Especiales</p>
                  </div>
                  <button onClick={closeModal} className="p-4 bg-white/5 hover:bg-white/10 rounded-full transition-colors">
                    <X size={28} />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto grid grid-cols-12 gap-0 custom-scrollbar">
                <div className="col-span-4 p-10 space-y-10 border-r border-white/5 bg-white/[0.01]">
                  <div className="space-y-4">
                    <label className="text-[10px] font-black uppercase text-blue-500 tracking-widest px-1">Patrón de Activación</label>
                    <div className="grid grid-cols-1 gap-2">
                      {INTERACTION_TYPES.map(i => (
                        <button
                          key={i.id}
                          onClick={() => setSelectedInteraction(i.id)}
                          className={`
                            px-5 py-3 rounded-2xl text-left text-xs font-bold transition-all border
                            ${selectedInteraction === i.id ? 'bg-blue-600 border-blue-400 shadow-[0_0_20px_rgba(37,99,235,0.3)]' : 'bg-white/5 border-white/5 hover:bg-white/10'}
                          `}
                        >
                          {i.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <label className="text-[10px] font-black uppercase text-purple-500 tracking-widest px-1">Teclas Modificadoras</label>
                    <div className="grid grid-cols-2 gap-2">
                      {MODIFIER_OPTIONS.map(m => (
                        <button
                          key={m.id}
                          onClick={() => toggleModifier(m.id)}
                          className={`
                            px-4 py-3 rounded-2xl text-center text-[10px] font-black transition-all border
                            ${selectedModifiers.includes(m.id) ? 'bg-purple-600 border-purple-400' : 'bg-white/5 border-white/5 hover:bg-white/10'}
                          `}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                    <p className="text-[9px] opacity-30 italic px-1 pt-1 leading-relaxed">
                      La función requiere que estas teclas estén presionadas en tu teclado.
                    </p>
                  </div>
                </div>

                <div className="col-span-8 p-10 space-y-10">
                  {/* Recorder Section */}
                  <div className="space-y-4">
                    <label className="text-[10px] font-black uppercase text-white/20 tracking-widest underline decoration-blue-500/50 underline-offset-8">Atajo de Teclado</label>
                    <div className="flex items-center gap-4 p-6 bg-white/2 rounded-[2rem] border border-white/5">
                      <div className={`p-4 rounded-2xl ${isRecording ? 'bg-red-600 animate-pulse shadow-[0_0_20px_rgba(220,38,38,0.5)]' : 'bg-blue-600/20 text-blue-400'} transition-all`}>
                        <Keyboard size={32} />
                      </div>
                      <div className="flex-1">
                        <div className="text-lg font-black tracking-tight mb-2">
                          {isRecording ? 'Esperando teclas...' : (recordedKeys ? recordedKeys.display : 'Ninguno registrado')}
                        </div>
                        <div className="flex gap-2">
                          <button 
                            onClick={() => setIsRecording(!isRecording)}
                            className={`px-4 py-2 rounded-lg text-[10px] font-black uppercase transition-all ${isRecording ? 'bg-red-500 hover:bg-red-600 text-white' : 'bg-white/10 hover:bg-white/20'}`}
                          >
                            {isRecording ? 'Cancelar' : (recordedKeys ? 'Volver a Grabar' : 'Grabar Atajo')}
                          </button>
                          {recordedKeys && (
                            <button 
                              onClick={() => assignAction({ id: 'shortcut', type: 'shortcut' })}
                              className="bg-blue-600 hover:bg-blue-500 px-6 py-2 rounded-lg text-[10px] font-black uppercase shadow-lg shadow-blue-600/20"
                            >
                              Guardar Atajo
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4 pt-6 border-t border-white/5">
                    <label className="text-[10px] font-black uppercase text-emerald-500 tracking-widest px-1">Funciones de macOS</label>
                    <div className="grid grid-cols-3 gap-2">
                      {SYSTEM_ACTIONS.map(sys => (
                        <button
                          key={sys.id}
                          onClick={() => assignAction({ type: 'system', name: sys.name, value: sys.id })}
                          className="flex items-center gap-3 p-3 rounded-2xl bg-white/2 hover:bg-emerald-600/20 border border-white/2 hover:border-emerald-500/50 transition-all group"
                        >
                          <sys.icon size={16} className="text-white/40 group-hover:text-emerald-400" />
                          <span className="text-[10px] font-bold truncate group-hover:text-white">{sys.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4 pt-6 border-t border-white/5">
                    <div className="flex justify-between items-center px-1">
                      <label className="text-[10px] font-black uppercase text-purple-400 tracking-widest">Abrir Aplicación</label>
                      <div className="relative w-64">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-white/20" size={14} />
                        <input
                          type="text"
                          placeholder="Buscar app..."
                          value={appSearch}
                          onChange={(e) => setAppSearch(e.target.value)}
                          className="w-full bg-white/5 border border-white/10 rounded-xl py-2 pl-9 pr-4 text-[10px] font-bold focus:border-purple-500/50 outline-none transition-all"
                        />
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-3 gap-2 max-h-[160px] overflow-y-auto custom-scrollbar pr-2">
                      {filteredApps.map(app => (
                        <button
                          key={app.path}
                          onClick={() => assignAction({ type: 'open-app', name: `Abrir ${app.name}`, value: app.path })}
                          className="p-3 text-left rounded-xl bg-white/2 hover:bg-white/10 border border-white/2 text-[9px] font-black transition-all truncate uppercase"
                        >
                          {app.name}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-8 bg-white/[0.02] border-t border-white/5 flex justify-center items-center gap-3">
                <Settings2 size={14} className="opacity-20" />
                <span className="text-[10px] font-black uppercase text-white/20 tracking-[0.4em]">Engine Control Interface: MOUSE FIX Advanced v1.3</span>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <footer className="mt-6 pt-6 border-t border-white/5 flex justify-between items-center relative z-10">
        <div className="flex items-center gap-2 opacity-30">
          <Cpu size={14} />
          <span className="text-[10px] font-black uppercase tracking-[0.2em]">MAC TOOLS</span>
        </div>
      </footer>

      <style dangerouslySetInnerHTML={{ __html: `
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.05); border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.1); }
      `}} />
    </div>
  );
};

export default App;
