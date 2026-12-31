'use strict';
const VAULT = 'ifield_vault_v2', OLD = 'ifield_auth_accounts', ITER = 600000;
const $ = id => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = b => btoa(Array.from(new Uint8Array(b), c => String.fromCharCode(c)).join(''));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let accounts = [], key = null, salt = null, timer = null, idle = Date.now(), msgTimer;

const SETTINGS = 'ifield_auth_settings';
const prefs = { autolock: 120, hide: false };
try {
  const s = JSON.parse(localStorage.getItem(SETTINGS)) || {};
  if ([30, 120, 300].includes(s.autolock)) prefs.autolock = s.autolock;
  prefs.hide = !!(s.hide || s.hideCodes);
} catch (e) {}
const expired = () => Date.now() - idle > prefs.autolock * 1000;

function say(text) {
  $('msg').textContent = text;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => $('msg').textContent = '', 4000);
}

async function deriveKey(password, s) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: s, iterations: ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data)));
  return JSON.stringify({ v: 2, salt: b64(salt), iv: b64(iv), data: b64(ct) });
}
async function open_(box, k) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, k, unb64(box.data));
  return JSON.parse(dec.decode(pt));
}
const save = async () => localStorage.setItem(VAULT, await seal(accounts));

function base32(s) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of s.replace(/=+$/, '')) {
    const n = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch);
    if (n < 0) throw new Error('base32');
    value = ((value << 5) | n) & 0xffffff;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); }
  }
  return new Uint8Array(out);
}
// TOTP по RFC 6238
async function totp(a, time = Date.now()) {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(time / 1000 / a.period)));
  const k = await crypto.subtle.importKey('raw', base32(a.secret), { name: 'HMAC', hash: a.algo }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, counter.buffer));
  const off = h[h.length - 1] & 15;
  const num = new DataView(h.buffer).getUint32(off) & 0x7fffffff;
  return String(num % 10 ** a.digits).padStart(a.digits, '0');
}

// Всё, что пришло извне, проходит через эту проверку
function clean(a) {
  if (!a || typeof a.name !== 'string' || typeof a.secret !== 'string') return null;
  const secret = a.secret.replace(/[\s-]/g, '').toUpperCase().replace(/=+$/, '');
  if (!/^[A-Z2-7]{8,}$/.test(secret)) return null;
  const period = Number(a.period);
  return {
    name: a.name.trim().slice(0, 100) || 'Без названия', secret,
    digits: Number(a.digits) === 8 ? 8 : 6,
    period: Number.isInteger(period) && period >= 5 && period <= 300 ? period : 30,
    algo: ['SHA-1', 'SHA-256', 'SHA-512'].includes(a.algo) ? a.algo : 'SHA-1'
  };
}

async function render() {
  const q = $('search').value.toLowerCase();
  const rows = [];
  for (const a of accounts.filter(a => a.name.toLowerCase().includes(q))) {
    const code = await totp(a);
    const item = document.createElement('div');
    item.className = 'item';
    const top = document.createElement('div');
    top.className = 'row';
    const title = document.createElement('b');
    title.textContent = a.name;
    title.style.flex = '1';
    const del = document.createElement('button');
    del.textContent = '🗑';
    del.onclick = async () => {
      if (!confirm('Удалить «' + a.name + '»?')) return;
      accounts = accounts.filter(x => x !== a);
      await save(); render();
    };
    const edit = document.createElement('button');
    edit.textContent = '✏️';
    edit.onclick = async () => {
      const name = prompt('Новое название:', a.name);
      if (!key || !name || !name.trim()) return;
      a.name = name.trim().slice(0, 100);
      await save(); render();
    };
    top.append(title, edit, del);
    const c = document.createElement('div');
    c.className = 'code';
    const half = code.length / 2;
    c.textContent = prefs.hide ? '••• •••' : code.slice(0, half) + ' ' + code.slice(half);
    c.onclick = () => navigator.clipboard.writeText(code)
      .then(() => say('Код скопирован'), () => say('Не удалось скопировать'));
    const left = document.createElement('div');
    left.className = 'muted';
    left.textContent = 'осталось ' + (a.period - Math.floor(Date.now() / 1000) % a.period) + ' с';
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.style.width = (a.period - Math.floor(Date.now() / 1000) % a.period) / a.period * 100 + '%';
    item.append(top, c, left, bar);
    rows.push(item);
  }
  if (key) $('list').replaceChildren(...rows);
}

function showLock() {
  key = null; accounts = [];
  clearInterval(timer);
  $('list').replaceChildren();
  $('search').value = $('name').value = $('secret').value = '';
  $('oldPass').value = $('newPass').value = $('newPass2').value = '';
  const fresh = !localStorage.getItem(VAULT);
  $('lockText').textContent = fresh
    ? 'Придумайте мастер-пароль (от 10 символов). Восстановить его нельзя.'
    : 'Введите мастер-пароль.';
  $('pass2').hidden = !fresh;
  $('lock').hidden = false;
  $('app').hidden = true;
}

async function unlock() {
  const p = $('pass').value;
  const stored = localStorage.getItem(VAULT);
  $('unlock').disabled = true;
  try {
    if (stored) {
      const box = JSON.parse(stored);
      const s = unb64(box.salt);
      const k = await deriveKey(p, s);
      accounts = (await open_(box, k)).map(clean).filter(Boolean);
      key = k; salt = s;
    } else {
      if (p.length < 10) return say('Минимум 10 символов');
      if (p !== $('pass2').value) return say('Пароли не совпадают');
      salt = crypto.getRandomValues(new Uint8Array(16));
      key = await deriveKey(p, salt);
      // перенос старых открытых данных: удаляем их, только если перенеслось всё
      const old = JSON.parse(localStorage.getItem(OLD) || '[]');
      accounts = old.map(clean).filter(Boolean);
      await save();
      if (accounts.length === old.length) localStorage.removeItem(OLD);
      else say('Часть старых записей не перенесена, они сохранены');
    }
    $('pass').value = $('pass2').value = '';
    $('lock').hidden = true;
    $('app').hidden = false;
    idle = Date.now();
    await render();
    clearInterval(timer);
    timer = setInterval(() => expired() ? showLock() : render(), 1000);
  } catch (e) {
    key = null;
    say('Неверный пароль или повреждённые данные');
  } finally {
    $('unlock').disabled = false;
  }
}

function parseInput(name, value) {
  if (!value.startsWith('otpauth://')) return clean({ name, secret: value });
  const u = new URL(value);
  if (!value.startsWith('otpauth://totp/')) return null;
  const q = u.searchParams;
  return clean({
    name: name || decodeURIComponent(u.pathname.split('/').pop()),
    secret: q.get('secret') || '', digits: q.get('digits') || 6, period: q.get('period') || 30,
    algo: (q.get('algorithm') || 'SHA1').toUpperCase().replace('SHA', 'SHA-')
  });
}

$('unlock').onclick = unlock;
$('pass').onkeydown = $('pass2').onkeydown = e => { if (e.key === 'Enter') unlock(); };
$('lockNow').onclick = showLock;
$('search').oninput = render;
$('add').onclick = async () => {
  const a = parseInput($('name').value.trim(), $('secret').value.trim());
  if (!a || !$('name').value.trim() && !$('secret').value.startsWith('otpauth://'))
    return say('Проверьте название и ключ');
  accounts.push(a);
  await save();
  $('name').value = $('secret').value = '';
  say('Добавлено'); render();
};
$('scan').onclick = () => {
  if (typeof jsQR !== 'function') return say('Нет файла jsQR.js в репозитории');
  $('qrFile').click();
};
$('qrFile').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1200 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * k);
    canvas.height = Math.round(img.height * k);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const found = jsQR(pixels.data, canvas.width, canvas.height);
    if (!found) return say('QR не найден, снимите ближе и ровнее');
    const a = found.data.startsWith('otpauth://totp/') && parseInput('', found.data);
    if (!a) return say('Это не QR для 2FA (TOTP)');
    if (!key) return say('Приложение заблокировано, войдите и повторите');
    if (accounts.some(x => x.secret === a.secret)) return say('Такой ключ уже есть');
    accounts.push(a);
    await save();
    say('Добавлено: ' + a.name); render();
  } catch (err) {
    say('Не удалось прочитать изображение');
  }
};
$('export').onclick = async () => {
  const url = URL.createObjectURL(new Blob([await seal(accounts)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ifield-auth-backup.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
$('importBtn').onclick = () => $('file').click();
$('file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    let data = JSON.parse(await file.text());
    if (!Array.isArray(data)) {
      const p = prompt('Пароль от этой копии:');
      if (p === null) return;
      data = await open_(data, await deriveKey(p, unb64(data.salt)));
    }
    if (!key) return say('Сначала войдите снова');
    const have = new Set(accounts.map(a => a.secret));
    const added = data.map(clean).filter(a => a && !have.has(a.secret));
    accounts.push(...added);
    await save();
    say('Добавлено аккаунтов: ' + added.length); render();
  } catch (err) {
    say('Не удалось открыть копию');
  }
};
$('wipe').onclick = () => {
  if (!confirm('Удалить ВСЕ ключи без возможности восстановления?')) return;
  localStorage.removeItem(VAULT);
  localStorage.removeItem(OLD);
  showLock();
};
['pointerdown', 'keydown'].forEach(t => addEventListener(t, () => idle = Date.now()));
document.addEventListener('visibilitychange', () => {
  if (key && !document.hidden && expired()) showLock();
});
$('autolock').value = String(prefs.autolock);
$('hide').value = prefs.hide ? '1' : '0';
$('autolock').onchange = $('hide').onchange = () => {
  prefs.autolock = Number($('autolock').value);
  prefs.hide = $('hide').value === '1';
  localStorage.setItem(SETTINGS, JSON.stringify(prefs));
  render();
};
$('change').onclick = async () => {
  const p = $('newPass').value;
  if (p.length < 10) return say('Новый пароль: минимум 10 символов');
  if (p !== $('newPass2').value) return say('Новые пароли не совпадают');
  const stored = localStorage.getItem(VAULT);
  const box = JSON.parse(stored);
  try {
    await open_(box, await deriveKey($('oldPass').value, unb64(box.salt)));
  } catch (e) {
    return say('Текущий пароль неверный');
  }
  const newSalt = crypto.getRandomValues(new Uint8Array(16));
  const newKey = await deriveKey(p, newSalt);
  if (!key) return say('Приложение заблокировано, войдите снова');
  key = newKey; salt = newSalt;
  await save();
  $('oldPass').value = $('newPass').value = $('newPass2').value = '';
  say('Пароль изменён. Сохраните новую копию!');
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
showLock();
