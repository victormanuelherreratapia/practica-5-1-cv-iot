// =====================================================================
// Controlador de comandos: filtro temporal + arbitraje + seguridad.
// SIN DOM y SIN red: recibe una función `enviar(simbolo)` (adaptador) y un
// reloj, por eso se puede probar con datos sintéticos y reutilizar en CONTROL.
//
// Reglas:
//  - Inicia DESARMADO. En modo LOCAL calcula el comando pero no lo envía.
//  - Un gesto se envía solo si se mantiene ESTABLE_MS (250 ms).
//  - Ambos puños o el botón DETENER → DETENER inmediato (prioridad).
//  - Pérdida de manos, gesto ambiguo o conflicto durante PERDIDA_MS → DETENER.
//  - Un solo movimiento activo; no se envía por fotograma (repetición controlada).
//  - Una sola solicitud en vuelo; DETENER siempre pasa y anula las respuestas tardías.
//  - Tras un fallo se desarma y NO se reanuda solo: hay que rearmar a mano.
// =====================================================================
import { CONTINUOS, PULSOS } from "./config.js";

const ALERTAS = new Set(["SIN_MANOS", "AMBIGUO", "CONFLICTO"]);

export class ControladorComandos {
  #enviar;
  #cfg;
  #alCambio;
  #armado = false;
  #candidato = null;       // candidato del fotograma anterior
  #desde = 0;              // desde cuándo se mantiene el candidato
  #activo = null;          // movimiento continuo activo
  #ultimoEnvio = 0;
  #pulsoHecho = null;      // pulso ya enviado para el gesto actual
  #enVuelo = false;
  #epoca = 0;              // cambia con cada DETENER/desarme: invalida respuestas tardías
  #descartados = 0;

  /**
   * @param {{enviar:(simbolo:string)=>Promise<any>, cfg:{ESTABLE_MS:number,PERDIDA_MS:number,REPETIR_MS:number}, alCambio?:(e:object)=>void}} op
   */
  constructor({ enviar, cfg, alCambio = () => {} }) {
    this.#enviar = enviar;
    this.#cfg = cfg;
    this.#alCambio = alCambio;
  }

  get armado() { return this.#armado; }
  get activo() { return this.#activo; }
  get enVuelo() { return this.#enVuelo; }
  get descartados() { return this.#descartados; }

  armar() {
    this.#armado = true;
    this.#reiniciar();
    this.#emitir({ tipo: "ARMADO" });
  }

  /** Desarma. Si había algo activo (o se pide), solicita DETENER por el canal disponible. */
  desarmar(motivo, { detener = true } = {}) {
    const estabaArmado = this.#armado;
    const habiaActivo = this.#activo !== null;
    this.#armado = false;
    this.#epoca += 1;
    this.#reiniciar();
    this.#emitir({ tipo: "DESARMADO", motivo });
    if (estabaArmado && (detener || habiaActivo)) this.#solicitar("DETENER", motivo, true);
  }

  /** DETENER prioritario (botón, teclado o ambos puños). Funciona armado o no. */
  detener(motivo = "Botón DETENER") {
    this.#epoca += 1;
    this.#activo = null;
    this.#pulsoHecho = null;
    this.#emitir({ tipo: "DETENER", motivo });
    if (this.#armado) this.#solicitar("DETENER", motivo, true);
  }

  /**
   * Procesa el resultado del motor de gestos de un fotograma.
   * @param {{candidato:string, motivo:string}} resultado
   * @param {number} t tiempo monotónico en ms
   */
  actualizar(resultado, t) {
    const c = resultado.candidato;

    if (c !== this.#candidato) {
      this.#candidato = c;
      this.#desde = t;
      if (!PULSOS.has(c)) this.#pulsoHecho = null;
    }
    const duracion = t - this.#desde;

    // 1) Prioridad: ambos puños → inmediato
    if (c === "DETENER") {
      if (this.#activo !== null || this.#pulsoHecho !== "DETENER") {
        this.#pulsoHecho = "DETENER";
        this.detener(resultado.motivo);
        this.#pulsoHecho = "DETENER";
      }
      return this.#estadoLocal(c, duracion);
    }

    // 2) Pérdida / ambigüedad / conflicto sostenidos → DETENER
    if (ALERTAS.has(c)) {
      if (this.#activo !== null && duracion >= this.#cfg.PERDIDA_MS) {
        this.detener(`${resultado.motivo} (${this.#cfg.PERDIDA_MS} ms)`);
      }
      return this.#estadoLocal(c, duracion);
    }

    // 3) Filtro temporal: el gesto debe ser estable
    if (duracion < this.#cfg.ESTABLE_MS) return this.#estadoLocal(c, duracion);

    if (c === "NEUTRAL") {
      if (this.#activo !== null) this.detener("Mano en posición neutral");
      return this.#estadoLocal(c, duracion);
    }

    if (CONTINUOS.has(c)) {
      const cambio = this.#activo !== c;
      const toca = cambio || t - this.#ultimoEnvio >= this.#cfg.REPETIR_MS;
      if (toca) {
        this.#activo = c;
        this.#ultimoEnvio = t;
        if (this.#armado) this.#solicitar(c, cambio ? "Gesto estable" : "Gesto mantenido");
        else if (cambio) this.#emitir({ tipo: "LOCAL", simbolo: c });
      }
      return this.#estadoLocal(c, duracion);
    }

    if (PULSOS.has(c) && this.#pulsoHecho !== c) {
      this.#pulsoHecho = c;
      if (this.#activo !== null) this.detener("Cambio a un pulso");
      if (this.#armado) this.#solicitar(c, "Pulso único");
      else this.#emitir({ tipo: "LOCAL", simbolo: c });
    }
    return this.#estadoLocal(c, duracion);
  }

  // ------------------------------------------------------------------
  #estadoLocal(candidato, duracion) {
    return { candidato, duracion, activo: this.#activo, armado: this.#armado, enVuelo: this.#enVuelo };
  }

  #reiniciar() {
    this.#candidato = null;
    this.#desde = 0;
    this.#activo = null;
    this.#ultimoEnvio = 0;
    this.#pulsoHecho = null;
  }

  async #solicitar(simbolo, motivo, prioritario = false) {
    // Una sola solicitud en vuelo; DETENER siempre pasa
    if (this.#enVuelo && !prioritario) {
      this.#descartados += 1;
      this.#emitir({ tipo: "DESCARTADO", simbolo, motivo: "Hay una solicitud en curso" });
      return;
    }
    const epoca = this.#epoca;
    this.#enVuelo = true;
    this.#emitir({ tipo: "SOLICITADO", simbolo, motivo });
    try {
      const respuesta = await this.#enviar(simbolo);
      if (epoca !== this.#epoca && simbolo !== "DETENER") {
        this.#emitir({ tipo: "TARDIA", simbolo, motivo: "Respuesta ignorada: hubo un DETENER después" });
        return;
      }
      this.#emitir({ tipo: "ACEPTADO", simbolo, respuesta });
    } catch (error) {
      this.#emitir({ tipo: "ERROR", simbolo, error });
      if (simbolo !== "DETENER" && this.#armado) {
        // Fallo HTTP: se desarma y se intenta DETENER una vez (sin reanudar)
        this.desarmar(`Error al enviar ${simbolo}: ${error.message}`);
      }
    } finally {
      this.#enVuelo = false;
    }
  }

  #emitir(evento) {
    try { this.#alCambio({ ...evento, activo: this.#activo, armado: this.#armado }); } catch { /* la UI nunca rompe el control */ }
  }
}
