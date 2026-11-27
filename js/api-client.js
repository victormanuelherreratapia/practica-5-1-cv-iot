// =====================================================================
// Cliente REST: Fetch + async/await, tiempo límite, errores HTTP y JSON
// inválido. Solo usa rutas documentadas en Swagger. GET solo consulta;
// el comando se envía con POST. Reutilizable en CONTROL (mismo contrato).
// =====================================================================
import { CONFIG, ENDPOINTS } from "./config.js";

export class ApiError extends Error {
  constructor(mensaje, { status = 0, detalle = null } = {}) {
    super(mensaje);
    this.name = "ApiError";
    this.status = status;
    this.detalle = detalle;
  }
}

export class ClienteApi {
  #base;
  #token;
  #alNoAutorizado;

  constructor({ baseUrl = CONFIG.API_BASE_URL, token = () => "", alNoAutorizado = () => {} } = {}) {
    this.#base = baseUrl;
    this.#token = token;
    this.#alNoAutorizado = alNoAutorizado;
  }

  login(correo, password) {
    return this.#solicitar(ENDPOINTS.login(), { metodo: "POST", cuerpo: { correo, password }, sinSesion: true });
  }
  logout() { return this.#solicitar(ENDPOINTS.logout(), { metodo: "POST" }); }
  salud() { return this.#solicitar(ENDPOINTS.salud(), { sinSesion: true, timeoutMs: 5000 }); }
  saludRds() { return this.#solicitar(ENDPOINTS.saludRds(), { sinSesion: true, timeoutMs: 5000 }); }
  misVehiculos() { return this.#solicitar(ENDPOINTS.misVehiculos()); }
  vehiculo(id) { return this.#solicitar(ENDPOINTS.vehiculo(id)); }
  comandos(id) { return this.#solicitar(ENDPOINTS.comandos(id)); }

  /** POST /api/v1/movimientos/individual — contrato real de la API. */
  enviarMovimiento(idVehiculo, idComando) {
    if (!Number.isInteger(idVehiculo) || !Number.isInteger(idComando)) {
      return Promise.reject(new ApiError("Identificadores no válidos"));
    }
    return this.#solicitar(ENDPOINTS.movimiento(), {
      metodo: "POST",
      cuerpo: { id_vehiculo: idVehiculo, id_comando: idComando, origen: CONFIG.ORIGEN },
    });
  }

  async #solicitar(ruta, { metodo = "GET", cuerpo, timeoutMs = CONFIG.TIMEOUT_MS, sinSesion = false } = {}) {
    const headers = { Accept: "application/json" };
    if (cuerpo !== undefined) headers["Content-Type"] = "application/json";
    const token = sinSesion ? "" : this.#token();
    if (token) headers.Authorization = `Bearer ${token}`;

    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), timeoutMs);
    let respuesta;
    try {
      respuesta = await fetch(this.#base + ruta, {
        method: metodo,
        headers,
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
        signal: control.signal,
        cache: "no-store",
      });
    } catch (e) {
      // Abortar en el navegador NO garantiza que el servidor no haya recibido la orden
      throw new ApiError(e.name === "AbortError" ? `Tiempo agotado (${timeoutMs} ms)` : "Sin conexión con la API (red o CORS)");
    } finally {
      clearTimeout(reloj);
    }

    let datos = null;
    const texto = await respuesta.text();
    if (texto) {
      try { datos = JSON.parse(texto); } catch { throw new ApiError(`Respuesta no JSON (HTTP ${respuesta.status})`, { status: respuesta.status }); }
    }
    if (!respuesta.ok) {
      const detalle = typeof datos?.detail === "string" ? datos.detail
        : Array.isArray(datos?.detail) ? datos.detail.map((d) => d.msg).join("; ") : "";
      const error = new ApiError(`HTTP ${respuesta.status}${detalle ? `: ${detalle}` : ""}`, { status: respuesta.status, detalle: datos });
      if (respuesta.status === 401 && token) this.#alNoAutorizado(error);
      throw error;
    }
    return datos;
  }
}
