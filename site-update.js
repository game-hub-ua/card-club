(() => {
  const script = document.currentScript;
  const marker = 'meta[name="club-build"]';
  const current = document.querySelector(marker)?.content;
  const isVersion = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
  if (!isVersion(current)) return;

  const manifest = new URL('version.json', script.src);
  const translations = {
    uk: ['Доступне оновлення', 'Оновити', 'Пізніше', 'Оновлення ще недоступне. Спробуйте трохи пізніше.'],
    ru: ['Доступно обновление', 'Обновить', 'Позже', 'Обновление пока недоступно. Попробуйте чуть позже.'],
    en: ['Update available', 'Update', 'Later', 'The update is not ready yet. Try again shortly.'],
    de: ['Update verfügbar', 'Aktualisieren', 'Später', 'Das Update ist noch nicht verfügbar. Versuche es später erneut.']
  };

  const status = document.createElement('div');
  status.id = 'club-update-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');

  const panel = document.createElement('section');
  panel.id = 'club-update';
  panel.hidden = true;
  panel.setAttribute('aria-labelledby', 'club-update-title');
  const title = document.createElement('p');
  title.id = 'club-update-title';
  const error = document.createElement('p');
  error.hidden = true;
  const update = document.createElement('button');
  const later = document.createElement('button');
  update.type = later.type = 'button';
  panel.append(title, error, update, later);
  document.body.append(status, panel);

  const dismissed = new Set();
  const announced = new Set();
  let pending, failed, focusBefore;
  let checking = false, opening = false, interacted = false, firstCheck = true;
  const language = () => window.ClubCore?.getLang() || document.documentElement.lang;
  const labels = () => translations[language()] || translations.uk;
  const busy = () => script.hasAttribute('data-game') && (window.clubUpdateBusy?.() ?? true);

  for (const event of ['pointerdown', 'keydown', 'input', 'click']) {
    document.addEventListener(event, () => { interacted = true; }, { once: true, capture: true });
  }
  panel.addEventListener('focusin', event => {
    if (!panel.contains(event.relatedTarget)) focusBefore = event.relatedTarget;
  });

  function isDismissed(version) {
    if (dismissed.has(version)) return true;
    try { return sessionStorage.getItem('club-update-dismissed:' + version) === '1'; }
    catch { return false; }
  }

  function render() {
    const visible = pending && !isDismissed(pending) && !document.hidden && !busy();
    if (!visible) {
      panel.hidden = true;
      status.textContent = '';
      return;
    }

    const [heading, accept, postpone, unavailable] = labels();
    panel.lang = status.lang = language();
    if (title.textContent !== heading) {
      title.textContent = heading;
      update.textContent = accept;
      later.textContent = postpone;
    }
    panel.hidden = false;
    if (!announced.has(pending)) {
      announced.add(pending);
      status.textContent = heading;
    }
    error.hidden = failed !== pending;
    if (!error.hidden && error.textContent !== unavailable) error.textContent = unavailable;
    if (!error.hidden && status.textContent !== unavailable) status.textContent = unavailable;
  }

  async function goToVersion(version, automatic) {
    if (opening || busy() || document.hidden) return;
    opening = true;
    failed = null;
    try {
      const target = new URL(location.href);
      target.searchParams.set('club-build', version);
      target.searchParams.set('club-refresh', Date.now().toString(36));

      // Check this exact HTML URL before leaving the working page.
      const response = await fetch(target, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('HTML unavailable');
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (html.querySelector(marker)?.content !== version) throw new Error('HTML propagation pending');
      if (pending !== version || busy() || document.hidden || (automatic && interacted)) return;
      location.replace(target);
    } catch {
      if (!automatic) failed = version;
    } finally {
      opening = false;
      render();
    }
  }

  async function check() {
    if (checking || document.hidden) return;
    const initial = firstCheck;
    firstCheck = false;
    checking = true;
    try {
      const url = new URL(manifest);
      url.searchParams.set('_', Date.now().toString(36));
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!response.ok) return;
      const { version } = await response.json();
      if (!isVersion(version)) return;
      if (pending !== version) failed = null;
      pending = version === current ? null : version;

      // The URL records the attempted version even if a CDN node serves old HTML.
      const request = new URL(location.href).searchParams;
      const attempted = request.get('club-build');
      const recentlyReloaded = Date.now() - parseInt(request.get('club-refresh'), 36) < 30000;
      if (initial && pending && attempted !== pending && !recentlyReloaded && !interacted && !isDismissed(pending)) {
        await goToVersion(pending, true);
      }
      render();
    } catch {
      // Keep the running site usable when the manifest cannot be fetched.
    } finally {
      checking = false;
    }
  }

  update.addEventListener('click', () => {
    if (pending) goToVersion(pending, false);
  });
  later.addEventListener('click', () => {
    if (!pending) return;
    dismissed.add(pending);
    try { sessionStorage.setItem('club-update-dismissed:' + pending, '1'); } catch {}
    render();
    if (focusBefore?.isConnected) focusBefore.focus();
  });
  document.addEventListener('visibilitychange', () => {
    render();
    if (!document.hidden) check();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) check(); });
  setInterval(check, 5 * 60 * 1000);
  // Games expose their existing state. A pending notice appears after play ends.
  setInterval(() => { if (pending) render(); }, 1000);
  check();
})();
