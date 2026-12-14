/* Klimaten Foto-Upload – page logic */
(function () {
  'use strict';
  const E = self.KlimatenEngine;
  const $ = function (id) { return document.getElementById(id); };
  const q = new URLSearchParams(location.search);
  const L = { p: q.get('p') || '', g: q.get('g') || '', k: q.get('k') || '' };
  const KEY = L.p + '|' + L.g;
  let proj = null, profile = { name: '', company: '' }, swReg = null, selCat = '';

  const pref = {
    get: function (k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };

  /* ---------- helpers ---------- */
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  function mb(b) { return (b / 1048576).toFixed(b > 10485760 ? 0 : 1).replace('.', ',') + ' MB'; }
  let toastT;
  function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove('show'); }, 2600); }
  function msg(t) { $('formMsg').textContent = t || ''; show('formMsg', !!t); }

  $('logo').onerror = function () { const s = document.createElement('span'); s.className = 'logo-text'; s.textContent = 'KLIMATEN'; this.replaceWith(s); };

  function setNet() {
    const on = navigator.onLine !== false;
    $('net').textContent = on ? 'Online' : 'Offline';
    $('net').className = 'chip ' + (on ? 'on' : 'off');
  }

  function kick() {
    E.processAll().then(refresh, refresh);
    if (swReg && swReg.sync) swReg.sync.register('klimaten-upload').catch(function () {});
  }

  /* ---------- profile (stored on the device) ---------- */
  function renderProfile(editing) {
    const complete = profile.name.length >= 2 && profile.company.length >= 2;
    show('profileEdit', editing || !complete);
    show('profileView', !(editing || !complete));
    $('pvName').textContent = profile.name;
    $('pvCompany').textContent = profile.company;
    $('name').value = profile.name;
    $('company').value = profile.company;
  }
  let saveT;
  function onProfileInput() {
    profile = { name: $('name').value.trim(), company: $('company').value.trim() };
    clearTimeout(saveT); saveT = setTimeout(function () { E.saveProfile(profile); }, 300);
    updatePickers();
  }
  $('name').addEventListener('input', onProfileInput);
  $('company').addEventListener('input', onProfileInput);
  $('editProfile').addEventListener('click', function () { renderProfile(true); $('name').focus(); });

  /* ---------- project ---------- */
  function renderProject() {
    $('project').textContent = proj ? proj.project : 'Projekt';
    $('gewerk').textContent = (proj && proj.gewerk) || L.g;
    const sel = $('house'), keep = sel.value || pref.get('house|' + KEY);
    sel.innerHTML = '<option value="">Bitte auswählen …</option>';
    const houses = (proj && proj.houses) || [];
    houses.forEach(function (h) { const o = document.createElement('option'); o.value = h.id; o.textContent = h.name; sel.appendChild(o); });
    if (houses.some(function (h) { return h.id === keep; })) sel.value = keep;
    show('houseField', houses.length > 0);
    const cats = (proj && proj.categories) || [];
    if (!cats.some(function (c) { return c.path === selCat; })) {
      const last = pref.get('cat|' + KEY);
      selCat = cats.some(function (c) { return c.path === last; }) ? last : '';
    }
    renderCats();
    updatePickers();
  }

  /* ---------- categories (= target subfolder) ---------- */
  const FOLDER_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';

  function selectCat(path) { selCat = path; pref.set('cat|' + KEY, selCat); renderCats(); updatePickers(); }

  /* One row per main folder. A main folder with subfolders shows them as choices inside its row. */
  function renderCats() {
    const box = $('cats'), cats = (proj && proj.categories) || [];
    box.innerHTML = '';
    show('catField', cats.length > 0);
    const rows = [], byGroup = {};
    cats.forEach(function (c) {
      if (!c.group) { rows.push({ leaf: c }); return; }
      if (!byGroup[c.group]) { byGroup[c.group] = { name: c.group, children: [] }; rows.push(byGroup[c.group]); }
      byGroup[c.group].children.push(c);
    });
    rows.forEach(function (r) {
      if (r.leaf) {
        const on = r.leaf.path === selCat;
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'cat-row leaf' + (on ? ' on' : '');
        b.innerHTML = '<span class="cat-ico">' + FOLDER_SVG + '</span><span class="cat-name"></span><span class="cat-check">' + CHECK_SVG + '</span>';
        b.querySelector('.cat-name').textContent = r.leaf.label;
        b.addEventListener('click', function () { selectCat(r.leaf.path); });
        box.appendChild(b);
        return;
      }
      const active = r.children.some(function (c) { return c.path === selCat; });
      const d = document.createElement('div');
      d.className = 'cat-row parent' + (active ? ' active' : '');
      d.innerHTML = '<div class="cat-head"><span class="cat-ico">' + FOLDER_SVG + '</span><span class="cat-name"></span></div><div class="cat-subs"></div>';
      d.querySelector('.cat-name').textContent = r.name;
      r.children.forEach(function (c) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'cat-sub' + (c.path === selCat ? ' on' : '');
        b.textContent = c.label;
        b.addEventListener('click', function () { selectCat(c.path); });
        d.querySelector('.cat-subs').appendChild(b);
      });
      box.appendChild(d);
    });
  }
  function catLabel() { return selCat ? selCat.replace('/', ' › ') : ''; }

  function selectedHouse() {
    const houses = (proj && proj.houses) || [];
    return houses.filter(function (h) { return h.id === $('house').value; })[0] || null;
  }

  function validationError() {
    if (!proj) return 'Projektdaten fehlen – bitte den Link einmal mit Internet öffnen.';
    if (profile.name.length < 2) return 'Bitte deinen Namen eingeben.';
    if (profile.company.length < 2) return 'Bitte deine Firma eingeben.';
    if (proj.houses && proj.houses.length && !selectedHouse()) return 'Bitte Haus / Netzanschluss auswählen.';
    if (proj.categories && proj.categories.length && !selCat) return 'Bitte auswählen, was du fotografierst (Ordner).';
    return '';
  }

  function updatePickers() {
    const bad = !!validationError();
    ['pickCamera', 'pickVideo', 'pickGallery'].forEach(function (id) { $(id).classList.toggle('disabled', bad); });
    if (!bad) msg('');
  }

  ['pickVideo', 'pickGallery'].forEach(function (id) {
    $(id).addEventListener('click', function (e) {
      const err = validationError();
      if (err) { e.preventDefault(); msg(err); renderProfile(profile.name.length < 2 || profile.company.length < 2); }
    });
  });

  $('house').addEventListener('change', function () { pref.set('house|' + KEY, $('house').value); updatePickers(); });

  let commentT;
  $('comment').addEventListener('input', function () {
    clearTimeout(commentT);
    commentT = setTimeout(function () {
      E.updateOpenBatch(L.p, L.g, $('house').value, { comment: $('comment').value.trim() });
    }, 400);
  });

  function uploadMeta() {
    const h = selectedHouse();
    return {
      p: L.p, g: L.g, k: L.k, project: proj.project, cat: selCat,
      houseId: h ? h.id : '', houseName: h ? h.name : '',
      name: profile.name, company: profile.company, comment: $('comment').value.trim(),
    };
  }

  async function onFiles(e) {
    const files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const err = validationError();
    if (err) return msg(err);
    try {
      const r = await E.enqueue(uploadMeta(), files);
      await E.saveProfile(profile);
      renderProfile(false);
      toast((r.count === 1 ? '1 Datei' : r.count + ' Dateien') + ' gesichert → ' + catLabel());
      kick();
    } catch (ex) {
      msg('Speichern auf dem Gerät fehlgeschlagen: ' + (ex && ex.message || ex) + '. Ist der Speicher voll?');
    }
  }
  $('camera').addEventListener('change', onFiles);
  $('video').addEventListener('change', onFiles);
  $('gallery').addEventListener('change', onFiles);

  /* ---------- in-app camera: many photos, one "Fertig" ---------- */
  const cam = { stream: null, track: null, ic: null, ids: [], urls: [], busy: false, torch: false };

  $('pickCamera').addEventListener('click', openCamera);

  async function openCamera() {
    const err = validationError();
    if (err) { msg(err); renderProfile(profile.name.length < 2 || profile.company.length < 2); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return $('camera').click();
    try {
      cam.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } },
      });
    } catch (ex) {
      msg('Kamera konnte nicht geöffnet werden (' + (ex && ex.name || ex) + '). Bitte Kamera-Zugriff für diese Seite erlauben ' +
        'oder „Aus Galerie / Dateien wählen“ → Kamera nutzen.');
      return;
    }
    cam.track = cam.stream.getVideoTracks()[0];
    cam.ic = ('ImageCapture' in window) ? new ImageCapture(cam.track) : null;
    cam.ids = []; cam.urls = []; cam.torch = false;
    const caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
    show('camTorch', !!caps.torch);
    $('camTorch').classList.remove('on');
    $('camVideo').srcObject = cam.stream;
    $('camCat').textContent = catLabel() || L.g;
    $('camStrip').innerHTML = '';
    $('camCount').textContent = '0';
    show('cam', true);
    document.body.style.overflow = 'hidden';
  }

  async function grabPhoto() {
    if (cam.ic && cam.ic.takePhoto) {
      try { return await cam.ic.takePhoto(); } catch (e) { /* fall back to a video frame */ }
    }
    const v = $('camVideo'), c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    return new Promise(function (res) { c.toBlob(res, 'image/jpeg', 0.92); });
  }

  $('camShutter').addEventListener('click', async function () {
    if (cam.busy || !cam.stream) return;
    cam.busy = true;
    const fl = $('camFlash'); fl.classList.add('go'); setTimeout(function () { fl.classList.remove('go'); }, 60);
    try {
      const blob = await grabPhoto();
      if (!blob || !blob.size) throw new Error('leeres Bild');
      const now = new Date();
      const pad = function (n) { return (n < 10 ? '0' : '') + n; };
      const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '_' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
      const file = new File([blob], 'IMG_' + stamp + '_' + (cam.ids.length + 1) + '.jpg', { type: 'image/jpeg', lastModified: now.getTime() });
      const r = await E.enqueue(uploadMeta(), [file], { draft: true }); // saved on the phone right away
      cam.ids = cam.ids.concat(r.ids);
      const url = URL.createObjectURL(blob); cam.urls.push(url);
      const img = document.createElement('img'); img.src = url; img.alt = '';
      $('camStrip').prepend(img);
      $('camCount').textContent = String(cam.ids.length);
      if (navigator.vibrate) navigator.vibrate(20);
    } catch (ex) {
      toast('Foto fehlgeschlagen: ' + (ex && ex.message || ex));
    } finally { cam.busy = false; }
  });

  $('camTorch').addEventListener('click', async function () {
    try {
      cam.torch = !cam.torch;
      await cam.track.applyConstraints({ advanced: [{ torch: cam.torch }] });
      $('camTorch').classList.toggle('on', cam.torch);
    } catch (e) { cam.torch = false; }
  });

  function closeCamera() {
    if (cam.stream) cam.stream.getTracks().forEach(function (t) { t.stop(); });
    cam.stream = null; cam.track = null; cam.ic = null;
    cam.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    cam.urls = [];
    $('camVideo').srcObject = null;
    show('cam', false);
    document.body.style.overflow = '';
  }

  $('camDone').addEventListener('click', async function () {
    const ids = cam.ids.slice(); cam.ids = [];
    closeCamera();
    if (!ids.length) return;
    await E.commitDrafts(ids);
    await E.saveProfile(profile);
    renderProfile(false);
    toast((ids.length === 1 ? '1 Foto' : ids.length + ' Fotos') + ' gesichert → ' + catLabel());
    kick();
  });

  $('camCancel').addEventListener('click', async function () {
    if (cam.ids.length && !confirm(cam.ids.length + ' Foto(s) verwerfen?')) return;
    const ids = cam.ids.slice(); cam.ids = [];
    closeCamera();
    if (ids.length) await E.discardDrafts(ids);
    refresh();
  });

  /* Photos from a camera session that was interrupted (app closed, phone locked …) */
  async function checkDrafts() {
    if (cam.stream) return;
    const d = await E.listDrafts(L.p, L.g);
    show('draftMsg', d.length > 0);
    $('draftText').textContent = d.length + ' Foto(s) aus einer unterbrochenen Kamera-Aufnahme sind noch auf dem Gerät.';
  }
  $('draftAdd').addEventListener('click', async function () {
    const d = await E.listDrafts(L.p, L.g);
    await E.commitDrafts(d.map(function (i) { return i.id; }));
    show('draftMsg', false); toast(d.length + ' Foto(s) hinzugefügt'); kick();
  });
  $('draftDrop').addEventListener('click', async function () {
    const d = await E.listDrafts(L.p, L.g);
    if (!confirm(d.length + ' Foto(s) endgültig verwerfen?')) return;
    await E.discardDrafts(d.map(function (i) { return i.id; }));
    show('draftMsg', false);
  });

  $('finish').addEventListener('click', async function () {
    await E.closeBatches(L.p, L.g);
    $('comment').value = '';
    const s = await E.stats();
    toast(s.waiting ? 'Danke! ' + s.waiting + ' Datei(en) werden noch hochgeladen.' : 'Danke! Alles übertragen.');
    refresh();
  });
  $('retry').addEventListener('click', function () { E.retryFailed().then(refresh); });
  $('discard').addEventListener('click', function () {
    if (confirm('Fehlgeschlagene Dateien vom Gerät löschen?')) E.removeFailed().then(refresh);
  });

  /* ---------- status ---------- */
  let refreshing = false;
  async function refresh() {
    if (refreshing || !L.p) return;
    refreshing = true;
    try {
      setNet();
      const s = await E.stats();
      const on = navigator.onLine !== false;
      if (s.waiting) {
        $('statMain').innerHTML = '';
        $('statMain').append(s.waiting + ' Datei(en) auf dem Gerät gesichert');
        const small = document.createElement('small');
        small.textContent = mb(s.waitingBytes) + (on ? ' · wird hochgeladen … ' + Math.round(s.sentBytes / Math.max(1, s.totalBytes) * 100) + ' %' : ' · wartet auf Internet');
        $('statMain').append(small);
        $('statBar').style.width = Math.round(s.sentBytes / Math.max(1, s.totalBytes) * 100) + '%';
      } else {
        $('statMain').textContent = s.batches.length ? 'Alles hochgeladen ✓' : 'Noch keine Fotos.';
      }
      show('statBarWrap', s.waiting > 0);
      show('offlineMsg', s.waiting > 0 && !on);
      show('failMsg', s.failed > 0);
      $('failText').textContent = s.failed + ' Datei(en) konnten nicht übertragen werden. ' + (s.errors[0] ? '(' + s.errors[0] + ')' : '');

      const ul = $('batches'); ul.innerHTML = '';
      s.batches.filter(function (b) { return b.p === L.p && b.g === L.g; }).slice(0, 6).forEach(function (b) {
        const li = document.createElement('li');
        const a = document.createElement('span');
        const d = new Date(b.createdAt);
        a.textContent = (b.houseName ? b.houseName + ' · ' : '') + d.toLocaleDateString('de-DE') + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        const c = document.createElement('span');
        c.textContent = b.finished ? b.okCount + ' ✓ abgeschlossen' : b.doneCount + ' / ' + b.count + ' hochgeladen';
        li.append(a, c); ul.appendChild(li);
      });
    } finally { refreshing = false; }
  }

  /* ---------- start ---------- */
  async function init() {
    setNet();
    if ('serviceWorker' in navigator) {
      try { swReg = await navigator.serviceWorker.register('sw.js'); } catch (e) {}
    }
    E.onChange(function () { refresh(); });
    window.addEventListener('online', function () { setNet(); kick(); });
    window.addEventListener('offline', setNet);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) kick(); });
    setInterval(refresh, 2000);
    setInterval(function () { if (navigator.onLine !== false) kick(); }, 30000);

    const ua = navigator.userAgent;
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    show('iosHint', /iPhone|iPad|iPod/.test(ua) && !standalone);

    profile = await E.getProfile();

    if (!L.p || !L.g || !L.k) {
      const list = await E.listProjects();
      const ul = $('projects');
      list.forEach(function (pr) {
        const li = document.createElement('li'), a = document.createElement('a');
        a.href = pr.url; a.textContent = pr.project;
        const s = document.createElement('span'); s.textContent = pr.gewerk; a.appendChild(s);
        li.appendChild(a); ul.appendChild(li);
      });
      show('noProjects', !list.length);
      show('homeView', true);
      kick();
      return;
    }

    show('mainView', true);
    renderProfile(false);
    proj = await E.getProject(KEY);
    renderProject();
    try {
      const r = await E.api('project', L, 20000);
      proj = { p: L.p, g: L.g, k: L.k, url: location.href, project: r.project, gewerk: r.gewerk, houses: r.houses, categories: r.categories || [] };
      await E.saveProject(KEY, proj);
      renderProject();
    } catch (e) {
      if (e.code === 'INVALID_LINK') {
        show('mainView', false);
        $('errorText').textContent = e.message;
        show('errorView', true);
      } else if (!proj) {
        if (navigator.onLine !== false) {
          $('firstOpenOffline').textContent = 'Projektdaten konnten nicht geladen werden: ' + e.message + (e.code ? ' [' + e.code + ']' : '');
          $('firstOpenOffline').className = 'banner err';
        }
        show('firstOpenOffline', true);
      }
    }
    refresh();
    checkDrafts();
    kick();
  }
  init();
})();
