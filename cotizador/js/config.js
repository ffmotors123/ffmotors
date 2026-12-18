window.COTIZADOR_CONFIG = {
  // Guía Oficial de Precios de ACARA: la misma API que usa la página de ACARA. No requiere key.
  acaraBase: 'https://api.acara.org.ar/api/v1/prices',

  // Ajustes por defecto del cálculo; se pueden cambiar desde el panel "Ajustes" del cotizador.
  pricing: {
    ajusteMercado: 8.5, // % sobre la guía ACARA para autos que ACARA publica en pesos
    ajusteDolares: -15, // % para autos que ACARA publica en dólares (sobre todo importados)
    ajusteMotos: 0,     // % extra sobre el valor de motos usadas estimado desde el 0 km
    primaEstado: 5,     // % extra del precio sugerido (unidad en perfecto estado)
    rango: 9,           // ± % del rango de mercado
  },

  /*
   * Calibración contra el mercado, medida el 18/12/2026 con avisos de usados publicados en Córdoba (deRuedas):
   * 271 autos y 52 motos emparejados con su versión en ACARA, con el precio normalizado por kilometraje.
   * - Autos en pesos: los avisos quedan, en mediana, 8,5% por encima de ACARA. Algunas marcas se apartan (abajo).
   * - Autos en dólares: ACARA queda alrededor de 15% por encima de los avisos.
   * - Motos: ACARA solo publica el 0 km; la usada se estima con la curva de depreciación medida.
   * ACARA actualiza la guía todos los meses y el mercado se mueve: conviene repetir la medición cada 3 o 4 meses.
   */
  calibracion: {
    fecha: '18/12/2026',
    // Puntos porcentuales que se suman al ajuste de mercado de autos en pesos, según la marca.
    ajustesMarca: { Toyota: 9, Ford: 4, Renault: 3, Nissan: 2, Fiat: -2, Peugeot: -7, Jeep: -8 },
    // Valor de una moto usada como fracción del precio 0 km actual, por antigüedad en años (posición 0 = moto del año).
    curvaMotos: [0.88, 0.86, 0.85, 0.82, 0.77, 0.73, 0.70, 0.67, 0.64, 0.61, 0.58, 0.55, 0.52, 0.49, 0.47, 0.45],
    // Auto del año en curso que ACARA todavía lista como 0 km y sin precio del año anterior: fracción del 0 km.
    autoDelAnio: 0.88,
  },
};
