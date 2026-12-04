# Diseño: Corrección de Retraso y Repetición en Botón Copilot

Este documento detalla el diseño para solucionar los problemas de ejecución lenta y repetitiva al usar el botón de Copilot (y otras teclas especiales) en la aplicación Nova Mouse.

## Problemas Identificados
1. **Retraso (Lag):** La lógica actual espera 500ms (HOLD_THRESHOLD) o 300ms (DOUBLE_CLICK_DELAY) antes de ejecutar una acción de teclado para distinguir entre diferentes tipos de interacción.
2. **Repetición Indefinida:** El driver nativo no distingue entre la pulsación inicial y la repetición automática de macOS (key repeat). Además, trata los eventos `flagsChanged` siempre como pulsaciones, lo que genera múltiples disparos.

## Solución Propuesta

### 1. Mejoras en el Driver Nativo (Swift)
Se modificará `native/nova-handler.swift` para:
- Detectar correctamente `key-down` y `key-up` en eventos de tipo `flagsChanged` comparando el estado previo de las flags.
- Identificar eventos de repetición automática usando el campo `kCGKeyboardEventAutorepeat` de `CGEvent`.
- Incluir un campo `isRepeat: Bool` en el JSON enviado al proceso principal.

### 2. Optimización en el Proceso Principal (JavaScript)
Se modificará `main.js` para:
- **Ejecución Instantánea:** Identificar acciones que deben ser inmediatas (como `open-app` disparado por teclas) y ejecutarlas en el `down` inicial sin pasar por la lógica de timers de `handleInteraction`.
- **Filtro de Repetición:** Ignorar cualquier evento donde `isRepeat` sea verdadero para evitar ejecuciones en bucle mientras se mantiene presionado el botón.
- **Normalización de Eventos:** Asegurar que los eventos de teclado tengan un ciclo de vida completo (down -> up) para que los timers de interacción se limpien correctamente.

## Componentes Afectados

### Native Handler (`native/nova-handler.swift`)
- Implementar seguimiento de flags anteriores para detectar cambios individuales.
- Extraer metadatos de repetición del evento.

### Main Process (`main.js`)
- Actualizar `startNativeHelper` para parsear los nuevos campos.
- Refactorizar `handleInteraction` o crear una ruta de "vía rápida" para teclas de función y el botón Copilot.

## Verificación
- Presionar el botón de Copilot: VLC debe abrirse instantáneamente.
- Mantener presionado el botón de Copilot: VLC solo debe ejecutarse una vez.
- Verificar que el scroll invertido y otras funciones del mouse sigan operando normalmente.
