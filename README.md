# Visión IoT · Gestos (práctica 5.1)

Aplicación web **independiente** de visión por computadora que detecta los **21 puntos de cada mano** con MediaPipe Hand Landmarker, interpreta gestos de **ambas manos** y los traduce a comandos reales del vehículo IoT. Envía los comandos con **REST** (Fetch) a la API FastAPI en AWS y verifica los eventos con **WebSocket (WSS)**.

**Autor:** Víctor Manuel Herrera Tapia · TecNM Campus Pachuca · Implementación de Soluciones IoT · 2026

- **Sitio (Vercel):** _pendiente de publicar_
- **API / Swagger:** https://vehiculoiot-victor.duckdns.org/docs
- **WSS:** `wss://vehiculoiot-victor.duckdns.org/ws/vehiculo/{id}?token=…`

> Laboratorio separado: **no modifica la aplicación CONTROL** ni la base de datos y **no conecta hardware**. Por defecto usa la unidad **EXC-0002** (de prueba, sin excavadora física). La validación termina en el evento WSS.

## Flujo
```
Cámara (solo en el navegador) → Hand Landmarker (21 pts × 2 manos)
   → gesture-engine (geometría, función pura) → command-controller (filtro 250 ms, arbitraje, seguridad)
   → api-client: POST /api/v1/movimientos/individual  ──▶ FastAPI (EC2) ──▶ RDS
   ← ws-client: evento MOVIMIENTO_INDIVIDUAL  ◀── WSS ◀──┘
```
Se distinguen 4 cosas: **gesto** (lo que ve la cámara) → **solicitud** (POST) → **aceptación** (HTTP 200) → **evento WSS** (la API publicó la orden). Ninguna de ellas confirma la **ejecución física**.

## Módulos
| Archivo | Responsabilidad |
|---|---|
| `index.html`, `css/styles.css` | Interfaz responsiva y accesible (Bootstrap 5) |
| `js/config.js` | URL, versiones fijas de MediaPipe, umbrales y tiempos (sin secretos) |
| `js/camera.js` | `getUserMedia({video, audio:false})`, liberar tracks |
| `js/hand-tracker.js` | Hand Landmarker modo VIDEO, `numHands: 2`, solo fotogramas nuevos, lateralidad |
| `js/gesture-engine.js` | **Funciones puras**: geometría de los 21 puntos → gesto candidato |
| `js/command-controller.js` | Filtro temporal, arbitraje y seguridad **sin DOM ni red** |
| `js/api-client.js` | Fetch + timeout + errores HTTP/JSON (contrato de Swagger) |
| `js/ws-client.js` | WSS con reconexión de espera creciente y límite |
| `js/ui.js` | DOM y dibujo en Canvas (`textContent`, sin `innerHTML` con datos remotos) |
| `js/app.js` | Une todos los módulos y gestiona los estados |
| `tests/` | Pruebas unitarias con landmarks sintéticos (`node --test tests/*.test.mjs`) |

**Dependencias (CDN, versiones fijas):** `@mediapipe/tasks-vision@0.10.14` (módulo y WASM), modelo oficial `hand_landmarker.task` (float16/1), Bootstrap 5.3.3, Bootstrap Icons 1.11.3.

## Puntos de la mano y geometría
`0` muñeca · `1–4` pulgar · `5–8` índice · `9–12` medio · `13–16` anular · `17–20` meñique.
- **Palma:** distancia 0 → 9; todas las distancias se normalizan con ella.
- **Inclinación:** ángulo del vector 0 → 9 respecto a la vertical (calibrado).
- **Dedo extendido:** dist(muñeca, punta) > dist(muñeca, PIP) × 1.15.
- **Pellizco:** dist(4, 8) / palma < 0.28 (histéresis: sale en 0.38).

## Gestos → comandos reales
| Mano | Gesto | Comando (código) |
|---|---|---|
| Izquierda | Subir la mano > 0.75 palmas | AVANZAR (1) |
| Izquierda | Bajar la mano > 0.75 palmas | RETROCEDER (2) |
| Izquierda | Inclinar a la izquierda > 25° | GIRAR_IZQUIERDA (3) |
| Izquierda | Inclinar a la derecha > 25° | GIRAR_DERECHA (4) |
| Derecha | Solo índice | SUBIR_BRAZO (5) |
| Derecha | Índice + medio | BAJAR_BRAZO (6) |
| Derecha | Índice + medio + anular | ABRIR_PALA (7) |
| Derecha | Solo meñique | CERRAR_PALA (8) |
| Derecha | Índice + meñique | SONIDO (10) |
| Derecha | Pellizco pulgar–índice | LED (11) |
| Ambas | Dos puños | **DETENER (9)** |

Mano abierta = neutral. Zona muerta e histéresis: el giro entra a 25° y sale a 15°; la altura entra a 0.75 y sale a 0.45 palmas. Los códigos se leen del catálogo real (`GET /api/v1/vehiculos/{id}/comandos`); si uno falta, se marca "no disponible".

## Estados y seguridad
`DESARMADO` → `LOCAL` (cámara activa, **no envía**) → `ARMADO` (envío habilitado a mano) → `ENVIANDO` · `ERROR`
- Un gesto se envía solo si se mantiene **250 ms**; los desplazamientos se repiten cada **700 ms** mientras se mantienen (nunca por fotograma); SONIDO y LED se envían **una vez**.
- **Dos puños**, botón **DETENER**, **Esc** o **Espacio** → DETENER inmediato.
- Pérdida de manos, gesto ambiguo o **conflicto** (desplazamiento + mecanismo) durante **200 ms** → DETENER.
- Una sola solicitud en vuelo; tras un DETENER se **ignoran respuestas tardías**.
- Error HTTP, caída del WSS, API no disponible, cámara cerrada o página oculta → **se desarma** e intenta DETENER por REST; **no reanuda solo** (hay que rearmar).
- Para armar se requiere: cámara, calibración, WSS en línea, API disponible y DETENER en el catálogo.
- Cerrar la página **no garantiza** detener un vehículo físico: una conexión real necesita un *watchdog* en el dispositivo.

## Seguridad
- HTTPS y WSS; el video **no sale del navegador** (no se graba ni se envía).
- Sin claves AWS/RDS ni tokens en el código. El usuario inicia sesión y el token vive solo en `sessionStorage` de la pestaña.
- CORS del backend debe autorizar el dominio de Vercel; **CORS no es autenticación**.
- Mensajes remotos con `textContent`.

## Ejecución local
1. Abrir la carpeta en VS Code → **Live Server** (`http://127.0.0.1:5500`). La cámara funciona en `localhost`/`127.0.0.1` o HTTPS.
2. Iniciar sesión → **Iniciar cámara** → **Calibrar** (mano izquierda abierta y quieta) → probar gestos en modo LOCAL → **Habilitar envío**.
3. Pruebas: `node --test tests/*.test.mjs` (Node 18+).

## Publicación en Vercel
Add New → Project → importar `practica-5-1-cv-iot` → Framework **Other**, sin build ni output → Deploy. Después agregar la URL `https://<proyecto>.vercel.app` a `ORIGENES_PERMITIDOS` en `main.py` del backend.

## Verificación con un cliente WSS independiente (Postman)
New → WebSocket → `wss://vehiculoiot-victor.duckdns.org/ws/vehiculo/2?token=<token>` → Connect. Al hacer un gesto con el envío habilitado debe llegar `MOVIMIENTO_INDIVIDUAL` con el mismo comando y código.

## Integración futura con CONTROL
1. Copiar `gesture-engine.js`, `command-controller.js`, `hand-tracker.js` y `camera.js` a `assets/js/` de CONTROL.
2. Reemplazar el adaptador `enviar(simbolo)` por uno que use el `ClienteApi`/`ServicioComandos` de CONTROL (mismo `POST /movimientos/individual`, sin duplicar contratos).
3. Agregar un selector exclusivo de **fuente de control**: *Joystick* o *Gestos*. Al cambiar de fuente se envía **DETENER** y la nueva fuente inicia desarmada.
4. Para el carrito físico, elegir la unidad **EXC-0001** y añadir un watchdog en el firmware (soltar todo si no llegan órdenes).

## Limitaciones
- La lateralidad depende del espejo de la cámara (`INVERTIR_LATERALIDAD` en `config.js`).
- Avanzar/retroceder usa la **altura de la muñeca** respecto a la calibración (más estable en 2D que la inclinación frontal).
- La iluminación, la distancia y el fondo afectan la detección; se recomienda luz frontal y 40–80 cm de distancia.
