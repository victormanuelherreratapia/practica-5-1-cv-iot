// =====================================================================
// Motor de gestos: FUNCIONES PURAS (sin DOM, sin red, sin estado global).
// Recibe los 21 landmarks de cada mano, su lateralidad y la configuración,
// y devuelve un gesto candidato. Reutilizable tal cual en CONTROL.
//
// Landmarks de MediaPipe: 0 muñeca · 1–4 pulgar · 5–8 índice · 9–12 medio
// · 13–16 anular · 17–20 meñique. Coordenadas x, y normalizadas (0–1) y z
// relativa a la muñeca.
// =====================================================================

export const DEDOS = Object.freeze({
  indice: [5, 6, 8],     // MCP, PIP, punta
  medio: [9, 10, 12],
  anular: [13, 14, 16],
  menique: [17, 18, 20],
});

/** Distancia euclidiana 2D. */
export function distancia(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Copia de los landmarks vista como el usuario (espejo horizontal). */
export function aEspejo(lm) {
  return lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z ?? 0 }));
}

/** Longitud de la palma: muñeca (0) → MCP del medio (9). Sirve para normalizar. */
export function longitudPalma(lm) {
  return distancia(lm[0], lm[9]);
}

/**
 * Inclinación lateral de la mano en grados con el vector 0 → 9.
 * 0° = mano vertical; positivo = inclinada hacia la DERECHA del usuario
 * (se espera recibir landmarks ya en espejo).
 */
export function inclinacion(lm) {
  const dx = lm[9].x - lm[0].x;
  const dy = lm[0].y - lm[9].y;        // en la imagen y crece hacia abajo
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}

/** Un dedo está extendido si su punta está más lejos de la muñeca que su articulación PIP. */
export function dedoExtendido(lm, [, pip, punta], umbral) {
  return distancia(lm[0], lm[punta]) > distancia(lm[0], lm[pip]) * umbral;
}

/** Análisis geométrico de una mano (sin interpretar todavía el gesto). */
export function analizarMano(lmOriginal, cfg, espejo = true) {
  const lm = espejo ? aEspejo(lmOriginal) : lmOriginal;
  const palma = longitudPalma(lm);
  const u = cfg.DEDO_EXTENDIDO;
  const dedos = {
    indice: dedoExtendido(lm, DEDOS.indice, u),
    medio: dedoExtendido(lm, DEDOS.medio, u),
    anular: dedoExtendido(lm, DEDOS.anular, u),
    menique: dedoExtendido(lm, DEDOS.menique, u),
  };
  const extendidos = Object.values(dedos).filter(Boolean).length;
  return {
    palma,
    dedos,
    extendidos,
    puno: extendidos === 0,
    pellizcoRel: palma > 0 ? distancia(lm[4], lm[8]) / palma : Infinity,
    angulo: inclinacion(lm),
    munecaY: lm[0].y,
  };
}

/**
 * Mano IZQUIERDA → desplazamiento.
 *  - Inclinar a la izquierda/derecha (vector 0→9) → GIRAR_IZQUIERDA / GIRAR_DERECHA
 *  - Subir/bajar la mano respecto a la posición calibrada → AVANZAR / RETROCEDER
 *  - Zona muerta + histéresis: entrar cuesta más que mantenerse.
 *  - Puño → "PUNO" (sin movimiento; dos puños = DETENER).
 */
export function clasificarIzquierda(info, calibracion, cfg, anterior = null) {
  if (info.puno) return "PUNO";
  const ang = info.angulo - (calibracion?.angulo ?? 0);
  const subida = ((calibracion?.munecaY ?? info.munecaY) - info.munecaY) / (info.palma || 1);

  const umbralGiro = (anterior === "GIRAR_IZQUIERDA" || anterior === "GIRAR_DERECHA")
    ? cfg.GIRO_SALE_GRADOS : cfg.GIRO_ENTRA_GRADOS;
  const umbralVert = (anterior === "AVANZAR" || anterior === "RETROCEDER")
    ? cfg.VERTICAL_SALE : cfg.VERTICAL_ENTRA;

  const fuerzaGiro = Math.abs(ang) / umbralGiro;
  const fuerzaVert = Math.abs(subida) / umbralVert;
  if (fuerzaGiro < 1 && fuerzaVert < 1) return "NEUTRAL";
  if (fuerzaGiro >= fuerzaVert) return ang > 0 ? "GIRAR_DERECHA" : "GIRAR_IZQUIERDA";
  return subida > 0 ? "AVANZAR" : "RETROCEDER";
}

/**
 * Mano DERECHA → mecanismos (patrón de dedos índice, medio, anular, meñique):
 *  índice → SUBIR_BRAZO · índice+medio → BAJAR_BRAZO · índice+medio+anular → ABRIR_PALA
 *  meñique → CERRAR_PALA · índice+meñique → SONIDO · pellizco pulgar–índice → LED
 *  mano abierta (4 dedos) → NEUTRAL · puño → PUNO · otro patrón → AMBIGUO
 */
export function clasificarDerecha(info, cfg, anterior = null) {
  if (info.puno) return "PUNO";
  const d = info.dedos;
  const umbralPellizco = anterior === "LED" ? cfg.PELLIZCO_SALE : cfg.PELLIZCO_ENTRA;
  if (info.pellizcoRel < umbralPellizco && !d.medio && !d.anular && !d.menique) return "LED";

  const patron = `${+d.indice}${+d.medio}${+d.anular}${+d.menique}`;
  const TABLA = {
    "1000": "SUBIR_BRAZO",
    "1100": "BAJAR_BRAZO",
    "1110": "ABRIR_PALA",
    "0001": "CERRAR_PALA",
    "1001": "SONIDO",
    "1111": "NEUTRAL",
  };
  return TABLA[patron] ?? "AMBIGUO";
}

const SIN_ACCION = new Set(["NEUTRAL", "PUNO", "AMBIGUO"]);

/**
 * Combina ambas manos y devuelve el candidato del fotograma.
 * @param {Array<{landmarks:Array, lado:"Izquierda"|"Derecha"}>} manos
 * @returns {{candidato:string, izquierda:string|null, derecha:string|null, motivo:string, infoIzq:object|null}}
 */
export function evaluarGesto(manos, calibracion, cfg, anterior = {}, espejo = true) {
  if (!manos || manos.length === 0) {
    return { candidato: "SIN_MANOS", izquierda: null, derecha: null, motivo: "No se detectan manos", infoIzq: null };
  }
  const izq = manos.filter((m) => m.lado === "Izquierda");
  const der = manos.filter((m) => m.lado === "Derecha");
  if (izq.length > 1 || der.length > 1) {
    return { candidato: "AMBIGUO", izquierda: null, derecha: null, motivo: "Dos manos con la misma lateralidad", infoIzq: null };
  }

  const infoIzq = izq[0] ? analizarMano(izq[0].landmarks, cfg, espejo) : null;
  const infoDer = der[0] ? analizarMano(der[0].landmarks, cfg, espejo) : null;
  const gIzq = infoIzq ? clasificarIzquierda(infoIzq, calibracion, cfg, anterior.izquierda) : null;
  const gDer = infoDer ? clasificarDerecha(infoDer, cfg, anterior.derecha) : null;

  // Prioridad máxima: ambos puños → DETENER inmediato
  if (gIzq === "PUNO" && gDer === "PUNO") {
    return { candidato: "DETENER", izquierda: gIzq, derecha: gDer, motivo: "Ambos puños", infoIzq };
  }

  const accionIzq = gIzq && !SIN_ACCION.has(gIzq) ? gIzq : null;
  const accionDer = gDer && !SIN_ACCION.has(gDer) ? gDer : null;

  if (accionIzq && accionDer) {
    return { candidato: "CONFLICTO", izquierda: gIzq, derecha: gDer, motivo: "Desplazamiento y mecanismo a la vez", infoIzq };
  }
  if (accionIzq || accionDer) {
    return { candidato: accionIzq ?? accionDer, izquierda: gIzq, derecha: gDer, motivo: "Gesto reconocido", infoIzq };
  }
  if (gIzq === "AMBIGUO" || gDer === "AMBIGUO") {
    return { candidato: "AMBIGUO", izquierda: gIzq, derecha: gDer, motivo: "Patrón de dedos no reconocido", infoIzq };
  }
  return { candidato: "NEUTRAL", izquierda: gIzq, derecha: gDer, motivo: "Manos en reposo", infoIzq };
}

/** Promedia varias lecturas de la mano izquierda para fijar su posición neutral. */
export function calibrarNeutral(muestras) {
  const validas = muestras.filter(Boolean);
  if (validas.length === 0) return null;
  const prom = (k) => validas.reduce((s, m) => s + m[k], 0) / validas.length;
  return { angulo: prom("angulo"), munecaY: prom("munecaY"), muestras: validas.length };
}
