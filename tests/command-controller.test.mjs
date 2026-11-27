// Pruebas del controlador (filtro temporal, arbitraje y seguridad) con reloj simulado.
// Ejecutar:  node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { ControladorComandos } from "../js/command-controller.js";

const CFG = { ESTABLE_MS: 250, PERDIDA_MS: 200, REPETIR_MS: 700 };

function crear({ falla = false } = {}) {
  const enviados = [];
  const eventos = [];
  const c = new ControladorComandos({
    cfg: CFG,
    enviar: async (s) => {
      enviados.push(s);
      if (falla && s !== "DETENER") throw new Error("HTTP 500");
      return { ok: true };
    },
    alCambio: (e) => eventos.push(e),
  });
  return { c, enviados, eventos };
}
const r = (candidato) => ({ candidato, motivo: "prueba" });
const esperar = () => new Promise((ok) => setImmediate(ok));

/** Simula fotogramas cada 33 ms (≈30 FPS) */
async function fotogramas(c, candidato, desde, hasta) {
  for (let t = desde; t <= hasta; t += 33) { c.actualizar(r(candidato), t); await esperar(); }
}

test("modo LOCAL (desarmado): no envía nada", async () => {
  const { c, enviados, eventos } = crear();
  await fotogramas(c, "AVANZAR", 0, 1000);
  assert.deepEqual(enviados, []);
  assert.ok(eventos.some((e) => e.tipo === "LOCAL" && e.simbolo === "AVANZAR"));
});

test("filtro de 250 ms: un gesto breve no se envía", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "AVANZAR", 0, 200);
  await fotogramas(c, "NEUTRAL", 233, 600);
  assert.deepEqual(enviados, []);
});

test("gesto estable: se envía una vez y se repite cada 700 ms (no por fotograma)", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "AVANZAR", 0, 1700);    // ≈ 52 fotogramas
  assert.ok(enviados.length >= 2 && enviados.length <= 3, `envíos: ${enviados.length}`);
  assert.ok(enviados.every((s) => s === "AVANZAR"));
});

test("volver a neutral detiene el movimiento", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "GIRAR_DERECHA", 0, 400);
  await fotogramas(c, "NEUTRAL", 433, 800);
  assert.equal(enviados.at(-1), "DETENER");
  assert.equal(c.activo, null);
});

test("cambio de dirección: envía el nuevo comando", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "AVANZAR", 0, 400);
  await fotogramas(c, "RETROCEDER", 433, 800);
  assert.deepEqual([...new Set(enviados)], ["AVANZAR", "RETROCEDER"]);
});

test("ambos puños: DETENER inmediato (sin esperar 250 ms) y una sola vez", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "AVANZAR", 0, 400);
  c.actualizar(r("DETENER"), 433); await esperar();
  assert.equal(enviados.at(-1), "DETENER");
  const antes = enviados.length;
  await fotogramas(c, "DETENER", 466, 900);
  assert.equal(enviados.length, antes, "no hay ráfaga de DETENER");
});

test("pérdida de manos 200 ms con movimiento activo → DETENER; menos de 200 ms no", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "AVANZAR", 0, 400);
  await fotogramas(c, "SIN_MANOS", 433, 566);          // ~133 ms
  assert.notEqual(enviados.at(-1), "DETENER");
  await fotogramas(c, "SIN_MANOS", 599, 700);          // ya pasan 200 ms
  assert.equal(enviados.at(-1), "DETENER");
});

test("conflicto sostenido → DETENER", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "SUBIR_BRAZO", 0, 400);
  await fotogramas(c, "CONFLICTO", 433, 700);
  assert.equal(enviados.at(-1), "DETENER");
});

test("pulsos (LED/SONIDO): una sola vez por gesto", async () => {
  const { c, enviados } = crear();
  c.armar();
  await fotogramas(c, "LED", 0, 2000);
  assert.deepEqual(enviados, ["LED"]);
  await fotogramas(c, "NEUTRAL", 2033, 2400);
  await fotogramas(c, "LED", 2433, 3000);
  assert.deepEqual(enviados, ["LED", "LED"]);
});

test("error HTTP: se desarma, intenta DETENER y no reanuda solo", async () => {
  const { c, enviados, eventos } = crear({ falla: true });
  c.armar();
  await fotogramas(c, "AVANZAR", 0, 400);
  await esperar();
  assert.equal(c.armado, false);
  assert.ok(eventos.some((e) => e.tipo === "DESARMADO"));
  assert.equal(enviados.at(-1), "DETENER");
  const antes = enviados.length;
  await fotogramas(c, "AVANZAR", 433, 1500);
  assert.equal(enviados.length, antes, "no reanuda sin rearmar");
});

test("respuesta tardía después de DETENER se ignora", async () => {
  let liberar;
  const eventos = [];
  const c = new ControladorComandos({
    cfg: CFG,
    enviar: (s) => (s === "DETENER" ? Promise.resolve({}) : new Promise((ok) => { liberar = ok; })),
    alCambio: (e) => eventos.push(e),
  });
  c.armar();
  await fotogramas(c, "AVANZAR", 0, 300);
  c.detener("botón");
  liberar({});
  await esperar(); await esperar();
  assert.ok(eventos.some((e) => e.tipo === "TARDIA" && e.simbolo === "AVANZAR"));
});
