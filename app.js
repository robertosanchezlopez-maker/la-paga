'use strict';
{
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const eur = n => Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const utc = f => new Date(f + 'T00:00:00Z');
const fmt = (f, o) => utc(f).toLocaleDateString('es-ES', { timeZone: 'UTC', ...o });
const dia = f => fmt(f, { weekday: 'short', day: 'numeric', month: 'short' });
const may = t => t[0].toUpperCase() + t.slice(1);
const mas = (f, n) => new Date(utc(f).getTime() + n * 864e5).toISOString().slice(0, 10);
const cobro = () => ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][S.cobro ?? 5];
const juntos = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' y ' + l.at(-1) : l[0] || '';
// Dos familias en la misma dirección no comparten sesión.
const K = 'paga_token' + (window.CONFIG?.CLAVE || ''), IDA = 'paga_ida' + (window.CONFIG?.CLAVE || '');
const largo = f => fmt(f, { weekday: 'long', day: 'numeric', month: 'long' });
const espera = h => S.hoy < h.desde; // su paga todavía no ha empezado
const LETRAS = [['1', 'L'], ['2', 'M'], ['3', 'X'], ['4', 'J'], ['5', 'V'], ['6', 'S'], ['0', 'D']];
const DECIDIDO = { validada: 'validada', rechazada: 'no valía', perdonada: 'perdonada' };
const TIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 13 4.500 4.500L19 7"/></svg>';
const guardado = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
};
let S = null, tab = '', sel = '', periodo = '', abiertas = false, ocupado = false;

/* ---------- Conexión ---------- */

async function llamar(cuerpo) {
  if (window.DEMO) return window.DEMO.llamar(cuerpo);
  // Sin cabeceras propias: Apps Script no admite la comprobación previa de CORS.
  const r = await fetch(window.CONFIG.API_URL, { method: 'POST', keepalive: true, body: JSON.stringify({ token: guardado.get(K), ...cuerpo }) });
  return r.json();
}

/* Marcar, aprobar y deshacer se pintan al momento y se envían por detrás, en orden.
   `base` es lo último que ha confirmado el servidor; lo que se ve es `base` con la cola aplicada encima. */
let base = null, cola = [], envio = null, vez = 0;
const KE = K + '_estado', KC = K + '_cola';
const copia = o => JSON.parse(JSON.stringify(o));
const hoyAqui = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
const dos = n => Math.round((n + (n < 0 ? -1e-9 : 1e-9)) * 100) / 100;
const total = l => dos(l.reduce((s, x) => s + x.importe, 0));
const pendientes = () => cola.filter(c => c.accion !== 'estado');

const periodosDe = h => [[h.actual, mas(S.hoy, -1)], ...h.porPagar.map(r => [r, S.hoy])];
function cuentas(r) {
  r.descuento = Math.min(r.bruto, r.maximo);
  r.totalExtras = total(r.extras.filter(x => x.estado === 'aprobada'));
  r.pendientes = r.extras.filter(x => x.estado === 'pendiente').length;
  r.total = Math.max(0, dos(r.base - r.descuento + r.totalExtras + r.totalAjustes));
}
const mia = d => S.tareas.find(t => t.tarea === d.tarea && t.fecha === d.fecha);

const AL_MOMENTO = {
  estado() {},
  marcar(d) { const t = mia(d); if (t && !['validada', 'perdonada'].includes(t.estado)) t.estado = 'hecha'; },
  desmarcar(d) { const t = mia(d); if (t && t.estado === 'hecha') t.estado = ''; },
  extra(d) {
    const x = S.extras.find(e => e.id === d.tarea);
    if (!x || x.cogido) return;
    x.cogido = { mio: true, estado: 'pendiente', id: '' };
    S.hija.actual.extras.push({ id: '', tarea: x.id, titulo: x.titulo, fecha: S.hoy, importe: x.importe, estado: 'pendiente', nota: '' });
  },
  quitarExtra(d) {
    const x = S.extras.find(e => e.id === d.tarea), l = S.hija.actual.extras;
    if (!x?.cogido?.mio) return;
    const i = l.findIndex(e => e.estado === 'pendiente' && (x.cogido.id ? e.id === x.cogido.id : e.tarea === x.id));
    if (i >= 0) l.splice(i, 1);
    x.cogido = null;
  },
  resolver(d) {
    const h = S.hijas.find(x => x.id === d.persona), es = t => t.tarea === d.tarea && t.fecha === d.fecha;
    if (!h) return;
    const t = h.tareas.find(es), nuevo = x => d.estado || (x.marcada ? 'hecha' : '');
    if (t) t.estado = nuevo(t);
    periodosDe(h).forEach(([r, limite]) => {
      if (d.fecha < r.ini || d.fecha > r.fin) return;
      let l = r.tareas.find(es);
      if (!l && t) r.tareas.push(l = { ...t });
      if (!l) return;
      l.estado = nuevo(l); l.rechazada = l.estado === 'rechazada';
      r.perdonadas = r.tareas.filter(x => x.estado === 'perdonada');
      r.faltas = r.tareas.filter(x => x.rechazada || (!x.estado && x.fecha < limite));
      r.abiertas = r.tareas.filter(x => !x.estado && x.fecha === S.hoy).map(x => x.titulo);
      r.bruto = total(r.faltas);
      cuentas(r);
    });
  },
  revisar(d) {
    S.revisar = S.revisar.filter(x => x.id !== d.id);
    S.hijas.forEach(h => {
      let x;
      periodosDe(h).forEach(([r]) => {
        const y = r.extras.find(e => e.id === d.id);
        if (!y) return;
        x = y; y.estado = d.estado; y.nota = d.estado === 'rechazada' ? d.nota || '' : '';
        cuentas(r);
      });
      if (x && d.estado === 'pendiente') S.revisar.push({ id: x.id, titulo: x.titulo, importe: x.importe, fecha: x.fecha, persona: h.id, quien: h.nombre });
    });
  },
};

function guardarCola() {
  if (window.DEMO) return;
  const l = pendientes();
  guardado.set(KC, l.length ? JSON.stringify({ dia: hoyAqui(), l }) : null);
}
function confirmar(estado) { base = estado; if (!window.DEMO) guardado.set(KE, JSON.stringify(estado)); }
function recomponer() {
  if (!base) return;
  S = copia(base);
  cola.forEach(c => AL_MOMENTO[c.accion](c.datos || {}));
  pintar();
}
function olvidar() {
  vez++; cola = []; envio = null; base = S = null; ocupado = false; pintado = '';
  document.body.classList.remove('ocupado');
  [K, KE, KC].forEach(k => guardado.set(k, null));
}

function rapida(accion, datos) {
  cola.push({ accion, datos });
  guardarCola();
  recomponer();
  vaciar();
  return true;
}
function refrescar() {
  if (!cola.some(c => c.accion === 'estado')) cola.push({ accion: 'estado' });
  return vaciar();
}
/** Envía la cola. Devuelve false si se queda algo sin enviar por falta de conexión. */
function vaciar() { return envio ||= enviar(vez).finally(() => { envio = null; }); }

let otra;
async function enviar(mi) {
  clearTimeout(otra);
  while (cola.length) {
    const c = cola[0];
    if (c.accion === 'quitarExtra' && !c.datos.id) c.datos.id = base.extras.find(x => x.id === c.datos.tarea)?.cogido?.id || '';
    let r;
    try { r = await llamar({ accion: c.accion, datos: c.datos }); } catch { r = null; }
    if (mi !== vez) return false;
    if (!r) {
      c.repetida = true;
      if (base) { pintar(); avisar(pendientes().length ? 'Sin conexión. Lo guardo en cuanto vuelva.' : 'Sin conexión. Puede que esto no esté al día.'); }
      else pantallaEntrada('No hay conexión. Prueba otra vez.', 'Reintentar');
      otra = setTimeout(vaciar, 8000);
      return false;
    }
    if (!r.ok && r.codigo === 'sesion') { olvidar(); pantallaEntrada(r.error); return false; }
    cola.shift();
    guardarCola();
    if (r.estado) confirmar(r.estado);
    if (!r.ok) {
      // Si se cortó justo al guardar un extra, el segundo intento dice que ya está hecho: no es un error.
      const repe = c.repetida && c.accion === 'extra';
      if (!repe) avisar(r.error);
      if (c.accion !== 'estado' && !cola.some(x => x.accion === 'estado')) cola.push({ accion: 'estado' });
      if (!base) { pantallaEntrada(r.error, 'Reintentar'); return false; }
    }
    recomponer();
  }
  return true;
}

/** Lo que mueve dinero o cambia la configuración sí espera a que el servidor lo confirme. */
async function hacer(accion, datos) {
  if (ocupado) return false;
  ocupado = true;
  document.body.classList.add('ocupado');
  const mi = vez;
  let r = null;
  if (await vaciar()) { try { r = await llamar({ accion, datos }); } catch { /* sin conexión */ } }
  if (mi !== vez) return false;
  r ||= { ok: false, error: 'No hay conexión. Prueba otra vez.' };
  ocupado = false;
  document.body.classList.remove('ocupado');
  if (!r.ok && r.codigo === 'sesion') { olvidar(); pantallaEntrada(r.error); return false; }
  if (r.estado) confirmar(r.estado);
  recomponer();
  if (!r.ok) avisar(r.error);
  return r.ok;
}

let reloj;
function avisar(t) {
  // Un <dialog> abierto tapa todo lo demás, así que el aviso va dentro si lo hay.
  const e = $('#dlg[open] .mal') || $('#aviso');
  e.textContent = t;
  clearTimeout(reloj);
  reloj = setTimeout(() => { e.textContent = ''; }, 5000);
}

/* ---------- Entrar con Google ---------- */

const aqui = () => location.origin + location.pathname.replace(/index\.html$/, '');

function irAGoogle() {
  const estado = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  guardado.set(IDA, estado);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: window.CONFIG.CLIENT_ID, redirect_uri: aqui(), response_type: 'code', scope: 'openid email',
    state: estado, prompt: 'select_account',
  }));
}

function pantallaEntrada(error, boton) {
  pintado = '';
  $('#dlg').close();
  $('#app').innerHTML = `<div class="entrada"><img src="${window.CONFIG?.CLAVE ? '../' : ''}icono-192.png" alt=""><h1>La paga</h1>
    <p>${esc(error || 'Entra con tu cuenta de Google de casa.')}</p><button id="entrar">${boton || 'Entrar con Google'}</button></div>`;
  $('#entrar').onclick = boton ? () => { $('#entrar').textContent = 'Abriendo…'; refrescar(); } : irAGoogle;
}

async function arrancar() {
  if (window.DEMO) return refrescar();
  if (!window.CONFIG?.API_URL || !window.CONFIG?.CLIENT_ID) {
    $('#app').innerHTML = '<p class="espera">Falta rellenar config.js. Mira la guía.</p>';
    return;
  }
  const q = new URLSearchParams(location.search);
  if (q.has('code') || q.has('error')) {
    const vale = q.get('state') && q.get('state') === guardado.get(IDA);
    guardado.set(IDA, null);
    history.replaceState(null, '', aqui());
    if (!q.has('code') || !vale) return pantallaEntrada('No se ha completado la entrada. Prueba otra vez.');
    try {
      const r = await llamar({ accion: 'entrar', code: q.get('code') });
      if (!r.ok) return pantallaEntrada(r.error);
      olvidar();
      guardado.set(K, r.token);
      confirmar(r.estado);
      return recomponer();
    } catch { return pantallaEntrada('No hay conexión. Prueba otra vez.'); }
  }
  if (!guardado.get(K)) return pantallaEntrada();
  // Lo último que se vio hoy se enseña ya, mientras llega lo nuevo.
  const leido = k => { try { return JSON.parse(guardado.get(k)); } catch { return null; } };
  const e = leido(KE), c = leido(KC);
  if (e?.hoy === hoyAqui()) base = e;
  if (c) {
    // Un extra que se quedó sin enviar otro día contaría en el día equivocado.
    cola = c.l.filter(x => c.dia === hoyAqui() || !/xtra$/.test(x.accion));
    if (cola.length < c.l.length) avisar('Un extra de otro día no llegó a guardarse. Díselo a tus padres.');
    guardarCola();
    // Sin una base de hoy, primero se pide y luego se aplica lo pendiente.
    if (!base) cola.unshift({ accion: 'estado' });
  }
  recomponer();
  refrescar();
}

/* ---------- Piezas ---------- */

function nombrePeriodo(p, r) {
  if (p.periodo === 'mensual') return may(fmt(r.ini, { month: 'long', year: 'numeric' }));
  return 'Semana del ' + fmt(r.ini, { day: 'numeric', month: 'short' }) + ' al ' + fmt(r.fin, { day: 'numeric', month: 'short' });
}

function marcador(p, titulo) {
  const r = p.actual, suma = r.totalExtras + Math.max(0, r.totalAjustes);
  const resta = Math.min(r.base, r.descuento + Math.max(0, -r.totalAjustes));
  const todo = r.base + suma || 1, w = n => (100 * n / todo) + '%';
  return `<p style="margin:14px 0 0">${esc(titulo)}</p><div class="gran">${eur(r.total)}</div>
  <div class="barra" role="img" aria-label="Paga ${eur(r.base)}, descuentos ${eur(r.descuento)}, extras ${eur(r.totalExtras)}">
    <i class="b" style="width:${w(r.base - resta)}"></i><i class="m" style="width:${w(resta)}"></i><i class="p" style="width:${w(suma)}"></i></div>
  <div class="claves"><span>Paga <b>${eur(r.base)}</b></span><span>Descuentos <b>${r.descuento ? '−' : ''}${eur(r.descuento)}</b></span><span>Extras <b>${r.totalExtras ? '+' : ''}${eur(r.totalExtras)}</b></span>
  ${r.totalAjustes ? `<span>Ajustes <b>${r.totalAjustes > 0 ? '+' : '−'}${eur(Math.abs(r.totalAjustes))}</b></span>` : ''}</div>`;
}

const ESTADO = { pendiente: 'Pendiente de aprobar', aprobada: 'Aprobado', rechazada: 'No aprobado' };

function detalle(r, padre, id) {
  const falta = f => `<li><div>${esc(f.titulo)}<small>${dia(f.fecha)}${f.rechazada ? ', no valía' : ', sin hacer'}</small></div><span class="eur r">−${eur(f.importe)}</span>
    ${padre ? cambiar(id, f) : ''}</li>`;
  return `<h2>Descuentos</h2>${r.faltas.length ? `<ul>${r.faltas.map(falta).join('')}</ul>` : '<p class="nota">Ninguno por ahora.</p>'}
    ${r.bruto > r.maximo ? `<p class="nota">Suman ${eur(r.bruto)}, pero como máximo se descuentan ${eur(r.maximo)}.</p>` : ''}
    ${r.perdonadas.length ? `<h2>Perdonadas</h2><ul>${r.perdonadas.map(f => `<li><div>${esc(f.titulo)}<small>${dia(f.fecha)}, no descuenta</small></div>${padre ? cambiar(id, f) : ''}</li>`).join('')}</ul>` : ''}
    <h2>Extras</h2>${r.extras.length ? `<ul>${r.extras.map(x => `<li><div>${esc(x.titulo)}<small>${dia(x.fecha)}, ${ESTADO[x.estado].toLowerCase()}${x.nota ? ': ' + esc(x.nota) : ''}</small></div><span class="eur ${x.estado === 'aprobada' ? 's' : ''}">${x.estado === 'aprobada' ? '+' : ''}${eur(x.importe)}</span>${!padre ? '' : x.estado === 'pendiente' ? `<button data-tab="revisar">Revisar</button>` : `<button data-a="revisar" data-id="${esc(x.id)}" data-estado="pendiente">Deshacer</button>`}</li>`).join('')}</ul>` : '<p class="nota">Ninguno todavía.</p>'}
    ${r.ajustes.length ? `<h2>Ajustes</h2><ul>${r.ajustes.map(x => `<li><div>${esc(x.titulo)}<small>${dia(x.fecha)}</small></div><span class="eur ${x.importe > 0 ? 's' : 'r'}">${x.importe > 0 ? '+' : '−'}${eur(Math.abs(x.importe))}</span>${padre ? `<button data-a="quitarAjuste" data-id="${esc(x.id)}">Quitar</button>` : ''}</li>`).join('')}</ul>` : ''}
    ${padre && r.tareas.length ? `<details ${abiertas ? 'open' : ''}><summary>Todas las tareas básicas (${r.tareas.length})</summary><ul>${r.tareas.slice().reverse().map(f => `<li><div>${esc(f.titulo)}<small>${dia(f.fecha)}, ${DECIDIDO[f.estado] || (f.estado ? 'marcada, sin revisar' : 'sin marcar')}</small></div>${cambiar(id, f)}</li>`).join('')}</ul></details>` : ''}`;
}

function historial(p, padre) {
  return p.pagos.length ? `<h2>Ya pagado</h2><ul>${p.pagos.map((x, i) => `<li><div>${esc(nombrePeriodo({ periodo: utc(x.fin) - utc(x.inicio) > 8 * 864e5 ? 'mensual' : 'semanal' }, { ini: x.inicio, fin: x.fin }))}<small>Descuentos −${eur(x.descuentos)}, extras +${eur(x.extras)}</small></div><span class="eur">${eur(x.total)}</span>${padre && !i ? '<button data-d="deshacerPago">Deshacer</button>' : ''}</li>`).join('')}</ul>` : '';
}

/* ---------- Pantallas de las hijas: cada una ve solo lo suyo ---------- */

function tareaHija(t) {
  const vale = t.estado === 'validada', hecha = t.estado === 'hecha' || vale, no = t.estado === 'rechazada';
  if (t.estado === 'perdonada') return `<li><div>${esc(t.titulo)}<small>Perdonada, no descuenta</small></div></li>`;
  return `<li><button class="tic ${no ? 'no' : ''}" aria-pressed="${hecha}" aria-label="${esc(t.titulo)}" ${vale ? 'disabled' : ''} data-a="${hecha ? 'desmarcar' : 'marcar'}" data-tarea="${esc(t.tarea)}" data-fecha="${t.fecha}">${TIC}</button>
    <div>${esc(t.titulo)}<small class="${no ? 'rojo' : ''}">${no ? 'No valía. Repítela y márcala otra vez' : vale ? 'Hecha y validada' : hecha ? 'Hecha' : 'Si no la haces, −' + eur(t.importe)}</small></div></li>`;
}

function verHija() {
  const h = S.hija, g = (t, l, n = '') => l.length ? `<h2>${t}</h2>${n}<ul>${l.map(tareaHija).join('')}</ul>` : '';
  const T = S.tareas, dias = T.filter(t => !t.semanal);
  const cuerpo = {
    hoy: () => (espera(h) ? `<div class="cobro"><strong>Empiezas el ${largo(h.desde)}</strong><br>Ese día te saldrán aquí las tareas diarias. Hasta entonces no descuenta nada.</div>` : '') + (g('Hoy', dias.filter(t => t.fecha === S.hoy)) + g('Esta semana', T.filter(t => t.semanal && t.fecha >= S.hoy), '<p class="nota">Tienes hasta el ' + cobro() + '.</p>')
      + g('Se te pasó ayer', T.filter(t => t.fecha < S.hoy && !['hecha', 'validada', 'perdonada'].includes(t.estado)), '<p class="nota">Si la hiciste, márcala hoy. Mañana ya descuenta.</p>')
      || (espera(h) ? '' : '<p class="vacio">Hoy no te toca nada.</p>')),
    extras: () => '<h2>Extras de la casa</h2><p class="nota">Son voluntarios. Suman cuando los aprueban tus padres.</p><ul>' + (S.extras.map(x => {
      const c = x.cogido, si = c && c.mio && c.estado === 'pendiente';
      return `<li><div>${esc(x.titulo)}<small>${c ? (c.mio ? (si ? 'Pendiente de aprobar' : 'Aprobado') : 'Ya está hecho') : x.cuando === 'semana' ? 'Una vez por semana' : 'Una vez al día'}</small></div><span class="eur s">+${eur(x.importe)}</span>
        ${espera(h) ? '' : !c ? `<button class="pri" data-a="extra" data-tarea="${esc(x.id)}">Hecho</button>` : si ? `<button data-a="quitarExtra" data-tarea="${esc(x.id)}" data-id="${esc(c.id)}">Quitar</button>` : ''}</li>`;
    }).join('') || '<li>No hay extras ahora mismo.</li>') + '</ul>',
    paga: () => h.porPagar.map(r => `<div class="cobro">${r.fin >= S.hoy ? 'Hoy cobras' : 'Te deben'}: ${esc(nombrePeriodo(h, r).toLowerCase())}<br><strong>${eur(r.total)}</strong></div>`).join('') + detalle(h.actual) + historial(h),
  };
  if (!cuerpo[tab]) tab = 'hoy';
  return `<header class="cab"><div class="fila"><h1>Hola, ${esc(S.yo.nombre)}</h1>${salir()}</div>${marcador(h, espera(h) ? 'Tu paga empieza el ' + largo(h.desde) : nombrePeriodo(h, h.actual) + ', vas por')}</header>
    <main>${cuerpo[tab]()}</main>${menu([['hoy', 'Tareas'], ['extras', 'Extras'], ['paga', 'Mi paga']])}`;
}

/* ---------- Pantallas de los padres ---------- */

function verPadre() {
  const una = S.hijas.find(h => h.id === sel) || S.hijas[0];
  if (!una) return `<header class="cab"><h1>La paga</h1></header><main><p class="vacio">Añade a tus hijos en la pestaña Personas de la hoja.</p></main>`;
  sel = una.id;
  const periodos = [una.actual, ...una.porPagar.filter(r => r.ini !== una.actual.ini)];
  const visto = periodos.find(r => r.ini === periodo) || una.actual;
  const n = S.revisar.length;
  const cuerpo = {
    revisar: () => `<h2>Extras por aprobar</h2>${n ? `<ul>${S.revisar.map(x => `<li style="flex-wrap:wrap"><div style="flex-basis:55%">${esc(x.titulo)}<small>${esc(x.quien)}, ${dia(x.fecha)}</small></div><span class="eur s">+${eur(x.importe)}</span>
      <span style="display:flex;gap:8px;width:100%"><button class="pri" style="flex:1" data-a="revisar" data-id="${esc(x.id)}" data-estado="aprobada">Aprobar</button><button style="flex:1" data-d="rechazar" data-id="${esc(x.id)}">No vale</button></span></li>`).join('')}</ul>` : '<p class="nota">Todo revisado.</p>'}`
      + S.hijas.map(h => `<h2>${esc(h.nombre)}</h2><ul>${h.tareas.map(t => `<li class="rev"><div>${esc(t.titulo)}<small class="${t.estado === 'rechazada' ? 'rojo' : ''}">${t.fecha < S.hoy ? 'Ayer' : t.semanal ? 'Esta semana' : 'Hoy'}, ${DECIDIDO[t.estado] || (t.estado ? 'marcada, sin revisar' : 'sin marcar')}</small></div>
        ${DECIDIDO[t.estado] ? boton(h, t, '', 'Deshacer') : `<span>${boton(h, t, 'validada', 'Vale')}${boton(h, t, 'rechazada', 'No vale')}${boton(h, t, 'perdonada', 'Perdonar')}</span>`}</li>`).join('') || `<li>${espera(h) ? 'Empieza el ' + largo(h.desde) + '.' : 'Sin tareas estos días.'}</li>`}</ul>`).join(''),
    paga: () => una.porPagar.map((r, i) => `<div class="cobro">${r.fin >= S.hoy ? 'Hoy toca pagar' : 'Sin pagar'}<div class="fila"><div>${esc(nombrePeriodo(una, r))}<br><strong>${eur(r.total)}</strong></div>${i ? '' : `<button class="pri" data-d="pagar">Pagar</button>`}</div></div>`).join('')
      + (periodos.length > 1 ? `<label for="cual">Ver</label><select id="cual">${periodos.map(r => `<option value="${r.ini}" ${r === visto ? 'selected' : ''}>${esc(nombrePeriodo(una, r))}</option>`).join('')}</select>` : '')
      + detalle(visto, true, una.id)
      + `<div class="acc"><button data-d="extraPor">Apuntar extra</button><button data-d="ajuste">Añadir ajuste</button><button data-d="dias">Perdonar días</button><button data-d="config">Cambiar la paga</button></div>` + historial(una, true),
    tareas: () => ['basica', 'extra'].map(tipo => `<h2>${tipo === 'basica' ? 'Básicas' : 'Extras de la casa'}</h2><p class="nota">${tipo === 'basica' ? 'Si no las hacen, descuentan.' : 'Voluntarias. Si las hacen, suman.'}</p><ul>${S.tareas.filter(t => t.tipo === tipo).map(t => {
      const p = S.hijas.find(h => h.id === t.para);
      const suyas = S.hijas.filter(h => h.id in t.importes), iguales = new Set(Object.values(t.importes)).size < 2;
      const num = n => (tipo === 'basica' ? '−' : '+') + (t.unidad === '%' ? n.toLocaleString('es-ES') + ' %' : eur(n));
      return `<li><div>${esc(t.titulo)}<small>${cuando(t)}${p ? ', solo ' + esc(p.nombre) : ''}</small></div><span class="eur imp ${tipo === 'basica' ? 'r' : 's'}">${(iguales ? suyas.slice(0, 1) : suyas).map(h => `<i>${iguales ? '' : `<small>${esc(h.nombre)}</small> `}${num(t.importes[h.id])}</i>`).join('')}</span><button data-d="tarea" data-id="${esc(t.id)}">Editar</button></li>`;
    }).join('')}</ul><div class="acc"><button data-d="tarea" data-tipo="${tipo}">${tipo === 'basica' ? 'Añadir tarea básica' : 'Añadir extra'}</button></div>`).join(''),
  };
  if (!cuerpo[tab]) tab = 'revisar';
  const cab = tab === 'paga'
    ? `<div class="quien">${S.hijas.map(h => `<button data-sel="${esc(h.id)}" aria-pressed="${h.id === sel}">${esc(h.nombre)}</button>`).join('')}</div>${marcador({ ...una, actual: visto }, nombrePeriodo(una, visto) + (espera(una) ? ', empieza el ' + largo(una.desde) : visto === una.actual ? ', va por' : ', sin pagar'))}`
    : tab === 'revisar' ? `<div class="gran">${n || 'Al día'}</div><p style="margin:0">${n ? (n === 1 ? 'extra por aprobar' : 'extras por aprobar') : 'No hay extras por aprobar'}</p>` : `<div class="gran" style="font-size:44px">Tareas</div>`;
  return `<header class="cab"><div class="fila"><h1>${may(fmt(S.hoy, { weekday: 'long', day: 'numeric', month: 'long' }))}</h1>${salir()}</div>${cab}</header>
    <main>${cuerpo[tab]()}</main>${menu([['revisar', 'Revisar' + (n ? ` <b>${n}</b>` : '')], ['paga', 'Pagas'], ['tareas', 'Tareas']])}`;
}

const cambiar = (id, f) => `<button data-d="decidir" data-persona="${esc(id)}" data-tarea="${esc(f.tarea)}" data-fecha="${f.fecha}" data-estado="${f.estado}" data-titulo="${esc(f.titulo)}">Cambiar</button>`;
const boton = (h, t, e, txt) => `<button data-a="resolver" data-persona="${esc(h.id)}" data-tarea="${esc(t.tarea)}" data-fecha="${t.fecha}" data-estado="${e}">${txt}</button>`;
const salir = () => (pendientes().length ? '<small class="guard">Guardando…</small>' : '') + (window.DEMO ? '' : '<button class="txt" data-d="salir">Salir</button>');
const menu = l => `<nav aria-label="Secciones">${l.map(([k, t]) => `<button data-tab="${k}" aria-current="${k === tab}">${t}</button>`).join('')}</nav>`;
function cuando(t) {
  if (t.tipo === 'extra') return t.cuando === 'semana' ? 'Una vez por semana' : 'Una vez al día';
  if (t.cuando === 'semana') return 'Una vez por semana, hasta el ' + cobro();
  const d = t.cuando.split(',');
  return d.length === 7 ? 'Todos los días' : LETRAS.filter(l => d.includes(l[0])).map(l => l[1]).join(' ');
}

/* ---------- Ventanas ---------- */

function ventana(titulo, dentro, boton, alGuardar, extra = '') {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog"><h2>${titulo}</h2>${dentro}<p class="mal rojo" role="alert"></p>
    <div class="acc"><button class="pri" type="submit">${boton}</button><button type="button" id="cerrar">Cancelar</button>${extra}</div></form>`;
  $('#cerrar').onclick = () => d.close();
  $('form', d).onsubmit = async e => {
    e.preventDefault();
    const g = $('[type=submit]', d), txt = g.textContent, f = new FormData(e.target);
    if (g.disabled) return;
    g.disabled = true;
    const p = alGuardar(Object.fromEntries(f), f);
    if (p instanceof Promise) g.textContent = 'Guardando…';
    if (await p) d.close();
    g.disabled = false; g.textContent = txt;
  };
  if (!d.open) d.showModal();
}
const opc = (l, v) => l.map(([k, t]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(t)}</option>`).join('');

const VENTANAS = {
  salir: () => ventana('¿Salir de la app?', '<p>Tendrás que volver a entrar con Google.</p>', 'Salir', async () => {
    if (!await vaciar() && pendientes().length) { avisar('Sin conexión y con cambios sin guardar. Prueba más tarde.'); return false; }
    try { await llamar({ accion: 'salir' }); } catch { /* se borra igual en este móvil */ }
    olvidar(); tab = ''; pantallaEntrada(); return false;
  }),
  rechazar: b => ventana('No vale', '<label for="nota">Motivo, si quieres ponerlo</label><input id="nota" name="nota" maxlength="200">', 'No aprobar', f => rapida('revisar', { id: b.dataset.id, estado: 'rechazada', nota: f.nota })),
  pagar: () => {
    const h = S.hijas.find(x => x.id === sel), r = h.porPagar[0];
    ventana('Pagar a ' + esc(h.nombre), `<p>${esc(nombrePeriodo(h, r))}</p><div class="gran" style="font-size:52px">${eur(r.total)}</div>
      <p class="nota">Paga ${eur(r.base)}, descuentos −${eur(r.descuento)}, extras +${eur(r.totalExtras)}${r.totalAjustes ? `, ajustes ${eur(r.totalAjustes)}` : ''}.</p>
      ${r.faltas.length ? `<p class="nota">Sin hacer: ${r.faltas.map(f => esc(f.titulo.toLowerCase()) + ' (' + dia(f.fecha) + ')').join(', ')}.</p>` : ''}
      ${r.abiertas.length ? `<p class="rojo">Hoy siguen sin marcar: ${r.abiertas.map(t => esc(t.toLowerCase())).join(', ')}. No descuentan salvo que pongas "No vale" antes de pagar.</p>` : ''}
      <p>Dale el dinero como siempre. Aquí queda anotado y ese periodo se cierra.</p>`, 'Marcar como pagada', () => hacer('pagar', { persona: h.id, ini: r.ini, total: r.total }));
  },
  decidir: b => {
    const { persona, tarea, fecha, estado, titulo } = b.dataset;
    const ops = [['validada', 'Vale', 'No descuenta'], ['rechazada', 'No vale', 'Descuenta'], ['perdonada', 'Perdonar', 'No descuenta, aunque no esté hecha'],
      ['', 'Sin decidir', 'Vuelve a como estaba']];
    const ahora = DECIDIDO[estado] ? estado : '';
    ventana(esc(titulo), `<p class="nota">${dia(fecha)}</p><div class="ops">${ops.map(([k, t, n], i) => `<label><input type="radio" id="o${i}" name="estado" value="${k}" ${k === ahora ? 'checked' : ''}><span>${t}<small>${n}</small></span></label>`).join('')}</div>`, 'Guardar',
      f => rapida('resolver', { persona, tarea, fecha, estado: f.estado }));
  },
  deshacerPago: () => {
    const h = S.hijas.find(x => x.id === sel), x = h.pagos[0];
    ventana('¿Deshacer el pago?', `<p>${eur(x.total)} a ${esc(h.nombre)}. El periodo se abre otra vez para que puedas cambiar tareas y extras. Después tendrás que marcarlo como pagado de nuevo.</p>`, 'Deshacer el pago', () => hacer('deshacerPago', { persona: h.id, fin: x.fin }));
  },
  extraPor: () => {
    const h = S.hijas.find(x => x.id === sel), l = S.tareas.filter(t => t.tipo === 'extra' && h.id in t.importes);
    ventana('Apuntar extra a ' + esc(h.nombre), l.length ? `<p class="nota">Para cuando no lo marque desde su móvil. Queda aprobado y suma ya.</p><label for="cualextra">Extra hecho hoy</label><select id="cualextra" name="tarea">${opc(l.map(t => [t.id, t.titulo]))}</select>` : '<p>Todavía no hay extras. Añádelos en Tareas.</p>',
      l.length ? 'Apuntar' : 'Entendido', f => l.length ? hacer('extraPor', { persona: h.id, tarea: f.tarea }) : true);
  },
  ajuste: () => ventana('Añadir ajuste', '<p class="nota">Para algo puntual, como un adelanto o un premio.</p><label for="modo">Tipo</label><select id="modo" name="modo"><option value="1">Suma</option><option value="-1">Resta</option></select><label for="importe">Importe en euros</label><input id="importe" name="importe" inputmode="decimal" required><label for="nota">Motivo</label><input id="nota" name="nota" maxlength="80" required>', 'Añadir',
    f => hacer('ajuste', { persona: sel, importe: f.modo * Math.abs(f.importe.replace(',', '.')), nota: f.nota })),
  dias: () => ventana('Perdonar días', `<p class="nota">Para vacaciones, exámenes o enfermedad. Esos días no descuentan nada.</p><div class="dos"><label>Desde<input type="date" id="desde" name="desde" value="${S.hoy}" required></label><label>Hasta<input type="date" id="hasta" name="hasta" value="${S.hoy}" required></label></div>`, 'Perdonar', f => hacer('perdonarDias', { persona: sel, ...f })),
  config: () => {
    const h = S.hijas.find(x => x.id === sel);
    ventana('Paga de ' + esc(h.nombre), `<label for="nombre">Nombre</label><input id="nombre" name="nombre" value="${esc(h.nombre)}" maxlength="30" required>
      <div class="dos"><label>Paga en euros<input id="paga" name="paga" inputmode="decimal" value="${String(h.paga).replace('.', ',')}" required></label><label>Cada cuánto<select id="periodo" name="periodo">${opc([['semanal', 'Semanal'], ['mensual', 'Mensual']], h.periodo)}</select></label></div>
      <label for="tope">Descuento máximo (% de la paga)</label><input id="tope" name="tope" inputmode="decimal" value="${h.tope}" required><p class="nota">Aunque no haga nada, no perderá más que esto. Los cambios valen desde el periodo actual.</p>`, 'Guardar', f => hacer('guardarPaga', { persona: h.id, ...f }));
  },
  tarea: b => {
    const t = S.tareas.find(x => x.id === b.dataset.id) || { tipo: b.dataset.tipo, cuando: b.dataset.tipo === 'extra' ? 'dia' : '1,2,3,4,5,6,0', unidad: '€', importes: {}, para: '', titulo: '' };
    const bas = t.tipo === 'basica', dias = t.cuando === 'semana' ? ['1', '2', '3', '4', '5', '6', '0'] : t.cuando.split(',');
    ventana((t.id ? 'Editar ' : 'Añadir ') + (bas ? 'tarea básica' : 'extra'), `<label for="titulo">Tarea</label><input id="titulo" name="titulo" value="${esc(t.titulo)}" maxlength="80" required>
      <label for="para">Para</label><select id="para" name="para">${opc([['', juntos(S.hijas.map(h => h.nombre))], ...S.hijas.map(h => [h.id, h.nombre])], t.para)}</select>
      <div class="dos">${S.hijas.map(h => `<label data-de="${esc(h.id)}">${bas ? 'Descuenta' : 'Suma'} a ${esc(h.nombre)}<input id="i-${esc(h.id)}" name="i-${esc(h.id)}" inputmode="decimal" value="${String(t.importes[h.id] ?? '').replace('.', ',')}"></label>`).join('')}</div>
      <label for="unidad">En</label><select id="unidad" name="unidad">${opc([['€', 'Euros'], ['%', '% de su paga']], t.unidad)}</select>
      <label for="cada">Cada cuánto</label><select id="cada" name="cada">${opc([['dia', bas ? 'Los días que elija' : 'Una vez al día'], ['semana', 'Una vez por semana']], t.cuando === 'semana' ? 'semana' : 'dia')}</select>
      ${bas ? `<fieldset class="dias" id="dias"><legend>Días</legend>${LETRAS.map(([k, l]) => `<label><input type="checkbox" id="d${k}" name="d" value="${k}" ${dias.includes(k) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>` : ''}`, 'Guardar',
      (f, fd) => hacer('guardarTarea', { id: t.id, tipo: t.tipo, titulo: f.titulo, importes: Object.fromEntries(S.hijas.map(h => [h.id, f['i-' + h.id]])), unidad: f.unidad, para: f.para, cuando: f.cada === 'semana' ? 'semana' : bas ? fd.getAll('d').join(',') : 'dia' }),
      t.id ? '<button type="button" class="txt rojo" id="quitar">Borrar</button>' : '');
    const ver = () => { if (bas) $('#dias').hidden = $('#cada').value === 'semana'; };
    const quien = () => document.querySelectorAll('#dlg [data-de]').forEach(l => {
      l.hidden = !!$('#para').value && $('#para').value !== l.dataset.de;
      $('input', l).required = !l.hidden;
    });
    $('#cada').onchange = ver; ver();
    $('#para').onchange = quien; quien();
    if (t.id) $('#quitar').onclick = e => {
      if (e.target.dataset.seguro) hacer('borrarTarea', { id: t.id }).then(ok => ok && $('#dlg').close());
      else { e.target.dataset.seguro = 1; e.target.textContent = 'Sí, borrar'; }
    };
  },
};

/* ---------- Pintar y escuchar ---------- */

let pintado = '';
function pintar() {
  const h = S.yo.rol === 'padre' ? verPadre() : verHija();
  if (h !== pintado) $('#app').innerHTML = pintado = h; // si nada ha cambiado, no se toca la pantalla
}

$('#app').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const { a, d, tab: t, sel: s, ...datos } = b.dataset;
  if (ocupado && !t && !s) return;
  if (t) { tab = t; periodo = ''; abiertas = false; pintar(); scrollTo(0, 0); }
  else if (s) { sel = s; periodo = ''; pintar(); }
  else if (d) VENTANAS[d](b);
  else if (a) rapida(a, datos);
});
$('#app').addEventListener('change', e => { if (e.target.id === 'cual') { periodo = e.target.value; pintar(); } });
$('#app').addEventListener('toggle', e => { if (e.target.tagName === 'DETAILS') abiertas = e.target.open; }, true);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && base && !ocupado && !window.DEMO) refrescar();
});
addEventListener('online', () => { if (cola.length) vaciar(); });
window.PAGA = { reiniciar() { olvidar(); tab = ''; $('#dlg').close(); arrancar(); }, ver: () => ({ S, base, cola }) };
arrancar();
}
