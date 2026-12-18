(function () {
  const cfg = window.COTIZADOR_CONFIG;
  const cal = cfg.calibracion;
  const API = window.Acara;
  const CURRENT_YEAR = new Date().getFullYear();
  // Clave nueva al pasar a ACARA: los ajustes guardados con la guía anterior no aplican a esta base.
  const SETTINGS_KEY = 'cotizador:settings:acara';
  const SETTING_KEYS = ['ajusteMercado', 'ajusteDolares', 'ajusteMotos', 'primaEstado', 'rango'];

  const TYPES = [
    { value: 'auto', label: 'Auto, camioneta o utilitario' },
    { value: 'moto', label: 'Moto' },
  ];

  // Autos: cada año tiene sus versiones, por eso el año va primero.
  // Motos: ACARA lista las versiones por marca y solo publica el 0 km; el año se elige después.
  const FLOWS = {
    auto: ['type', 'brand', 'model', 'year', 'version', 'km'],
    moto: ['type', 'brand', 'version', 'year', 'km'],
  };
  const TITLES = {
    type: '¿Qué tipo de vehículo?', brand: 'Marca', model: 'Modelo',
    year: 'Año', version: 'Versión', km: 'Kilometraje',
  };

  const state = { sel: {}, usdRate: null, lastQuote: null, table: null, renderId: 0 };

  const $ = (id) => document.getElementById(id);
  const els = {
    stepNumber: $('stepNumber'), stepTotal: $('stepTotal'), stepTitle: $('stepTitle'), crumbs: $('crumbs'),
    search: $('stepSearch'), options: $('options'), status: $('stepStatus'),
    kmForm: $('kmForm'), kmInput: $('kmInput'), quoteBtn: $('quoteBtn'),
    resetBtn: $('resetBtn'), result: $('result'), dolarBox: $('dolarBox'),
  };

  const fmtArs = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
  const fmtUsd = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const fmtNum = new Intl.NumberFormat('es-AR');
  const roundTo = (v, step) => Math.round(v / step) * step;
  const yearLabel = (y) => (y === 0 ? '0 km' : String(y));
  const fmtMoney = (v, currency) => (currency === 'USD' ? fmtUsd : fmtArs).format(v);
  const fmtPct = (v) => `${v >= 0 ? '+' : '−'}${fmtNum.format(Math.abs(v))}%`;

  // ---------- Ajustes ----------
  function loadSettings() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { /* sin almacenamiento */ }
    return { ...cfg.pricing, ...saved };
  }

  function initSettings() {
    const s = loadSettings();
    SETTING_KEYS.forEach((k) => {
      const input = $(`set-${k}`);
      if (!input) return;
      input.value = s[k];
      input.addEventListener('change', () => {
        const next = { ...loadSettings(), [k]: Number(input.value) || 0 };
        try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* sin almacenamiento */ }
      });
    });
    const brands = Object.entries(cal.ajustesMarca).map(([b, v]) => `${b} ${fmtPct(v)}`).join(', ');
    $('calNote').textContent = `Calibrado el ${cal.fecha} con avisos de usados en Córdoba. ` +
      `Ajuste propio por marca (se suma al general): ${brands}.`;
  }

  // ---------- Dólar ----------
  async function loadDolar() {
    try {
      const res = await fetch('https://dolarapi.com/v1/dolares/blue');
      const data = await res.json();
      state.usdRate = data.venta;
      els.dolarBox.innerHTML = `Dólar blue: <strong>${fmtArs.format(data.venta)}</strong>`;
    } catch {
      els.dolarBox.textContent = 'Dólar: sin conexión';
    }
  }

  // ---------- Precio guía ----------
  // Año usado más nuevo que publica la tabla (ACARA lista el año en curso como 0 km).
  const newestUsedYear = (table) => Math.max(0, ...table.flatMap((r) => Object.keys(r.prices).map(Number)));

  /**
   * Precio guía de una versión para un año: { value, currency, zero?, prev?, estimated: false|'auto'|'moto', factor? } o null.
   * - Si ACARA publica el año, se usa tal cual.
   * - Auto del año siguiente al último usado publicado (en la práctica, el año en curso): punto medio entre el 0 km
   *   y el año anterior de la misma versión.
   * - Moto usada: ACARA solo publica el 0 km; se aplica la curva de depreciación medida en Córdoba.
   */
  function guideFor(row, year, type, table) {
    if (row.prices[year]) return { value: row.prices[year], currency: row.currency, estimated: false };
    const zero = row.prices[0];
    if (!zero || year === 0 || year > CURRENT_YEAR) return null;

    if (type === 'moto') {
      const factor = cal.curvaMotos[CURRENT_YEAR - year];
      return factor ? { value: zero * factor, currency: row.currency, zero, factor, estimated: 'moto' } : null;
    }
    const newest = newestUsedYear(table);
    if (year !== newest + 1) return null;
    const prev = row.prices[newest] || null;
    const factor = prev ? (1 + prev / zero) / 2 : cal.autoDelAnio;
    return { value: zero * factor, currency: row.currency, zero, prev, factor, estimated: 'auto' };
  }

  function autoYears(table) {
    const years = new Set(table.flatMap((r) => Object.keys(r.prices).map(Number)));
    const next = newestUsedYear(table) + 1;
    if (next <= CURRENT_YEAR && table.some((r) => r.prices[0])) years.add(next);
    return [...years];
  }

  function motoYears(row) {
    const years = new Set(Object.keys(row.prices).map(Number));
    if (row.prices[0]) cal.curvaMotos.forEach((_, age) => years.add(CURRENT_YEAR - age));
    return [...years];
  }

  const sortYears = (years) => years
    .sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : b - a))
    .map((y) => ({ value: y, label: yearLabel(y) }));

  function versionOptions(rows) {
    const count = {};
    rows.forEach((r) => { count[r.name] = (count[r.name] || 0) + 1; });
    return rows.map((r) => ({ value: r.name + '|' + r.group, label: count[r.name] > 1 ? `${r.name} · ${r.group}` : r.name, row: r }));
  }

  // ---------- Pasos ----------
  const flow = () => FLOWS[state.sel.type ? state.sel.type.value : 'auto'];
  const currentStep = () => flow().find((k) => !state.sel[k]);

  async function optionsFor(step) {
    const { sel } = state;
    const type = sel.type ? sel.type.value : 'auto';
    const toOpts = (items) => items.map((i) => ({ value: i.id, label: i.name }));

    switch (step) {
      case 'type':
        return TYPES;
      case 'brand':
        return toOpts(await API.brands(type));
      case 'model':
        return toOpts(await API.models('auto', sel.brand.value));
      case 'year':
        if (type === 'moto') return sortYears(motoYears(sel.version.row));
        state.table = await API.versions('auto', sel.brand.value, sel.model.value);
        return sortYears(autoYears(state.table));
      case 'version':
        if (type === 'moto') {
          state.table = await API.versions('moto', sel.brand.value);
          return versionOptions(state.table);
        }
        return versionOptions(state.table.filter((r) => guideFor(r, sel.year.value, 'auto', state.table)));
      default:
        return [];
    }
  }

  async function render() {
    const renderId = ++state.renderId;
    const steps = flow();
    const step = currentStep();
    const idx = steps.indexOf(step);

    els.stepNumber.textContent = idx + 1;
    els.stepTotal.textContent = steps.length;
    els.stepTitle.textContent = TITLES[step];
    els.resetBtn.hidden = idx === 0;
    renderCrumbs(steps.slice(0, idx));

    const isKm = step === 'km';
    els.kmForm.hidden = !isKm;
    els.search.hidden = isKm || step === 'type';
    els.search.value = '';
    els.options.innerHTML = '';
    setStatus('');

    if (isKm) {
      els.kmInput.value = state.sel.year.value === 0 ? '0' : '';
      els.kmInput.focus();
      return;
    }

    setStatus('Cargando...');
    let opts;
    try {
      opts = await optionsFor(step);
    } catch (err) {
      if (renderId === state.renderId) setStatus(`No se pudo cargar: ${err.message}`, true);
      return;
    }
    if (renderId !== state.renderId) return; // el usuario ya cambió de paso
    setStatus('');

    if (!opts.length) {
      setStatus(step === 'version' && state.sel.year
        ? `No hay versiones de este modelo con precio para ${yearLabel(state.sel.year.value)}. Probá otro año.`
        : 'Sin opciones disponibles.', true);
      return;
    }
    // Un solo resultado posible: se elige solo para ahorrar clics.
    if (opts.length === 1 && step !== 'type') {
      state.sel[step] = opts[0];
      render();
      return;
    }
    renderOptions(step, opts);
    if (!els.search.hidden) els.search.focus();
  }

  function renderCrumbs(done) {
    els.crumbs.innerHTML = '';
    done.forEach((k, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cz-crumb';
      b.textContent = state.sel[k].label;
      b.title = 'Cambiar';
      b.addEventListener('click', () => goBackTo(i));
      els.crumbs.appendChild(b);
    });
  }

  function renderOptions(step, opts) {
    const draw = () => {
      const term = els.search.value.trim().toLowerCase();
      const filtered = term ? opts.filter((o) => o.label.toLowerCase().includes(term)) : opts;
      els.options.className = 'cz-options' + (step === 'version' ? ' cz-options--wide' : '');
      els.options.innerHTML = '';
      if (!filtered.length) {
        els.options.innerHTML = '<p class="cz-empty">Sin resultados.</p>';
        return;
      }
      filtered.forEach((o) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cz-option';
        b.textContent = o.label;
        b.addEventListener('click', () => {
          state.sel[step] = o;
          render();
        });
        els.options.appendChild(b);
      });
    };
    els.search.oninput = draw;
    draw();
  }

  function setStatus(text, isError) {
    els.status.textContent = text;
    els.status.hidden = !text;
    els.status.classList.toggle('cz-status--error', !!isError);
  }

  function goBackTo(i) {
    flow().slice(i).forEach((k) => delete state.sel[k]);
    els.result.hidden = true;
    render();
  }

  // ---------- Cotización ----------
  // Ajuste de mercado Córdoba que corresponde a la versión (ver calibración en config.js).
  function marketAdjustment(type, currency, brand, s) {
    if (type === 'moto') return { pct: s.ajusteMotos, text: fmtPct(s.ajusteMotos) };
    if (currency === 'USD') return { pct: s.ajusteDolares, text: `${fmtPct(s.ajusteDolares)} (versión que ACARA publica en dólares)` };
    const key = Object.keys(cal.ajustesMarca).find((b) => b.toLowerCase() === brand.toLowerCase());
    const extra = key ? cal.ajustesMarca[key] : 0;
    return {
      pct: s.ajusteMercado + extra,
      text: extra ? `${fmtPct(s.ajusteMercado + extra)} (${fmtPct(s.ajusteMercado)} general, ${fmtPct(extra)} ${key})` : fmtPct(s.ajusteMercado),
    };
  }

  function guideNote(g, year) {
    if (g.estimated === 'moto') {
      return `ACARA publica solo el precio 0 km de las motos (${fmtMoney(g.zero, g.currency)}). ` +
        `El valor de una ${year} se estima en ${Math.round(g.factor * 100)}% del 0 km, según la depreciación medida en avisos de Córdoba.`;
    }
    if (g.estimated === 'auto') {
      return `ACARA todavía lista el ${year} como 0 km (${fmtMoney(g.zero, g.currency)}). ` +
        (g.prev
          ? `El ${year} usado se estima a mitad de camino entre el 0 km y el ${year - 1} ajustado al mercado.`
          : `El ${year} usado se estima en ${Math.round(cal.autoDelAnio * 100)}% del 0 km.`);
    }
    return '';
  }

  /**
   * Valor guía ajustado al mercado de Córdoba, en la moneda de ACARA.
   * - El 0 km es precio de lista: no se ajusta.
   * - Auto del año en curso: punto medio entre el 0 km y el año anterior ya ajustado.
   * - Ningún usado supera el precio 0 km de su misma versión.
   */
  function marketValue(row, g, year, type, brand, settings) {
    if (year === 0) return { value: g.value, text: 'no se aplica al 0 km (precio de lista)' };
    const adj = marketAdjustment(type, g.currency, brand, settings);
    let value;
    let text = adj.text;
    if (g.estimated === 'auto') {
      value = g.prev ? (g.zero + g.prev * (1 + adj.pct / 100)) / 2 : g.zero * cal.autoDelAnio;
      text = g.prev ? `${adj.text} sobre el ${year - 1}` : 'no se aplica (estimado desde el 0 km)';
    } else {
      value = g.value * (1 + adj.pct / 100);
    }
    const zero = row.prices[0];
    if (zero && value > zero) {
      value = zero;
      text += '; limitado al precio 0 km de la versión';
    }
    return { value, text };
  }

  async function quote(km) {
    const { sel } = state;
    const type = sel.type.value;
    const year = sel.year.value;
    const usdRate = state.usdRate;
    if (!usdRate) {
      setStatus('No se pudo obtener la cotización del dólar. Revisá la conexión y recargá la página.', true);
      return;
    }

    const row = sel.version.row;
    const g = guideFor(row, year, type, state.table);
    if (!g) throw new Error('La guía de ACARA no tiene precio para esa versión y año.');

    const settings = loadSettings();
    const market = marketValue(row, g, year, type, sel.brand.label, settings);
    const adjustPct = (market.value / g.value - 1) * 100;
    const guideUsd = g.currency === 'USD' ? g.value : g.value / usdRate;
    const guide = { ...g, usd: guideUsd, adjust: { pct: adjustPct, text: market.text }, note: guideNote(g, year) };
    const zero = row.prices[0];
    const capUsd = year !== 0 && zero ? (row.currency === 'USD' ? zero : zero / usdRate) : null;
    const estimate = window.Pricing.estimate(guideUsd, {
      km, year, type, usdRate, currentYear: CURRENT_YEAR, adjustPct, capUsd, settings,
    });

    // En motos, ACARA agrupa por categoría: el "modelo" es la versión y la categoría va como detalle.
    const model = type === 'moto' ? row.name : sel.model.label;
    const version = type === 'moto' ? row.group : row.name;

    state.lastQuote = {
      type,
      typeLabel: type === 'moto' ? 'Moto' : 'Auto / Camioneta / Utilitario',
      brand: sel.brand.label,
      model,
      version,
      year,
      yearLabel: yearLabel(year),
      km,
      usdRate,
      guide,
      settings,
      estimate,
      specs: window.Specs.fromVersionName(row.name, type),
      date: new Date(),
      safety: null,
      photos: [],
    };
    showResult(state.lastQuote);
    loadExtras(state.lastQuote);
  }

  // ---------- Seguridad y fotos (se cargan después del precio, sin demorarlo) ----------
  function loadExtras(q) {
    const safetyEl = $('resSafety');
    const photosEl = $('resPhotos');
    const current = () => state.lastQuote === q;

    safetyEl.innerHTML = q.type === 'moto'
      ? '<p class="cz-muted cz-small">Latin NCAP no evalúa motos.</p>'
      : '<p class="cz-muted cz-small">Buscando ensayos de Latin NCAP...</p>';
    photosEl.innerHTML = '<p class="cz-photos-note">Buscando fotos...</p>';

    const safetyJob = q.type === 'moto'
      ? Promise.resolve()
      : window.Safety.lookup(q.brand, q.model, q.year).then(
        (s) => { q.safety = s; if (current()) renderSafety(s, q); },
        () => { if (current()) safetyEl.innerHTML = '<p class="cz-muted cz-small">No se pudieron cargar los resultados de Latin NCAP.</p>'; },
      );

    const photosJob = window.Photos.find(q.brand, q.model, q.year).then(
      (list) => { q.photos = list; if (current()) renderPhotos(list); },
      () => { if (current()) photosEl.innerHTML = '<p class="cz-photos-note">No se pudieron cargar fotos de referencia.</p>'; },
    );

    q.extras = Promise.all([safetyJob, photosJob]);
  }

  function safetySummary(r) {
    return r.protocol === '2020'
      ? `${r.stars} ${r.stars === 1 ? 'estrella' : 'estrellas'} (protocolo 2020)`
      : `Adulto ${r.adultStars}★ · Niño ${r.childStars}★ (protocolo anterior)`;
  }

  function renderSafety(s, q) {
    const el = $('resSafety');
    if (!s.main && !s.others.length) {
      el.innerHTML = '<p class="cz-muted cz-small">Latin NCAP no publicó ensayos para este modelo.</p>';
      return;
    }

    let html = '';
    if (s.main) {
      const r = s.main;
      const stars = r.protocol === '2020'
        ? `<div class="cz-stars">${window.Safety.starsText(r.stars)}<small>Protocolo 2020</small></div>`
        : `<div class="cz-stars">${window.Safety.starsText(r.adultStars)}<small>Adulto</small>${window.Safety.starsText(r.childStars)}<small>Niño</small></div>`;
      const pcts = r.protocol === '2020'
        ? `<div class="cz-pcts"><span>Adulto ${r.adulto}%</span><span>Niño ${r.nino}%</span><span>Usuarios vulnerables ${r.usuarios}%</span><span>Asistencia seguridad ${r.asistentes}%</span></div>`
        : '';
      html += `<div class="cz-safety-main">${stars}<div>
        <h4>${escapeHtml(r.name)}</h4>
        <p class="cz-muted cz-small" style="margin-top:2px">Ensayo ${escapeHtml(r.date || '')} · <a href="${escapeHtml(r.url)}" target="_blank" rel="noreferrer">Ver informe</a></p>
        ${pcts}
        ${r.note ? `<p class="cz-safety-note">${escapeHtml(r.note)}</p>` : ''}
      </div></div>`;
    } else {
      html += `<p class="cz-muted cz-small">No hay un ensayo de Latin NCAP hasta ${q.yearLabel} para este modelo.</p>`;
    }

    if (s.others.length) {
      html += `<div class="cz-safety-others">Otros ensayos del modelo:<ul>${s.others
        .map((r) => `<li><a href="${escapeHtml(r.url)}" target="_blank" rel="noreferrer">${escapeHtml(r.name)}</a> — ${escapeHtml(r.date || '')}: ${safetySummary(r)}</li>`)
        .join('')}</ul></div>`;
    }
    html += `<p class="cz-safety-note">${s.related ? 'Resultado de un modelo relacionado. ' : ''}` +
      'Verificá que el ensayo corresponda a la versión (cantidad de airbags y carrocería). ' +
      `Datos de Latin NCAP al ${escapeHtml(s.updated)}.</p>`;
    el.innerHTML = html;
  }

  function renderPhotos(list) {
    const el = $('resPhotos');
    if (!list.length) {
      el.innerHTML = '<p class="cz-photos-note">No se encontraron fotos de referencia para este modelo.</p>';
      return;
    }
    el.innerHTML = list.map((p) => `
      <figure class="cz-photo">
        <a href="${escapeHtml(p.pageUrl)}" target="_blank" rel="noreferrer"><img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.title)}" loading="lazy"></a>
        <figcaption>${escapeHtml(p.author)} · ${escapeHtml(p.license)} · Wikimedia Commons</figcaption>
      </figure>`).join('') +
      '<p class="cz-photos-note">Imágenes ilustrativas del modelo: pueden no coincidir exactamente con la versión o el año.</p>';
  }

  function showResult(q) {
    const { usd, ars } = q.estimate;
    $('resTitle').textContent = `${q.brand} ${q.model}`;
    $('resSubtitle').textContent = `${q.version} · ${q.yearLabel} · ${fmtNum.format(q.km)} km`;

    $('resMarketArs').textContent = fmtArs.format(roundTo(ars.market, 100000));
    $('resMarketUsd').textContent = fmtUsd.format(roundTo(usd.market, 100));
    $('resSuggestedArs').textContent = fmtArs.format(roundTo(ars.suggested, 100000));
    $('resSuggestedUsd').textContent = fmtUsd.format(roundTo(usd.suggested, 100));
    $('resRangeArs').textContent = `${fmtArs.format(roundTo(ars.low, 100000))} – ${fmtArs.format(roundTo(ars.high, 100000))}`;
    $('resRangeUsd').textContent = `${fmtUsd.format(roundTo(usd.low, 100))} – ${fmtUsd.format(roundTo(usd.high, 100))}`;

    const noteEl = $('resNote');
    noteEl.textContent = q.guide.note;
    noteEl.hidden = !q.guide.note;

    const guideText = q.guide.estimated
      ? `Valor guía estimado: ${fmtMoney(roundTo(q.guide.value, q.guide.currency === 'USD' ? 100 : 1000), q.guide.currency)}`
      : `Valor guía ACARA: ${fmtMoney(q.guide.value, q.guide.currency)}`;
    $('resMeta').textContent =
      `${guideText}. Ajuste de mercado Córdoba: ${q.guide.adjust.text}. ` +
      `Km de referencia para el año: ${fmtNum.format(q.estimate.referenceKm)}. Dólar blue ${fmtArs.format(q.usdRate)}. ` +
      'Fuente: Guía Oficial de Precios ACARA.';

    const rows = [[q.type === 'moto' ? 'Categoría' : 'Denominación', q.version], ...q.specs];
    $('resSpecs').innerHTML = rows
      .map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`)
      .join('');

    els.result.hidden = false;
    els.result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Limpia la caché de la guía anterior (ArgAutos), que ya no se usa.
  function dropOldCache() {
    try {
      Object.keys(localStorage).filter((k) => k.startsWith('argautos:')).forEach((k) => localStorage.removeItem(k));
    } catch { /* sin almacenamiento */ }
  }

  // ---------- Eventos ----------
  API.setWaitHandler((seconds) => {
    setStatus(seconds
      ? `Buscando precios actualizados... (${seconds} s)`
      : 'Cargando...');
  });

  els.kmInput.addEventListener('input', () => {
    const digits = els.kmInput.value.replace(/\D/g, '');
    els.kmInput.value = digits ? fmtNum.format(Number(digits)) : '';
  });

  els.kmForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const km = Number(els.kmInput.value.replace(/\D/g, '') || 0);
    els.quoteBtn.disabled = true;
    setStatus('Calculando...');
    try {
      await quote(km);
      if (state.usdRate) setStatus('');
    } catch (err) {
      setStatus(err.message, true);
    } finally {
      els.quoteBtn.disabled = false;
    }
  });

  els.resetBtn.addEventListener('click', () => goBackTo(0));
  $('againBtn').addEventListener('click', () => {
    goBackTo(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  $('pdfBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Generando...';
    try {
      await window.QuotePdf.generate(state.lastQuote);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Descargar PDF';
    }
  });

  dropOldCache();
  initSettings();
  loadDolar();
  render();
})();
