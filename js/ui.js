// =====================================================================
// Interfaz: solo DOM y dibujo. Todo texto remoto se inserta con
// textContent (nunca innerHTML con datos de la API o del WebSocket).
// =====================================================================
import { CONFIG, ETIQUETAS } from "./config.js";
import { CONEXIONES } from "./hand-tracker.js";

const $ = (id) => document.getElementById(id);
const PUNTAS = new Set([4, 8, 12, 16, 20]);
const COLORES = { Izquierda: "#4fc3f7", Derecha: "#ffc107" };

export function hora(fecha = new Date()) {
  return fecha.toLocaleTimeString("es-MX", { hour12: false });
}

/** El backend manda la hora en UTC sin zona: se interpreta como UTC. */
export function horaServidor(texto) {
  if (typeof texto !== "string") return "—";
  const conZona = /[zZ]|[+-]\d\d:?\d\d$/.test(texto) ? texto : `${texto}Z`;
  const d = new Date(conZona);
  return Number.isNaN(d.getTime()) ? "—" : hora(d);
}

export class Interfaz {
  video = $("video");
  lienzo = $("lienzo");
  #ctx = this.lienzo.getContext("2d");

  // ---------------- Indicadores y estado ----------------
  indicador(id, estado, texto, titulo = "") {
    const n = $(id);
    n.dataset.estado = estado;
    n.querySelector(".ind-valor").textContent = texto;
    n.title = titulo;
  }

  estadoSistema(nombre) {
    const n = $("estadoSistema");
    n.textContent = nombre;
    n.dataset.estado = nombre;
  }

  botones({ camara, armado, calibrada, puedeArmar }) {
    $("btnCamara").replaceChildren(icono(camara ? "bi-camera-video-off" : "bi-camera-video"),
      texto(camara ? " Cerrar cámara" : " Iniciar cámara"));
    $("btnCamara").setAttribute("aria-pressed", String(camara));
    $("btnCalibrar").disabled = !camara;
    $("btnCalibrar").classList.toggle("calibrada", calibrada);
    const envio = $("btnEnvio");
    envio.disabled = !armado && !puedeArmar;
    envio.setAttribute("aria-pressed", String(armado));
    envio.classList.toggle("armado", armado);
    envio.replaceChildren(icono(armado ? "bi-send-slash" : "bi-send"),
      texto(armado ? " Deshabilitar envío" : " Habilitar envío"));
  }

  // ---------------- Panel de gestos ----------------
  gesto(r, estadoControl) {
    $("gIzq").textContent = r.izquierda ? (ETIQUETAS[r.izquierda] ?? r.izquierda) : "—";
    $("gDer").textContent = r.derecha ? (ETIQUETAS[r.derecha] ?? r.derecha) : "—";
    $("gCandidato").textContent = ETIQUETAS[r.candidato] ?? r.candidato;
    $("gCandidato").dataset.tipo = r.candidato;
    $("gMotivo").textContent = r.motivo;
    const avance = Math.min(1, (estadoControl?.duracion ?? 0) / CONFIG.CONTROL.ESTABLE_MS);
    $("barraEstable").style.width = `${Math.round(avance * 100)}%`;
    $("gActivo").textContent = estadoControl?.activo ? (ETIQUETAS[estadoControl.activo] ?? estadoControl.activo) : "Ninguno";
  }

  limpiarGesto() {
    ["gIzq", "gDer", "gCandidato"].forEach((id) => { $(id).textContent = "—"; });
    $("gCandidato").dataset.tipo = "";
    $("gMotivo").textContent = "Cámara cerrada";
    $("barraEstable").style.width = "0%";
    $("gActivo").textContent = "Ninguno";
  }

  solicitado(textoCmd, local = false) {
    $("cmdSolicitado").textContent = `${textoCmd} · ${hora()}`;
    $("cmdSolicitado").dataset.tipo = local ? "local" : "remoto";
  }

  http(textoHttp, tipo) {
    $("cmdHttp").textContent = `${textoHttp} · ${hora()}`;
    $("cmdHttp").dataset.tipo = tipo;
  }

  evento(textoEvt, tipo = "ok") {
    $("cmdEvento").textContent = textoEvt;
    $("cmdEvento").dataset.tipo = tipo;
  }

  calibracion(textoCal) {
    $("calibracionTexto").textContent = textoCal;
  }

  mensajeVisor(textoMsg) {
    const n = $("visorMensaje");
    n.textContent = textoMsg;
    n.hidden = !textoMsg;
  }

  // ---------------- Consola acotada con hora ----------------
  log(textoLog, tipo = "info") {
    const lista = $("consola");
    const li = document.createElement("li");
    li.dataset.tipo = tipo;
    const h = document.createElement("time");
    h.textContent = hora();
    li.append(h, document.createTextNode(` ${textoLog}`));
    lista.prepend(li);
    while (lista.children.length > 80) lista.lastElementChild.remove();
  }

  // ---------------- Visor de video ----------------
  ajustarLienzo(ancho, alto) {
    this.lienzo.width = ancho;
    this.lienzo.height = alto;
    $("visor").style.aspectRatio = `${ancho} / ${alto}`;
  }

  limpiarLienzo() {
    this.#ctx.clearRect(0, 0, this.lienzo.width, this.lienzo.height);
  }

  /** Dibuja los 21 puntos y conexiones de cada mano, en espejo (como se ve el video). */
  dibujar(manos) {
    const ctx = this.#ctx;
    const w = this.lienzo.width;
    const h = this.lienzo.height;
    ctx.clearRect(0, 0, w, h);
    for (const m of manos) {
      const color = COLORES[m.lado] ?? "#fff";
      const pts = m.landmarks.map((p) => ({ x: (1 - p.x) * w, y: p.y * h }));
      ctx.lineWidth = Math.max(2, w / 220);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.85;
      for (const [a, b] of CONEXIONES) {
        ctx.beginPath();
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      pts.forEach((p, i) => {
        ctx.beginPath();
        ctx.fillStyle = i === 0 ? "#ff5252" : PUNTAS.has(i) ? "#ffffff" : color;
        ctx.arc(p.x, p.y, (PUNTAS.has(i) ? 5 : 3.5) * (w / 640), 0, Math.PI * 2);
        ctx.fill();
      });
      // Etiqueta: lateralidad + confianza de LATERALIDAD de MediaPipe
      const etiqueta = `${m.lado} · lateralidad ${Math.round(m.puntaje * 100)}% · 21 pts`;
      ctx.font = `600 ${Math.round(14 * (w / 640))}px system-ui, sans-serif`;
      const tx = Math.min(Math.max(pts[0].x - 60, 4), w - 230 * (w / 640));
      const ty = Math.min(pts[0].y + 26 * (w / 640), h - 8);
      ctx.fillStyle = "rgba(0,0,0,.6)";
      ctx.fillRect(tx - 4, ty - 16 * (w / 640), ctx.measureText(etiqueta).width + 8, 22 * (w / 640));
      ctx.fillStyle = color;
      ctx.fillText(etiqueta, tx, ty);
    }
  }
}

function icono(nombre) {
  const i = document.createElement("i");
  i.className = `bi ${nombre}`;
  i.setAttribute("aria-hidden", "true");
  return i;
}
function texto(t) { return document.createTextNode(t); }
