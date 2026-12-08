// DH Trails v0.8 — shared shell: tabs, account dialog and map helpers for every page.
import {discoverApi, createCloudApi} from './api-client.mjs';
import {T, dec, lang, locale, setLang, tServer, translatePage} from './i18n.mjs';
import {sectorName} from './sector-comparison.mjs';
import {RANKINGS_SEEN} from './first-steps.mjs';

export const $ = id => document.getElementById(id);
export function node(tag, props = {}, children = []) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
export function say(el, message, type = '') {
  el.textContent = message;
  el.className = (el.dataset.base || el.className.split(' ')[0]) + (type ? ' ' + type : '');
  placeNotice(el, message);
}

// A card's longer explanations (the paragraphs marked data-info) open from an ⓘ next to its title: closed at
// first, and remembered once opened, card by card (by the page and the data-info name).
const INFO_OPEN = 'dh-ayudas-abiertas';
function foldHelp() {
  const read = () => {try {return JSON.parse(localStorage.getItem(INFO_OPEN)) || {};} catch {return {};}};
  const page = location.pathname.split('/').pop() || 'tablon.html';
  for (const panel of document.querySelectorAll('main .panel')) {
    const texts = [...panel.querySelectorAll('[data-info]')], title = panel.querySelector('.panel-title h2');
    if (!texts.length || !title) continue;
    const key = page + '#' + texts[0].dataset.info;
    const button = node('button', {type: 'button', className: 'info-btn', textContent: 'ⓘ'});
    button.setAttribute('aria-label', T('Más información'));
    const set = shown => {
      texts.forEach(text => {text.hidden = !shown;});
      button.setAttribute('aria-expanded', String(shown));
      button.classList.toggle('on', shown);
    };
    set(!!read()[key]);
    button.addEventListener('click', () => {
      const shown = button.getAttribute('aria-expanded') !== 'true', open = read();
      set(shown);
      if (shown) open[key] = 1; else delete open[key];
      try {localStorage.setItem(INFO_OPEN, JSON.stringify(open));} catch {}
    });
    title.append(button);
  }
}
foldHelp();

// A notice goes next to the button that caused it. Each page has one status line at its foot; when it answers
// something the rider has just done inside a card (a click or a chosen file, under a minute ago), it moves to the
// bottom of that card and scrolls into view, so nobody has to look for it at the end of the page. Anything else
// (what a page says while it loads) stays at the foot. Only the cards written in the page itself count: one a
// page draws later can be redrawn, and would take the status line with it.
const STATIC_PANELS = new WeakSet(document.querySelectorAll('main .panel'));
let lastAction = {el: null, at: 0};
const noteAction = el => { if (el) lastAction = {el, at: Date.now()}; };
document.addEventListener('click', e => noteAction(e.target.closest?.('button, a, label, summary, input, select, [role="button"]')), true);
document.addEventListener('change', e => noteAction(e.target), true);
function placeNotice(el, message) {
  if (el.id !== 'status') return;
  if (!el.statusHome) {
    if (el.parentElement?.tagName !== 'MAIN') return;
    el.statusHome = document.createComment(' status ');
    el.before(el.statusHome);
  }
  const action = lastAction.el?.isConnected && Date.now() - lastAction.at < 60000 ? lastAction.el : null;
  const panel = message && action?.closest('main .panel');
  if (panel && STATIC_PANELS.has(panel) && !panel.closest('[hidden]')) {
    if (panel.lastElementChild !== el) panel.append(el);
    el.classList.add('in-panel');
    requestAnimationFrame(() => el.scrollIntoView({block: 'nearest', behavior: 'smooth'}));
  } else if (el.previousSibling !== el.statusHome) el.statusHome.after(el);
}

// iPhone and iPad (an iPad says it is a Mac, but a Mac has no touch screen).
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Inside the app for Android or iPhone (Capacitor) there is nothing to install.
const NATIVE = !!window.Capacitor?.isNativePlatform?.();
const INSTALLED = NATIVE || window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

// The menu: five destinations, the same for everyone, at the bottom of a phone's screen and along the top on a
// computer, with Grabar in the middle. A computer does not record rides, so there it offers to upload one instead
// (in Mis bajadas). Rankings holds the records and the tournament (records.html and index.html, as two tabs).
const ICONS = {
  home: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  runs: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 2.5h5M12 2.5V6"/>',
  record: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>',
  upload: '<path d="M12 16V4M6.5 9.5 12 4l5.5 5.5M4 20h16"/>',
  rankings: '<path d="M4 20h16M6 20v-6h4v6M10 20V9h4v11M14 20v-8h4v8"/>',
  social: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M15.5 4.6a3.5 3.5 0 0 1 0 6.8M17.5 13.6A6.5 6.5 0 0 1 21.5 20"/>',
};
const icon = name => node('span', {className: 'nav-icon', ariaHidden: 'true',
  innerHTML: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>'});
const RECORDS_HERE = NATIVE || !!window.matchMedia?.('(pointer: coarse)').matches;
export const canRecord = RECORDS_HERE;
const TABS = [
  {href: './tablon.html', label: T('Inicio'), icon: 'home', pages: ['tablon']},
  {href: './entrenamiento.html', label: T('Mis bajadas'), icon: 'runs', pages: ['entrenamiento']},
  RECORDS_HERE ? {href: './grabar.html', label: T('Grabar'), icon: 'record', pages: ['grabar'], main: true} :
    {href: './entrenamiento.html#subir', label: T('Subir ruta'), icon: 'upload', pages: [], main: true, upload: true},
  {href: './records.html', label: T('Rankings'), icon: 'rankings', pages: ['records', 'timetrial', 'circuitos'], rankings: true},
  {href: './social.html', label: T('Social'), icon: 'social', pages: ['social']},
];
// The account menu, opened from your name: the rest of the pages and the settings. The circuits editor is for
// every rider; the tournaments only for the organization; the app's page everywhere but in the app itself.
const MENU = [
  {href: './cuenta.html', label: T('Tu cuenta'), page: 'cuenta', signedIn: true},
  {href: './circuitos.html', label: T('Circuitos'), page: 'circuitos'},
  {href: './torneos.html', label: T('Torneos'), page: 'torneos', admin: true},
  {href: './app.html', label: T('Descargar la app'), page: 'app', web: true},
  {href: './ayuda.html', label: T('Ayuda'), page: 'ayuda'},
  {href: './privacidad.html', label: T('Privacidad'), page: 'privacidad'},
];

export async function startShell(page) {
  // pending: friend requests and group invitations waiting in Social, counted on the menu.
  const shell = {api: null, me: null, health: null, listeners: [], pending: 0};
  translatePage();
  // In the app for Android, a route shared to it goes to the training page, which takes it; a page that
  // would take it itself (the time trial) is left before it does.
  if (nativeShare) {
    nativeShare.onShared(() => location.assign('./entrenamiento.html?compartido'));
    if (page !== 'entrenamiento' && (await nativeShare.peek())) {
      location.assign('./entrenamiento.html?compartido');
      await new Promise(() => {});
    }
  }
  // Installed on a phone, the app can receive GPX files shared from other apps (sw.js).
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(() => {});
  // Chrome and Edge can install it: then a button for it, instead of their own banner.
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', event => {event.preventDefault(); installPrompt = event; draw();});
  window.addEventListener('appinstalled', () => {installPrompt = null; draw();});
  // On an iPhone it is installed from the browser's Share menu: the button explains how.
  const iosHelp = IOS && !INSTALLED ? iosInstallDialog() : null;
  if (iosHelp) document.body.append(iosHelp);
  // iOS only lets a file be chosen when it knows its type, and a .gpx saved from another app may not be
  // one of them: there, any file can be chosen (the server checks what it is).
  if (IOS) document.querySelectorAll('input[type=file]').forEach(input => {if (/\.gpx/.test(input.accept)) input.removeAttribute('accept');});
  const nav = $('appNav');
  const tabs = node('div', {className: 'navlinks'});
  const account = node('div', {className: 'account'});
  // ES | EN: the app's language on this device.
  const languages = node('div', {className: 'lang-switch', role: 'group', ariaLabel: T('Idioma')}, ['es', 'en'].map(code => {
    const button = node('button', {type: 'button', textContent: code.toUpperCase(), className: code === lang ? 'selected' : '',
      title: {es: 'Español', en: 'English'}[code]});
    button.addEventListener('click', () => {if (code !== lang) setLang(code);});
    return button;
  }));
  const menu = node('div', {className: 'account-menu', id: 'accountMenu', hidden: true});
  const closeMenu = () => {menu.hidden = true; account.querySelector('[aria-expanded]')?.setAttribute('aria-expanded', 'false');};
  document.addEventListener('click', e => {if (!menu.hidden && !account.contains(e.target)) closeMenu();});
  document.addEventListener('keydown', e => {if (e.key === 'Escape' && !menu.hidden) closeMenu();});
  nav.className = 'nav';
  nav.append(node('a', {className: 'logo', href: './tablon.html'}, [
    node('div', {className: 'flag', textContent: '▦', ariaHidden: 'true'}),
    node('div', {}, [node('strong', {innerHTML: 'DH<span>TRAILS</span> LOCAL'}), node('small', {textContent: 'DOWNHILL PERFORMANCE LAB'})])]),
    tabs, account);
  document.body.classList.add('has-tabbar');
  // Rankings: the records, the tournament and the circuits, as tabs of one destination (each still its own page).
  if (['records', 'timetrial', 'circuitos'].includes(page)) {
    try {localStorage.setItem(RANKINGS_SEEN, '1');} catch {}   // the third of «Tus primeros pasos» (first-steps.mjs)
    const sub = node('nav', {className: 'subtabs'}, [['./records.html', T('Récords'), 'records'], ['./index.html', T('Torneo'), 'timetrial'],
      ['./circuitos.html', T('Circuitos'), 'circuitos']].map(([href, label, p]) => {
      const a = node('a', {href, textContent: label, className: p === page ? 'selected' : ''});
      if (p === page) a.setAttribute('aria-current', 'page');
      return a;
    }));
    sub.setAttribute('aria-label', T('Rankings'));
    document.querySelector('main')?.prepend(sub);
  }
  const dialog = authDialog(shell);
  // Without an account each page says what it is for, with a button to sign in (data-login) or to
  // create the account (data-login="signup"): the dialog opens only when asked, never by itself.
  document.querySelectorAll('[data-login]').forEach(b => b.addEventListener('click', () => shell.askLogin('', b.dataset.login || 'login')));
  document.body.append(dialog);

  const draw = () => {
    document.querySelectorAll('[data-login]').forEach(b => {b.hidden = !shell.api || !!shell.me;});
    tabs.replaceChildren(...TABS.map(t => {
      const here = t.pages.includes(page);
      // Rankings opens the records; without an account, the tournament (the records need one).
      const link = node('a', {href: t.rankings && !shell.me ? './index.html' : t.href,
        className: 'nav-tab' + (here ? ' selected' : '') + (t.main ? ' main' : '')}, [icon(t.icon), node('span', {className: 'nav-label', textContent: t.label})]);
      if (here) link.setAttribute('aria-current', 'page');
      // Already in Mis bajadas: «Subir ruta» opens the file chooser straight away.
      if (t.upload && $('quickUpload')) link.addEventListener('click', e => {e.preventDefault(); $('quickUpload').click();});
      if (t.icon === 'social' && shell.pending) {
        link.append(node('em', {className: 'nav-badge', textContent: String(shell.pending)}));
        link.title = T('Tienes solicitudes o invitaciones pendientes');
      }
      return link;
    }));
    const items = MENU.filter(m => (!m.signedIn || shell.me) && (!m.admin || shell.me?.organizer) && !(m.web && NATIVE))
      .map(m => node('a', {href: m.href, textContent: m.label, className: m.page === page ? 'selected' : ''}));
    if (installPrompt) {
      const install = node('button', {type: 'button', textContent: T('Instalar app'),
        title: T('Como una app en el móvil o el ordenador; en Android aparece al compartir un GPX desde otra app')});
      install.addEventListener('click', async () => {const prompt = installPrompt; installPrompt = null; draw(); await prompt.prompt();});
      items.push(install);
    } else if (iosHelp) {
      const install = node('button', {type: 'button', textContent: T('Instalar app')});
      install.addEventListener('click', () => {closeMenu(); iosHelp.showModal();});
      items.push(install);
    }
    items.push(node('div', {className: 'menu-row'}, [node('span', {textContent: T('Idioma')}), languages]));
    const toggle = node('button', {type: 'button', className: 'account-btn'});
    for (const [name, value] of [['aria-haspopup', 'true'], ['aria-expanded', 'false'], ['aria-controls', 'accountMenu']]) toggle.setAttribute(name, value);
    toggle.addEventListener('click', () => {menu.hidden = !menu.hidden; toggle.setAttribute('aria-expanded', String(!menu.hidden));});
    account.replaceChildren();
    if (shell.api && shell.me) {
      toggle.append(node('span', {className: 'who', textContent: shell.me.local ? T('Este PC') : shell.me.display_name || shell.me.email}), node('span', {className: 'caret', textContent: '▾', ariaHidden: 'true'}));
      toggle.title = T('Tu cuenta');
      if (!shell.me.local) {
        const out = node('button', {type: 'button', className: 'menu-out', textContent: T('Salir')});
        out.addEventListener('click', async () => {closeMenu(); await shell.api.signOut(); shell.setUser(null);});
        items.push(out);
      }
      account.append(toggle);
    } else {
      // Without an account: «Entrar» at hand, and the menu (language, the app, privacy) beside it.
      toggle.append(node('span', {textContent: '☰', ariaHidden: 'true'}));
      toggle.setAttribute('aria-label', T('Menú'));
      toggle.title = T('Menú');
      if (shell.api) {
        const enter = node('button', {type: 'button', className: 'btn outline', textContent: T('Entrar')});
        enter.addEventListener('click', () => shell.askLogin());
        const join = node('button', {type: 'button', textContent: T('Crear cuenta')});
        join.addEventListener('click', () => {closeMenu(); shell.askLogin('', 'signup');});
        items.unshift(join);
        account.append(enter);
      }
      account.append(toggle);
    }
    menu.replaceChildren(...items);
    account.append(menu);
  };
  shell.setUser = user => {shell.me = user; draw(); shell.listeners.forEach(fn => fn(user)); shell.refreshPending();};
  // What waits in Social, for the menu; it never holds the page up.
  shell.refreshPending = async () => {
    const before = shell.pending;
    try {
      const p = shell.api && shell.me && !shell.me.local ? await shell.api.socialPending() : null;
      shell.pending = p ? p.friends + p.groups : 0;
    } catch {shell.pending = 0;}
    if (shell.pending !== before) draw();
  };
  shell.onUser = fn => shell.listeners.push(fn);
  shell.askLogin = (message = '', mode = 'login') => {dialog.querySelector('.auth-note').textContent = message; dialog.setMode(mode); dialog.showModal();};
  draw();

  const config = await discoverApi();
  if (!config) return shell;
  shell.api = createCloudApi(config);
  shell.health = await shell.api.health();
  shell.me = shell.health.local_mode ? await shell.api.localSession() : await shell.api.user();
  dialog.querySelector('.invite').hidden = !shell.health.invite_required;
  dialog.querySelector('.forgot').hidden = !shell.health.password_reset;
  draw();
  shell.refreshPending();
  return shell;
}

// The app for Android keeps a file shared to it (Share → DH Trails) until a page takes it; through the
// bridge Capacitor puts in the page (the page comes from the server, without Capacitor's own JavaScript).
const cap = typeof window === 'undefined' ? null : window.Capacitor;
const nativeShare = cap?.isNativePlatform?.() && cap.PluginHeaders?.some(p => p.name === 'SharedFile') ? {
  peek: () => cap.nativePromise('SharedFile', 'peek', {}).then(r => !!r?.pending).catch(() => false),
  take: () => cap.nativePromise('SharedFile', 'take', {}).catch(() => null),
  onShared: fn => cap.nativeCallback('SharedFile', 'addListener', {eventName: 'shared'}, fn),
} : null;

// A GPX, TCX or FIT shared to the installed app from another one: the app keeps it, or in the web the
// service worker does and a page opened with ?compartido takes it. It goes into the page's file input.
// {file}, {missing: true} when it did not arrive, or null when nothing was shared.
export async function takeShared(input) {
  const asked = new URLSearchParams(location.search).has('compartido');
  if (!asked && !nativeShare) return null;
  if (asked) history.replaceState(null, '', location.pathname);  // a reload does not take it again
  try {
    let file = null;
    const native = nativeShare ? await nativeShare.take() : null;
    if (native?.data) file = new File([Uint8Array.from(atob(native.data), c => c.charCodeAt(0))], native.name || 'ruta');
    else if (!asked) return null;
    else {
      const kept = await (await caches.open('dh-compartido')).match(new URL('./compartido', location.href).href);
      if (!kept) return {missing: true};
      file = new File([await kept.blob()], decodeURIComponent(kept.headers.get('X-File-Name') || 'ruta.gpx'),
        {type: kept.headers.get('Content-Type') || ''});
    }
    const chosen = new DataTransfer();
    chosen.items.add(file);
    input.files = chosen.files;
    input.dispatchEvent(new Event('change'));
    return {file};
  } catch {return {missing: true};}
}

function iosInstallDialog() {
  const done = node('button', {type: 'button', className: 'btn primary full', textContent: T('Entendido')});
  const dialog = node('dialog', {className: 'auth'}, [node('div', {className: 'auth-form'}, [
    node('h2', {className: 'dialog-title', textContent: T('Instalar DH Trails en el iPhone')}),
    node('ol', {className: 'steps'}, [
      node('li', {textContent: T('Pulsa Compartir en el navegador: el cuadrado con una flecha hacia arriba (en Safari, abajo).')}),
      node('li', {textContent: T('Baja y elige «Añadir a pantalla de inicio».')}),
      node('li', {textContent: T('Pulsa «Añadir». Aparece el icono de DH Trails y la app se abre a pantalla completa.')})]),
    node('p', {className: 'help', textContent: T('Para subir una ruta desde el iPhone, guarda antes el GPX en Archivos y elígelo con «Importar GPX / TCX».')}),
    done])]);
  done.addEventListener('click', () => dialog.close());
  return dialog;
}

function authDialog(shell) {
  const field = (label, input) => node('label', {className: 'field'}, [node('span', {className: 'field-title', textContent: label}), input]);
  const name = node('input', {autocomplete: 'nickname', maxLength: 30, placeholder: T('Ej. Rider Uno')});
  const email = node('input', {type: 'email', autocomplete: 'email', placeholder: T('correo@ejemplo.com')});
  const password = node('input', {type: 'password', autocomplete: 'current-password', minLength: 8});
  const invite = node('input', {autocomplete: 'off', placeholder: T('Te lo da la organización')});
  const note = node('p', {className: 'auth-note help'});
  const feedback = node('p', {className: 'save-feedback', role: 'status'});
  feedback.dataset.base = 'save-feedback';
  const nameField = field(T('Nombre de piloto (sale en la clasificación)'), name);
  const inviteField = node('div', {className: 'invite'}, [field(T('Código de invitación'), invite)]);
  const legal = node('p', {className: 'help invite'}, [T('Al crear la cuenta aceptas la') + ' ',
    node('a', {href: './privacidad.html', target: '_blank', textContent: T('política de privacidad y las normas del tablón')}), '.']);
  let mode = 'login';
  const login = node('button', {type: 'button', className: 'tab-btn selected', textContent: T('Entrar')});
  const signup = node('button', {type: 'button', className: 'tab-btn', textContent: T('Crear cuenta')});
  const submit = node('button', {type: 'submit', className: 'btn primary full', textContent: T('Entrar')});
  const cancel = node('button', {type: 'button', className: 'text-btn', textContent: T('Cancelar')});
  // A forgotten password: the mail gets a link to choose a new one (only when the server can send mail).
  const forgot = node('button', {type: 'button', className: 'text-btn forgot', textContent: T('¿Has olvidado la contraseña?')});
  const passwordField = field(T('Contraseña (mínimo 8 caracteres)'), password);
  const setMode = next => {
    mode = next;
    login.classList.toggle('selected', mode !== 'signup');
    signup.classList.toggle('selected', mode === 'signup');
    nameField.hidden = mode !== 'signup';
    passwordField.hidden = mode === 'forgot';
    inviteField.classList.toggle('off', mode !== 'signup');
    legal.classList.toggle('off', mode !== 'signup');
    forgot.hidden = mode !== 'login' || !shell.health?.password_reset;
    submit.textContent = {login: T('Entrar'), signup: T('Crear cuenta'), forgot: T('Enviar el enlace')}[mode];
    password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    say(feedback, mode === 'forgot' ? T('Escribe el correo de tu cuenta y te enviaremos un enlace para elegir una contraseña nueva.') : '');
  };
  forgot.addEventListener('click', () => {setMode('forgot'); email.focus();});
  login.addEventListener('click', () => setMode('login'));
  signup.addEventListener('click', () => setMode('signup'));
  const form = node('form', {method: 'dialog', className: 'auth-form'}, [
    node('div', {className: 'tab-row'}, [login, signup]), note, nameField, field(T('Correo electrónico'), email),
    passwordField, forgot, inviteField, feedback, submit, legal, cancel]);
  const dialog = node('dialog', {className: 'auth'}, [form]);
  cancel.addEventListener('click', () => dialog.close());
  // Opened again after asking for a link: back to signing in.
  dialog.addEventListener('close', () => {if (mode === 'forgot') setMode('login');});
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!shell.api) return say(feedback, T('No hay conexión con el servidor.'), 'error');
    submit.disabled = true;
    try {
      if (mode === 'forgot') {
        const sent = await shell.api.forgotPassword(email.value.trim());
        return say(feedback, tServer(sent.detail), 'success');
      }
      const result = mode === 'login'
        ? await shell.api.signIn(email.value.trim(), password.value)
        : await shell.api.signUp(email.value.trim(), password.value, {displayName: name.value.trim(), inviteCode: invite.value.trim()});
      password.value = '';
      say(feedback, '');
      dialog.close();
      shell.setUser(result.user);
    } catch (err) {say(feedback, err.message, 'error');}
    finally {submit.disabled = false;}
  });
  setMode('login');
  dialog.setMode = setMode;
  return dialog;
}

// ---- Map helpers shared by every page
// Base maps: OpenStreetMap with the trails, or Esri satellite imagery with place names on top.
// The last choice is remembered on this device (by its Spanish name, in either language).
const BASE_MAP_KEY = 'dhtrailslocal:map:base';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
export function createMap(id) {
  const map = L.map(id, {zoomControl: true}).setView([36.76, -4.46], 12);
  const bases = {
    [T('Mapa')]: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'}),
    [T('Satélite')]: L.layerGroup([
      L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', {maxZoom: 19, maxNativeZoom: 18,
        attribution: T('Imágenes') + ' &copy; Esri, Maxar, Earthstar Geographics'}),
      L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {maxZoom: 19, maxNativeZoom: 18}),
    ]),
  };
  let base = 'Mapa';
  try {if (localStorage.getItem(BASE_MAP_KEY) === 'Satélite') base = 'Satélite';} catch {}
  bases[T(base)].addTo(map);
  L.control.layers(bases, null, {position: 'topright', collapsed: false}).addTo(map);
  map.on('baselayerchange', e => {try {localStorage.setItem(BASE_MAP_KEY, e.name === T('Satélite') ? 'Satélite' : 'Mapa');} catch {}});
  const layers = [];
  return {
    map,
    add(layer) {layer.addTo(map); layers.push(layer); return layer;},
    clear() {layers.splice(0).forEach(layer => map.removeLayer(layer));},
    fit(points, padding = 30) {if (points.length) map.fitBounds(L.latLngBounds(points), {padding: [padding, padding]});},
  };
}
const MARKER_COLORS = {start: '#1fd68c', finish: '#f85d74', gate: '#f2c34f'};
export function pin(view, latlon, kind, label, onDrop) {
  // The start's and the finish's initials, in the page's language.
  const glyph = {start: T('Salida')[0], finish: T('Meta')[0], gate: '◆'}[kind];
  const html = '<div class="pin" style="background:' + MARKER_COLORS[kind] + '">' + glyph + '</div>';
  const marker = view.add(L.marker(latlon, {draggable: !!onDrop, bubblingMouseEvents: false,
    icon: L.divIcon({html, className: '', iconSize: [28, 28], iconAnchor: [14, 14]})}));
  if (label) marker.bindTooltip(label, {direction: 'top', offset: [0, -12]});
  if (onDrop) marker.on('dragend', () => onDrop(marker.getLatLng()));
  return marker;
}
// A saved circuit: blue line, start, finish and the segment boundaries.
export function drawCircuit(view, circuit, {fit = true, color = '#229fff', weight = 6} = {}) {
  const pts = circuit.points.map(p => [p[0], p[1]]);
  view.add(L.polyline(pts, {color, weight, opacity: .9}));
  pin(view, pts[0], 'start', T('Salida'));
  circuit.sectors.forEach((s, i) => {
    const label = T('Sector {n}', {n: i + 1}), name = sectorName(s.name);
    pin(view, pts[s.index], 'gate', label + (name && name !== label ? ' · ' + name : ''));
  });
  pin(view, pts.at(-1), 'finish', T('Meta'));
  if (fit) view.fit(pts);
  return pts;
}
export const km = metres => dec(metres / 1000, 2) + ' km';
export const dateText = iso => iso ? new Date(iso).toLocaleDateString(locale, {day: 'numeric', month: 'short', year: 'numeric'}) : '—';
