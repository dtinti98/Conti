'use strict';

/* =====================================================================
   CONFIGURAZIONE
   Metodi di pagamento proposti al primo avvio. Poi ognuno li cambia
   dall'app (Menu → Metodi di pagamento) e restano salvati sul suo telefono.
   - colore: colore del pulsante
   - bordo:  bordino e pallini (versione più luminosa, leggibile sul nero)
   I pagamenti già registrati conservano il nome del metodo, quindi
   togliere un metodo non cancella lo storico.
   ===================================================================== */
const METODI_INIZIALI = [
  { nome: 'Liquidi', colore: '#1c9614', bordo: '#3ccf33' },
  { nome: 'Freenow', colore: '#c20606', bordo: '#ff4a3d' },
  { nome: 'Carta',   colore: '#d9d2d2', bordo: '#f2eded' },
  { nome: 'Wetaxi',  colore: '#e0cb0b', bordo: '#ffe84a' },
  { nome: 'Globix',  colore: '#db7807', bordo: '#ff9d33' },
  { nome: 'Stid',    colore: '#8f0646', bordo: '#e0418a' },
  { nome: 'Apptaxi', colore: '#2b107d', bordo: '#7b5cff' },
];
const ORA_CAMBIO_GIORNO = 4;      // la giornata lavorativa cambia alle 4:00
const MINUTI_PRIMA_CORSA = 20;    // inizio turno stimato = primo incasso - 20 min
const STORAGE_KEY = 'appconti:v1';
const MAX_CENTS = 9999999;        // 99.999,99 €
const ROW_H = 38;                 // altezza riga della rotella
const DURATA_ANNULLA_MS = 4000;  // per quanto resta il popup "Annulla" dopo un inserimento

/* ===================== Dati ===================== */
const emptyDb = () => ({ v: 1, payments: [], fuel: {}, shifts: {}, notes: {}, goals: {}, goalItems: {}, workdays: {}, lastBackup: null, methods: null, oldMethods: {}, settings: {} });
function load() {
  let d = null;
  try {
    const x = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (x && Array.isArray(x.payments)) d = { ...emptyDb(), ...x };
  } catch (e) { /* dati assenti o illeggibili */ }
  d = d || emptyDb();
  if (!Array.isArray(d.methods) || !d.methods.length) d.methods = METODI_INIZIALI.map(m => ({ ...m }));
  if (!d.oldMethods || typeof d.oldMethods !== 'object') d.oldMethods = {};
  if (!d.shifts || typeof d.shifts !== 'object') d.shifts = {};
  if (!d.settings || typeof d.settings !== 'object') d.settings = {};
  if (!d.notes || typeof d.notes !== 'object') d.notes = {};   // note della giornata
  if (!d.goals || typeof d.goals !== 'object') d.goals = {};   // spese mensili da coprire
  d.goalItems = cleanGoalItems(d.goalItems, d.goals);
  if (!d.workdays || typeof d.workdays !== 'object') d.workdays = {};   // giorni di lavoro previsti per mese
  return d;
}
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); }
  catch (e) { notify('Impossibile salvare i dati sul dispositivo.'); }
}
let db = load();

/* ===================== Utilità date ===================== */
const pad2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function parseYmd(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(k, n) { const d = parseYmd(k); d.setDate(d.getDate() + n); return ymd(d); }
function workDayOf(ts) {
  const d = new Date(ts);
  if (d.getHours() < ORA_CAMBIO_GIORNO) d.setDate(d.getDate() - 1);
  return ymd(d);
}
const todayKey = () => workDayOf(Date.now());
function tsFromDayTime(day, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = parseYmd(day);
  d.setHours(h, m, 0, 0);
  if (h < ORA_CAMBIO_GIORNO) d.setDate(d.getDate() + 1); // dopo mezzanotte = stesso turno
  return d.getTime();
}
const fmtTime = ts => { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const fmtDate = k => { const d = parseYmd(k); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`; };
const fmtDateFull = k => { const d = parseYmd(k); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`; };
const fmtLong = k => parseYmd(k).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
function fmtHours(h) { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${pad2(m % 60)}m`; }

/* ===================== Utilità importi ===================== */
const nf2 = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 });
const fmtCents = c => nf2.format(c / 100);
const fmtShort = c => (c % 100 === 0 ? nf0.format(c / 100) : nf2.format(c / 100));
const fmtEuro = c => `${fmtShort(c)} €`;
const plainNum = c => (c / 100).toFixed(2).replace('.', ',');   // per export (niente separatore migliaia)

const metodi = () => db.methods;
function methodInfo(nome) {
  return metodi().find(m => m.nome === nome)
    || (db.oldMethods[nome] && { nome, ...db.oldMethods[nome] })   // metodo tolto: tiene il suo colore
    || { nome, colore: '#636366', bordo: '#8e8e93' };
}
function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
// Versione più luminosa del colore, per bordino e pallini ben visibili sul nero
function brighten(hex) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > .5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  l = Math.min(.93, Math.max(l + .18, .6));
  const f = t => {
    const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    t = (t + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return '#' + f(h + 1 / 3) + f(h) + f(h - 1 / 3);
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ===================== Query ===================== */
const byTs = (a, b) => a.ts - b.ts;
const paymentsOf = day => db.payments.filter(p => p.day === day).sort(byTs);
const paymentsBetween = (from, to) => db.payments.filter(p => p.day >= from && p.day <= to).sort(byTs);
// Commissioni (Menu → Metodi di pagamento): fee = percentuale in centesimi di punto (250 = 2,5%),
// feeFix = centesimi fissi per ogni pagamento. Assenti = nessuna commissione.
// Con "Mostra al netto delle commissioni" (Impostazioni) tutti gli importi mostrati sono al netto;
// i pagamenti salvati restano sempre all'importo pieno.
const netOn = () => !!db.settings.netFees;
function feeOf(p) {
  const m = feeFields(methodInfo(p.method));   // solo valori validi (un backup rovinato non dà NaN)
  return Math.round(p.cents * (m.fee || 0) / 10000) + (m.feeFix || 0);
}
const shown = p => (netOn() ? Math.max(0, p.cents - feeOf(p)) : p.cents);
const sum = ps => ps.reduce((s, p) => s + shown(p), 0);

function byMethod(ps) {
  const names = metodi().map(m => m.nome);
  ps.forEach(p => { if (!names.includes(p.method)) names.push(p.method); });
  return names.map(nome => {
    const list = ps.filter(p => p.method === nome);
    return { ...methodInfo(nome), cents: sum(list), count: list.length };
  });
}

// Orari del turno.
// Inizio = "Inizia turno" se premuto, altrimenti primo incasso - 20 min.
// Fine   = "Fine turno" se premuto, altrimenti ultimo incasso.
const shiftOf = day => db.shifts[day] || {};
function hourlyOf(day) {
  const ps = paymentsOf(day);
  if (!ps.length) return null;
  const sh = shiftOf(day);
  const first = ps[0].ts, last = ps[ps.length - 1].ts;
  // turno avviato in automatico dalla prima corsa (auto): segue sempre la regola dei 20 minuti
  const manualStart = sh.start && !sh.auto;
  // il turno comprende sempre tutte le corse (es. taxi premuto in ritardo)
  const start = manualStart ? Math.min(sh.start, first) : first - MINUTI_PRIMA_CORSA * 60000;
  // "Media oraria effettiva" (Impostazioni): a turno in corso la fine è adesso;
  // a turno chiuso o a giornata finita valgono le regole normali
  const live = !!db.settings.liveAvg && day === todayKey() && openShiftDay() === day;
  const end = live ? Math.max(Date.now(), last) : sh.end ? Math.max(sh.end, last) : last;
  const hours = Math.max((end - start) / 3600000, 1 / 60);
  // "manuale" solo se l'orario usato è davvero quello premuto (non allargato dalle corse)
  return { start, end, hours, live, startManual: !!manualStart && sh.start <= first, endManual: !live && !!sh.end && sh.end >= last, perHour: sum(ps) / hours };
}
// Turno iniziato e non ancora finito (anche se nel frattempo sono passate le 4:00)
function openShiftDay() {
  let best = null;
  Object.entries(db.shifts).forEach(([day, s]) => {
    if (s.start && !s.end && Date.now() - s.start < 20 * 3600000 && (!best || s.start > db.shifts[best].start)) best = day;
  });
  return best;
}

/* ===================== Spese mensili da coprire ===================== */
// db.goals = { 'AAAA-MM': centesimi }. Un mese senza valore proprio eredita l'ultimo impostato prima.
// db.goalItems = { 'AAAA-MM': [{ id, name, cents, on }] }: le voci che formano quel totale (on = spuntata, conta nel mese).
// id = la stessa voce nei vari mesi, anche se cambia nome
const VOCI_INIZIALI = [{ id: 'affitto', name: 'Affitto' }, { id: 'radio', name: 'Radio' }, { id: 'cooperativa', name: 'Cooperativa' }];
const monthOf = day => day.slice(0, 7);
function nextMonth(m) { const [y, mm] = m.split('-').map(Number); return ymd(new Date(y, mm, 1)).slice(0, 7); }
function goalKey(m) {
  let best = null;
  Object.keys(db.goals).forEach(k => { if (k <= m && (!best || k > best)) best = k; });
  return best;
}
const goalFor = m => db.goals[goalKey(m)] || 0;
function goalItemsSum(items) { return items.reduce((s, x) => s + (x.on ? x.cents : 0), 0); }
// Copia delle voci del mese. Totale impostato prima che esistessero le voci: resta come "Altre spese".
function goalItemsFor(m) {
  const own = db.goalItems[goalKey(m)];
  if (own) return own.map(x => ({ ...x }));
  const items = VOCI_INIZIALI.map(v => ({ ...v, cents: 0, on: true }));
  if (goalFor(m)) items.push({ id: 'altre', name: 'Altre spese', cents: goalFor(m), on: true });
  return items;
}
// Solo voci valide e che danno il totale del loro mese (un backup rovinato non blocca l'app)
function cleanGoalItems(all, goals) {
  const out = {};
  Object.entries(all && typeof all === 'object' ? all : {}).forEach(([k, items]) => {
    if (Array.isArray(items) && items.every(x => x && typeof x.id === 'string' && typeof x.name === 'string' && Number.isInteger(x.cents) && x.cents >= 0 && typeof x.on === 'boolean')
      && goalItemsSum(items) === goals[k]) out[k] = items;
  });
  return out;
}
// Dà al mese una copia sua di totale e voci (prima li ereditava)
function pinGoal(m) {
  const items = goalItemsFor(m);
  db.goals[m] = goalFor(m);
  db.goalItems[m] = items;
}
// Cambia le voci con fn(voci, mese). onward = true: questo mese e tutti i successivi;
// onward = false: solo questo mese (il mese dopo mantiene quello che aveva). I mesi prima non cambiano mai.
function editGoal(m, onward, fn) {
  if (!onward) pinGoal(nextMonth(m));
  pinGoal(m);
  (onward ? Object.keys(db.goals).filter(k => k >= m) : [m]).forEach(k => {
    pinGoal(k);
    fn(db.goalItems[k], k);
    db.goals[k] = goalItemsSum(db.goalItems[k]);
  });
  save();
}
const monthTotal = m => sum(db.payments.filter(p => p.day.startsWith(m)));
const aMese = name => (/^[aeiou]/i.test(name) ? 'ad ' : 'a ') + name;   // "ad ottobre", "a novembre"
const monthName = m => parseYmd(m + '-01').toLocaleDateString('it-IT', { month: 'long' });

/* ===================== Stato UI ===================== */
let viewDay = todayKey();
let lastToday = viewDay;
let entry = { cents: 0, method: null };

/* ===================== Conferme e avvisi (dentro l'app) =====================
   Niente confirm()/alert() del browser: in alcune situazioni (app sulla Home,
   anteprime) vengono chiusi da soli e l'azione non parte. */
function ask(text, { ok = 'Conferma', danger = false, cancel = 'Annulla' } = {}) {
  return new Promise(resolve => {
    const dlg = $('dialog'), okBtn = $('dialogOk'), noBtn = $('dialogCancel');
    $('dialogText').textContent = text;
    okBtn.textContent = ok;
    okBtn.className = danger ? 'danger-btn' : 'primary-btn';
    noBtn.textContent = cancel;
    noBtn.hidden = cancel === null;
    // scritte lunghe (es. "Ricordami tra 15 minuti"): tasti uno sopra l'altro, su una riga sola
    okBtn.parentElement.classList.toggle('stack', ok.length > 12 || (cancel || '').length > 12);
    dlg.hidden = false;
    const done = v => {
      dlg.hidden = true;
      okBtn.onclick = noBtn.onclick = dlg.onclick = null;
      resolve(v);
    };
    okBtn.onclick = () => done(true);
    noBtn.onclick = () => done(false);
    dlg.onclick = e => { if (e.target === dlg) done(false); };
  });
}
const notify = text => ask(text, { ok: 'OK', cancel: null });

// Finestra con più scelte: risolve con l'indice della scelta, o null se annullata.
// options = [{ label, cls }]; l'ultimo pulsante è sempre "Annulla".
function choose(text, options) {
  return new Promise(resolve => {
    const dlg = $('choiceDialog'), box = $('choiceButtons');
    $('choiceText').textContent = text;
    box.innerHTML = options.map((o, i) => `<button class="${o.cls || 'secondary-btn'}" data-i="${i}">${esc(o.label)}</button>`).join('')
      + '<button class="text-btn" data-i="-1">Annulla</button>';
    dlg.hidden = false;
    const done = v => { dlg.hidden = true; box.onclick = dlg.onclick = null; resolve(v); };
    box.onclick = e => { const b = e.target.closest('[data-i]'); if (b) done(Number(b.dataset.i) < 0 ? null : Number(b.dataset.i)); };
    dlg.onclick = e => { if (e.target === dlg) done(null); };
  });
}

// Finestra per scrivere una nota. Risolve con il testo (stringa vuota = togli la nota) o null se annullata.
function editNote(title, initial = '') {
  return new Promise(resolve => {
    const dlg = $('noteDialog'), txt = $('noteText');
    $('noteDialogTitle').textContent = title;
    txt.value = initial || '';
    $('noteDelete').hidden = !initial;
    dlg.hidden = false;
    setTimeout(() => txt.focus(), 50);
    const done = v => {
      dlg.hidden = true;
      txt.blur();
      $('noteSave').onclick = $('noteCancel').onclick = $('noteDelete').onclick = dlg.onclick = null;
      resolve(v);
    };
    $('noteSave').onclick = () => done(txt.value.trim());
    $('noteCancel').onclick = () => done(null);
    $('noteDelete').onclick = () => done('');
    dlg.onclick = e => { if (e.target === dlg) done(null); };
  });
}
// Nota della giornata (si apre dal riepilogo)
async function editDayNote(day) {
  const txt = await editNote(`Nota del ${fmtDate(day)}`, db.notes[day] || '');
  if (txt === null) return;
  if (txt) db.notes[day] = txt; else delete db.notes[day];
  save();
  renderAll();
}

/* ===================== Fogli (bottom sheet) ===================== */
const backdrop = $('backdrop');
const stack = [];
function openSheet(el, { dim = true } = {}) {
  if (stack.includes(el)) return;
  const z = 11 + stack.length * 2;
  el.style.zIndex = z;
  backdrop.style.zIndex = z - 1;
  backdrop.classList.toggle('clear', !dim);
  stack.push(el);
  el.style.transform = '';
  el.classList.add('open');
  backdrop.classList.add('on');
}
function closeSheet(el = stack[stack.length - 1]) {
  if (!el) return;
  const i = stack.indexOf(el);
  if (i >= 0) stack.splice(i, 1);
  el.classList.remove('open');
  el.style.transform = '';
  if (el._onClose) { const f = el._onClose; el._onClose = null; f(); }
  const top = stack[stack.length - 1];
  if (top) { backdrop.style.zIndex = parseInt(top.style.zIndex, 10) - 1; backdrop.classList.remove('clear'); }
  else backdrop.classList.remove('on');
}
backdrop.addEventListener('click', () => closeSheet());

// Trascina verso il basso da qualsiasi punto per chiudere.
// Se dentro c'è un elenco già scorso, prima risale l'elenco e solo in cima scende la tendina.
document.querySelectorAll('.sheet').forEach(sheet => {
  let y0 = null, x0 = 0, t0 = 0, dy = 0, dragging = false, scroller = null;
  sheet.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('input, select, textarea, .export-preview')) { y0 = null; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; t0 = Date.now(); dy = 0; dragging = false;
    scroller = e.target.closest('.sheet-scroll');
  }, { passive: true });
  sheet.addEventListener('touchmove', e => {
    if (y0 === null) return;
    const d = e.touches[0].clientY - y0, dx = Math.abs(e.touches[0].clientX - x0);
    if (!dragging) {
      if (Math.abs(d) < 8 && dx < 8) return;
      // si trascina solo verso il basso, in verticale, e con l'elenco già in cima
      if (d <= 0 || dx > Math.abs(d) || (scroller && scroller.scrollTop > 0)) { y0 = null; return; }
      dragging = true; y0 = e.touches[0].clientY; sheet.style.transition = 'none';
    }
    dy = Math.max(0, e.touches[0].clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
    if (e.cancelable) e.preventDefault();         // niente rimbalzo dell'elenco mentre si trascina
  }, { passive: false });
  const end = () => {
    if (!dragging) { y0 = null; return; }
    const fast = dy / Math.max(1, Date.now() - t0) > 0.5;   // gesto veloce verso il basso
    y0 = null; dragging = false; sheet.style.transition = '';
    if (dy > 90 || (fast && dy > 30)) closeSheet(sheet); else sheet.style.transform = '';
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
});

/* ===================== Tastierino (stile POS) ===================== */
let kp = null;
function openKeypad(opts) {
  kp = opts;
  $('keypadTitle').textContent = opts.title;
  // pulsanti al posto di "Fatto" (importo di una spesa mensile): chiudere senza toccarli non salva
  $('keypadDone').hidden = !!opts.actions;
  $('keypadActions').hidden = !opts.actions;
  $('keypadActions').innerHTML = (opts.actions || []).map((a, i) => `<button class="${i ? 'primary-btn' : 'secondary-btn'}" data-i="${i}">${esc(a.label)}</button>`).join('');
  updateKeypadPreview();
  $('keypadSheet')._onClose = () => { const done = kp && kp.onDone; kp = null; if (done) done(); };
  openSheet($('keypadSheet'), { dim: opts.dim !== false });
}
function updateKeypadPreview() {
  if (!kp) return;
  $('keypadPreview').textContent = kp.fmt ? kp.fmt(kp.get()) : kp.euro ? fmtEuro(kp.get()) : `${fmtCents(kp.get())} €`;
  // pulsantino nota: solo per l'importo di una corsa (non per la benzina)
  $('keypadNote').hidden = !kp.note;
  if (kp.note) $('keypadNote').classList.toggle('on', !!kp.note.get());
  // linguette 5/6 persone: solo con "Macchina XL" attiva e solo per l'importo di una corsa
  const tabs = $('paxTabs'), show = !!(kp.pax && xlOn());
  tabs.hidden = !show;
  if (show) tabs.querySelectorAll('[data-pax]').forEach(t => t.classList.toggle('on', Number(t.dataset.pax) === kp.pax.get()));
}
$('keypadNote').addEventListener('click', async () => {
  if (!kp || !kp.note) return;
  const k = kp, txt = await editNote('Nota sulla corsa', k.note.get());
  if (txt !== null) { k.note.set(txt); updateKeypadPreview(); }
});
$('paxTabs').addEventListener('click', e => {
  const t = e.target.closest('[data-pax]');
  if (!t || !kp || !kp.pax) return;
  const n = Number(t.dataset.pax);
  kp.pax.set(kp.pax.get() === n ? null : n);        // ritoccare la stessa linguetta la toglie
  updateKeypadPreview();
});
document.querySelectorAll('.keypad button').forEach(b => b.addEventListener('click', () => {
  if (!kp) return;
  const k = b.dataset.k;
  // euro: true = solo euro interi (benzina): premi 2 e 5 e ottieni 25 €
  const unit = kp.euro ? 100 : 1;
  const v = Math.floor(kp.get() / unit);
  if (k === 'C') kp.set(0);
  else if (k === 'B') kp.set(Math.floor(v / 10) * unit);
  else {
    let n = (v * 10 + Number(k)) * unit;
    if (kp.max && n / unit > kp.max) n = Number(k) * unit;   // es. giorni (max 31): si riparte dalla cifra
    if (n <= MAX_CENTS) kp.set(n);
  }
  updateKeypadPreview();
}));
$('keypadDone').addEventListener('click', () => closeSheet($('keypadSheet')));
$('keypadActions').addEventListener('click', e => {
  const b = e.target.closest('[data-i]');
  if (!b || !kp) return;
  const { run } = kp.actions[Number(b.dataset.i)];
  closeSheet($('keypadSheet'));
  run();
});

/* ===================== Schermata principale ===================== */
function renderTop() {
  $('dateLabel').textContent = fmtDate(viewDay);
  const past = viewDay !== todayKey();
  $('dateBtn').classList.toggle('past', past);
  $('todayBtn').hidden = !past;
  const fuel = db.fuel[viewDay] || 0;
  $('fuelVal').textContent = fuel ? fmtEuro(fuel) : '—';
  $('fuelBtn').classList.toggle('empty', !fuel);
  const ps = paymentsOf(viewDay);
  $('totVal').textContent = fmtEuro(sum(ps));
  // con "Mostra al netto" il Tot è netto: sotto, piccolo, il lordo per fare il confronto
  $('totGross').hidden = !netOn();
  if (netOn()) $('totGross').textContent = `(lordo ${fmtEuro(ps.reduce((s, p) => s + p.cents, 0))})`;
  renderShiftBtn();
  renderPaceArrow();
}

function renderEntry() {
  const a = $('amountBtn');
  $('amountVal').textContent = fmtCents(entry.cents);
  a.classList.toggle('zero', entry.cents === 0);
  // Numero il più grande possibile: si rimpicciolisce solo se non ci sta in larghezza
  const base = 128;
  a.style.fontSize = base + 'px';
  const avail = $('app').clientWidth - 32 - 8;
  const w = a.scrollWidth;
  if (w > avail) a.style.fontSize = Math.max(40, Math.floor(base * avail / w)) + 'px';

  // promemoria 5/6 persone accanto all'importo (solo Macchina XL)
  const pax = xlOn() && entry.pax;
  $('amountPax').hidden = !pax;
  if (pax) $('amountPax').innerHTML = `${pax}${personSvg}`;
  $('amountNote').hidden = !entry.note;

  const box = $('methods');
  box.classList.toggle('has-sel', !!entry.method);
  box.querySelectorAll('.method-btn').forEach(b => b.classList.toggle('sel', b.dataset.m === entry.method));
  const ready = !!(entry.cents > 0 && entry.method);
  $('confirmBtn').disabled = !ready;
  // appena completi il pagamento successivo, il popup "Annulla" lascia il posto alla spunta
  if (ready && !entryWasReady && !$('toast').hidden) hideToast();
  entryWasReady = ready;
}
let entryWasReady = false;

function buildMethodButtons(box, onPick) {
  if (onPick) box._onPick = onPick;
  box.innerHTML = '';
  metodi().forEach(m => {
    const b = document.createElement('button');
    b.className = 'method-btn';
    b.dataset.m = m.nome;
    b.textContent = m.nome;
    b.style.setProperty('--m-bg', rgba(m.colore, .30));
    b.style.setProperty('--m-bg-strong', rgba(m.colore, .55));
    b.style.setProperty('--m-border', m.bordo);
    b.addEventListener('click', () => box._onPick(m.nome));
    box.appendChild(b);
  });
}
buildMethodButtons($('methods'), nome => {
  entry.method = entry.method === nome ? null : nome;
  renderEntry();
});

$('amountBtn').addEventListener('click', () => openKeypad({
  title: 'Importo', dim: false,
  get: () => entry.cents,
  set: v => { entry.cents = v; renderEntry(); },
  pax: { get: () => entry.pax || null, set: v => { entry.pax = v; renderEntry(); } },
  note: { get: () => entry.note || '', set: v => { entry.note = v; renderEntry(); } },
}));

$('fuelBtn').addEventListener('click', () => openKeypad({
  title: viewDay === todayKey() ? 'Benzina di oggi' : `Benzina del ${fmtDate(viewDay)}`,
  euro: true,
  get: () => db.fuel[viewDay] || 0,
  set: v => { if (v) db.fuel[viewDay] = v; else delete db.fuel[viewDay]; save(); renderTop(); },
}));

/* ----- Conferma + annulla ----- */
let toastTimer = null, toastUndo = null;
$('confirmBtn').addEventListener('click', () => {
  if (!(entry.cents > 0 && entry.method)) return;
  if (viewDay !== todayKey()) {        // giorno passato: chiedi l'orario
    openEdit(null, { day: viewDay, cents: entry.cents, method: entry.method, pax: entry.pax, note: entry.note, fromEntry: true });
    return;
  }
  const now = Date.now();
  const p = { id: uid(), cents: entry.cents, method: entry.method, ts: now, day: workDayOf(now) };
  if (xlOn() && entry.pax) p.pax = entry.pax;          // corsa da 5 o 6 persone (Macchina XL)
  if (entry.note) p.note = entry.note;
  // prima corsa senza aver premuto il taxi: il turno parte da solo (inizio = 20 min prima)
  const autoShift = shiftBtnState().mode === 'idle';
  if (autoShift) db.shifts[p.day] = { start: now - MINUTI_PRIMA_CORSA * 60000, auto: true };
  db.payments.push(p); save();
  entry = { cents: 0, method: null };
  showToast(`${fmtEuro(p.cents)} · ${p.method}${p.pax ? ` · ${p.pax} pers.` : ''}${autoShift ? ' · turno avviato' : ''}`, () => {
    db.payments = db.payments.filter(x => x.id !== p.id);
    if (autoShift) delete db.shifts[p.day];         // annullando la corsa si annulla anche l'avvio
    save();
    entry = { cents: p.cents, method: p.method, pax: p.pax || null, note: p.note || '' };   // torna tutto com'era per correggere
  });
  renderAll(p.id);
});
// onUndo = cosa fare se si preme "Annulla"
function showToast(text, onUndo) {
  const t = $('toast');
  toastUndo = onUndo || null;
  $('toastText').textContent = text;
  t.hidden = false;
  $('confirmBtn').style.visibility = 'hidden';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, DURATA_ANNULLA_MS);
  drawToastRing(t);
}
// Bordino bianco tutto intorno al popup che si consuma nel tempo in cui si può annullare
function drawToastRing(t) {
  const old = t.querySelector('.toast-ring');
  if (old) old.remove();
  const w = t.offsetWidth, h = t.offsetHeight, i = 0.75, r = h / 2 - i;
  const x0 = i, y0 = i, x1 = w - i, y1 = h - i;
  const d = `M ${w / 2} ${y0} H ${x1 - r} A ${r} ${r} 0 0 1 ${x1 - r} ${y1} H ${x0 + r} A ${r} ${r} 0 0 1 ${x0 + r} ${y0} Z`;
  t.insertAdjacentHTML('afterbegin',
    `<svg class="toast-ring" viewBox="0 0 ${w} ${h}" aria-hidden="true">
       <path d="${d}" pathLength="100" style="animation-duration:${DURATA_ANNULLA_MS}ms"/></svg>`);
}
function hideToast() {
  $('toast').hidden = true;
  $('confirmBtn').style.visibility = '';
  toastUndo = null;
}
$('undoBtn').addEventListener('click', () => {
  const undo = toastUndo;
  hideToast();
  if (undo) { undo(); renderAll(); }
});

/* ----- Turno: inizio e fine ----- */
// Cosa fa il pulsantino in alto nel giorno che si sta guardando
function shiftBtnState() {
  const open = openShiftDay();
  const today = todayKey();
  if (open && (viewDay === today || viewDay === open)) return { mode: 'running', day: open };
  const sh = shiftOf(viewDay);
  if (viewDay === today && !sh.start) return { mode: 'idle', day: today };
  // turno di oggi finito: si può riprendere (fino al cambio giornata delle 4:00)
  if (viewDay === today && sh.start && sh.end) return { mode: 'ended', day: today };
  return { mode: 'done', day: viewDay };
}
// Interruttore: taxi verde in alto (inizia) -> bandierina rossa più in basso (finisci)
// -> freccia arancione in alto (riprendi) -> di nuovo bandierina
let shiftShown, shiftAnimating = false;
const SHIFT_ICON = { idle: 'go', running: 'stop', ended: 'resume' };
function renderShiftBtn() {
  if (shiftAnimating) return;
  const b = $('shiftBtn'), mode = shiftBtnState().mode;
  const show = SHIFT_ICON[mode] || null;
  if (show === shiftShown) return;
  const firstRender = shiftShown === undefined;
  const prev = shiftShown;
  shiftShown = show;
  if (!show) { b.hidden = true; b.className = 'shift-switch'; return; }
  b.hidden = false;
  // all'apertura dell'app niente animazioni: l'icona è già al suo posto
  b.className = 'shift-switch'
    + (show === 'stop' ? ' on' : show === 'resume' ? ' resume' : '')
    + (show === 'stop' && prev === 'resume' ? ' no-go' : '')   // ripreso: niente taxi che riparte
    + (firstRender ? ' still' : '');
  if (!firstRender && show === 'go' && prev !== 'go') { void b.offsetWidth; b.classList.add('pop'); }
  b.setAttribute('aria-label', { go: 'Inizia turno', stop: 'Finisci turno', resume: 'Riprendi turno' }[show]);
}
$('shiftBtn').addEventListener('click', () => {
  if (shiftAnimating) return;
  const st = shiftBtnState();
  const b = $('shiftBtn');
  b.classList.remove('still');
  if (st.mode === 'running') {
    // l'interruttore svanisce, poi viene nascosto
    shiftAnimating = true;
    b.classList.add('leaving');
    setTimeout(() => {
      shiftAnimating = false;
      b.classList.remove('leaving');
      shiftShown = 'anim';            // forza il ridisegno (es. "Annulla" premuto durante l'animazione)
      renderShiftBtn();
    }, 420);
  }
  if (st.mode === 'idle') {
    const now = Date.now(), day = workDayOf(now);
    const prev = db.shifts[day];
    db.shifts[day] = { ...(prev || {}), start: now };
    delete db.shifts[day].end;
    save();
    showToast(`Turno iniziato alle ${fmtTime(now)}`, () => {
      if (prev) db.shifts[day] = prev; else delete db.shifts[day];
      save();
    });
    renderAll();
  } else if (st.mode === 'running') {
    const now = Date.now(), day = st.day;
    db.shifts[day].end = now;
    save();
    showToast(`Turno finito · ${fmtHours((now - db.shifts[day].start) / 3600000)}`, () => {
      delete db.shifts[day].end;
      save();
    });
    renderAll();
  } else if (st.mode === 'ended') {
    // riprendi: si cancella la fine, l'inizio resta quello di prima
    const day = st.day, oldEnd = db.shifts[day].end;
    delete db.shifts[day].end;
    save();
    showToast('Turno ripreso', () => {
      db.shifts[day].end = oldEnd;
      save();
    });
    renderAll();
  }
});

// Foglio per correggere gli orari del turno (vuoto = calcolo automatico)
let shiftEditDay = null;
function openShiftEdit(day) {
  shiftEditDay = day;
  const sh = shiftOf(day);
  $('shiftTitle').textContent = `Turno · ${fmtDate(day)}`;
  $('shiftStart').value = sh.start ? fmtTime(sh.start) : '';
  $('shiftEnd').value = sh.end ? fmtTime(sh.end) : '';
  renderShiftHints();
  openSheet($('shiftSheet'));
}
function renderShiftHints() {
  const ps = paymentsOf(shiftEditDay);
  $('shiftStartHint').textContent = $('shiftStart').value ? '' :
    ps.length ? `Automatico: ${fmtTime(ps[0].ts - MINUTI_PRIMA_CORSA * 60000)} (${MINUTI_PRIMA_CORSA} min prima del primo incasso)` : 'Automatico: 20 min prima del primo incasso';
  $('shiftEndHint').textContent = $('shiftEnd').value ? '' :
    ps.length ? `Automatico: ${fmtTime(ps[ps.length - 1].ts)} (ultimo incasso)` : 'Automatico: ultimo incasso';
}
$('shiftStart').addEventListener('input', renderShiftHints);
$('shiftEnd').addEventListener('input', renderShiftHints);
$('shiftStartClear').addEventListener('click', () => { $('shiftStart').value = ''; renderShiftHints(); });
$('shiftEndClear').addEventListener('click', () => { $('shiftEnd').value = ''; renderShiftHints(); });
$('shiftSave').addEventListener('click', () => {
  const day = shiftEditDay;
  const s = $('shiftStart').value, e = $('shiftEnd').value;
  const start = s ? tsFromDayTime(day, s) : null;
  let end = e ? tsFromDayTime(day, e) : null;
  const ps = paymentsOf(day);
  const realStart = start || (ps.length ? ps[0].ts - MINUTI_PRIMA_CORSA * 60000 : null);
  // fine scritta dopo le 4 del mattino (es. 20:00 → 05:00): è la mattina dopo
  // (solo se il turno risultante è plausibile, max 16 ore; altrimenti è un errore di battitura)
  if (end && realStart && end <= realStart && end + 86400000 - realStart <= 16 * 3600000) end += 86400000;
  const realEnd = end || (ps.length ? ps[ps.length - 1].ts : null);
  if (realStart && realEnd && realEnd <= realStart) {
    return notify('La fine del turno deve essere dopo l\'inizio.');
  }
  if (start || end) {
    db.shifts[day] = {};
    if (start) db.shifts[day].start = start;
    if (end) db.shifts[day].end = end;
  } else {
    delete db.shifts[day];
  }
  save();
  closeSheet($('shiftSheet'));
  renderAll();
});

/* ----- Rotella pagamenti ----- */
const wheel = $('wheel');
let wheelItems = [], wheelKey = '', wheelSel = -1;
function renderWheel(focusId) {
  const ps = paymentsOf(viewDay);
  const key = viewDay + '|' + ps.map(p => p.id + p.cents + p.method + ':' + shown(p)).join(',');
  $('wheelWrap').style.visibility = ps.length ? '' : 'hidden';
  if (key === wheelKey && !focusId) return;
  const prevId = wheelItems[wheelSel] && wheelItems[wheelSel].id;
  const sameDay = wheelKey.split('|')[0] === viewDay;
  wheelKey = key;
  wheelItems = ps;
  wheel.innerHTML = ps.map((p, i) => {
    const m = methodInfo(p.method);
    return `<div class="wheel-item" data-i="${i}">
      <svg class="pen" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>
      <span>${fmtShort(shown(p))}</span><i class="dot" style="background:${m.bordo}"></i></div>`;
  }).join('');
  let idx = ps.length - 1;                                  // di default il più recente
  const want = focusId || (sameDay ? prevId : null);
  const found = ps.findIndex(p => p.id === want);
  if (found >= 0) idx = found;
  wheel.scrollTop = idx * ROW_H;
  wheelSel = -1;
  updateWheel();
}
function updateWheel() {
  const st = wheel.scrollTop;
  const sel = Math.max(0, Math.min(wheelItems.length - 1, Math.round(st / ROW_H)));
  const els = wheel.children;
  for (let i = 0; i < els.length; i++) {
    const off = (i * ROW_H - st) / ROW_H;                  // distanza dal centro in righe
    const a = Math.max(-3, Math.min(3, off));
    els[i].style.transform = `perspective(260px) rotateX(${-a * 20}deg) scale(${1 - Math.abs(a) * 0.06})`;
    if (i === sel) els[i].classList.add('sel'); else els[i].classList.remove('sel');
  }
  wheelSel = sel;
}
let wheelRaf = 0;
wheel.addEventListener('scroll', () => { cancelAnimationFrame(wheelRaf); wheelRaf = requestAnimationFrame(updateWheel); }, { passive: true });
wheel.addEventListener('click', e => {
  const it = e.target.closest('.wheel-item');
  if (!it) return;
  const i = Number(it.dataset.i);
  if (i === wheelSel) openEdit(wheelItems[i].id);
  else wheel.scrollTo({ top: i * ROW_H, behavior: 'smooth' });
});

/* ===================== Modifica / aggiungi pagamento ===================== */
let ed = null;
buildMethodButtons($('editMethods'), nome => { if (ed) { ed.method = nome; renderEdit(); } });
function openEdit(id, preset) {
  if (id) {
    const p = db.payments.find(x => x.id === id);
    if (!p) return;
    ed = { id, day: p.day, cents: p.cents, method: p.method, oldMethod: p.method, pax: p.pax || null, note: p.note || '', time: fmtTime(p.ts) };
  } else {
    const ps = paymentsOf(preset.day);
    const time = preset.day === todayKey() ? fmtTime(Date.now()) : (ps.length ? fmtTime(ps[ps.length - 1].ts) : '21:00');
    ed = { id: null, day: preset.day, cents: preset.cents || 0, method: preset.method || null, pax: preset.pax || null, note: preset.note || '', time, fromEntry: !!preset.fromEntry };
  }
  $('editTitle').textContent = (ed.id ? 'Modifica pagamento' : 'Nuovo pagamento') + ' · ' + fmtDate(ed.day);
  $('editDelete').textContent = ed.id ? 'Elimina' : 'Annulla';
  $('editTime').value = ed.time;
  renderEdit();
  openSheet($('editSheet'));
}
function renderEdit() {
  $('editAmount').innerHTML = `${fmtCents(ed.cents)} €` +
    (xlOn() && ed.pax ? ` <span class="pax-badge">${ed.pax}${personSvg}</span>` : '');
  const n = $('editNote');
  n.classList.toggle('has', !!ed.note);
  n.innerHTML = noteSvg + `<span>${ed.note ? esc(ed.note) : 'Aggiungi una nota'}</span>`;
  const box = $('editMethods');
  // pagamento con un metodo tolto dal Menu: mostra anche quel metodo, così si vede ed è già scelto
  box.querySelectorAll('.method-btn.old').forEach(b => b.remove());
  const tolto = ed.oldMethod && !metodi().some(m => m.nome === ed.oldMethod) ? ed.oldMethod : null;
  if (tolto) {
    const m = methodInfo(tolto);
    const b = document.createElement('button');
    b.className = 'method-btn old';
    b.dataset.m = m.nome;
    b.textContent = m.nome;
    b.style.setProperty('--m-bg', rgba(m.colore, .30));
    b.style.setProperty('--m-bg-strong', rgba(m.colore, .55));
    b.style.setProperty('--m-border', m.bordo);
    b.addEventListener('click', () => { if (ed) { ed.method = tolto; renderEdit(); } });
    box.appendChild(b);
  }
  box.classList.toggle('has-sel', !!ed.method);
  box.querySelectorAll('.method-btn').forEach(b => b.classList.toggle('sel', b.dataset.m === ed.method));
  $('editSave').disabled = !(ed.cents > 0 && ed.method);
  $('editSave').style.opacity = $('editSave').disabled ? .4 : 1;
}
$('editAmount').addEventListener('click', () => openKeypad({
  title: 'Importo',
  get: () => ed.cents,
  set: v => { ed.cents = v; renderEdit(); },
  pax: { get: () => ed.pax || null, set: v => { ed.pax = v; renderEdit(); } },
  note: { get: () => ed.note || '', set: v => { ed.note = v; renderEdit(); } },
}));
$('editNote').addEventListener('click', async () => {
  if (!ed) return;
  const txt = await editNote('Nota sulla corsa', ed.note);
  if (txt !== null && ed) { ed.note = txt; renderEdit(); }
});
$('editTime').addEventListener('change', e => { if (ed && e.target.value) ed.time = e.target.value; });
$('editSave').addEventListener('click', () => {
  if (!ed || !(ed.cents > 0 && ed.method)) return;
  const ts = tsFromDayTime(ed.day, ed.time);
  let focus;
  if (ed.id) {
    const p = db.payments.find(x => x.id === ed.id);
    Object.assign(p, { cents: ed.cents, method: ed.method, ts, day: workDayOf(ts) });
    if (xlOn()) { if (ed.pax) p.pax = ed.pax; else delete p.pax; }   // con XL spenta il dato resta com'era
    if (ed.note) p.note = ed.note; else delete p.note;
    focus = p.id;
  } else {
    const p = { id: uid(), cents: ed.cents, method: ed.method, ts, day: workDayOf(ts) };
    if (xlOn() && ed.pax) p.pax = ed.pax;
    if (ed.note) p.note = ed.note;
    db.payments.push(p); focus = p.id;
    if (ed.fromEntry) entry = { cents: 0, method: null };
  }
  save();
  closeSheet($('editSheet'));
  renderAll(focus);
});
$('editDelete').addEventListener('click', async () => {
  if (!ed) return;
  if (ed.id) {
    const id = ed.id;
    const p = db.payments.find(x => x.id === id);
    if (!p) return;
    const yes = await ask(`Eliminare il pagamento di ${fmtEuro(p.cents)} (${p.method}) delle ${fmtTime(p.ts)}?`, { ok: 'Elimina', danger: true });
    if (!yes) return;
    db.payments = db.payments.filter(x => x.id !== id); save();
  }
  closeSheet($('editSheet'));
  renderAll();
});

/* ===================== Grafici e blocchi riutilizzabili ===================== */
function methodBlock(ps) {
  const total = sum(ps);
  const rows = byMethod(ps).filter(m => m.count > 0 || metodi().some(x => x.nome === m.nome));
  const bar = rows.filter(m => m.cents > 0)
    .map(m => `<i style="flex:${m.cents};background:${m.bordo}"></i>`).join('');
  return `<div class="stackbar">${bar}</div>` + rows.map(m => `
    <div class="mrow ${m.cents ? '' : 'zero'}">
      <i class="dot" style="background:${m.bordo}"></i>
      <span class="name">${esc(m.nome)}<small>${m.count ? m.count + '×' : ''}</small></span>
      <span class="val">${fmtEuro(m.cents)}<small>${total ? Math.round(m.cents / total * 100) + '%' : ''}</small></span>
    </div>`).join('');
}

function donut(ps) {
  const total = sum(ps);
  if (!total) return '';
  const r = 70, c = 2 * Math.PI * r;
  let off = 0;
  const segs = byMethod(ps).filter(m => m.cents > 0).map(m => {
    const len = m.cents / total * c;
    const s = `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${m.bordo}" stroke-width="26"
      stroke-dasharray="${Math.max(len - 2, 0.5)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 100 100)"/>`;
    off += len;
    return s;
  }).join('');
  return `<svg class="chart" viewBox="0 0 200 200" style="max-width:220px;margin:0 auto">${segs}
    <text x="100" y="94" text-anchor="middle" style="font-size:13px">Totale</text>
    <text x="100" y="119" text-anchor="middle" style="font-size:22px;fill:#f5f5f7;font-weight:700">${fmtEuro(total)}</text></svg>`;
}

// Barre impilate per giorno (o per mese se il periodo è lungo)
function barChart(from, to, ps, width) {
  const days = [];
  for (let k = from; k <= to; k = addDays(k, 1)) days.push(k);
  let buckets;
  if (days.length > 62) {
    const map = new Map();
    days.forEach(k => { const mk = k.slice(0, 7); if (!map.has(mk)) map.set(mk, []); });
    buckets = [...map.keys()].map(mk => ({
      label: parseYmd(mk + '-01').toLocaleDateString('it-IT', { month: 'short' }),
      ps: ps.filter(p => p.day.startsWith(mk)),
    }));
  } else {
    buckets = days.map(k => ({ label: String(parseYmd(k).getDate()), ps: ps.filter(p => p.day === k) }));
  }
  const H = 190, top = 24, bottom = 26, W = Math.max(260, width);
  const max = Math.max(...buckets.map(b => sum(b.ps)), 1);
  const slot = W / buckets.length, bw = Math.max(3, Math.min(28, slot * 0.7));
  const every = Math.ceil(buckets.length / 7);           // al massimo ~7 etichette sotto
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}">`;
  // linea tratteggiata al valore massimo, con l'importo sopra
  svg += `<line x1="0" x2="${W}" y1="${top}" y2="${top}" stroke="rgba(255,255,255,.14)" stroke-dasharray="3 4"/>`;
  svg += `<text x="0" y="${top - 7}">max ${fmtEuro(max)}</text>`;
  svg += `<line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" stroke="rgba(255,255,255,.14)"/>`;
  buckets.forEach((b, i) => {
    const x = i * slot + (slot - bw) / 2;
    let y = H - bottom;
    byMethod(b.ps).forEach(m => {
      if (!m.cents) return;
      const h = m.cents / max * (H - top - bottom);
      y -= h;
      svg += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(h - 1, 0.5)}" rx="2" fill="${m.bordo}"/>`;
    });
    if (i % every === 0) svg += `<text x="${x + bw / 2}" y="${H - 7}" text-anchor="middle">${b.label}</text>`;
  });
  return svg + '</svg>';
}

const penSvg = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>';
// stesse icone dell'interruttore del turno (index.html)
const taxiSvg = '<svg viewBox="0 0 24 24"><path d="M10 3.5h4v2h-4z"/><path d="M5.5 11l1.4-3.9A2.2 2.2 0 0 1 9 5.5h6a2.2 2.2 0 0 1 2.1 1.6l1.4 3.9"/><rect x="3.5" y="11" width="17" height="6" rx="2"/><path d="M7.5 14h.01M16.5 14h.01M6.5 17v2M17.5 17v2"/></svg>';
const flagSvg = '<svg viewBox="0 0 24 24"><path d="M6 21V3.5"/><path d="M6 4.5c2.5-1.3 4.5-1.3 6.5 0s4 1.3 6.5 0v8c-2.5 1.3-4.5 1.3-6.5 0s-4-1.3-6.5 0"/></svg>';
const clockLineSvg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
const noteSvg = '<svg viewBox="0 0 24 24"><path d="M5 4h14v10.5L13.5 20H5z"/><path d="M13.5 20v-5.5H19M8.5 9h7M8.5 12.5h4"/></svg>';
const pumpSvg = '<svg viewBox="0 0 24 24"><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M3 21h13M7 7h5M15 10h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V9l-3-3"/></svg>';

/* ----- Impostazioni: valori predefiniti (se l'utente non le ha mai toccate) ----- */
const SETTING_DEFAULTS = { swipeDay: true };
const setting = key => (key in db.settings ? !!db.settings[key] : !!SETTING_DEFAULTS[key]);

/* ----- Macchina XL: corse da 5 o 6 persone ----- */
const xlOn = () => !!db.settings.xl;
// omino stile profilo dei social
const personSvg = '<svg class="person" viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg>';
// con Macchina XL "pagamenti" si chiamano "corse"
const labelCorse = () => (xlOn() ? 'corse' : 'pagamenti');
// caselle con il numero di corse da 5 e da 6 persone
function paxKpis(ps) {
  if (!xlOn()) return '';
  const n5 = ps.filter(p => p.pax === 5).length, n6 = ps.filter(p => p.pax === 6).length;
  return `<div class="kpis two">
    <div class="kpi"><b>${n5}</b><span>da 5 ${personSvg}</span></div>
    <div class="kpi"><b>${n6}</b><span>da 6 ${personSvg}</span></div></div>`;
}
// scritta piccola sotto il totale quando gli importi sono al netto
const netNote = () => (netOn() ? '<div class="net-note">al netto delle commissioni</div>' : '');
const paxTag = p => (xlOn() && p.pax ? `<span class="pax-badge">${p.pax}${personSvg}</span>` : '');

/* ===================== Riepilogo giornata (TOT) ===================== */
function renderTotSheet() {
  const ps = paymentsOf(viewDay);
  const total = sum(ps);
  const hr = hourlyOf(viewDay);
  const fuel = db.fuel[viewDay] || 0;
  $('totSheetDate').textContent = '· ' + fmtDate(viewDay);
  // frecce solo se lo scorrimento è spento; niente giorni futuri
  const arrows = !setting('swipeDay');
  $('totPrev').hidden = $('totNext').hidden = !arrows;
  $('totNext').disabled = viewDay >= todayKey();
  let h = `<div class="big-total">${fmtEuro(total)}</div>` + netNote();
  if (fuel) h += `<div class="fuel-note">${pumpSvg} Benzina messa: ${fmtEuro(fuel)}</div>`;
  const dayNote = db.notes[viewDay];
  h += dayNote
    ? `<button class="day-note" id="dayNote">${noteSvg}<span>${esc(dayNote)}</span></button>`
    : `<button class="day-note-add" id="dayNote">+ Nota del giorno</button>`;
  h += `<div class="kpis">
    <div class="kpi"><b>${ps.length}</b><span>${labelCorse()}</span></div>
    <div class="kpi"><b>${hr ? fmtEuro(Math.round(hr.perHour)) : '—'}</b><span>media oraria</span></div>
    <div class="kpi"><b>${hr ? fmtHours(hr.hours) : '—'}</b><span>ore</span></div>
  </div>` + paxKpis(ps) + paceNoteHtml(viewDay);
  // Inizio/fine con la stessa icona dello schermo principale (taxi / bandierina);
  // orologio se l'orario è calcolato in automatico
  if (hr) h += `<button class="shift-note" id="totShift">
      <span class="shift-times">
        <span class="st go">Inizio ${fmtTime(hr.start)} ${hr.startManual ? taxiSvg : clockLineSvg}</span>
        ${hr.live
          ? '<span class="st stop live">Fine …</span>'   // turno in corso: la fine non c'è ancora
          : `<span class="st stop">Fine ${fmtTime(hr.end)} ${hr.endManual ? flagSvg : clockLineSvg}</span>`}
      </span>
      <span class="edit-link">${penSvg} modifica orari</span></button>`;
  h += `<div class="section-label">Per metodo</div>` + methodBlock(ps);
  h += `<div class="section-label">${xlOn() ? 'Corse' : 'Pagamenti'}</div>`;
  h += ps.length ? ps.slice().reverse().map(p => {
    const m = methodInfo(p.method);
    return `<button class="prow" data-id="${p.id}"><span class="time">${fmtTime(p.ts)}</span>
      <i class="dot" style="background:${m.bordo}"></i><span>${esc(p.method)} ${paxTag(p)}${p.note ? `<small class="prow-note">${esc(p.note)}</small>` : ''}</span>
      <span class="val">${fmtEuro(shown(p))}</span>${penSvg}</button>`;
  }).join('') : `<div class="empty-msg">${xlOn() ? 'Nessuna corsa' : 'Nessun pagamento'}</div>`;
  h += `<button class="secondary-btn add-btn" id="totAdd">+ Aggiungi ${xlOn() ? 'corsa' : 'pagamento'}</button>`;
  $('totSheetBody').innerHTML = h;
}
$('totSheetBody').addEventListener('click', e => {
  const row = e.target.closest('.prow');
  if (row) return openEdit(row.dataset.id);
  if (e.target.closest('#totAdd')) openEdit(null, { day: viewDay });
  if (e.target.closest('#totShift')) openShiftEdit(viewDay);
  if (e.target.closest('#dayNote')) editDayNote(viewDay);
});
$('totBtn').addEventListener('click', () => {
  const body = $('totSheetBody');                    // riparte sempre dritto (es. chiuso a metà scorrimento)
  body.style.transition = body.style.transform = body.style.opacity = '';
  renderTotSheet();
  openSheet($('totSheet'));
});

/* ----- Riepilogo: cambiare giorno scorrendo (o con le frecce) ----- */
// dir: -1 = giorno prima, +1 = giorno dopo. Il contenuto scivola di lato e rientra dall'altra parte.
function shiftTotDay(dir) {
  const nd = addDays(viewDay, dir);
  const body = $('totSheetBody');
  if (nd > todayKey()) {                       // oltre oggi non si va: piccolo rimbalzo
    body.style.transition = 'transform .25s';
    body.style.transform = '';
    return;
  }
  body.style.transition = 'transform .16s ease-in, opacity .16s';
  body.style.transform = `translateX(${dir > 0 ? -100 : 100}%)`;
  body.style.opacity = '0';
  setTimeout(() => {
    viewDay = nd;
    renderAll();                                // aggiorna anche la schermata principale
    body.scrollTop = 0;
    body.style.transition = 'none';
    body.style.transform = `translateX(${dir > 0 ? 40 : -40}%)`;
    void body.offsetWidth;
    body.style.transition = 'transform .22s ease-out, opacity .22s';
    body.style.transform = '';
    body.style.opacity = '';
  }, 160);
}
$('totPrev').addEventListener('click', () => shiftTotDay(-1));
$('totNext').addEventListener('click', () => shiftTotDay(1));
(() => {
  const body = $('totSheetBody');
  let x0 = null, y0 = 0, t0 = 0, dx = 0, horiz = false;
  body.addEventListener('touchstart', e => {
    if (!setting('swipeDay') || e.touches.length !== 1) { x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); dx = 0; horiz = false;
  }, { passive: true });
  body.addEventListener('touchmove', e => {
    if (x0 === null) return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!horiz) {
      if (Math.abs(mx) < 12 && Math.abs(my) < 12) return;
      if (Math.abs(mx) < Math.abs(my) * 1.3) { x0 = null; return; }   // movimento verticale: è uno scroll
      horiz = true; body.style.transition = 'none';
    }
    dx = mx;
    // verso il futuro oltre oggi: resistenza (si muove poco)
    const blocked = dx < 0 && viewDay >= todayKey();
    body.style.transform = `translateX(${blocked ? dx / 4 : dx}px)`;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  const end = () => {
    if (x0 === null || !horiz) { x0 = null; return; }
    x0 = null;
    const fast = Math.abs(dx) / Math.max(1, Date.now() - t0) > 0.4;
    if (Math.abs(dx) > 70 || (fast && Math.abs(dx) > 30)) shiftTotDay(dx < 0 ? 1 : -1);
    else { body.style.transition = 'transform .2s'; body.style.transform = ''; }
  };
  body.addEventListener('touchend', end);
  body.addEventListener('touchcancel', end);
})();

/* ===================== Calendario ===================== */
let calMonth = null;
function renderCal() {
  const { y, m } = calMonth;
  $('calTitle').textContent = new Date(y, m, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  const totals = {};
  db.payments.forEach(p => { totals[p.day] = (totals[p.day] || 0) + shown(p); });
  // 8) colore di ogni giorno rispetto alla media giornaliera (esclusa la giornata in corso)
  const past = Object.keys(totals).filter(k => k !== todayKey());
  const avgDay = past.length >= 3 ? past.reduce((t, k) => t + totals[k], 0) / past.length : 0;
  const level = k => {
    if (!avgDay || !totals[k] || k === todayKey()) return '';
    const r = totals[k] / avgDay;
    return r < 0.7 ? 'lv1' : r < 0.9 ? 'lv2' : r <= 1.25 ? 'lv3' : 'lv4';
  };
  // giorni con almeno una nota (su una corsa o sulla giornata): pallino tipo notifica
  const noted = new Set([...db.payments.filter(p => p.note).map(p => p.day), ...Object.keys(db.notes)]);
  const first = new Date(y, m, 1);
  const lead = (first.getDay() + 6) % 7;                 // lunedì = 0
  const nDays = new Date(y, m + 1, 0).getDate();
  const today = todayKey();
  let h = '<span></span>'.repeat(lead);
  for (let d = 1; d <= nDays; d++) {
    const k = ymd(new Date(y, m, d));
    const cls = ['cal-day', totals[k] ? 'has' : '', k === today ? 'today' : '', k === viewDay ? 'view' : '', k > today ? 'future' : '', noted.has(k) ? 'noted' : '', level(k)].join(' ');
    h += `<button class="${cls}" data-k="${k}" ${k > today ? 'disabled' : ''}>${d}<small>${totals[k] ? fmtShort(totals[k]) : ''}</small></button>`;
  }
  $('calGrid').innerHTML = h;
  $('calLegend').hidden = !avgDay;
  if (avgDay) $('calLegend').innerHTML = `<span class="avg">Media giornaliera ${fmtEuroInt(avgDay)}</span>
    <span><i style="background:rgba(255,69,58,.6)"></i>molto sotto</span><span><i style="background:rgba(255,214,10,.55)"></i>sotto</span>
    <span><i style="background:rgba(52,199,89,.5)"></i>in media</span><span><i style="background:#1d7a3a"></i>molto sopra</span>`;
  renderCalGoal();
}
function renderCalGoal() {
  const m = `${calMonth.y}-${pad2(calMonth.m + 1)}`, goal = goalFor(m), b = $('calGoal');
  b.className = 'cal-goal' + (goal ? '' : ' empty');
  if (!goal) { b.innerHTML = `+ Imposta spese mensili di ${monthName(m)}`; return; }
  const tot = monthTotal(m), done = tot >= goal, diff = tot - goal;
  b.classList.toggle('done', done);
  // a destra: quanto sei sopra le spese (+) o quanto manca (−)
  b.innerHTML = `<span class="row"><span>Spese di ${monthName(m)}: ${fmtEuro(goal)}</span>
      <span class="goal-diff ${done ? 'up' : 'down'}">${done ? '+' : '−'}${fmtEuro(Math.abs(diff))} ${penSvg}</span></span>
    <i><i style="width:${Math.min(100, tot / goal * 100)}%"></i></i>`;
}
/* ----- Voci delle spese mensili (affitto, radio, cooperativa…) ----- */
// Importi, nomi, voci aggiunte o tolte si salvano subito; le spunte (ge.items[].on) solo con "Salva".
let ge = null;
const checkSvg = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const goalDirty = () => goalItemsFor(ge.m).some((x, i) => x.on !== ge.items[i].on);
function openGoalSheet(m) {
  ge = { m, items: goalItemsFor(m) };
  showGoalSheet();
}
function showGoalSheet() {
  $('goalTitle').textContent = `Spese di ${monthName(ge.m)}`;
  renderGoalItems();
  $('goalSheet')._onClose = async () => {          // chiuso senza "Salva"
    if (!goalDirty()) { ge = null; return; }
    const keep = await ask('Non hai salvato le spunte.', { ok: 'Continua', cancel: 'Non salvare' });
    if (keep) showGoalSheet(); else ge = null;
  };
  openSheet($('goalSheet'));
}
// Salva subito una modifica alle voci, senza perdere le spunte non ancora salvate
function applyGoalEdit(onward, fn) {
  const ticks = new Map(ge.items.map(x => [x.id, x.on]));
  editGoal(ge.m, onward, fn);
  ge.items = goalItemsFor(ge.m).map(x => ({ ...x, on: ticks.has(x.id) ? ticks.get(x.id) : true }));
  renderGoalItems();
  renderCal();
  renderAll();
}
function renderGoalTotal() { $('goalTotal').textContent = fmtEuro(goalItemsSum(ge.items)); }
function renderGoalItems() {
  $('goalList').innerHTML = ge.items.map((x, i) => `
    <div class="goal-row ${x.on ? 'on' : ''}" data-i="${i}">
      <button class="goal-check" data-act="toggle" role="checkbox" aria-checked="${x.on}" aria-label="Conta ${esc(x.name)} in questo mese">${checkSvg}</button>
      <input class="name-input" value="${esc(x.name)}" maxlength="24" autocomplete="off" autocapitalize="sentences" aria-label="Nome">
      <button class="goal-amount" data-act="amount" aria-label="Importo di ${esc(x.name)}">${fmtEuro(x.cents)}</button>
      <button class="icon-btn del" data-act="del" aria-label="Togli">${trashSvg}</button>
    </div>`).join('') + '<button class="secondary-btn add-btn" data-act="add">+ Aggiungi voce</button>';
  renderGoalTotal();
}
$('goalList').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b || !ge) return;
  const row = b.closest('.goal-row'), x = row && ge.items[Number(row.dataset.i)], act = b.dataset.act;
  if (act === 'toggle') {
    x.on = !x.on;
    row.classList.toggle('on', x.on);
    b.setAttribute('aria-checked', x.on);
    renderGoalTotal();
  } else if (act === 'amount') {
    let val = x.cents;
    const set = onward => () => applyGoalEdit(onward, items => items.forEach(y => { if (y.id === x.id) y.cents = val; }));
    openKeypad({
      title: x.name, euro: true,
      get: () => val, set: v => { val = v; },
      actions: [{ label: 'Solo questo mese', run: set(false) }, { label: 'Da ora in avanti', run: set(true) }],
    });
  } else if (act === 'del') {
    const yes = await ask(`Togliere "${x.name}" da ${monthName(ge.m)} in poi? Se non la paghi solo questo mese, basta togliere la spunta.`, { ok: 'Togli', danger: true });
    if (yes && ge) applyGoalEdit(true, (items, k) => { db.goalItems[k] = items.filter(y => y.id !== x.id); });
  } else {
    // la voce nuova entra senza spunta in tutti i mesi da qui in poi: con "Salva" si sceglie dove conta
    const id = uid();
    applyGoalEdit(true, items => items.push({ id, name: 'Nuova voce', cents: 0, on: false }));
    const inp = $('goalList').querySelector(`.goal-row[data-i="${ge.items.length - 1}"] .name-input`);
    inp.focus(); inp.select();
  }
});
$('goalList').addEventListener('change', e => {      // nome cambiato: vale da questo mese in poi
  const x = ge && ge.items[Number(e.target.closest('.goal-row').dataset.i)];
  if (!x) return;
  const name = e.target.value.trim().replace(/\s+/g, ' ');
  e.target.value = name || x.name;
  if (!name || name === x.name) return;
  x.name = name;                                     // senza ridisegnare: il tocco che chiude la tastiera resta valido
  editGoal(ge.m, true, items => items.forEach(y => { if (y.id === x.id) y.name = name; }));
});
$('goalList').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
$('goalSave').addEventListener('click', async () => {
  if (!ge) return;
  if (goalDirty()) {
    const pick = await choose(`Spese di ${monthName(ge.m)}: ${fmtEuro(goalItemsSum(ge.items))}. Per quali mesi valgono le spunte?`, [
      { label: 'Solo questo mese' },
      { label: 'Questo mese e i successivi' },
    ]);
    if (pick === null) return;                       // resta aperta la lista
    const ticks = new Map(ge.items.map(x => [x.id, x.on]));
    applyGoalEdit(pick === 1, items => items.forEach(y => { if (ticks.has(y.id)) y.on = ticks.get(y.id); }));
  }
  closeSheet($('goalSheet'));
});
$('calGoal').addEventListener('click', () => openGoalSheet(`${calMonth.y}-${pad2(calMonth.m + 1)}`));
function shiftCal(dir) { const d = new Date(calMonth.y, calMonth.m + dir, 1); calMonth = { y: d.getFullYear(), m: d.getMonth() }; renderCal(); }
$('calPrev').addEventListener('click', () => shiftCal(-1));
$('calNext').addEventListener('click', () => shiftCal(1));
$('calGrid').addEventListener('click', e => {
  const b = e.target.closest('.cal-day');
  if (!b || b.disabled) return;
  viewDay = b.dataset.k;
  closeSheet($('calSheet'));
  renderAll();
});
$('calToday').addEventListener('click', () => { viewDay = todayKey(); closeSheet($('calSheet')); renderAll(); });
$('dateBtn').addEventListener('click', () => {
  const d = parseYmd(viewDay);
  calMonth = { y: d.getFullYear(), m: d.getMonth() };
  renderCal();
  openSheet($('calSheet'));
});
$('todayBtn').addEventListener('click', () => { viewDay = todayKey(); renderAll(); });

/* ===================== Selettore periodo ===================== */
function PeriodPicker(container, defaultMode, onChange) {
  const st = { mode: defaultMode, anchor: todayKey(), from: addDays(todayKey(), -6), to: todayKey() };
  const modes = [['day', 'Giorno'], ['week', 'Settimana'], ['month', 'Mese'], ['year', 'Anno'], ['range', 'Periodo']];
  function range() {
    const a = parseYmd(st.anchor);
    if (st.mode === 'day') return [st.anchor, st.anchor];
    if (st.mode === 'week') { const mon = addDays(st.anchor, -((a.getDay() + 6) % 7)); return [mon, addDays(mon, 6)]; }
    if (st.mode === 'month') return [ymd(new Date(a.getFullYear(), a.getMonth(), 1)), ymd(new Date(a.getFullYear(), a.getMonth() + 1, 0))];
    if (st.mode === 'year') return [`${a.getFullYear()}-01-01`, `${a.getFullYear()}-12-31`];
    return st.from <= st.to ? [st.from, st.to] : [st.to, st.from];
  }
  function label() {
    const [f, t] = range();
    const short = k => parseYmd(k).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
    if (st.mode === 'day') return parseYmd(f).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
    if (st.mode === 'week') return `${short(f)} – ${short(t)} ${parseYmd(t).getFullYear()}`;
    if (st.mode === 'year') return String(parseYmd(f).getFullYear());
    return parseYmd(f).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  }
  function shift(dir) {
    if (st.mode === 'day') st.anchor = addDays(st.anchor, dir);
    else if (st.mode === 'week') st.anchor = addDays(st.anchor, 7 * dir);
    else if (st.mode === 'year') { const a = parseYmd(st.anchor); st.anchor = ymd(new Date(a.getFullYear() + dir, 0, 1)); }
    else { const a = parseYmd(st.anchor); st.anchor = ymd(new Date(a.getFullYear(), a.getMonth() + dir, 1)); }
    render(); onChange();
  }
  function render() {
    let h = `<div class="seg">${modes.map(([v, l]) => `<button data-v="${v}" class="${st.mode === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    if (st.mode === 'range') {
      h += `<div class="period-range"><label>Dal<input type="date" data-f="from" value="${st.from}"></label>
            <label>Al<input type="date" data-f="to" value="${st.to}"></label></div>`;
    } else {
      h += `<div class="period-nav"><button class="icon-btn" data-d="-1"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
            <span>${label()}</span><button class="icon-btn" data-d="1"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></div>`;
    }
    container.innerHTML = h;
  }
  container.addEventListener('click', e => {
    const m = e.target.closest('.seg button');
    if (m) { st.mode = m.dataset.v; render(); onChange(); return; }
    const d = e.target.closest('[data-d]');
    if (d) shift(Number(d.dataset.d));
  });
  container.addEventListener('change', e => {
    const f = e.target.dataset.f;
    if (f && e.target.value) { st[f] = e.target.value; onChange(); }
  });
  render();
  return { range, render, mode: () => st.mode, reset() { st.anchor = todayKey(); render(); } };
}

/* ===================== Ritmo del giorno (freccia accanto al Tot) ===================== */
// Ritmo = € all'ora del giorno, confrontato con la media oraria del mese (giorni lavorati, escluso questo).
// A turno in corso le ore arrivano fino ad adesso, così il ritmo è giusto in ogni momento della serata.
// Primo giorno di lavoro del mese: si confronta con il mese passato.
function paceOf(day) {
  const ps = paymentsOf(day);
  if (!ps.length) return null;
  const hr = hourlyOf(day);
  let hours = hr.hours;
  if (day === todayKey() && openShiftDay() === day) hours = Math.max(hours, (Date.now() - hr.start) / 3600000);
  if (hours < 0.5) return null;                       // troppo presto per dire qualcosa
  const rate = sum(ps) / hours;
  const m = monthOf(day), a = parseYmd(m + '-01');
  const monthEnd = ymd(new Date(a.getFullYear(), a.getMonth() + 1, 0));
  // riferimento: gli altri giorni lavorati del mese (basta anche uno: il 2° giorno si confronta col 1°)
  let ref = workedDaysIn(m + '-01', monthEnd).filter(d => d !== day && d !== todayKey());
  let label = ref.length === 1 ? 'primo giorno del mese' : 'media del mese';
  if (!ref.length) {                                  // primo giorno di lavoro del mese: mese passato
    const pf = ymd(new Date(a.getFullYear(), a.getMonth() - 1, 1)), pt = ymd(new Date(a.getFullYear(), a.getMonth(), 0));
    ref = workedDaysIn(pf, pt);
    label = `media di ${monthName(pf.slice(0, 7))}`;
  }
  if (!ref.length) return null;                       // nessun dato con cui confrontare
  const refCents = ref.reduce((t, d) => t + sum(paymentsOf(d)), 0);
  const refHours = ref.reduce((t, d) => t + hourlyOf(d).hours, 0);
  const refRate = refCents / refHours;
  return { rate, refRate, ratio: rate / refRate, label };
}
// colore continuo: rosso (molto sotto) → giallo (in media) → verde (molto sopra)
const paceColor = r => `hsl(${Math.max(0, Math.min(120, 60 + (r - 1) * 120))}, 85%, 55%)`;   // −50% rosso, media giallo, +50% verde
function renderPaceArrow() {
  const a = $('paceArrow'), p = paceOf(viewDay);
  a.toggleAttribute('hidden', !p);   // è un'icona SVG: "hidden" va impostato come attributo
  if (!p) return;
  // dritta in media, inclinata fino a 60° (circa ±50% rispetto alla media)
  const angle = Math.max(-60, Math.min(60, (1 - p.ratio) * 120));
  a.style.transform = `rotate(${angle}deg)`;
  a.style.color = paceColor(p.ratio);
}
function paceNoteHtml(day) {
  const p = paceOf(day);
  if (!p) return '';
  const pct = Math.round((p.ratio - 1) * 100);
  return `<p class="pace-note">Ritmo <b style="color:${paceColor(p.ratio)}">${fmtEuroInt(p.rate)}/h</b> · ${p.label} ${fmtEuroInt(p.refRate)}/h
    (<b style="color:${paceColor(p.ratio)}">${pct > 0 ? '+' : ''}${pct}%</b>)</p>`;
}

/* ===================== Statistiche ===================== */
const GIORNI = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const GIORNI_LUNGHI = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
const weekdayOf = day => (parseYmd(day).getDay() + 6) % 7;            // lunedì = 0
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
const fmtEuroInt = c => fmtEuro(Math.round(c / 100) * 100);       // arrotondato all'euro
const workedDaysIn = (from, to) => [...new Set(paymentsBetween(from, to).map(p => p.day))];

// 3) Confronto con il periodo precedente. Se il periodo è in corso si confronta
//    "allo stesso punto" (es. 1–10 novembre con 1–10 ottobre).
function comparison(mode, from, to) {
  const today = todayKey();
  let cur = [from, to], prev, label;
  const live = from <= today && today <= to;
  if (mode === 'day') {
    if (from === today) return null;            // giornata in corso: il confronto non avrebbe senso
    const days = workedDaysIn(addDays(from, -28), addDays(from, -1));
    if (!days.length) return null;
    const avg = sum(paymentsBetween(addDays(from, -28), addDays(from, -1))) / days.length;
    return { now: sum(paymentsOf(from)), before: avg, label: 'rispetto alla tua media giornaliera' };
  }
  if (mode === 'week') {
    prev = [addDays(from, -7), addDays(to, -7)];
    label = live ? 'rispetto allo stesso punto della settimana prima' : 'rispetto alla settimana prima';
  } else if (mode === 'month') {
    const a = parseYmd(from);
    const pf = ymd(new Date(a.getFullYear(), a.getMonth() - 1, 1)), pt = ymd(new Date(a.getFullYear(), a.getMonth(), 0));
    prev = [pf, pt];
    const pm = parseYmd(pf).toLocaleDateString('it-IT', { month: 'long' });
    label = live ? `rispetto agli stessi giorni di ${pm}` : `rispetto ${aMese(pm)}`;
  } else if (mode === 'year') {
    const y = parseYmd(from).getFullYear() - 1;
    prev = [`${y}-01-01`, `${y}-12-31`];
    label = live ? `rispetto allo stesso punto del ${y}` : `rispetto al ${y}`;
  } else {
    const n = daysBetween(from, to) + 1;
    prev = [addDays(from, -n), addDays(from, -1)];
    label = `rispetto ai ${n} giorni prima`;
  }
  if (live) {
    // periodo in corso: confronto fino a ieri (la giornata in corso falserebbe la percentuale)
    if (from === today) return null;
    const n = daysBetween(from, today) - 1;
    cur = [from, addDays(today, -1)];
    const cut = addDays(prev[0], n);
    prev = [prev[0], cut < prev[1] ? cut : prev[1]];
  }
  const before = sum(paymentsBetween(prev[0], prev[1]));
  if (!before) return null;
  return { now: sum(paymentsBetween(cur[0], cur[1])), before, label };
}
function comparisonHtml(c) {
  if (!c) return '';
  const pct = Math.round((c.now - c.before) / c.before * 100);
  const cls = pct > 0 ? 'up' : pct < 0 ? 'down' : 'same';
  const arrow = pct > 0 ? '▲' : pct < 0 ? '▼' : '=';
  return `<div class="cmp ${cls}">${arrow} ${pct > 0 ? '+' : ''}${pct}% ${c.label} <small>(${fmtEuroInt((c.before))})</small></div>`;
}

// 1) Ore che rendono di più: € incassati per ogni ora di lavoro, in media sui giorni lavorati
const ORDINE_ORE = [...Array(24)].map((_, i) => (i + ORA_CAMBIO_GIORNO) % 24);   // dalle 4 alle 3 di notte
// Ogni corsa si registra a fine corsa: il suo incasso viene distribuito sul tempo che l'ha prodotta,
// cioè dalla corsa precedente (o dall'inizio del turno) fino alla registrazione. Così l'ultima ora
// del turno non riceve tutto l'incasso in pochi minuti.
function hoursStats(days, ps) {
  const cents = Array(24).fill(0), worked = Array(24).fill(0);
  const slotOf = (d, h) => tsFromDayTime(d, `${pad2(h)}:00`);
  // aggiunge "amount" alla fascia oraria in proporzione al tempo [t0, t1] che cade in ciascuna ora
  const spread = (d, t0, t1, add) => {
    for (let h = 0; h < 24; h++) {
      const st = slotOf(d, h), ov = Math.min(st + 3600000, t1) - Math.max(st, t0);
      if (ov > 0) add(h, ov);
    }
  };
  days.forEach(d => {
    const hr = hourlyOf(d);
    if (!hr) return;
    spread(d, hr.start, hr.end, (h, ov) => { worked[h] += ov / 3600000; });   // ore lavorate per fascia
    let prev = hr.start;
    ps.filter(p => p.day === d).sort(byTs).forEach(p => {
      const t0 = Math.min(prev, p.ts), len = p.ts - t0;
      if (len < 60000) cents[new Date(p.ts).getHours()] += shown(p);          // registrata nello stesso minuto
      else spread(d, t0, p.ts, (h, ov) => { cents[h] += shown(p) * ov / len; });
      prev = Math.max(prev, p.ts);
    });
  });
  // una fascia compare solo con almeno mezz'ora di lavoro in totale (pochi minuti darebbero valori assurdi)
  const rows = ORDINE_ORE.map(h => ({ h, perHour: worked[h] >= 0.5 ? cents[h] / worked[h] : null }));
  const used = rows.map((r, i) => (r.perHour !== null ? i : -1)).filter(i => i >= 0);
  if (!used.length) return null;
  return rows.slice(used[0], used[used.length - 1] + 1);
}
// Barre semplici, una per voce (centesimi); la barra "hi" è evidenziata in giallo
function simpleBars(items, width, opts = {}) {
  const H = 170, top = 22, bottom = 24, W = Math.max(260, width);
  const max = Math.max(...items.map(i => i.value || 0), 1);
  const slot = W / items.length, bw = Math.max(4, Math.min(30, slot * 0.68));
  const every = opts.every || 1;
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}">`;
  svg += `<line x1="0" x2="${W}" y1="${top}" y2="${top}" stroke="rgba(255,255,255,.14)" stroke-dasharray="3 4"/>`;
  svg += `<text x="0" y="${top - 7}">max ${fmtEuroInt(max)}${opts.unit || ''}</text>`;
  svg += `<line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" stroke="rgba(255,255,255,.14)"/>`;
  items.forEach((it, i) => {
    const x = i * slot + (slot - bw) / 2;
    if (it.value) {
      const bh = it.value / max * (H - top - bottom);
      svg += `<rect x="${x}" y="${H - bottom - bh}" width="${bw}" height="${Math.max(bh, 1)}" rx="3" fill="${it.hi ? '#ffd60a' : 'rgba(255,255,255,.35)'}"/>`;
    }
    if (i % every === 0) svg += `<text x="${x + bw / 2}" y="${H - 7}" text-anchor="middle">${it.label}</text>`;
  });
  return svg + '</svg>';
}
function hoursBlock(days, ps, width) {
  const rows = hoursStats(days, ps);
  if (!rows) return '';
  const best = rows.reduce((a, b) => ((b.perHour || 0) > (a.perHour || 0) ? b : a));
  const items = rows.map(r => ({ label: String(r.h), value: r.perHour, hi: r === best }));
  return `<div class="section-label">Ore che rendono di più</div>`
    + simpleBars(items, width, { unit: '/h', every: rows.length > 12 ? 2 : 1 })
    + `<p class="stat-note">Ora migliore: <b>${pad2(best.h)}–${pad2((best.h + 1) % 24)}</b> · ${fmtEuroInt((best.perHour))} all'ora in media</p>`;
}

// 2) Giorni della settimana: incasso medio e media oraria per ogni giorno
function weekdayBlock(days, ps, width) {
  const stats = GIORNI.map((_, i) => {
    const ds = days.filter(d => weekdayOf(d) === i);
    if (!ds.length) return { n: 0 };
    const tot = sum(ps.filter(p => ds.includes(p.day)));
    const hours = ds.reduce((t, d) => t + hourlyOf(d).hours, 0);
    return { n: ds.length, avg: tot / ds.length, perHour: tot / hours };
  });
  if (stats.filter(x => x.n).length < 2) return '';
  const best = stats.reduce((a, b, i) => ((b.avg || 0) > (stats[a].avg || 0) ? i : a), 0);
  const bh = stats.reduce((a, b, i) => ((b.perHour || 0) > (stats[a].perHour || 0) ? i : a), 0);
  const items = stats.map((x, i) => ({ label: GIORNI[i], value: x.avg || null, hi: i === best }));
  return `<div class="section-label">Giorni della settimana</div>`
    + simpleBars(items, width)
    + `<p class="stat-note">Incasso medio più alto: <b>${GIORNI_LUNGHI[best]}</b> · ${fmtEuroInt((stats[best].avg))}<br>
       Media oraria più alta: <b>${GIORNI_LUNGHI[bh]}</b> · ${fmtEuroInt((stats[bh].perHour))}/h</p>`;
}

// 4) Previsione di fine mese (solo per il mese in corso)
function plannedWorkdays(m) {
  if (db.workdays[m]) return { n: db.workdays[m], set: true };
  const a = parseYmd(m + '-01');
  const pf = ymd(new Date(a.getFullYear(), a.getMonth() - 1, 1)), pt = ymd(new Date(a.getFullYear(), a.getMonth(), 0));
  const last = workedDaysIn(pf, pt).length;
  return { n: last || 22, set: false };          // stima: i giorni lavorati il mese scorso
}
function forecastBlock(m) {
  const today = todayKey();
  if (monthOf(today) !== m) return '';
  const from = m + '-01', ps = paymentsBetween(from, today), worked = workedDaysIn(from, today).length;
  if (!worked) return '';
  const total = sum(ps), avgDay = total / worked;
  const t = parseYmd(today), monthEnd = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  const todayWorked = paymentsOf(today).length > 0;
  const calLeft = monthEnd - t.getDate() + (todayWorked ? 0 : 1);   // giorni di calendario ancora disponibili
  const plan = plannedWorkdays(m), remaining = Math.max(0, Math.min(plan.n - worked, calLeft));
  const projected = total + remaining * avgDay;
  let goalHtml = '';
  const goal = goalFor(m);
  if (goal) {
    if (total >= goal) goalHtml = `<div class="fc-goal ok"><b>Spese già coperte ✓</b></div>`;
    else {
      const need = goal - total, daysNeeded = Math.ceil(need / avgDay);
      if (daysNeeded > remaining) {
        goalHtml = `<div class="fc-goal">A questo ritmo per coprire le spese (${fmtEuro(goal)}) mancherebbero circa <b>${fmtEuroInt((goal - projected))}</b></div>`;
      } else {
        // i giorni di lavoro rimasti, distribuiti sui giorni di calendario rimasti
        const ahead = Math.max(1, Math.ceil(daysNeeded * calLeft / Math.max(remaining, 1))) - (todayWorked ? 0 : 1);
        const lbl = parseYmd(addDays(today, ahead)).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' });
        goalHtml = `<div class="fc-goal">Le spese (${fmtEuro(goal)}) le copri verso il <b>${lbl}</b></div>`;
      }
    }
  }
  return `<div class="section-label">Previsione di fine mese</div>
    <div class="forecast">
      <div class="fc-big">≈ ${fmtEuro(Math.round(projected / 1000) * 1000)}<small>a questo ritmo (${fmtEuroInt((avgDay))} per giorno lavorato)</small></div>
      <button class="fc-days" id="fcDays"><span>Giorni di lavoro questo mese</span><span>${plan.n}${plan.set ? '' : ' (stima)'} · fatti ${worked} ${penSvg}</span></button>
      ${goalHtml}
    </div>`;
}
$('statsBody').addEventListener('click', e => {
  if (!e.target.closest('#fcDays')) return;
  const m = monthOf(todayKey());
  let n = plannedWorkdays(m).n;
  openKeypad({
    title: `Giorni di lavoro ${aMese(monthName(m))}`, euro: true, max: 31,
    get: () => n * 100,
    set: v => { n = Math.round(v / 100); },
    fmt: v => { const g = Math.round(v / 100); return `${g} ${g === 1 ? 'giorno' : 'giorni'}`; },
    onDone: () => {
      if (n) db.workdays[m] = n; else delete db.workdays[m];   // 0 = torna alla stima
      save();
      renderStats();
    },
  });
});

const statsPicker = PeriodPicker($('statsPicker'), 'week', renderStats);
function renderStats() {
  const [from, to] = statsPicker.range();
  const ps = paymentsBetween(from, to);
  const body = $('statsBody');
  if (!ps.length) {
    const fuel = from === to ? db.fuel[from] || 0 : 0;
    body.innerHTML = (fuel ? `<div class="fuel-note" style="margin-top:14px">${pumpSvg} Benzina messa: ${fmtEuro(fuel)}</div>` : '')
      + `<div class="empty-msg">Nessun pagamento in questo periodo</div>`;
    return;
  }
  const total = sum(ps);
  const workedDays = [...new Set(ps.map(p => p.day))];
  const mode = statsPicker.mode(), w = (body.clientWidth || 358) - 32;
  let h = `<div class="big-total">${fmtEuro(total)}</div>` + netNote() + comparisonHtml(comparison(mode, from, to));
  if (from === to) {
    const hr = hourlyOf(from);
    const fuel = db.fuel[from] || 0;
    if (fuel) h += `<div class="fuel-note">${pumpSvg} Benzina messa: ${fmtEuro(fuel)}</div>`;
    h += `<div class="kpis">
      <div class="kpi"><b>${ps.length}</b><span>${labelCorse()}</span></div>
      <div class="kpi"><b>${fmtEuro(Math.round(hr.perHour))}</b><span>media oraria</span></div>
      <div class="kpi"><b>${fmtHours(hr.hours)}</b><span>ore</span></div></div>` + paxKpis(ps);
  } else {
    const hours = workedDays.reduce((s, d) => s + hourlyOf(d).hours, 0);
    const dayTotals = workedDays.map(d => ({ d, c: sum(ps.filter(p => p.day === d)) }));
    const best = dayTotals.reduce((a, b) => (b.c > a.c ? b : a));
    let fuel = 0;
    Object.keys(db.fuel).forEach(k => { if (k >= from && k <= to) fuel += db.fuel[k]; });
    h += `<div class="kpis">
      <div class="kpi"><b>${workedDays.length}</b><span>giorni lavorati</span></div>
      <div class="kpi"><b>${fmtEuro(Math.round(total / workedDays.length))}</b><span>media al giorno</span></div>
      <div class="kpi"><b>${fmtEuro(Math.round(total / hours))}</b><span>media oraria</span></div>
      <div class="kpi"><b>${ps.length}</b><span>${labelCorse()}</span></div>
      <div class="kpi"><b>${fmtEuro(best.c)}</b><span>miglior giorno (${fmtDate(best.d).slice(0, 5)})</span></div>
      <div class="kpi"><b>${fuel ? fmtEuro(fuel) : '—'}</b><span>benzina</span></div></div>` + paxKpis(ps);
    h += `<div class="section-label">Andamento</div>` + barChart(from, to, ps, w);
    if (mode === 'year') {                      // 9) vista anno: mese migliore e media al mese
      const months = [...new Set(ps.map(p => p.day.slice(0, 7)))];
      const tots = months.map(m => ({ m, c: sum(ps.filter(p => p.day.startsWith(m))) }));
      const bm = tots.reduce((a, b) => (b.c > a.c ? b : a));
      h += `<p class="stat-note">Mese migliore: <b>${monthName(bm.m)}</b> · ${fmtEuro(bm.c)}<br>
        Media al mese: <b>${fmtEuroInt((total / months.length))}</b> (${months.length} ${months.length === 1 ? 'mese' : 'mesi'} con corse)</p>`;
    }
    if (mode === 'month') h += forecastBlock(from.slice(0, 7));
  }
  h += hoursBlock(workedDays, ps, w);
  if (mode === 'month' || mode === 'year' || mode === 'range') h += weekdayBlock(workedDays, ps, w);
  h += `<div class="section-label">Per metodo</div>` + donut(ps) + methodBlock(ps);
  body.innerHTML = h;
}
$('openStats').addEventListener('click', () => {
  closeSheet($('menuSheet'));
  statsPicker.reset();
  openSheet($('statsSheet'));
  requestAnimationFrame(renderStats);
});

/* ===================== Esporta ===================== */
const exportPicker = PeriodPicker($('exportPicker'), 'day', renderExport);
const exp = { format: 'csv', kind: 'days' };
function segBind(id, key) {
  $(id).addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    exp[key] = b.dataset.v;
    $(id).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    renderExport();
  });
}
segBind('exportFormat', 'format');
segBind('exportKind', 'kind');

function exportTable() {
  const [from, to] = exportPicker.range();
  const ps = paymentsBetween(from, to);
  if (exp.kind === 'all') {
    // con Macchina XL c'è anche la colonna Persone (5 o 6; vuota = corsa normale)
    const xl = xlOn(), notes = ps.some(p => p.note);   // colonna Nota solo se nel periodo c'è almeno una nota
    const rows = ps.map(p => [fmtDateFull(p.day), fmtTime(p.ts), p.method, plainNum(shown(p)),
      ...(xl ? [p.pax ? String(p.pax) : ''] : []), ...(notes ? [(p.note || '').replace(/\s+/g, ' ')] : [])]);
    rows.push(['Totale', '', '', plainNum(sum(ps)), ...(xl ? [''] : []), ...(notes ? [''] : [])]);
    return { head: ['Data', 'Ora', 'Metodo', netOn() ? 'Importo netto' : 'Importo', ...(xl ? ['Persone'] : []), ...(notes ? ['Nota'] : [])], rows };
  }
  const names = byMethod(ps).filter(m => m.count > 0 || metodi().some(x => x.nome === m.nome)).map(m => m.nome);
  const days = [...new Set([...ps.map(p => p.day), ...Object.keys(db.fuel).filter(k => k >= from && k <= to)])].sort();
  const rows = days.map(d => {
    const dp = ps.filter(p => p.day === d);
    return [fmtDateFull(d), ...names.map(n => plainNum(sum(dp.filter(p => p.method === n)))), plainNum(sum(dp)), plainNum(db.fuel[d] || 0)];
  });
  if (days.length > 1) {
    let fuel = 0; days.forEach(d => { fuel += db.fuel[d] || 0; });
    rows.push(['Totale', ...names.map(n => plainNum(sum(ps.filter(p => p.method === n)))), plainNum(sum(ps)), plainNum(fuel)]);
  }
  return { head: ['Data', ...names, netOn() ? 'Totale netto' : 'Totale', 'Benzina'], rows };
}
function exportText(sep) {
  const { head, rows } = exportTable();
  if (exp.format === 'md') {
    const line = r => `| ${r.map(v => String(v).replace(/\|/g, '\\|')).join(' | ')} |`;   // "|" in una nota non rompe la tabella
    return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n') + '\n';
  }
  const cell = v => (/[";\t\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [head, ...rows].map(r => r.map(cell).join(sep)).join('\n') + '\n';
}
function renderExport() {
  const { rows } = exportTable();
  $('exportPreview').textContent = rows.length > 1 || exp.kind === 'days' && rows.length ? exportText(';') : 'Nessun dato in questo periodo';
}
$('openExport').addEventListener('click', () => {
  closeSheet($('menuSheet'));
  exportPicker.reset();
  renderExport();
  openSheet($('exportSheet'));
});

async function shareFile(name, text, mime) {
  const file = new File([text], name, { type: mime });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) {
    const t = document.createElement('textarea');
    t.value = text; document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}
function flash(btn, text) { const old = btn.textContent; btn.textContent = text; setTimeout(() => { btn.textContent = old; }, 1500); }

$('exportShare').addEventListener('click', () => {
  const [from, to] = exportPicker.range();
  const name = `conti_${from}${from !== to ? '_' + to : ''}.${exp.format}`;
  const text = exp.format === 'csv' ? '﻿' + exportText(';') : exportText();
  shareFile(name, text, exp.format === 'csv' ? 'text/csv' : 'text/plain');
});
$('exportCopy').addEventListener('click', async () => {
  const ok = await copyText(exp.format === 'csv' ? exportText('\t') : exportText());
  flash($('exportCopy'), ok ? 'Copiato ✓' : 'Errore');
});

/* ===================== Backup ===================== */
function renderBackupInfo() {
  const lb = db.lastBackup;
  const days = lb ? Math.floor((Date.now() - lb) / 86400000) : null;
  $('backupInfo').textContent =
    (lb ? `Ultimo backup: ${fmtDate(ymd(new Date(lb)))} (${days === 0 ? 'oggi' : days === 1 ? 'ieri' : days + ' giorni fa'}).` : 'Nessun backup ancora salvato.') +
    ' Il backup è un file che puoi salvare in "File" o iCloud Drive. Con "Ripristina" lo ricarichi, anche su un telefono nuovo.';
}
$('menuBtn').addEventListener('click', () => { renderBackupInfo(); renderToggles(); openSheet($('menuSheet')); });
$('backupBtn').addEventListener('click', async () => {
  const data = { app: 'AppConti', v: 1, exportedAt: new Date().toISOString(), payments: db.payments, fuel: db.fuel, shifts: db.shifts, notes: db.notes, goals: db.goals, goalItems: db.goalItems, workdays: db.workdays, methods: db.methods, oldMethods: db.oldMethods, settings: db.settings };
  const ok = await shareFile(`conti-backup-${todayKey()}.json`, JSON.stringify(data), 'application/json');
  if (ok) { db.lastBackup = Date.now(); save(); renderBackupInfo(); }
});
$('restoreBtn').addEventListener('click', () => $('restoreInput').click());
$('restoreInput').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const ok = d && Array.isArray(d.payments) && d.payments.every(p =>
      p && typeof p.id === 'string' && Number.isInteger(p.cents) && typeof p.method === 'string' && typeof p.ts === 'number' && typeof p.day === 'string');
    if (!ok) throw new Error('formato');
    const yes = await ask(`Sostituire i dati attuali (${db.payments.length} pagamenti) con quelli del backup (${d.payments.length} pagamenti)?`, { ok: 'Ripristina', danger: true });
    if (!yes) return;
    db.payments = d.payments;
    db.fuel = d.fuel && typeof d.fuel === 'object' ? d.fuel : {};
    db.shifts = d.shifts && typeof d.shifts === 'object' ? d.shifts : {};
    db.notes = d.notes && typeof d.notes === 'object' ? d.notes : {};
    db.goals = d.goals && typeof d.goals === 'object' ? d.goals : {};
    db.goalItems = cleanGoalItems(d.goalItems, db.goals);
    db.workdays = d.workdays && typeof d.workdays === 'object' ? d.workdays : {};
    if (d.settings && typeof d.settings === 'object') { db.settings = d.settings; applySettings(); }
    const validM = Array.isArray(d.methods) && d.methods.length &&
      d.methods.every(m => m && typeof m.nome === 'string' && /^#[0-9a-f]{6}$/i.test(m.colore) && /^#[0-9a-f]{6}$/i.test(m.bordo));
    if (validM) db.methods = d.methods.map(m => ({ nome: m.nome, colore: m.colore, bordo: m.bordo, ...feeFields(m) }));
    if (d.oldMethods && typeof d.oldMethods === 'object') {   // solo metodi tolti con colori validi (un file rovinato non blocca l'app)
      db.oldMethods = {};
      Object.entries(d.oldMethods).forEach(([nome, m]) => {
        if (m && /^#[0-9a-f]{6}$/i.test(m.colore) && /^#[0-9a-f]{6}$/i.test(m.bordo)) db.oldMethods[nome] = { colore: m.colore, bordo: m.bordo, ...feeFields(m) };
      });
    }
    db.lastBackup = Date.now();
    save();
    closeSheet($('menuSheet'));
    methodsChanged();
    notify('Backup ripristinato.');
  } catch (err) {
    notify('Questo file non è un backup valido.');
  }
});

/* ===================== Impostazioni: metodi di pagamento ===================== */
const PALETTE = [
  '#1c9614', '#c20606', '#d9d2d2', '#e0cb0b', '#db7807', '#8f0646', '#2b107d', '#0a84ff',
  '#30b0c7', '#5e5ce6', '#bf5af2', '#ff375f', '#a2845e', '#636366', '#34c759', '#ffffff',
];
const trashSvg = '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';
const upSvg = '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>';
const downSvg = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';

function methodsChanged() {
  save();
  if (entry.method && !metodi().some(m => m.nome === entry.method)) entry.method = null;
  buildMethodButtons($('methods'));
  buildMethodButtons($('editMethods'));
  wheelKey = '';                         // ridisegna i pallini con i nuovi colori
  renderAll();
  if ($('methodsSheet').classList.contains('open')) renderMethodsSettings();
}

function renderMethodsSettings() {
  const list = metodi();
  $('methodsList').innerHTML = list.map((m, i) => `
    <div class="set-row" data-i="${i}">
      <button class="swatch" data-act="color" style="background:${rgba(m.colore, .45)};border-color:${m.bordo}" aria-label="Colore"></button>
      <input class="name-input" data-act="name" value="${esc(m.nome)}" maxlength="14" autocomplete="off" autocapitalize="words">
      <button class="icon-btn" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Su">${upSvg}</button>
      <button class="icon-btn" data-act="down" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Giù">${downSvg}</button>
      <button class="icon-btn del" data-act="del" aria-label="Togli">${trashSvg}</button>
      <button class="fee-btn ${feeLabel(m) ? 'has' : ''}" data-act="fee">Commissione: ${feeLabel(m) || 'nessuna'} ${penSvg}</button>
    </div>`).join('') + `
    <button class="secondary-btn add-btn" data-act="add">+ Aggiungi metodo</button>
    <p class="muted small-text">Tocca il pallino per cambiare colore e il nome per rinominarlo. Se rinomini un metodo, anche i pagamenti già registrati prendono il nuovo nome. Se lo togli, i pagamenti già registrati restano nello storico.</p>
    <p class="muted small-text">La commissione si toglie dagli importi solo se attivi "Mostra al netto delle commissioni" nel Menu.</p>`;
}

$('methodsList').addEventListener('click', async e => {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.tagName === 'INPUT') return;
  const act = btn.dataset.act;
  const row = btn.closest('.set-row');
  const i = row ? Number(row.dataset.i) : -1;
  const list = metodi();
  if (act === 'up' || act === 'down') {
    const j = act === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    methodsChanged();
  } else if (act === 'del') {
    if (list.length <= 1) return notify('Serve almeno un metodo di pagamento.');
    const m = list[i];
    const yes = await ask(`Togliere "${m.nome}"? I pagamenti già registrati con questo metodo restano nello storico.`, { ok: 'Togli', danger: true });
    if (!yes) return;
    db.oldMethods[m.nome] = { colore: m.colore, bordo: m.bordo, ...feeFields(m) };   // i vecchi pagamenti tengono la commissione
    list.splice(i, 1);
    methodsChanged();
  } else if (act === 'add') {
    let nome = 'Nuovo', n = 2;
    while (list.some(m => m.nome.toLowerCase() === nome.toLowerCase())) nome = `Nuovo ${n++}`;
    const used = new Set(list.map(m => m.colore.toLowerCase()));
    const colore = PALETTE.find(c => !used.has(c)) || PALETTE[0];
    list.push({ nome, colore, bordo: brighten(colore) });
    methodsChanged();
    const inp = $('methodsList').querySelector(`.set-row[data-i="${list.length - 1}"] .name-input`);
    if (inp) { inp.focus(); inp.select(); }
  } else if (act === 'color') {
    openColorPicker(i);
  } else if (act === 'fee') {
    editFee(i);
  }
});

/* ----- Commissioni dei metodi ----- */
const fmtPct = v => `${nf2.format(v / 100).replace(/,00$/, '').replace(/(,\d)0$/, '$1')}%`;   // 250 → "2,5%"
// solo i campi commissione validi (per backup e metodi tolti); niente campi se la commissione è zero
function feeFields(m) {
  const o = {};
  if (Number.isInteger(m.fee) && m.fee > 0 && m.fee <= 10000) o.fee = m.fee;
  if (Number.isInteger(m.feeFix) && m.feeFix > 0 && m.feeFix <= MAX_CENTS) o.feeFix = m.feeFix;
  return o;
}
function feeLabel(m) {
  const parts = [];
  if (m.fee) parts.push(fmtPct(m.fee));
  if (m.feeFix) parts.push(`${fmtCents(m.feeFix)} € a corsa`);
  return parts.join(' + ');
}
async function editFee(i) {
  const m = metodi()[i];
  if (!m) return;
  const pick = await choose(`Commissione di ${m.nome}`, [
    { label: `Percentuale${m.fee ? ': ' + fmtPct(m.fee) : ''}`, cls: 'primary-btn' },
    { label: `Fissa per ogni pagamento${m.feeFix ? ': ' + fmtCents(m.feeFix) + ' €' : ''}` },
  ]);
  if (pick === null) return;
  const key = pick === 0 ? 'fee' : 'feeFix';
  let v = m[key] || 0;
  openKeypad({
    title: pick === 0 ? `Commissione ${m.nome} (%)` : `Commissione ${m.nome} a corsa`,
    get: () => v,
    max: pick === 0 ? 10000 : undefined,        // al massimo 100%
    set: n => { v = n; },
    fmt: pick === 0 ? (n => `${nf2.format(n / 100)} %`) : null,
    onDone: () => {
      if (v === (m[key] || 0)) return;
      if (v) m[key] = v; else delete m[key];      // 0 = nessuna commissione
      methodsChanged();
    },
  });
}

$('methodsList').addEventListener('change', e => {
  if (!e.target.classList.contains('name-input')) return;
  const i = Number(e.target.closest('.set-row').dataset.i);
  const m = metodi()[i];
  let nuovo = e.target.value.trim().replace(/\s+/g, ' ');
  if (!nuovo || nuovo === m.nome) { e.target.value = m.nome; return; }
  if (metodi().some((x, j) => j !== i && x.nome.toLowerCase() === nuovo.toLowerCase())) {
    e.target.value = m.nome;
    return notify(`Esiste già un metodo chiamato "${nuovo}".`);
  }
  const vecchio = m.nome;
  // nome di un metodo tolto: il metodo torna com'era (stesso nome esatto, colore e commissione),
  // così i pagamenti vecchi non cambiano importo netto. Solo se il metodo rinominato non ha pagamenti suoi.
  const tolto = Object.keys(db.oldMethods).find(k => k.toLowerCase() === nuovo.toLowerCase());
  if (tolto && !db.payments.some(p => p.method === vecchio)) {
    const o = db.oldMethods[tolto];
    nuovo = tolto;
    if (/^#[0-9a-f]{6}$/i.test(o.colore) && /^#[0-9a-f]{6}$/i.test(o.bordo)) { m.colore = o.colore; m.bordo = o.bordo; }
    delete m.fee; delete m.feeFix;
    Object.assign(m, feeFields(o));
    delete db.oldMethods[tolto];
  }
  db.payments.forEach(p => { if (p.method === vecchio) p.method = nuovo; });   // lo storico segue il nuovo nome
  if (entry.method === vecchio) entry.method = nuovo;
  m.nome = nuovo;
  methodsChanged();
});
$('methodsList').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList.contains('name-input')) e.target.blur();
});

let colorIdx = -1;
function openColorPicker(i) {
  colorIdx = i;
  const cur = metodi()[i].colore.toLowerCase();
  $('colorTitle').textContent = `Colore di ${metodi()[i].nome}`;
  $('swatches').innerHTML = PALETTE.map(c =>
    `<button class="swatch big ${c === cur ? 'on' : ''}" data-c="${c}" style="background:${rgba(c, .45)};border-color:${brighten(c)}"></button>`).join('');
  $('customColor').value = cur;
  openSheet($('colorSheet'));
}
function setColor(c) {
  const m = metodi()[colorIdx];
  if (!m) return;
  const orig = METODI_INIZIALI.find(x => x.colore.toLowerCase() === c.toLowerCase());
  m.colore = c;
  m.bordo = orig ? orig.bordo : brighten(c);   // i colori originali tengono il bordino scelto a mano
  methodsChanged();
}
$('swatches').addEventListener('click', e => {
  const b = e.target.closest('[data-c]');
  if (!b) return;
  setColor(b.dataset.c);
  closeSheet($('colorSheet'));
});
$('customColor').addEventListener('change', e => { setColor(e.target.value); closeSheet($('colorSheet')); });

$('openMethods').addEventListener('click', () => {
  closeSheet($('menuSheet'));
  renderMethodsSettings();
  openSheet($('methodsSheet'));
});

/* ===================== Dentro o fuori le Mura Aureliane ===================== */
// Il contorno è in zona-mura.js (MURA_AURELIANE = [[lat, lon], ...]).
// Tutto il calcolo avviene sul telefono: la posizione non viene inviata da nessuna parte.
const MARGINE_CONFINE_M = 25;   // sotto questa distanza (o sotto la precisione del GPS) diciamo "sul confine"

function insideMura(lat, lon) {
  const P = MURA_AURELIANE;
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [yi, xi] = P[i], [yj, xj] = P[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// Distanza in metri dal contorno più vicino
function distanceToMura(lat, lon) {
  const P = MURA_AURELIANE, kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
  let best = Infinity;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const ax = (P[j][1] - lon) * kx, ay = (P[j][0] - lat) * ky;
    const bx = (P[i][1] - lon) * kx, by = (P[i][0] - lat) * ky;
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
const fmtDist = m => (m < 1000 ? `${Math.round(m / 5) * 5} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

// Mini-mappa: contorno delle Mura + puntino della posizione
function drawMuraMap(pos) {
  const W = 300, H = 220, pad = 14;
  const lats = MURA_AURELIANE.map(p => p[0]), lons = MURA_AURELIANE.map(p => p[1]);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2, kx = Math.cos(midLat * Math.PI / 180);
  let minX = Math.min(...lons) * kx, maxX = Math.max(...lons) * kx, minY = Math.min(...lats), maxY = Math.max(...lats);
  // se sei poco fuori, allarga la vista per includerti; se sei lontano, il puntino resta sul bordo
  if (pos) {
    const px = pos.lon * kx, py = pos.lat, span = Math.max(maxX - minX, maxY - minY) * 0.6;
    minX = Math.min(minX, Math.max(px, minX - span)); maxX = Math.max(maxX, Math.min(px, maxX + span));
    minY = Math.min(minY, Math.max(py, minY - span)); maxY = Math.max(maxY, Math.min(py, maxY + span));
  }
  const s = Math.min((W - 2 * pad) / (maxX - minX), (H - 2 * pad) / (maxY - minY));
  const ox = (W - (maxX - minX) * s) / 2, oy = (H - (maxY - minY) * s) / 2;
  const X = lon => ox + (lon * kx - minX) * s, Y = lat => H - oy - (lat - minY) * s;
  const d = MURA_AURELIANE.map((p, i) => `${i ? 'L' : 'M'}${X(p[1]).toFixed(1)} ${Y(p[0]).toFixed(1)}`).join('') + 'Z';
  let svg = `<path d="${d}" fill="rgba(255,55,95,.16)" stroke="#ff375f" stroke-width="1.6" stroke-linejoin="round"/>`;
  if (pos) {
    const cx = Math.max(6, Math.min(W - 6, X(pos.lon))), cy = Math.max(6, Math.min(H - 6, Y(pos.lat)));
    const acc = Math.min(40, (pos.acc / 111320) * s);   // cerchio della precisione GPS
    svg += `<circle cx="${cx}" cy="${cy}" r="${Math.max(acc, 0)}" fill="rgba(10,132,255,.15)"/>
            <circle class="gps-ring" cx="${cx}" cy="${cy}" r="6" fill="none" stroke="#0a84ff" stroke-width="2"/>
            <circle cx="${cx}" cy="${cy}" r="6" fill="#0a84ff" stroke="#fff" stroke-width="2"/>`;
  }
  $('muraMap').innerHTML = svg;
}

let muraWatch = null;
function showMuraState(cls, title, detail) {
  const st = $('muraStatus');
  st.className = 'mura-status ' + cls;
  st.textContent = title;
  $('muraDetail').textContent = detail || '';
}
function onMuraPosition(p) {
  const pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy || 0 };
  const inside = insideMura(pos.lat, pos.lon);
  const dist = distanceToMura(pos.lat, pos.lon);
  const precision = `precisione GPS ±${Math.round(pos.acc)} m`;
  if (dist <= Math.max(MARGINE_CONFINE_M, pos.acc)) {
    showMuraState('edge', 'SUL CONFINE', `A ${fmtDist(dist)} dalle Mura, ${inside ? 'probabilmente dentro' : 'probabilmente fuori'} · ${precision}`);
  } else if (inside) {
    showMuraState('in', 'DENTRO LE MURA', `A ${fmtDist(dist)} dal confine · ${precision}`);
  } else {
    showMuraState('out', 'FUORI DALLE MURA', `A ${fmtDist(dist)} dal confine · ${precision}`);
  }
  drawMuraMap(pos);
}
function onMuraError(err) {
  const msg = err.code === 1
    ? 'Permesso posizione negato. Su iPhone: Impostazioni → Privacy → Localizzazione → Safari (o Siti web Safari) → "Mentre usi l\'app".'
    : err.code === 3 ? 'Il GPS non risponde, riprovo…' : 'Posizione non disponibile. Controlla che la localizzazione sia attiva.';
  showMuraState('', err.code === 3 ? 'Cerco il GPS…' : 'Posizione non disponibile', msg);
}
function startMura() {
  drawMuraMap(null);
  if (!('geolocation' in navigator)) return showMuraState('', 'GPS non disponibile', 'Questo browser non permette di leggere la posizione.');
  showMuraState('', 'Cerco il GPS…', 'La prima volta il telefono chiede il permesso di usare la posizione.');
  // segue la posizione finché il pannello resta aperto (utile mentre si guida)
  muraWatch = navigator.geolocation.watchPosition(onMuraPosition, onMuraError,
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}
function stopMura() {
  if (muraWatch !== null) navigator.geolocation.clearWatch(muraWatch);
  muraWatch = null;
}
$('muraBtn').addEventListener('click', () => {
  $('muraSheet')._onClose = stopMura;
  openSheet($('muraSheet'));
  startMura();
});

/* ===================== Impostazioni: sfondo ===================== */
// Sfondi scuri, così le scritte bianche restano leggibili.
// Per una foto: { id, nome, foto: 'bg/nomefile.jpg' } (viene scurita un po' in automatico).
const SFONDI = [
  { id: 'nero', nome: 'Nero', css: '#000' },
  { id: 'notte', nome: 'Notte', css: 'linear-gradient(165deg, #0a1030 0%, #16275c 45%, #050816 100%)' },
  { id: 'aurora', nome: 'Aurora', css: 'radial-gradient(120% 70% at 15% 0%, #0d5a4a 0%, rgba(13,90,74,0) 60%), radial-gradient(110% 70% at 100% 35%, #2b1a63 0%, rgba(43,26,99,0) 60%), #04070a' },
  { id: 'tramonto', nome: 'Tramonto', css: 'linear-gradient(175deg, #140818 0%, #3d1233 40%, #7a2a2a 75%, #2a0c0c 100%)' },
  { id: 'oceano', nome: 'Oceano', css: 'linear-gradient(180deg, #021a2a 0%, #064560 50%, #01101a 100%)' },
  { id: 'viola', nome: 'Viola', css: 'radial-gradient(130% 80% at 30% 10%, #43207a 0%, #1a0b36 50%, #050209 100%)' },
  { id: 'ambra', nome: 'Ambra', css: 'radial-gradient(120% 70% at 85% 0%, #5c4200 0%, #1f1600 50%, #000 100%)' },
  { id: 'grafite', nome: 'Grafite', css: 'linear-gradient(160deg, #2a2a2e 0%, #161618 50%, #0a0a0b 100%)' },
  { id: 'bosco', nome: 'Bosco', css: 'linear-gradient(170deg, #06140c 0%, #0f3a22 50%, #030805 100%)' },
  { id: 'metro', nome: 'Metro', foto: 'bg/metro.jpg', pos: '72% center' },
];
// pos = quale parte della foto tenere al centro sullo schermo verticale
const bgCss = s => s.foto
  ? `linear-gradient(rgba(0,0,0,.35), rgba(0,0,0,.55)), url("${s.foto}") ${s.pos || 'center'} / cover no-repeat`
  : s.css;

// Foto scelta dalla galleria: salvata a parte, solo su questo telefono (non va nel backup né online)
const PHOTO_KEY = 'appconti:foto';
let userPhoto = null;
try { userPhoto = localStorage.getItem(PHOTO_KEY); } catch (e) { /* niente foto */ }
const photoSfondo = () => (userPhoto ? { id: 'foto', nome: 'La tua foto', foto: userPhoto } : null);

function applySettings() {
  const s = (db.settings.sfondo === 'foto' && photoSfondo()) || SFONDI.find(x => x.id === db.settings.sfondo) || SFONDI[0];
  $('bgLayer').style.background = bgCss(s);
}
function renderSettings() {
  const cur = db.settings.sfondo || 'nero';
  const tile = (s, cls = '') => `
    <button class="bg-tile ${cls} ${s.id === cur ? 'on' : ''}" data-bg="${s.id}">
      <span class="prev" style='background:${s.css || s.foto ? bgCss(s) : ''}'></span>${esc(s.nome)}</button>`;
  const photo = photoSfondo();
  $('bgGrid').innerHTML = (photo ? tile(photo) : tile({ id: 'add', nome: 'Dalla galleria' }, 'add'))
    + SFONDI.map(s => tile(s)).join('');
  $('photoActions').hidden = !photo;
}
$('bgGrid').addEventListener('click', e => {
  const t = e.target.closest('[data-bg]');
  if (!t) return;
  if (t.dataset.bg === 'add') return $('photoInput').click();
  db.settings.sfondo = t.dataset.bg;
  save();
  applySettings();
  renderSettings();
});
$('photoChange').addEventListener('click', () => $('photoInput').click());
$('photoRemove').addEventListener('click', async () => {
  if (!(await ask('Togliere la tua foto dagli sfondi?', { ok: 'Togli', danger: true }))) return;
  userPhoto = null;
  try { localStorage.removeItem(PHOTO_KEY); } catch (e) { /* ok */ }
  if (db.settings.sfondo === 'foto') { db.settings.sfondo = 'nero'; save(); }
  applySettings();
  renderSettings();
});

// Ridimensiona la foto alla misura dello schermo (max 1400 px) e la comprime in JPEG
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1400, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('immagine')); };
    img.src = url;
  });
}
$('photoInput').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = await shrinkPhoto(f);
    localStorage.setItem(PHOTO_KEY, data);
    userPhoto = data;
    db.settings.sfondo = 'foto';
    save();
    applySettings();
    renderSettings();
  } catch (err) {
    notify(err.message === 'immagine' ? 'Non riesco ad aprire questa immagine.' : 'La foto è troppo grande da salvare sul telefono.');
  }
});
// Menu → Impostazioni: interruttori sì/no (data-setting = chiave in db.settings)
function renderToggles() {
  document.querySelectorAll('[data-setting]').forEach(t => {
    const on = setting(t.dataset.setting);
    t.classList.toggle('on', on);
    t.setAttribute('aria-checked', String(on));
  });
}
function onToggleClick(e) {
  const t = e.target.closest('[data-setting]');
  if (!t) return;
  const key = t.dataset.setting;
  db.settings[key] = !setting(key);
  if (key === 'xl' && !db.settings.xl) entry.pax = null;
  // appena acceso: non chiedere dei mesi già passati (ma se è la sera di chiusura, il popup arriva)
  if (key === 'posReminder' && db.settings.posReminder) {
    const d = parseYmd(todayKey());
    db.settings.posDone = monthKey(new Date(d.getFullYear(), d.getMonth() - 1, 1));
    delete db.settings.posSnooze;
    setTimeout(checkPos, 400);
  }
  save();
  renderToggles();
  renderAll();
}
$('prefsSheet').addEventListener('click', onToggleClick);
$('menuSheet').addEventListener('click', onToggleClick);   // "Mostra al netto" è nel Menu
$('openPrefs').addEventListener('click', () => {
  closeSheet($('menuSheet'));
  renderToggles();
  openSheet($('prefsSheet'));
});

$('openSettings').addEventListener('click', () => {
  closeSheet($('menuSheet'));
  renderSettings();
  openSheet($('settingsSheet'));
});
applySettings();

/* ===================== Render generale ===================== */
function renderAll(focusId) {
  renderTop();
  renderEntry();
  renderWheel(focusId);
  if ($('totSheet').classList.contains('open')) renderTotSheet();
  if ($('statsSheet').classList.contains('open')) renderStats();
  renderBackupInfo();
}

// Cambio giornata alle 4:00 anche con l'app aperta
function checkDayChange() {
  const t = todayKey();
  if (t !== lastToday) {
    if (viewDay === lastToday) viewDay = t;
    lastToday = t;
    renderAll();
  } else {
    // con "Media oraria effettiva" la media cambia col passare del tempo: aggiorna ciò che è aperto
    renderPaceArrow();
    if ($('totSheet').classList.contains('open') && viewDay === t) renderTotSheet();
    if (db.settings.liveAvg && $('statsSheet').classList.contains('open')) {
      const [f, to] = statsPicker.range();
      if (t >= f && t <= to) renderStats();
    }
  }
}
/* ===================== Promemoria chiusura POS =====================
   (Menu → Impostazioni, spento di default)
   - L'ultimo giorno del mese dalle 23:30 (fino al cambio giornata delle 4:00), con l'app aperta:
     "Chiusura POS" con Fatto / Ricordami tra 15 minuti.
   - Se non è stato premuto Fatto, alla prima apertura successiva:
     "Chiusura POS di <mese> effettuata?" con Sì / Ricordami tra un'ora.
   Un'app web chiusa non può mostrare nulla: il popup appare solo ad app aperta. */
const POS_H = 23, POS_M = 30;
const monthKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
// ultimo mese la cui chiusura (ultimo giorno alle 23:30) è già arrivata
function posMonth(now = new Date()) {
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0, POS_H, POS_M);
  return now >= lastDay ? monthKey(now) : monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
}
let posBusy = false;
async function checkPos() {
  if (!db.settings.posReminder || posBusy || document.hidden) return;
  const now = new Date(), m = posMonth(now);
  if ((db.settings.posDone || '') >= m) return;
  if (document.querySelector('.dialog:not([hidden])')) return;   // un'altra finestra è aperta: riprova dopo
  // sera di chiusura: dall'ultimo giorno alle 23:30 fino alle 4:00 (stessa giornata dell'app)
  const tonight = todayKey().slice(0, 7) === m;
  if (Date.now() < (db.settings.posSnooze || 0)) return;          // "Ricordami tra…" ancora in corso
  if (tonight) {
    posBusy = true;
    const ok = await ask('Chiusura POS', { ok: 'Fatto', cancel: 'Ricordami tra 15 minuti' });
    posBusy = false;
    if (ok) { db.settings.posDone = m; delete db.settings.posSnooze; }
    else db.settings.posSnooze = Date.now() + 15 * 60000;
    save();
  } else {
    posBusy = true;
    const ok = await ask(`Chiusura POS di ${monthName(m)} effettuata?`, { ok: 'Sì', cancel: 'Ricordami tra un\'ora' });
    posBusy = false;
    if (ok) { db.settings.posDone = m; delete db.settings.posSnooze; }
    else db.settings.posSnooze = Date.now() + 60 * 60000;
    save();
  }
}

setInterval(() => { checkDayChange(); checkPos(); }, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  checkDayChange();
  checkPos();
});
window.addEventListener('resize', renderEntry);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(renderEntry);

renderAll();
checkPos();

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
