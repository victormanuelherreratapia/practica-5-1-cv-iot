// =====================================================================
// Detector de manos: MediaPipe Tasks Vision · Hand Landmarker
// Modo VIDEO, numHands: 2, versión fija del módulo, WASM y modelo.
// =====================================================================
import { CONFIG } from "./config.js";

/** Conexiones oficiales entre los 21 puntos (se usan si el módulo no las expone). */
export const CONEXIONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

export class RastreadorManos {
  #detector = null;
  #ultimoTiempoVideo = -1;
  #ultimoTs = 0;
  delegado = "";

  get listo() { return this.#detector !== null; }

  async cargar() {
    const m = CONFIG.MEDIAPIPE;
    const { FilesetResolver, HandLandmarker } = await import(m.MODULO);
    const fileset = await FilesetResolver.forVisionTasks(m.WASM);
    const opciones = (delegate) => ({
      baseOptions: { modelAssetPath: m.MODELO, delegate },
      runningMode: "VIDEO",
      numHands: m.NUM_MANOS,
      minHandDetectionConfidence: m.CONF_DETECCION,
      minHandPresenceConfidence: m.CONF_PRESENCIA,
      minTrackingConfidence: m.CONF_SEGUIMIENTO,
    });
    try {
      this.#detector = await HandLandmarker.createFromOptions(fileset, opciones("GPU"));
      this.delegado = "GPU";
    } catch {
      this.#detector = await HandLandmarker.createFromOptions(fileset, opciones("CPU"));
      this.delegado = "CPU";
    }
  }

  /**
   * Procesa SOLO fotogramas nuevos (evita inferencias duplicadas).
   * @returns {null | Array<{landmarks:Array, lado:string, etiquetaMp:string, puntaje:number}>}
   */
  detectar(video) {
    if (!this.#detector || video.readyState < 2) return null;
    if (video.currentTime === this.#ultimoTiempoVideo) return null;   // mismo fotograma
    this.#ultimoTiempoVideo = video.currentTime;

    // Tiempo monotónico estrictamente creciente
    const ts = Math.max(performance.now(), this.#ultimoTs + 1);
    this.#ultimoTs = ts;
    const r = this.#detector.detectForVideo(video, ts);

    return (r.landmarks ?? []).map((landmarks, i) => {
      const cat = r.handednesses?.[i]?.[0] ?? r.handedness?.[i]?.[0] ?? {};
      const etiqueta = cat.categoryName ?? "";
      const esIzqMp = etiqueta === "Left";
      // MediaPipe supone imagen en espejo; la cámara la entrega sin espejo
      const izquierdaUsuario = CONFIG.INVERTIR_LATERALIDAD ? !esIzqMp : esIzqMp;
      return {
        landmarks,
        lado: izquierdaUsuario ? "Izquierda" : "Derecha",
        etiquetaMp: etiqueta,
        puntaje: cat.score ?? 0,   // confianza de LATERALIDAD (no del gesto)
      };
    });
  }

  reiniciarTiempo() {
    this.#ultimoTiempoVideo = -1;
  }

  cerrar() {
    this.#detector?.close();
    this.#detector = null;
  }
}
