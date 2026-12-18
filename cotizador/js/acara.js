/*
 * Cliente de la Guía Oficial de Precios de ACARA (https://www.acara.org.ar/guia-oficial-de-precios/).
 * Usa la misma API que la página de ACARA (no está documentada: si ACARA la cambia, hay que ajustar este archivo).
 * - Autos: precio 0 km y de cada año-modelo usado (hasta 15 años), en pesos o en dólares según la marca.
 * - Motos: ACARA solo publica el precio 0 km.
 * - Cachea en el navegador (ACARA actualiza la guía una vez por mes) y serializa las consultas.
 *   Si se supera el límite (60 consultas por minuto), espera y reintenta.
 */
(function () {
  const cfg = window.COTIZADOR_CONFIG;
  const TYPE = { auto: 1, moto: 2 };
  const HOUR = 60 * 60 * 1000;
  const TTL = { catalog: 7 * 24 * HOUR, prices: 24 * HOUR };
  const CACHE_PREFIX = 'acara:v1:';
  // Nombres de marca tal como los publica ACARA que no quedan bien con mayúscula inicial.
  const BRAND_NAMES = {
    'B Y D': 'BYD', 'K Y C': 'KYC', DFSK: 'DFSK', 'DONGFENG - DFM': 'Dongfeng', 'LYNK&CO': 'Lynk & Co',
    QJMOTOR: 'QJMotor', 'MERCEDES BENZ': 'Mercedes-Benz', 'SERO ELECTRIC': 'Sero Electric', 'ELPRA ELECTRIC': 'Elpra Electric',
  };

  let queue = Promise.resolve();
  let onWait = () => {};

  function cacheGet(key) {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      const { t, ttl, data } = JSON.parse(raw);
      return Date.now() - t < ttl ? data : null;
    } catch {
      return null;
    }
  }

  function cacheSet(key, data, ttl) {
    try {
      localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), ttl, data }));
    } catch {
      // Sin almacenamiento disponible (o lleno): se sigue sin caché.
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitWithCountdown(seconds) {
    for (let s = seconds; s > 0; s--) {
      onWait(s);
      await sleep(1000);
    }
    onWait(0);
  }

  async function fetchText(path, params) {
    const url = new URL(cfg.acaraBase + path);
    Object.entries(params).forEach(([k, v]) => v !== undefined && v !== null && url.searchParams.set(k, v));

    for (let attempt = 0; attempt < 5; attempt++) {
      let res;
      try {
        res = await fetch(url);
      } catch {
        throw new Error('No se pudo conectar con la guía de precios de ACARA. Revisá la conexión y probá de nuevo.');
      }
      // El navegador no deja leer Retry-After desde otro dominio: el límite se libera al cambiar el minuto.
      if (res.status === 429) {
        await waitWithCountdown(20);
        continue;
      }
      if (!res.ok) throw new Error(`La guía de precios de ACARA respondió con error ${res.status}. Probá en unos minutos.`);
      return res.text();
    }
    throw new Error('La guía de ACARA está limitando las consultas. Probá en unos minutos.');
  }

  // Todas las consultas pasan por una cola para no disparar varias a la vez contra el límite.
  function get(path, params, ttl, parse) {
    const key = path + '?' + new URLSearchParams(params).toString();
    const cached = cacheGet(key);
    if (cached) return Promise.resolve(cached);
    const job = queue.then(async () => {
      const again = cacheGet(key);
      if (again) return again;
      const data = parse(await fetchText(path, params));
      cacheSet(key, data, ttl);
      return data;
    });
    queue = job.catch(() => {});
    return job;
  }

  const parseList = (text) => {
    const json = JSON.parse(text);
    return (json.data || []).map((d) => ({ id: d.id, name: String(d.name).trim() }));
  };

  /**
   * La tabla de precios llega como HTML: Modelo | Versión | Moneda | 0km | 2025 | 2024 | ...
   * Devuelve [{ group, name, currency: 'ARS'|'USD', prices: { 0: n, 2025: n, ... } }] (año 0 = 0 km).
   */
  function parseTable(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rows = [...doc.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
    const [head, ...body] = rows;
    if (!head) return [];
    const years = head.slice(3).map((h) => (/^0\s*km$/i.test(h) ? 0 : Number(h)));
    return body
      .map((r) => {
        const prices = {};
        years.forEach((y, i) => {
          const n = Number(String(r[i + 3] || '').replace(/\D/g, ''));
          if (n && Number.isFinite(y)) prices[y] = n;
        });
        return { group: r[0], name: r[1], currency: /u\$s|usd|d[oó]lar/i.test(r[2]) ? 'USD' : 'ARS', prices };
      })
      .filter((v) => v.name && Object.keys(v.prices).length);
  }

  const byName = (a, b) => a.name.localeCompare(b.name, 'es', { numeric: true });

  function brandLabel(name) {
    if (BRAND_NAMES[name]) return BRAND_NAMES[name];
    return name.split(' ').map((w) => (w.length <= 3 ? w : w[0] + w.slice(1).toLowerCase())).join(' ');
  }

  async function brands(type) {
    const list = await get('/brand-list', { vehiculeType: TYPE[type] }, TTL.catalog, parseList);
    return list.map((b) => ({ id: b.id, name: brandLabel(b.name) })).sort(byName);
  }

  async function models(type, brandId) {
    const list = await get('/model-list', { vehiculeType: TYPE[type], vehiculeBrandId: brandId }, TTL.catalog, parseList);
    return [...list].sort(byName);
  }

  /** Versiones con sus precios. Sin modelId devuelve todas las versiones de la marca. */
  async function versions(type, brandId, modelId) {
    const params = { vehiculeType: TYPE[type], vehiculeBrandId: brandId, vehiculeModelId: modelId };
    const rows = await get('/get-vehicules', params, TTL.prices, parseTable);
    return [...rows].sort(byName);
  }

  window.Acara = {
    brands, models, versions,
    setWaitHandler(fn) { onWait = fn; },
  };
})();
