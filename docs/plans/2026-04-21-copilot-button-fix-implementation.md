# Corrección de Retraso y Repetición en Botón Copilot (v2) Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Eliminar el retraso y la repetición del botón Copilot bloqueando la señal F23 del sistema y filtrando la macro de teclas.

**Architecture:** Actualización del driver Swift para consumir (bloquear) el evento F23 y modificación de `main.js` para usar F23 como disparador principal e ignorar el resto de la macro.

**Tech Stack:** Swift (CoreGraphics), Node.js (Electron).

---

### Task 1: Actualizar Driver Nativo (Swift) - Bloqueo de F23

**Files:**
- Modify: `native/nova-handler.swift`

**Step 1: Implementar consumo de evento F23**
Modificar el callback para que si `keyCode == 114` (F23), se envíe el JSON a la app pero se retorne `nil` (consumir el evento para que macOS no lo vea).

**Step 2: Compilar**
Ejecutar: `swiftc native/nova-handler.swift -o native/nova-handler`

**Step 3: Commit**
```bash
git add native/nova-handler.swift
git commit -m "feat(native): consume F23 events to prevent system interference"
```

---

### Task 2: Actualizar Proceso Principal (JavaScript) - Filtro de Macro

**Files:**
- Modify: `main.js`

**Step 1: Ajustar detección de Copilot**
Asegurar que `copilot-button` se asigne prioritariamente al `keyCode: 114`.

**Step 2: Refinar handleInteraction**
Asegurar que el `down` de Copilot dispare la acción y bloquee cualquier otro disparo por 1 segundo para ignorar los Command/Shift que vienen en la macro.

**Step 3: Commit**
```bash
git add main.js
git commit -m "fix(logic): use F23 as primary trigger and filter macro noise"
```

---

### Task 4: Verificación Final

**Step 1: Reiniciar y Probar**
Ejecutar: `npm run dev`
Verificar respuesta instantánea de VLC.
