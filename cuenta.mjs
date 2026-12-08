// DH Trails — your account: your details (the name and whether you show in Records), a link by mail to choose a new password, the riders you blocked on
// the board, and deleting the account with all its data (backend: POST /api/auth/delete-account, app/accounts.py).
import {$, node, say, startShell} from './app-shell.mjs';
import {T} from './i18n.mjs';

let shell = null;
const status = (message, type = '') => say($('status'), message, type);
// What the name and records boxes say, right under them.
const nameNote = (message, type = '') => {$('nameNote').hidden = !message; say($('nameNote'), message, type);};

function show() {
  const me = shell?.me;
  $('signedIn').hidden = !me;
  $('signedOut').hidden = !!me;
  if (!me) return;
  $('email').textContent = me.email;
  $('displayName').value = me.display_name || '';
  // The organization's account (and a PC's own, offline) is not deleted from here.
  const kept = !!me.organizer || !!me.local;
  $('deleteBox').hidden = kept;
  $('organizerNote').hidden = !kept;
  if (!me.local) loadBlocked().catch(err => status(err.message, 'error'));
  shell.api.records().then(data => showVisible(data.visible)).catch(err => nameNote(err.message, 'error'));
}

// Whether your best times show in Records (the same setting as there); the tournaments always show your entries.
function showVisible(visible) {
  $('visible').checked = visible;
  $('visibleHelp').textContent = visible ?
    T('Los demás ven en Récords tu nombre y tu mejor tiempo en cada circuito (nunca tus rutas). En los torneos sales siempre que envías una bajada.') :
    T('No sales en Récords: nadie ve allí tus tiempos, y tú sí ves los de los demás. En los torneos sales siempre que envías una bajada.');
}

$('saveName').addEventListener('click', async () => {
  $('saveName').disabled = true;
  try {
    shell.setUser({...shell.me, ...await shell.api.setDisplayName($('displayName').value.trim())});
    nameNote(T('Nombre guardado.'), 'success');
  } catch (err) {nameNote(T('No se pudo guardar el nombre: {error}', {error: err.message}), 'error');}
  finally {$('saveName').disabled = false;}
});

$('visible').addEventListener('change', async e => {
  try {
    showVisible((await shell.api.showInRecords(e.target.checked)).visible);
    nameNote(e.target.checked ? T('Ya sales en las clasificaciones.') : T('Ya no sales en las clasificaciones.'), 'success');
  } catch (err) {e.target.checked = !e.target.checked; nameNote(err.message, 'error');}
});

async function loadBlocked() {
  const blocked = await shell.api.blocks();
  $('blocked').replaceChildren(...(blocked.length ? blocked.map(b => {
    const undo = node('button', {type: 'button', textContent: T('Desbloquear')});
    undo.addEventListener('click', async () => {
      try {await shell.api.unblock(b.id); await loadBlocked(); status(T('Has desbloqueado a {name}.', {name: b.name}), 'success');}
      catch (err) {status(err.message, 'error');}
    });
    return node('div', {className: 'item'}, [node('span', {textContent: b.name}), undo]);
  }) : [node('p', {className: 'placeholder', textContent: T('No has bloqueado a nadie.')})]));
}

$('sendLink').addEventListener('click', async () => {
  try {
    await shell.api.forgotPassword(shell.me.email);
    status(T('Te hemos enviado el enlace a {email}. Mira también en spam.', {email: shell.me.email}), 'success');
  } catch (err) {status(err.message, 'error');}
});

$('deleteAccount').addEventListener('click', async () => {
  const password = $('deletePassword').value;
  if (!password) return status(T('Escribe tu contraseña para borrar la cuenta.'), 'error');
  if (!window.confirm(T('¿Borrar tu cuenta y todos tus datos? No se puede deshacer.'))) return;
  $('deleteAccount').disabled = true;
  try {
    await shell.api.deleteAccount(password);
    await shell.api.signOut();
    shell.setUser(null);
    status(T('Tu cuenta y tus datos se han borrado.'), 'success');
  } catch (err) {status(err.message, 'error');}
  finally {$('deleteAccount').disabled = false;}
});

async function start() {
  shell = await startShell('cuenta');
  shell.onUser(show);
  show();
}
start().catch(err => status('Error: ' + err.message, 'error'));
