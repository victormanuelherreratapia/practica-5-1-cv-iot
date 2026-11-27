// =====================================================================
// Cliente WebSocket (WSS) con reconexión de espera creciente y límite.
// "En línea" = este navegador conectado con AWS; NO confirma que el
// vehículo físico esté conectado ni que haya ejecutado algo.
// =====================================================================
import { CONFIG } from "./config.js";

export class ClienteWS {
  #url;
  #ws = null;
  #intentos = 0;
  #reloj = null;
  #detenido = true;
  #onEstado;
  #onMensaje;

  /** @param {() => string} url función que arma la URL con el token vigente */
  constructor(url, { onEstado = () => {}, onMensaje = () => {} } = {}) {
    this.#url = url;
    this.#onEstado = onEstado;
    this.#onMensaje = onMensaje;
  }

  get conectado() { return this.#ws?.readyState === WebSocket.OPEN; }

  conectar() {
    this.#detenido = false;
    this.#intentos = 0;
    this.#abrir();
  }

  detener() {
    this.#detenido = true;
    clearTimeout(this.#reloj);
    if (this.#ws) this.#ws.close(1000);
    this.#ws = null;
    this.#onEstado("desconectado");
  }

  #abrir() {
    clearTimeout(this.#reloj);
    if (this.#detenido) return;
    this.#onEstado(this.#intentos ? "reconectando" : "conectando");
    let ws;
    try { ws = new WebSocket(this.#url()); } catch { this.#programar(); return; }
    this.#ws = ws;

    ws.addEventListener("open", () => { this.#intentos = 0; this.#onEstado("en-linea"); });
    ws.addEventListener("message", (ev) => {
      if (typeof ev.data !== "string") return;
      let datos;
      try { datos = JSON.parse(ev.data); } catch { return; }      // datos remotos no confiables
      if (datos && typeof datos === "object" && !Array.isArray(datos)) this.#onMensaje(datos);
    });
    ws.addEventListener("close", (ev) => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      // 1008 / 4403 = el servidor rechazó o revocó el canal (sin permiso)
      if (ev.code === 1008 || ev.code === 4403) {
        this.#detenido = true;
        this.#onEstado("rechazado");
        return;
      }
      this.#onEstado("desconectado");
      this.#programar();
    });
    ws.addEventListener("error", () => { /* "close" decide */ });
  }

  #programar() {
    if (this.#detenido) return;
    const { MIN_MS, MAX_MS, MAX_INTENTOS } = CONFIG.WS_RECONEXION;
    this.#intentos += 1;
    if (this.#intentos > MAX_INTENTOS) {
      this.#detenido = true;
      this.#onEstado("agotado");
      return;
    }
    const espera = Math.min(MAX_MS, MIN_MS * 2 ** (this.#intentos - 1));
    this.#onEstado("reconectando");
    this.#reloj = setTimeout(() => this.#abrir(), espera);
  }
}
