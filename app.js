import * as pdfjs from './vendor/pdf.min.js';
pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';

const KEY = 'private-pdf-reader-library-v1';
const $ = id => document.getElementById(id);
const stage = $('pdfStage'), pagesEl = $('pages'), picker = $('filePicker'), sidebar = $('sidebar'), handle = $('resizeHandle');

let library = [];
try { library = JSON.parse(localStorage.getItem(KEY) || '[]').filter(x => x && x.id && x.name); } catch {}
let activeId = null, pendingId = null, doc = null, loadingTask = null, observer = null;
let pages = [], current = 1, zoom = null, pinch = null, pinchedAt = 0, ticket = 0, jumpTop = null, laidOutWidth = 0, laidOutHeight = 0, toastTimer, resizeTimer;

const saveLibrary = () => { try { localStorage.setItem(KEY, JSON.stringify(library)); } catch { toast('Could not save the document list.'); } };
function toast(message) {
  const t = $('toast'); t.textContent = message; t.classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('visible'), 3500);
}

/* Saved copies (IndexedDB) */
const dbReady = new Promise((resolve, reject) => {
  const r = indexedDB.open('pdf-reader', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});
dbReady.catch(() => {});
async function store(mode, action) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode), req = action(tx.objectStore('files'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
const getCopy = id => store('readonly', s => s.get(id));
const putCopy = (id, data) => store('readwrite', s => s.put(data, id));
const deleteCopy = id => store('readwrite', s => s.delete(id));
const hashOf = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), b => b.toString(16).padStart(2, '0')).join('');

/* Library */
function renderLibrary() {
  const list = $('library'); list.replaceChildren();
  if (!library.length) {
    const p = document.createElement('div'); p.className = 'empty-library';
    p.textContent = 'Your document list is empty. Use “Add PDFs” to choose files from Files.';
    return list.append(p);
  }
  for (const item of [...library].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))) {
    const row = document.createElement('div'); row.className = 'file-item' + (item.id === activeId ? ' selected' : '');
    const open = document.createElement('button'); open.className = 'file-open';
    const star = document.createElement('button'); star.className = 'star' + (item.star ? ' on' : '');
    star.textContent = item.star ? '\u2605\uFE0E' : '\u2606\uFE0E';
    star.setAttribute('aria-label', `Favourite ${item.name}`); star.setAttribute('aria-pressed', String(!!item.star));
    star.onclick = () => { item.star = !item.star; saveLibrary(); renderLibrary(); };
    const name = document.createElement('span'); name.className = 'file-name';
    const twins = library.filter(x => x.name === item.name).length > 1;
    name.textContent = item.name + (twins && item.size ? ` (${(item.size / 1048576).toFixed(2)} MB)` : '');
    open.append(name); open.onclick = () => openSaved(item);
    const remove = document.createElement('button'); remove.className = 'remove-file'; remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${item.name}`);
    remove.onclick = async () => {
      if (!confirm(`Remove “${item.name}” and its saved copy? The original in Files is not deleted.`)) return;
      library = library.filter(x => x.id !== item.id); saveLibrary();
      if (activeId === item.id) closeDocument(); else renderLibrary();
      try { await deleteCopy(item.id); } catch {}
    };
    row.append(star, open, remove); list.append(row);
  }
}

async function openSaved(item) {
  let data;
  try { data = await getCopy(item.id); } catch {}
  if (data) return show(item, data);
  pendingId = item.id;
  $('modalMessage').textContent = `There is no saved copy of “${item.name}” yet. Choose it once in Files.`;
  $('reselectModal').hidden = false;
}

async function addFile(file, target) {
  const data = await file.arrayBuffer();
  const hash = await hashOf(data);
  if (target) {
    if (target.hash ? target.hash !== hash : target.name !== file.name) {
      toast(`That is not “${target.name}”. Tap it again to choose the right file.`); return null;
    }
  } else {
    target = library.find(x => x.hash === hash) || library.find(x => !x.hash && x.name === file.name);
  }
  const item = target || { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), name: file.name };
  item.hash = hash; item.size = file.size;
  if (!library.includes(item)) library.push(item);
  let saved = true;
  try { await putCopy(item.id, data); } catch { saved = false; }
  saveLibrary();
  if (!saved) toast('Could not save a copy. You will need to choose this file again next time.');
  return { item, data };
}

picker.onchange = async () => {
  const files = Array.from(picker.files || []);
  const target = library.find(x => x.id === pendingId); pendingId = null;
  const added = [];
  for (const file of target ? files.slice(0, 1) : files) {
    try { const result = await addFile(file, target); if (result) added.push(result); }
    catch { toast(`Could not read “${file.name}”.`); }
  }
  renderLibrary();
  if (added.length === 1) show(added[0].item, added[0].data);
  else if (added.length) toast(`${added.length} documents ready. Tap one to open it.`);
  if (added.length) navigator.storage?.persist?.().catch(() => {});
};
function openPicker(forId = null) { pendingId = forId; picker.value = ''; picker.click(); }
for (const id of ['sidebarAdd', 'welcomeAdd']) $(id).onclick = () => openPicker();
$('chooseAgain').onclick = () => { $('reselectModal').hidden = true; openPicker(pendingId); };
$('cancelReselect').onclick = () => { $('reselectModal').hidden = true; pendingId = null; };

/* Viewer */
function setControls(show) {
  sidebar.classList.toggle('collapsed', !show); handle.hidden = !show;
  $('documentBar').hidden = !show || $('welcome').hidden === false;
}
// Menus are always shown when a document is opened or closed.
function setView(open) { $('welcome').hidden = open; stage.hidden = !open; setControls(true); }
function release() {
  ticket++; observer?.disconnect();
  for (const p of pages) free(p);
  pages = []; pagesEl.replaceChildren(); loadingTask?.destroy(); loadingTask = doc = null;
}
function closeDocument() { release(); activeId = null; setView(false); renderLibrary(); }
$('closeDocument').onclick = closeDocument;

async function show(item, data) {
  release(); const mine = ticket;
  activeId = item.id; current = 1; zoom = item.zoom || null; setView(true); renderLibrary();
  $('documentTitle').textContent = item.name; $('pageCount').textContent = 'Loading…';
  try {
    const task = loadingTask = pdfjs.getDocument({
      data: new Uint8Array(data.slice(0)), cMapUrl: './vendor/cmaps/', cMapPacked: true,
      standardFontDataUrl: './vendor/standard_fonts/', wasmUrl: './vendor/wasm/', isEvalSupported: false
    });
    const loaded = await task.promise;
    const sizes = [];
    for (let n = 1; n <= loaded.numPages; n++) {
      const page = await loaded.getPage(n), v = page.getViewport({ scale: 1 });
      if (mine !== ticket) return;
      sizes.push({ page, w: v.width, h: v.height });
    }
    doc = loaded;
    pages = sizes.map((s, i) => {
      const el = document.createElement('div'); el.className = 'page'; el.dataset.n = i + 1;
      pagesEl.append(el); return { ...s, el, canvas: null, task: null };
    });
    $('pageCount').textContent = `of ${doc.numPages}`; $('pageNumber').max = doc.numPages;
    layout(); goTo(1);
  } catch (error) {
    if (mine !== ticket) return;
    closeDocument();
    toast(error?.name === 'PasswordException' ? 'Password-protected PDFs are not supported yet.' : 'This PDF could not be opened.');
  }
}

function free(p) {
  p.task?.cancel(); p.task = null;
  if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); p.canvas = null; }
}
async function render(p) {
  if (p.canvas) return;
  const canvas = p.canvas = document.createElement('canvas');
  const cssScale = p.el.clientWidth / p.w;
  // Cap the pixel count so large pages do not exhaust iPad canvas memory.
  const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(8e6 / (p.w * p.h * cssScale * cssScale)));
  const viewport = p.page.getViewport({ scale: cssScale * ratio });
  canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
  p.el.append(canvas);
  p.task = p.page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
  try { await p.task.promise; } catch (e) { if (e?.name !== 'RenderingCancelledException') toast('A page could not be drawn.'); }
}
// zoom === null means "fit the whole page"; a number is a fraction of the page-width fit.
const availWidth = () => Math.max(100, stage.clientWidth - 16);
function layout() {
  observer?.disconnect();
  laidOutWidth = stage.clientWidth; laidOutHeight = stage.clientHeight;
  const avail = availWidth(), tall = Math.max(100, laidOutHeight - 16);
  for (const p of pages) {
    const width = zoom === null ? Math.min(avail, tall * p.w / p.h) : avail * zoom;
    free(p); p.el.style.width = `${width}px`; p.el.style.height = `${width * p.h / p.w}px`;
  }
  observer = new IntersectionObserver(entries => {
    for (const e of entries) { const p = pages[e.target.dataset.n - 1]; if (!p) continue; if (e.isIntersecting) render(p); else free(p); }
  }, { root: stage, rootMargin: '100% 0px' });
  for (const p of pages) observer.observe(p.el);
}
function setCurrent(n) { current = n; $('pageNumber').value = n; }
function goTo(value) {
  if (!pages.length) return;
  const n = Math.max(1, Math.min(pages.length, Math.floor(Number(value)) || current));
  stage.scrollTop = pages[n - 1].el.offsetTop - 8;
  jumpTop = stage.scrollTop; setCurrent(n);
}
stage.addEventListener('scroll', () => {
  if (jumpTop !== null && Math.abs(stage.scrollTop - jumpTop) < 2) return;
  jumpTop = null;
  const mark = stage.scrollTop + stage.clientHeight / 3;
  let n = 1;
  while (n < pages.length && pages[n].el.offsetTop <= mark) n++;
  if (pages.length) setCurrent(n);
}, { passive: true });
// A swipe scrolls and does not fire click; only a tap turns the page.
stage.addEventListener('click', e => {
  if (Date.now() - pinchedAt < 500) return;
  const box = stage.getBoundingClientRect(), x = (e.clientX - box.left) / box.width;
  if (x < 1 / 3) goTo(current - 1);
  else if (x > 2 / 3) goTo(current + 1);
  else setControls($('documentBar').hidden);
});
$('prevPage').onclick = () => goTo(current - 1);
$('nextPage').onclick = () => goTo(current + 1);
$('pageNumber').onchange = e => goTo(e.target.value);
// Keep the same spot on the same page when the reading area changes size.
function relayout() {
  if (!pages.length) return;
  const n = current, el = pages[n - 1].el, into = (stage.scrollTop - el.offsetTop + 8) / (el.offsetHeight || 1);
  layout(); goTo(n);
  if (into > 0 && into < 1) { stage.scrollTop += into * el.offsetHeight; jumpTop = stage.scrollTop; }
}

const shownZoom = () => zoom ?? pages[current - 1].el.offsetWidth / availWidth();
// The lower limit never stops you from getting back to a whole page.
function clampZoom(z) {
  const p = pages[current - 1];
  const fit = (stage.clientHeight - 16) * p.w / p.h / availWidth();
  return Math.max(Math.min(.5, fit), Math.min(3, z));
}
function remember() {
  const item = library.find(x => x.id === activeId);
  if (item) { item.zoom = zoom; saveLibrary(); }
}
// Change the zoom while keeping the point at (x, y) on the screen in place.
function zoomTo(z, x, y, dx = x, dy = y) {
  if (!pages.length) return;
  const box = stage.getBoundingClientRect();
  const under = pages.find(p => p.el.getBoundingClientRect().bottom > y) || pages[pages.length - 1];
  const r = under.el.getBoundingClientRect();
  const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
  zoom = clampZoom(z); layout();
  const after = under.el.getBoundingClientRect();
  stage.scrollLeft += after.left + fx * after.width - dx;
  stage.scrollTop += after.top + fy * after.height - dy;
  jumpTop = null; remember();
}
function stepZoom(step) {
  if (!pages.length) return;
  const b = stage.getBoundingClientRect();
  zoomTo(shownZoom() + step, b.left + b.width / 2, b.top + b.height / 2);
}
$('zoomOut').onclick = () => stepZoom(-.1);
$('zoomIn').onclick = () => stepZoom(.1);
$('zoomFit').onclick = () => { zoom = null; remember(); relayout(); };

/* Pinch: preview with a transform, then redraw sharply when the fingers lift. */
const spread = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
const middle = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
stage.addEventListener('touchstart', e => {
  if (e.touches.length !== 2 || !pages.length) return;
  e.preventDefault();
  const m = middle(e.touches), r = pagesEl.getBoundingClientRect(), base = shownZoom();
  pagesEl.style.transformOrigin = `${m.x - r.left}px ${m.y - r.top}px`;
  pinch = { start: m, end: m, distance: spread(e.touches) || 1, base, scale: 1 };
}, { passive: false });
stage.addEventListener('touchmove', e => {
  if (!pinch || e.touches.length < 2) return;
  e.preventDefault();
  pinch.end = middle(e.touches);
  pinch.scale = clampZoom(pinch.base * spread(e.touches) / pinch.distance) / pinch.base;
  pagesEl.style.transform = `translate(${pinch.end.x - pinch.start.x}px, ${pinch.end.y - pinch.start.y}px) scale(${pinch.scale})`;
}, { passive: false });
function endPinch(e) {
  if (!pinch || e.touches.length >= 2) return;
  const p = pinch; pinch = null; pinchedAt = Date.now();
  pagesEl.style.transform = '';
  if (Math.abs(p.scale - 1) > .02) zoomTo(p.base * p.scale, p.start.x, p.start.y, p.end.x, p.end.y);
}
stage.addEventListener('touchend', endPinch);
stage.addEventListener('touchcancel', endPinch);
// Stop Safari from zooming the whole app instead.
for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, e => e.preventDefault());

new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (stage.clientWidth && (stage.clientWidth !== laidOutWidth || stage.clientHeight !== laidOutHeight)) relayout();
  }, 150);
}).observe(stage);

/* Side menu */
function setWidth(w) {
  const width = Math.max(190, Math.min(Math.round(innerWidth * .48), w));
  document.documentElement.style.setProperty('--sidebar-width', `${width}px`);
  try { localStorage.setItem('pdf-reader-sidebar-width', width); } catch {}
}
try { setWidth(Number(localStorage.getItem('pdf-reader-sidebar-width')) || 290); } catch {}
let dragging = false;
handle.onpointerdown = e => { dragging = true; handle.setPointerCapture(e.pointerId); e.preventDefault(); };
handle.onpointermove = e => { if (dragging) setWidth(e.clientX); };
handle.onpointerup = handle.onpointercancel = () => { dragging = false; };
handle.onkeydown = e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { setWidth(sidebar.offsetWidth + (e.key === 'ArrowRight' ? 15 : -15)); e.preventDefault(); }
};

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
renderLibrary();

/* Metronome. It always starts off; only the tempo is remembered. */
const BPM_KEY = 'pdf-reader-bpm';
const clampBpm = n => Math.max(30, Math.min(240, Math.round(n)));
let bpm = 60, audio = null, beatTimer = null, nextBeat = 0, holdTimer = null, typed = '', fresh = true;
try { bpm = clampBpm(Number(localStorage.getItem(BPM_KEY)) || 60); } catch {}
function setBpm(n) {
  bpm = clampBpm(n); $('bpmValue').textContent = bpm;
  try { localStorage.setItem(BPM_KEY, bpm); } catch {}
}
function click(time) {
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.frequency.value = 1500;
  gain.gain.setValueAtTime(0.8, time); gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
  osc.connect(gain).connect(audio.destination); osc.start(time); osc.stop(time + 0.06);
}
// Queue beats slightly ahead on the audio clock, so drawing pages does not shift them.
function schedule() {
  if (nextBeat < audio.currentTime) nextBeat = audio.currentTime + 0.05;
  while (nextBeat < audio.currentTime + 0.3) { click(nextBeat); nextBeat += 60 / bpm; }
}
function showPlaying(on) {
  const b = $('metroToggle'); b.textContent = on ? '\u25A0\uFE0E' : '\u25B6\uFE0E';
  b.setAttribute('aria-label', on ? 'Stop metronome' : 'Start metronome');
}
function startMetronome() {
  // "playback" lets the click sound in Silent Mode where Safari supports it.
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { return toast('Sound is not available.'); }
  audio.resume(); nextBeat = audio.currentTime + 0.1; schedule();
  beatTimer = setInterval(schedule, 25); showPlaying(true);
}
function stopMetronome() {
  if (!audio) return;
  clearInterval(beatTimer); audio.close(); audio = null; showPlaying(false);
  if (navigator.audioSession) navigator.audioSession.type = 'auto';
}
$('metroToggle').onclick = () => audio ? stopMetronome() : startMetronome();
document.addEventListener('visibilitychange', () => { if (document.hidden) stopMetronome(); });
window.addEventListener('pagehide', stopMetronome);

// Holding - or + repeats, slowly at first and then faster.
const stopHold = () => clearTimeout(holdTimer);
for (const [id, step] of [['bpmDown', -1], ['bpmUp', 1]]) {
  const b = $(id);
  b.addEventListener('pointerdown', e => {
    if (e.button) return;
    stopHold(); setBpm(bpm + step);
    let delay = 260;
    const repeat = () => { setBpm(bpm + step); delay = Math.max(40, delay * 0.85); holdTimer = setTimeout(repeat, delay); };
    holdTimer = setTimeout(repeat, 450);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(type, stopHold);
  b.addEventListener('click', e => { if (e.detail === 0) setBpm(bpm + step); });
  b.addEventListener('contextmenu', e => e.preventDefault());
}

const showTyped = () => { $('keypadValue').textContent = typed || '–'; };
const closeKeypad = () => { $('keypad').hidden = true; };
$('bpmValue').onclick = () => { typed = String(bpm); fresh = true; showTyped(); $('keypad').hidden = false; };
for (const key of document.querySelectorAll('[data-key]')) key.onclick = () => {
  const k = key.dataset.key;
  if (k === 'clear') typed = '';
  else if (k === 'back') typed = typed.slice(0, -1);
  else typed = ((fresh ? '' : typed) + k).slice(0, 3);
  fresh = false; showTyped();
};
$('keypadClose').onclick = $('keypadCancel').onclick = closeKeypad;
$('keypadEnter').onclick = () => {
  const n = Number(typed);
  if (n < 30 || n > 240) return toast('Enter a tempo from 30 to 240.');
  setBpm(n); closeKeypad();
};
setBpm(bpm);
