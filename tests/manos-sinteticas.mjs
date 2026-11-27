// Genera 21 landmarks sintéticos de una mano (coordenadas en la vista del
// usuario, es decir YA en espejo) para probar el motor sin cámara.
//
// opciones: dedos [indice, medio, anular, menique] (1 = extendido),
//           angulo (° hacia la derecha del usuario), x, y (muñeca),
//           palma (longitud 0→9), pellizco (pulgar toca el índice)
export function crearMano({ dedos = [1, 1, 1, 1], angulo = 0, x = 0.5, y = 0.7, palma = 0.12, pellizco = false } = {}) {
  const rad = (angulo * Math.PI) / 180;
  const dir = { x: Math.sin(rad), y: -Math.cos(rad) };      // hacia los dedos
  const lat = { x: Math.cos(rad), y: Math.sin(rad) };        // hacia el pulgar (derecha)
  const p = (a, b) => ({ x: x + dir.x * a * palma + lat.x * b * palma, y: y + dir.y * a * palma + lat.y * b * palma, z: 0 });

  const pts = new Array(21);
  pts[0] = p(0, 0);
  // Pulgar
  pts[1] = p(0.25, 0.35); pts[2] = p(0.45, 0.6); pts[3] = p(0.65, 0.75); pts[4] = p(0.85, 0.85);
  // Dedos: MCP en la base, PIP, DIP y punta
  const bases = { indice: [5, 0.35], medio: [9, 0], anular: [13, -0.3], menique: [17, -0.55] };
  ["indice", "medio", "anular", "menique"].forEach((nombre, k) => {
    const [i, off] = bases[nombre];
    const largo = nombre === "menique" ? 0.8 : 1;
    pts[i] = p(nombre === "medio" ? 1 : 0.95, off);
    if (dedos[k]) {
      pts[i + 1] = p(1.4 * largo, off); pts[i + 2] = p(1.7 * largo, off); pts[i + 3] = p(1.95 * largo, off);
    } else {
      // Dedo doblado: la punta regresa hacia la palma
      pts[i + 1] = p(1.3, off); pts[i + 2] = p(1.05, off * 0.9); pts[i + 3] = p(0.8, off * 0.8);
    }
  });
  if (pellizco) pts[4] = { ...pts[8], x: pts[8].x + 0.005 };
  return pts;
}

/** Convierte una mano en vista del usuario a coordenadas de cámara (sin espejo). */
export function aCamara(lm) {
  return lm.map((q) => ({ ...q, x: 1 - q.x }));
}
