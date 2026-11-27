// Pruebas unitarias del motor de gestos con landmarks sintéticos.
// Ejecutar:  node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { CONFIG } from "../js/config.js";
import { analizarMano, clasificarDerecha, clasificarIzquierda, evaluarGesto, calibrarNeutral, inclinacion, aEspejo } from "../js/gesture-engine.js";
import { crearMano, aCamara } from "./manos-sinteticas.mjs";

const G = CONFIG.GESTOS;
const der = (opciones) => clasificarDerecha(analizarMano(crearMano(opciones), G, false), G);
const neutralIzq = calibrarNeutral([analizarMano(crearMano(), G, false)]);
const izq = (opciones, anterior = null) => clasificarIzquierda(analizarMano(crearMano(opciones), G, false), neutralIzq, G, anterior);

test("mano derecha: tabla de mecanismos", () => {
  assert.equal(der({ dedos: [1, 0, 0, 0] }), "SUBIR_BRAZO");
  assert.equal(der({ dedos: [1, 1, 0, 0] }), "BAJAR_BRAZO");
  assert.equal(der({ dedos: [1, 1, 1, 0] }), "ABRIR_PALA");
  assert.equal(der({ dedos: [0, 0, 0, 1] }), "CERRAR_PALA");
  assert.equal(der({ dedos: [1, 0, 0, 1] }), "SONIDO");
  assert.equal(der({ dedos: [1, 0, 0, 0], pellizco: true }), "LED");
  assert.equal(der({ dedos: [1, 1, 1, 1] }), "NEUTRAL");
  assert.equal(der({ dedos: [0, 0, 0, 0] }), "PUNO");
  assert.equal(der({ dedos: [0, 1, 0, 0] }), "AMBIGUO");
});

test("mano derecha: funciona aunque la mano esté girada 30°", () => {
  assert.equal(der({ dedos: [1, 1, 0, 0], angulo: 30 }), "BAJAR_BRAZO");
  assert.equal(der({ dedos: [1, 0, 0, 0], angulo: -30 }), "SUBIR_BRAZO");
});

test("mano izquierda: inclinación y altura con zona muerta", () => {
  assert.equal(izq({}), "NEUTRAL");
  assert.equal(izq({ angulo: 10 }), "NEUTRAL");                // dentro de la zona muerta
  assert.equal(izq({ angulo: 35 }), "GIRAR_DERECHA");
  assert.equal(izq({ angulo: -35 }), "GIRAR_IZQUIERDA");
  assert.equal(izq({ y: 0.7 - 0.12 }), "AVANZAR");             // subir una palma
  assert.equal(izq({ y: 0.7 + 0.12 }), "RETROCEDER");
  assert.equal(izq({ dedos: [0, 0, 0, 0] }), "PUNO");
});

test("mano izquierda: histéresis (entrar cuesta más que mantenerse)", () => {
  assert.equal(izq({ angulo: 20 }), "NEUTRAL");                // 20° < 25° para entrar
  assert.equal(izq({ angulo: 20 }, "GIRAR_DERECHA"), "GIRAR_DERECHA");   // 20° > 15° para salir
  assert.equal(izq({ angulo: 12 }, "GIRAR_DERECHA"), "NEUTRAL");
});

test("espejo: la inclinación cambia de signo entre cámara y vista del usuario", () => {
  const usuario = crearMano({ angulo: 30 });
  assert.ok(inclinacion(usuario) > 25);
  assert.ok(inclinacion(aCamara(usuario)) < -25);
  assert.ok(Math.abs(inclinacion(aEspejo(aCamara(usuario))) - inclinacion(usuario)) < 1e-9);
});

test("combinación de manos: DETENER, conflicto, ambigüedad y pérdida", () => {
  const cfg = G;
  const cam = (o) => aCamara(crearMano(o));          // evaluarGesto recibe coordenadas de cámara
  const puno = { dedos: [0, 0, 0, 0] };

  assert.equal(evaluarGesto([], neutralIzq, cfg).candidato, "SIN_MANOS");
  assert.equal(evaluarGesto([{ lado: "Izquierda", landmarks: cam(puno) }, { lado: "Derecha", landmarks: cam(puno) }], neutralIzq, cfg).candidato, "DETENER");
  assert.equal(evaluarGesto([{ lado: "Izquierda", landmarks: cam({ angulo: 35 }) }, { lado: "Derecha", landmarks: cam({ dedos: [1, 0, 0, 0] }) }], neutralIzq, cfg).candidato, "CONFLICTO");
  assert.equal(evaluarGesto([{ lado: "Izquierda", landmarks: cam({ angulo: 35 }) }, { lado: "Derecha", landmarks: cam({}) }], neutralIzq, cfg).candidato, "GIRAR_DERECHA");
  assert.equal(evaluarGesto([{ lado: "Derecha", landmarks: cam({ dedos: [1, 1, 0, 0] }) }], neutralIzq, cfg).candidato, "BAJAR_BRAZO");
  assert.equal(evaluarGesto([{ lado: "Derecha", landmarks: cam({ dedos: [0, 1, 0, 0] }) }], neutralIzq, cfg).candidato, "AMBIGUO");
  assert.equal(evaluarGesto([{ lado: "Derecha", landmarks: cam({}) }, { lado: "Derecha", landmarks: cam({}) }], neutralIzq, cfg).candidato, "AMBIGUO");
  assert.equal(evaluarGesto([{ lado: "Izquierda", landmarks: cam({}) }, { lado: "Derecha", landmarks: cam({}) }], neutralIzq, cfg).candidato, "NEUTRAL");
});

test("calibración: promedia muestras e ignora vacías", () => {
  const a = analizarMano(crearMano({ angulo: 4 }), G, false);
  const b = analizarMano(crearMano({ angulo: 6 }), G, false);
  const c = calibrarNeutral([a, null, b]);
  assert.equal(c.muestras, 2);
  assert.ok(Math.abs(c.angulo - 5) < 0.01);
  assert.equal(calibrarNeutral([]), null);
});
