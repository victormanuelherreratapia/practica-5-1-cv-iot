// =====================================================================
// Configuración pública de la aplicación CV (sin secretos).
// Todas las rutas y campos salen del contrato real de la API (Swagger
// https://vehiculoiot-victor.duckdns.org/docs). No se inventan rutas.
// =====================================================================

export const CONFIG = Object.freeze({
  API_BASE_URL: "https://vehiculoiot-victor.duckdns.org",
  WS_BASE_URL: "wss://vehiculoiot-victor.duckdns.org/ws/vehiculo",
  // EXC-0002 = unidad de PRUEBA sin excavadora física (la práctica pide
  // validar hasta el evento WSS sin conectar hardware).
  VEHICULO_PREDETERMINADO: 2,
  ORIGEN: "CV_Gestos",
  TIMEOUT_MS: 6000,
  SALUD_CADA_MS: 30000,

  // MediaPipe Tasks Vision: versión FIJA del módulo, del WASM y del modelo oficial
  MEDIAPIPE: Object.freeze({
    MODULO: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs",
    WASM: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
    MODELO: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    NUM_MANOS: 2,
    CONF_DETECCION: 0.6,
    CONF_PRESENCIA: 0.6,
    CONF_SEGUIMIENTO: 0.5,
  }),

  // MediaPipe etiqueta la lateralidad suponiendo imagen de selfie (espejo).
  // La cámara entrega la imagen SIN espejo, por eso se invierte la etiqueta.
  // Si en tu cámara salen al revés, cambia este valor a false.
  INVERTIR_LATERALIDAD: false,

  // Umbrales de geometría (ajustables). Distancias normalizadas por la
  // longitud de la palma (0 → 9).
  GESTOS: Object.freeze({
    DEDO_EXTENDIDO: 1.15,        // dist(muñeca, punta) > dist(muñeca, PIP) × 1.15
    PELLIZCO_ENTRA: 0.28,        // dist(4, 8) / palma
    PELLIZCO_SALE: 0.38,         // histéresis
    GIRO_ENTRA_GRADOS: 25,       // inclinación lateral (vector 0 → 9)
    GIRO_SALE_GRADOS: 15,
    VERTICAL_ENTRA: 0.75,        // desplazamiento vertical de la muñeca / palma
    VERTICAL_SALE: 0.45,
  }),

  CONTROL: Object.freeze({
    ESTABLE_MS: 250,             // un gesto debe mantenerse 250 ms para enviarse
    PERDIDA_MS: 200,             // pérdida/ambigüedad/conflicto 200 ms → DETENER
    REPETIR_MS: 700,             // mientras se mantiene un desplazamiento (no por fotograma)
  }),

  WS_RECONEXION: Object.freeze({ MIN_MS: 1000, MAX_MS: 15000, MAX_INTENTOS: 8 }),
});

export const ENDPOINTS = Object.freeze({
  salud: () => "/",
  saludRds: () => "/api/v1/salud",
  login: () => "/api/v1/auth/login",
  logout: () => "/api/v1/auth/logout",
  misVehiculos: () => "/api/v1/mis-vehiculos",
  vehiculo: (id) => `/api/v1/vehiculos/${id}`,
  comandos: (id) => `/api/v1/vehiculos/${id}/comandos`,
  movimiento: () => "/api/v1/movimientos/individual",   // POST (escritura)
});

/** Símbolos que produce el motor de gestos = nombres reales del catálogo. */
export const SIMBOLOS = Object.freeze({
  AVANZAR: "AVANZAR",
  RETROCEDER: "RETROCEDER",
  GIRAR_IZQUIERDA: "GIRAR_IZQUIERDA",
  GIRAR_DERECHA: "GIRAR_DERECHA",
  SUBIR_BRAZO: "SUBIR_BRAZO",
  BAJAR_BRAZO: "BAJAR_BRAZO",
  ABRIR_PALA: "ABRIR_PALA",
  CERRAR_PALA: "CERRAR_PALA",
  SONIDO: "SONIDO",
  LED: "LED",
  DETENER: "DETENER",
});

/** Se mantienen pulsados (se repiten mientras dura el gesto). */
export const CONTINUOS = new Set([
  "AVANZAR", "RETROCEDER", "GIRAR_IZQUIERDA", "GIRAR_DERECHA",
  "SUBIR_BRAZO", "BAJAR_BRAZO", "ABRIR_PALA", "CERRAR_PALA",
]);

/** Se envían una sola vez por gesto (encender/apagar). */
export const PULSOS = new Set(["SONIDO", "LED"]);

export const ETIQUETAS = Object.freeze({
  AVANZAR: "Avanzar", RETROCEDER: "Retroceder", GIRAR_IZQUIERDA: "Girar izquierda",
  GIRAR_DERECHA: "Girar derecha", SUBIR_BRAZO: "Subir pala", BAJAR_BRAZO: "Bajar pala",
  ABRIR_PALA: "Giro pala izq.", CERRAR_PALA: "Giro pala der.", SONIDO: "Sonido", LED: "Luz LED",
  DETENER: "DETENER", NEUTRAL: "Neutral", SIN_MANOS: "Sin manos", AMBIGUO: "Ambiguo",
  CONFLICTO: "Conflicto", PUNO: "Puño",
});
