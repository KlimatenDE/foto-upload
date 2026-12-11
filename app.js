/* Klimaten Foto-Upload – page logic */
(function () {
  'use strict';
  const E = self.KlimatenEngine;
  const $ = function (id) { return document.getElementById(id); };
  const q = new URLSearchParams(location.search);
  const L = { p: q.get('p') || '', g: q.get('g') || '', k: q.get('k') || '' };
  const KEY = L.p + '|' + L.g;
  let proj = null, profile = { name: '', company: '' }, swReg = null;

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
    updatePickers();
  }

  function selectedHouse() {
    const houses = (proj && proj.houses) || [];
    return houses.filter(function (h) { return h.id === $('house').value; })[0] || null;
  }

  function validationError() {
    if (!proj) return 'Projektdaten fehlen – bitte den Link einmal mit Internet öffnen.';
    if (profile.name.length < 2) return 'Bitte deinen Namen eingeben.';
    if (profile.company.length < 2) return 'Bitte deine Firma eingeben.';
    if (proj.houses && proj.houses.length && !selectedHouse()) return 'Bitte Haus / Netzanschluss auswählen.';
    return '';
  }

  function updatePickers() {
    const bad = !!validationError();
    $('pickCamera').classList.toggle('disabled', bad);
    $('pickGallery').classList.toggle('disabled', bad);
    if (!bad) msg('');
  }

  ['pickCamera', 'pickGallery'].forEach(function (id) {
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

  async function onFiles(e) {
    const files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const err = validationError();
    if (err) return msg(err);
    const h = selectedHouse();
    try {
      const r = await E.enqueue({
        p: L.p, g: L.g, k: L.k, project: proj.project,
        houseId: h ? h.id : '', houseName: h ? h.name : '',
        name: profile.name, company: profile.company, comment: $('comment').value.trim(),
      }, files);
      await E.saveProfile(profile);
      renderProfile(false);
      toast(r.count === 1 ? '1 Datei auf dem Gerät gesichert' : r.count + ' Dateien auf dem Gerät gesichert');
      kick();
    } catch (ex) {
      msg('Speichern auf dem Gerät fehlgeschlagen: ' + (ex && ex.message || ex) + '. Ist der Speicher voll?');
    }
  }
  $('camera').addEventListener('change', onFiles);
  $('gallery').addEventListener('change', onFiles);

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
      proj = { p: L.p, g: L.g, k: L.k, url: location.href, project: r.project, gewerk: r.gewerk, houses: r.houses };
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
    kick();
  }
  init();
})();
