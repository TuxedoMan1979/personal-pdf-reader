(() => {
  'use strict';
  const KEY = 'private-pdf-reader-library-v1';
  const $ = id => document.getElementById(id);
  const els = {
    sidebar:$('sidebar'), sidebarToggle:$('sidebarToggle'), resizeHandle:$('resizeHandle'), library:$('library'),
    addButton:$('addButton'), sidebarAdd:$('sidebarAdd'), welcomeAdd:$('welcomeAdd'), filePicker:$('filePicker'),
    welcome:$('welcome'), documentBar:$('documentBar'), documentTitle:$('documentTitle'), pdfStage:$('pdfStage'),
    pdfFrame:$('pdfFrame'), pageNumber:$('pageNumber'), prevPage:$('prevPage'), nextPage:$('nextPage'),
    statusbar:$('statusbar'), statusText:$('statusText'), closeDocument:$('closeDocument'), toast:$('toast'),
    reselectModal:$('reselectModal'), modalMessage:$('modalMessage'), chooseAgain:$('chooseAgain'), cancelReselect:$('cancelReselect')
  };
  let library = loadLibrary();
  let activeId = null;
  let activeUrl = null;
  // File objects are retained in memory only for this app session.
  const sessionFiles = new Map();
  let currentPage = 1;
  let pendingId = null;
  let toastTimer;
  let sidebarWidth = Number(localStorage.getItem('pdf-reader-sidebar-width')) || 290;
  document.documentElement.style.setProperty('--sidebar-width', `${sidebarWidth}px`);

  function loadLibrary(){
    try { const value = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(value) ? value.filter(x => x && typeof x.id==='string' && typeof x.name==='string') : []; }
    catch { return []; }
  }
  function saveLibrary(){
    try { localStorage.setItem(KEY, JSON.stringify(library)); }
    catch { showToast('Could not save the document list in this browser.'); }
  }
  function showToast(message){
    els.toast.textContent = message; els.toast.classList.add('visible');
    clearTimeout(toastTimer); toastTimer = setTimeout(()=>els.toast.classList.remove('visible'),3200);
  }
  function escapeText(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function renderLibrary(){
    els.library.replaceChildren();
    if(!library.length){ const p=document.createElement('div'); p.className='empty-library'; p.textContent='Your document list is empty. Use “Add PDFs” to choose files from Files.'; els.library.append(p); return; }
    library.forEach(item=>{
      const row=document.createElement('div'); row.className='file-item'+(item.id===activeId?' selected':''); row.setAttribute('role','group');
      const open=document.createElement('button'); open.className='file-item'; open.style.cssText='padding:0;border:0;margin:0;min-width:0;flex:1;background:transparent';
      const icon=document.createElement('span'); icon.className='file-icon'; icon.textContent='PDF';
      const name=document.createElement('span'); name.className='file-name'; name.textContent=item.name;
      open.append(icon,name); open.addEventListener('click',()=>requestDocument(item.id));
      const remove=document.createElement('button'); remove.className='remove-file'; remove.type='button'; remove.title='Remove from library'; remove.setAttribute('aria-label',`Remove ${item.name} from library`); remove.textContent='×';
      remove.addEventListener('click',e=>{e.stopPropagation(); if(confirm(`Remove “${item.name}” from this library? The original file in Files will not be deleted.`)){ library=library.filter(x=>x.id!==item.id); if(activeId===item.id) closeDocument(); sessionFiles.delete(item.id); saveLibrary(); renderLibrary(); }});
      row.append(open,remove); els.library.append(row);
    });
  }
  function openPicker(){ els.filePicker.value=''; els.filePicker.click(); }
  [els.addButton,els.sidebarAdd,els.welcomeAdd].forEach(b=>b.addEventListener('click',openPicker));
  els.filePicker.addEventListener('change',()=>{
    const files=Array.from(els.filePicker.files||[]).filter(f=>f.type==='application/pdf'||f.name.toLowerCase().endsWith('.pdf'));
    if(!files.length) return;
    if(pendingId){
      const wanted=library.find(x=>x.id===pendingId);
      const match=wanted && files.find(f=>f.name.toLowerCase()===wanted.name.toLowerCase());
      if(match){sessionFiles.set(wanted.id,match);displayFile(wanted,match);}
      else showToast(wanted ? 'Please choose the listed PDF to open it.' : 'That library item is no longer available.');
      pendingId=null;
      return;
    }
    let added=0;
    files.forEach(file=>{
      let item=library.find(x=>x.name.toLowerCase()===file.name.toLowerCase());
      if(!item){item={id:makeId(),name:file.name};library.push(item);added++;}
      sessionFiles.set(item.id,file);
    });
    saveLibrary(); renderLibrary();
    if(files.length===1){const item=library.find(x=>x.name.toLowerCase()===files[0].name.toLowerCase());if(item)displayFile(item,files[0]);}
    else showToast(added+' document'+(added===1?'':'s')+' added. You can open them from the list during this session.');
  });
  function makeId(){ return Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,9); }
  function requestDocument(id){
    const item=library.find(x=>x.id===id); if(!item)return;
    const sessionFile=sessionFiles.get(id);
    if(sessionFile){displayFile(item,sessionFile);return;}
    pendingId=id; els.modalMessage.textContent=`Choose “${item.name}” in the Files picker. The PDF will be opened directly; it will not be copied into the app.`;
    els.reselectModal.hidden=false;
  }
  els.chooseAgain.addEventListener('click',()=>{els.reselectModal.hidden=true;openPicker();});
  els.cancelReselect.addEventListener('click',()=>{els.reselectModal.hidden=true;pendingId=null;});
  function displayFile(item,file){
    if(activeUrl) URL.revokeObjectURL(activeUrl);
    activeId=item.id; currentPage=1; activeUrl=URL.createObjectURL(file);
    els.welcome.hidden=true; els.documentBar.hidden=false; els.pdfStage.hidden=false; els.statusbar.hidden=false;
    els.documentTitle.textContent=item.name; els.pageNumber.value='1';
    els.pdfFrame.src=activeUrl+'#page=1&view=FitH';
    els.statusText.textContent='Opened locally on this iPad. Original PDF remains in Files.';
    els.pdfStage.classList.add('show-hint'); setTimeout(()=>els.pdfStage.classList.remove('show-hint'),2500);
    renderLibrary();
  }
  function closeDocument(){
    if(activeUrl) URL.revokeObjectURL(activeUrl); activeUrl=null; activeId=null; currentPage=1;
    els.pdfFrame.removeAttribute('src'); els.welcome.hidden=false; els.documentBar.hidden=true; els.pdfStage.hidden=true; els.statusbar.hidden=true; renderLibrary();
  }
  els.closeDocument.addEventListener('click',closeDocument);
  function goToPage(page){
    const n=Math.max(1,Math.floor(Number(page)||1)); currentPage=n; els.pageNumber.value=String(n);
    if(activeUrl){ els.pdfFrame.src=activeUrl+`#page=${n}&view=FitH`; }
  }
  els.prevPage.addEventListener('click',()=>goToPage(currentPage-1));
  els.nextPage.addEventListener('click',()=>goToPage(currentPage+1));
  els.pageNumber.addEventListener('change',()=>goToPage(els.pageNumber.value));
  els.pageNumber.addEventListener('keydown',e=>{if(e.key==='Enter'){goToPage(els.pageNumber.value);els.pageNumber.blur();}});
  els.sidebarToggle.addEventListener('click',()=>{
    const hidden=els.sidebar.classList.toggle('collapsed'); els.resizeHandle.hidden=hidden;
    els.sidebarToggle.setAttribute('aria-expanded',String(!hidden));
  });
  // Pointer-based divider resizing works with mouse, trackpad and touch.
  let dragging=false;
  els.resizeHandle.addEventListener('pointerdown',e=>{dragging=true;els.resizeHandle.setPointerCapture(e.pointerId);e.preventDefault();});
  els.resizeHandle.addEventListener('pointermove',e=>{
    if(!dragging)return; const width=Math.max(155,Math.min(Math.round(window.innerWidth*.48),e.clientX));
    sidebarWidth=width;document.documentElement.style.setProperty('--sidebar-width',`${width}px`);
  });
  const stopDrag=()=>{if(dragging){dragging=false;localStorage.setItem('pdf-reader-sidebar-width',String(sidebarWidth));}};
  els.resizeHandle.addEventListener('pointerup',stopDrag);els.resizeHandle.addEventListener('pointercancel',stopDrag);
  els.resizeHandle.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){sidebarWidth=Math.max(155,Math.min(Math.round(window.innerWidth*.48),sidebarWidth+(e.key==='ArrowRight'?15:-15)));document.documentElement.style.setProperty('--sidebar-width',`${sidebarWidth}px`);localStorage.setItem('pdf-reader-sidebar-width',String(sidebarWidth));e.preventDefault();}});
  // The browser's native PDF viewer provides continuous scrolling and its own zoom controls.
  // Page buttons use the standard PDF URL fragment supported by Safari's PDF viewer.
  window.addEventListener('beforeunload',()=>{if(activeUrl)URL.revokeObjectURL(activeUrl);});
  if('serviceWorker' in navigator && location.protocol.startsWith('http')){
    window.addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js').catch(()=>{}));
  }
  renderLibrary();
})();
