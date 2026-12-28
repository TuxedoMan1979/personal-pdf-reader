import * as pdfjs from './vendor/pdf.min.js';
pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';

const KEY = 'private-pdf-reader-library-v1';
const $ = id => document.getElementById(id);
const stage = $('pdfStage'), pagesEl = $('pages'), picker = $('filePicker'), sidebar = $('sidebar'), handle = $('resizeHandle');

let library = [];
try { library = JSON.parse(localStorage.getItem(KEY) || '[]').filter(x => x && x.id && x.name); } catch {}
let activeId = null, pendingId = null, doc = null, loadingTask = null, observer = null;
let pages = [], current = 1, zoom = 1, ticket = 0, jumpTop = null, laidOutWidth = 0, toastTimer, resizeTimer;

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
  for (const item of library) {
    const row = document.createElement('div'); row.className = 'file-item' + (item.id === activeId ? ' selected' : '');
    const open = document.createElement('button'); open.className = 'file-open';
    const icon = document.createElement('span'); icon.className = 'file-icon'; icon.textContent = 'PDF';
    const name = document.createElement('span'); name.className = 'file-name';
    const twins = library.filter(x => x.name === item.name).length > 1;
    name.textContent = item.name + (twins && item.size ? ` (${(item.size / 1048576).toFixed(2)} MB)` : '');
    open.append(icon, name); open.onclick = () => openSaved(item);
    const remove = document.createElement('button'); remove.className = 'remove-file'; remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${item.name}`);
    remove.onclick = async () => {
      if (!confirm(`Remove “${item.name}” and its saved copy? The original in Files is not deleted.`)) return;
      library = library.filter(x => x.id !== item.id); saveLibrary();
      if (activeId === item.id) closeDocument(); else renderLibrary();
      try { await deleteCopy(item.id); } catch {}
    };
    row.append(open, remove); list.append(row);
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
for (const id of ['addButton', 'sidebarAdd', 'welcomeAdd']) $(id).onclick = () => openPicker();
$('chooseAgain').onclick = () => { $('reselectModal').hidden = true; openPicker(pendingId); };
$('cancelReselect').onclick = () => { $('reselectModal').hidden = true; pendingId = null; };

/* Viewer */
function setView(open) { $('welcome').hidden = open; $('documentBar').hidden = !open; stage.hidden = !open; }
function release() {
  ticket++; observer?.disconnect();
  for (const p of pages) free(p);
  pages = []; pagesEl.replaceChildren(); loadingTask?.destroy(); loadingTask = doc = null;
}
function closeDocument() { release(); activeId = null; setView(false); renderLibrary(); }
$('closeDocument').onclick = closeDocument;

async function show(item, data) {
  release(); const mine = ticket;
  activeId = item.id; current = 1; zoom = 1; setView(true); renderLibrary();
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
// Size every page to the reading area, and draw only those near the screen.
function layout() {
  observer?.disconnect();
  laidOutWidth = stage.clientWidth;
  const width = Math.max(100, laidOutWidth - 16) * zoom;
  for (const p of pages) { free(p); p.el.style.width = `${width}px`; p.el.style.height = `${width * p.h / p.w}px`; }
  observer = new IntersectionObserver(entries => {
    for (const e of entries) { const p = pages[e.target.dataset.n - 1]; if (e.isIntersecting) render(p); else free(p); }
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
  const box = stage.getBoundingClientRect();
  goTo(current + (e.clientX < box.left + box.width / 2 ? -1 : 1));
});
$('prevPage').onclick = () => goTo(current - 1);
$('nextPage').onclick = () => goTo(current + 1);
$('pageNumber').onchange = e => goTo(e.target.value);
function relayout() { if (!pages.length) return; const n = current; layout(); goTo(n); }
function setZoom(z) { zoom = Math.max(1, Math.min(3, z)); relayout(); }
$('zoomOut').onclick = () => setZoom(zoom - .25);
$('zoomIn').onclick = () => setZoom(zoom + .25);
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (stage.clientWidth && stage.clientWidth !== laidOutWidth) relayout(); }, 150);
}).observe(stage);

/* Side menu */
function setWidth(w) {
  const width = Math.max(190, Math.min(Math.round(innerWidth * .48), w));
  document.documentElement.style.setProperty('--sidebar-width', `${width}px`);
  try { localStorage.setItem('pdf-reader-sidebar-width', width); } catch {}
}
try { setWidth(Number(localStorage.getItem('pdf-reader-sidebar-width')) || 290); } catch {}
$('sidebarToggle').onclick = () => {
  const hidden = sidebar.classList.toggle('collapsed'); handle.hidden = hidden;
  $('sidebarToggle').setAttribute('aria-expanded', String(!hidden));
};
let dragging = false;
handle.onpointerdown = e => { dragging = true; handle.setPointerCapture(e.pointerId); e.preventDefault(); };
handle.onpointermove = e => { if (dragging) setWidth(e.clientX); };
handle.onpointerup = handle.onpointercancel = () => { dragging = false; };
handle.onkeydown = e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { setWidth(sidebar.offsetWidth + (e.key === 'ArrowRight' ? 15 : -15)); e.preventDefault(); }
};

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
renderLibrary();
