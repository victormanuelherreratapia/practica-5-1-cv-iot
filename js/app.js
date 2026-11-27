// =====================================================================
// Aplicación CV IoT (práctica 5.1): une cámara → detector → motor de
// gestos → controlador → REST, y muestra los eventos del WSS.
// Estados: DESARMADO · LOCAL · ARMADO · ENVIANDO · ERROR
// =====================================================================
import { CONFIG, ETIQUETAS, SIMBOLOS } from "./config.js";
import { Camara } from "./camera.js";
import { RastreadorManos } from "./hand-tracker.js";
import { evaluarGesto, calibrarNeutral } from "./gesture-engine.js";
import { ControladorComandos } from "./command-controller.js";
import { ClienteApi } from "./api-client.js";
import { ClienteWS } from "./ws-client.js";
import { Interfaz, hora, horaServidor } from "./ui.js";

const $ = (id) => document.getElementById(id);
const ui = new Interfaz();

// ---------------- Sesión (solo el token de esta pestaña) ----------------
const sesion = {
  leer() { try { return JSON.parse(sessionStorage.getItem("cv.sesion") ?? "null"); } catch { return null; } },
  guardar(s) { try { sessionStorage.setItem("cv.sesion", JSON.stringify(s)); } catch { /* sin almacenamiento */ } },
  borrar() { try { sessionStorage.removeItem("cv.sesion"); } catch { /* */ } },
};
let usuario = sesion.leer();

const api = new ClienteApi({
  token: () => usuario?.token ?? "",
  alNoAutorizado: () => salir("Tu sesión expiró o fue revocada."),
});
const camara = new Camara(ui.video);
const rastreador = new RastreadorManos();

let idVehiculo = null;
const catalogo = new Map();          // nombre del comando → {id_comando, codigo}
let calibracion = null;
let calibrando = null;               // {hasta, muestras}
let anterior = { izquierda: null, derecha: null };
let bucle = null;
let apiOk = false;
let ultimoError = "";
let ultimoSolicitado = null;         // {simbolo, t} para correlacionar con el evento WSS
let enVueloPrevio = false;

// ---------------- Adaptador de comandos (reutilizable en CONTROL) ----------------
async function enviarSimbolo(simbolo) {
  const cmd = catalogo.get(simbolo);
  if (!cmd) throw new Error(`"${simbolo}" no está en el catálogo de la unidad`);
  return api.enviarMovimiento(idVehiculo, cmd.id_comando);
}

const controlador = new ControladorComandos({
  enviar: enviarSimbolo,
  cfg: CONFIG.CONTROL,
  alCambio: manejarControl,
});

function manejarControl(e) {
  const nombre = ETIQUETAS[e.simbolo] ?? e.simbolo;
  switch (e.tipo) {
    case "LOCAL":
      ui.solicitado(`${nombre} (modo local, no enviado)`, true);
      break;
    case "SOLICITADO": {
      const cmd = catalogo.get(e.simbolo);
      ultimoSolicitado = { simbolo: e.simbolo, t: Date.now() };
      ui.solicitado(`${nombre} · código ${cmd?.codigo ?? "?"}`);
      ui.log(`Solicitado ${e.simbolo} (${e.motivo})`, "solicitud");
      break;
    }
    case "ACEPTADO":
      ui.http(`HTTP 200 · ${nombre} aceptado por la API`, "ok");
      ui.log(`HTTP 200: la API aceptó ${e.simbolo}`, "ok");
      break;
    case "ERROR":
      ultimoError = e.error?.message ?? "Error";
      ui.http(`Error · ${ultimoError}`, "error");
      ui.log(`Error al enviar ${e.simbolo}: ${ultimoError}`, "error");
      break;
    case "TARDIA":
      ui.log(`${e.simbolo}: ${e.motivo}`, "alerta");
      break;
    case "DESCARTADO":
      ui.log(`${e.simbolo} descartado: ${e.motivo}`, "alerta");
      break;
    case "DETENER":
      ui.log(`DETENER: ${e.motivo}`, "alerta");
      break;
    case "ARMADO":
      ui.log("Envío HABILITADO: los gestos estables se enviarán a la API", "ok");
      break;
    case "DESARMADO":
      ui.log(`Envío deshabilitado: ${e.motivo}`, "alerta");
      break;
    default:
      break;
  }
  actualizarEstado();
}

// ---------------- WebSocket ----------------
const ws = new ClienteWS(
  () => `${CONFIG.WS_BASE_URL}/${idVehiculo}?token=${encodeURIComponent(usuario?.token ?? "")}`,
  { onEstado: estadoWs, onMensaje: eventoWs },
);

function estadoWs(estado) {
  const MAPA = {
    conectando: ["comprobando", "Conectando…"],
    reconectando: ["comprobando", "Reconectando…"],
    "en-linea": ["ok", "En línea"],
    desconectado: ["error", "Desconectado"],
    rechazado: ["error", "Rechazado (sin permiso)"],
    agotado: ["error", "Sin conexión (reintentos agotados)"],
  };
  const [tipo, txt] = MAPA[estado] ?? ["error", estado];
  ui.indicador("indWss", tipo, txt, "Conexión de ESTE navegador con AWS; no confirma el vehículo físico");
  if (estado !== "en-linea" && estado !== "conectando" && controlador.armado) {
    // Sin evento verificable no se sigue enviando: se desarma e intenta DETENER por REST
    controlador.desarmar(`WebSocket ${txt.toLowerCase()}`);
  }
  if (estado === "en-linea") ui.log(`WSS conectado a la unidad ${idVehiculo}`, "ok");
  if (estado === "rechazado") ui.log("El servidor rechazó el canal WSS (token o permiso sobre la unidad)", "error");
  actualizarEstado();
}

function eventoWs(evt) {
  if (evt.id_vehiculo !== undefined && Number(evt.id_vehiculo) !== idVehiculo) return;   // solo esta unidad
  switch (evt.evento) {
    case "CONEXION_ESTABLECIDA":
      ui.evento(`Conexión establecida · rol ${evt.rol ?? "—"}`, "info");
      break;
    case "MOVIMIENTO_INDIVIDUAL": {
      const coincide = ultimoSolicitado && ultimoSolicitado.simbolo === evt.comando && Date.now() - ultimoSolicitado.t < 5000;
      ui.evento(`${evt.evento} · ${evt.comando} · código ${evt.codigo_comando} · ${horaServidor(evt.timestamp)}`, coincide ? "ok" : "info");
      ui.log(`Evento WSS: ${evt.comando} (código ${evt.codigo_comando})${coincide ? " — coincide con lo solicitado" : " — de otra fuente o sin solicitud reciente"}`, coincide ? "ok" : "info");
      break;
    }
    case "ACCESO_REVOCADO":
      ui.log(`Acceso revocado: ${evt.motivo ?? ""}`, "error");
      controlador.desarmar("Acceso revocado por el servidor", { detener: false });
      break;
    default:
      ui.evento(`${evt.evento ?? "Evento"} · ${hora()}`, "info");
      ui.log(`Evento WSS: ${evt.evento ?? "desconocido"}`, "info");
  }
}

// ---------------- Salud de API y RDS ----------------
async function comprobarSalud() {
  try {
    await api.salud();
    apiOk = true;
    ui.indicador("indApi", "ok", "Disponible", "GET / respondió");
  } catch (e) {
    apiOk = false;
    ui.indicador("indApi", "error", "No disponible", e.message);
  }
  try {
    const r = await api.saludRds();
    ui.indicador("indRds", r?.rds === "disponible" ? "ok" : "comprobando",
      r?.rds === "disponible" ? "Disponible" : "Sin verificar", "Diagnóstico del backend (GET /api/v1/salud)");
  } catch (e) {
    if (e.status === 503) ui.indicador("indRds", "error", "No disponible", "El backend no pudo consultar RDS");
    else ui.indicador("indRds", "comprobando", "Sin verificar", e.message);
  }
  if (!apiOk && controlador.armado) controlador.desarmar("API AWS no disponible");
  actualizarEstado();
}

// ---------------- Estado general ----------------
function puedeArmar() {
  const faltas = [];
  if (!camara.activa) faltas.push("abre la cámara");
  if (!calibracion) faltas.push("calibra la mano izquierda");
  if (!ws.conectado) faltas.push("WSS en línea");
  if (!apiOk) faltas.push("API disponible");
  if (!catalogo.has(SIMBOLOS.DETENER)) faltas.push("catálogo con DETENER");
  return faltas;
}

function actualizarEstado() {
  let nombre = "DESARMADO";
  if (controlador.armado) nombre = controlador.enVuelo ? "ENVIANDO" : "ARMADO";
  else if (ultimoError) nombre = "ERROR";
  else if (camara.activa) nombre = "LOCAL";
  ui.estadoSistema(nombre);
  ui.botones({ camara: camara.activa, armado: controlador.armado, calibrada: !!calibracion, puedeArmar: puedeArmar().length === 0 });
  $("faltasArmar").textContent = controlador.armado ? "" : (puedeArmar().length ? `Para habilitar el envío: ${puedeArmar().join(", ")}.` : "Listo para habilitar el envío.");
}

// ---------------- Cámara y ciclo de detección ----------------
async function abrirCamara() {
  try {
    ui.mensajeVisor("Cargando modelo de MediaPipe…");
    if (!rastreador.listo) {
      await rastreador.cargar();
      ui.log(`Hand Landmarker cargado (modo VIDEO, 2 manos, ${rastreador.delegado})`, "ok");
    }
    ui.mensajeVisor("Solicitando permiso de cámara…");
    const { ancho, alto } = await camara.iniciar();
    ui.ajustarLienzo(ancho, alto);
    ui.mensajeVisor("");
    ui.indicador("indCamara", "ok", `Activa ${ancho}×${alto}`, "El video solo se procesa en este navegador");
    ui.log(`Cámara activa (${ancho}×${alto}). Modo LOCAL: los gestos NO se envían.`, "ok");
    ultimoError = "";
    bucle = requestAnimationFrame(cuadro);
  } catch (e) {
    ui.mensajeVisor(e.message);
    ui.indicador("indCamara", "error", "Error", e.message);
    ui.log(`Cámara/modelo: ${e.message}`, "error");
    camara.detener();
  }
  actualizarEstado();
}

function cerrarCamara(motivo = "Cámara cerrada") {
  controlador.desarmar(motivo);
  cancelAnimationFrame(bucle);
  bucle = null;
  camara.detener();
  rastreador.reiniciarTiempo();
  ui.limpiarLienzo();
  ui.limpiarGesto();
  ui.mensajeVisor("Cámara cerrada");
  ui.indicador("indCamara", "comprobando", "Cerrada", "");
  ui.log(motivo, "info");
  actualizarEstado();
}

function cuadro() {
  bucle = requestAnimationFrame(cuadro);
  let manos;
  try {
    manos = rastreador.detectar(ui.video);
  } catch (e) {
    ui.log(`Error del detector: ${e.message}`, "error");
    cerrarCamara("Error del detector");
    return;
  }
  if (manos === null) return;                       // fotograma repetido
  ui.dibujar(manos);
  const r = evaluarGesto(manos, calibracion, CONFIG.GESTOS, anterior, true);
  anterior = { izquierda: r.izquierda, derecha: r.derecha };

  if (calibrando) {
    if (r.infoIzq && !r.infoIzq.puno) calibrando.muestras.push(r.infoIzq);
    if (performance.now() >= calibrando.hasta) terminarCalibracion();
  }
  const estadoControl = controlador.actualizar(r, performance.now());
  ui.gesto(r, estadoControl);
  if (controlador.enVuelo !== enVueloPrevio) {
    enVueloPrevio = controlador.enVuelo;
    actualizarEstado();
  }
}

function iniciarCalibracion() {
  if (!camara.activa) return;
  if (controlador.armado) controlador.desarmar("Recalibración", { detener: true });
  calibrando = { hasta: performance.now() + 1500, muestras: [] };
  ui.calibracion("Calibrando… mantén la MANO IZQUIERDA abierta, vertical y quieta (1.5 s)");
  ui.log("Calibración iniciada", "info");
}

function terminarCalibracion() {
  const c = calibrarNeutral(calibrando.muestras);
  calibrando = null;
  if (!c || c.muestras < 10) {
    ui.calibracion("No se detectó bien la mano izquierda. Intenta de nuevo con buena luz.");
    ui.log("Calibración fallida (pocas muestras)", "error");
  } else if (c.munecaY > 0.72 || c.munecaY < 0.28) {
    // Muy abajo o muy arriba: no queda espacio para subir/bajar la mano
    ui.calibracion(`Mano muy ${c.munecaY > 0.72 ? "abajo" : "arriba"} (altura ${(c.munecaY * 100).toFixed(0)}%). Ponla a media pantalla y calibra otra vez.`);
    ui.log("Calibración rechazada: la mano debe estar a media altura", "alerta");
  } else {
    calibracion = c;
    ui.calibracion(`Calibrada: inclinación ${c.angulo.toFixed(1)}° · altura ${(c.munecaY * 100).toFixed(0)}% (${c.muestras} muestras)`);
    ui.log(`Calibración lista (${c.muestras} muestras)`, "ok");
  }
  actualizarEstado();
}

// ---------------- Botones y teclado ----------------
async function botonDetener() {
  if (controlador.armado) {
    controlador.detener("Botón DETENER");
  } else if (catalogo.has(SIMBOLOS.DETENER) && usuario) {
    // Aun desarmado, DETENER se envía: es la orden más segura
    ui.log("DETENER manual (modo desarmado)", "alerta");
    try {
      await enviarSimbolo(SIMBOLOS.DETENER);
      ui.http("HTTP 200 · DETENER aceptado por la API", "ok");
    } catch (e) {
      ui.http(`Error · ${e.message}`, "error");
    }
  }
}

$("btnCamara").addEventListener("click", () => (camara.activa ? cerrarCamara() : abrirCamara()));
$("btnCalibrar").addEventListener("click", iniciarCalibracion);
$("btnDetener").addEventListener("click", botonDetener);
$("btnEnvio").addEventListener("click", () => {
  if (controlador.armado) {
    controlador.desarmar("Deshabilitado por el usuario");
    return;
  }
  const faltas = puedeArmar();
  if (faltas.length) {
    ui.log(`No se puede habilitar el envío: ${faltas.join(", ")}`, "alerta");
    return;
  }
  ultimoError = "";
  controlador.armar();
});

document.addEventListener("keydown", (e) => {
  const enCampo = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  if (enCampo) return;
  if (e.key === "Escape" || e.code === "Space") {
    e.preventDefault();
    botonDetener();
  }
});

// Página oculta o cerrada: se desarma (cerrar la página NO garantiza detener el hardware)
document.addEventListener("visibilitychange", () => {
  if (document.hidden && controlador.armado) controlador.desarmar("Página oculta");
});
window.addEventListener("pagehide", () => {
  const cmd = catalogo.get(SIMBOLOS.DETENER);
  if (controlador.armado && cmd && usuario) {
    fetch(`${CONFIG.API_BASE_URL}/api/v1/movimientos/individual`, {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${usuario.token}` },
      body: JSON.stringify({ id_vehiculo: idVehiculo, id_comando: cmd.id_comando, origen: CONFIG.ORIGEN }),
    }).catch(() => {});
  }
});

// ---------------- Unidad y catálogo ----------------
async function cargarCatalogo() {
  catalogo.clear();
  const comandos = await api.comandos(idVehiculo);
  for (const c of comandos) {
    if (c.activo && typeof c.nombre === "string" && Number.isInteger(c.id_comando)) {
      catalogo.set(c.nombre, { id_comando: c.id_comando, codigo: c.codigo });
    }
  }
  const faltantes = Object.values(SIMBOLOS).filter((s) => !catalogo.has(s));
  ui.log(`Catálogo de la unidad ${idVehiculo}: ${catalogo.size} comandos${faltantes.length ? ` · sin: ${faltantes.join(", ")}` : ""}`, faltantes.length ? "alerta" : "ok");
  pintarTablaGestos();
}

function pintarTablaGestos() {
  document.querySelectorAll("[data-simbolo]").forEach((td) => {
    const cmd = catalogo.get(td.dataset.simbolo);
    td.textContent = cmd ? `${td.dataset.simbolo} · ${cmd.codigo}` : `${td.dataset.simbolo} · no disponible`;
    td.classList.toggle("text-danger", !cmd);
  });
}

async function cambiarVehiculo(nuevo) {
  if (controlador.armado) controlador.desarmar("Cambio de unidad");
  ws.detener();
  idVehiculo = nuevo;
  try {
    await cargarCatalogo();
  } catch (e) {
    ui.log(`No se pudo cargar el catálogo: ${e.message}`, "error");
  }
  ws.conectar();
  actualizarEstado();
}

// ---------------- Inicio de sesión ----------------
async function iniciarApp() {
  $("pantallaLogin").hidden = true;
  $("app").hidden = false;
  $("sesionRol").textContent = usuario.rol;
  $("sesionNombre").textContent = usuario.nombre;
  comprobarSalud();
  setInterval(comprobarSalud, CONFIG.SALUD_CADA_MS);

  let unidades = [];
  try {
    unidades = await api.misVehiculos();
  } catch (e) {
    ui.log(`No se pudieron cargar tus unidades: ${e.message}`, "error");
    return;
  }
  const sel = $("selVehiculo");
  sel.replaceChildren(...unidades.map((u) => {
    const o = document.createElement("option");
    o.value = u.id_vehiculo;
    o.textContent = `${u.numero_serie} · ${u.nombre}${u.id_vehiculo === CONFIG.VEHICULO_PREDETERMINADO ? " (prueba, sin hardware)" : ""}`;
    return o;
  }));
  if (!unidades.length) {
    ui.log("Tu cuenta no tiene unidades que pueda operar.", "error");
    return;
  }
  const inicial = unidades.some((u) => u.id_vehiculo === CONFIG.VEHICULO_PREDETERMINADO)
    ? CONFIG.VEHICULO_PREDETERMINADO : unidades[0].id_vehiculo;
  sel.value = String(inicial);
  sel.addEventListener("change", () => cambiarVehiculo(Number(sel.value)));
  await cambiarVehiculo(inicial);
}

async function salir(aviso = "") {
  if (camara.activa) cerrarCamara("Sesión cerrada");
  ws.detener();
  try { if (usuario) await api.logout(); } catch { /* la sesión local se borra igual */ }
  sesion.borrar();
  usuario = null;
  try { if (aviso) sessionStorage.setItem("cv.aviso", aviso); } catch { /* */ }
  location.reload();
}

$("formLogin").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const salida = $("loginMensaje");
  salida.textContent = "Verificando…";
  try {
    const r = await api.login(f.correo.value.trim(), f.password.value);
    usuario = { token: r.token, expira: r.expira, rol: r.usuario.rol, nombre: r.usuario.nombre };
    sesion.guardar(usuario);
    f.password.value = "";
    salida.textContent = "";
    iniciarApp();
  } catch (err) {
    f.password.value = "";
    salida.textContent = err.message;
  }
});
$("btnSalir").addEventListener("click", () => salir());

// ---------------- Arranque ----------------
ui.indicador("indCamara", "comprobando", "Cerrada");
ui.indicador("indWss", "comprobando", "Sin conectar");
ui.indicador("indApi", "comprobando", "Comprobando…");
ui.indicador("indRds", "comprobando", "Sin verificar");
ui.mensajeVisor("Presiona «Iniciar cámara». El video no sale de este navegador.");
actualizarEstado();

if (usuario?.token) {
  iniciarApp();
} else {
  $("pantallaLogin").hidden = false;
  try {
    const aviso = sessionStorage.getItem("cv.aviso");
    if (aviso) { $("loginMensaje").textContent = aviso; sessionStorage.removeItem("cv.aviso"); }
  } catch { /* */ }
  comprobarSalud();
}
