// =====================================================================
// Cámara: getUserMedia({video, audio:false}). El video NUNCA se envía a
// la nube: solo se procesa en este navegador.
// =====================================================================

export class Camara {
  #video;
  #stream = null;

  constructor(video) {
    this.#video = video;
  }

  get activa() { return this.#stream !== null; }

  async iniciar() {
    if (!window.isSecureContext) throw new Error("La cámara requiere HTTPS o localhost.");
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no permite usar la cámara.");
    try {
      this.#stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
    } catch (e) {
      const MENSAJES = {
        NotAllowedError: "Permiso de cámara denegado. Permítelo en el candado de la barra de direcciones.",
        NotFoundError: "No se encontró ninguna cámara.",
        NotReadableError: "La cámara está ocupada por otra aplicación.",
        OverconstrainedError: "La cámara no admite la resolución solicitada.",
      };
      throw new Error(MENSAJES[e.name] ?? `No se pudo abrir la cámara (${e.name}).`);
    }
    this.#video.srcObject = this.#stream;
    if (this.#video.readyState < 1) {
      await new Promise((ok) => this.#video.addEventListener("loadedmetadata", ok, { once: true }));
    }
    await this.#video.play();
    return { ancho: this.#video.videoWidth, alto: this.#video.videoHeight };
  }

  /** Libera los tracks (apaga la luz de la cámara). */
  detener() {
    this.#stream?.getTracks().forEach((t) => t.stop());
    this.#stream = null;
    this.#video.pause();
    this.#video.srcObject = null;
  }
}
