import './style.css'
import { createClient } from '@supabase/supabase-js'
import { Haptics } from '@capacitor/haptics'

const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
const $ = (s) => document.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const app = $('#app')
const LS = {
  get: (k, d = '') => { try { return localStorage.getItem(k) ?? d } catch { return d } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch {} },
  del: (k) => { try { localStorage.removeItem(k) } catch {} },
}

const STATUS = { online: 'En línea', busy: 'Ocupado', away: 'Ausente' }
const SCOL = { online: '#3fa34d', busy: '#c0392b', away: '#e0a030', offline: '#9aa5b1' }
const PAL = ['#4a90d9', '#c0527f', '#4a9a5a', '#d0682e', '#8a5fb0', '#3a9aaa', '#d03a3a', '#2c4f9a', '#c9a21f']

let me = null, profile = null, contacts = [], online = {}
let myStatus = LS.get('status', 'online'); if (!STATUS[myStatus]) myStatus = 'online'
let screen = 'login', current = null, unread = {}, presenceCh = null, lastNudge = 0, synced = false
let tab = 'contacts', groupBy = 'estado', query = '', collapsed = {}, conn = 'conectando'
let regAvatar = 0, avTouched = false

/* ---------- sonido / zumbido ---------- */
function beep(name) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const notes = name === 'nudge' ? [220, 180, 220, 180, 220, 180] : name === 'online' ? [523, 659, 784] : [660, 880]
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = name === 'nudge' ? 'sawtooth' : 'sine'
      o.frequency.value = f; g.gain.value = 0.08
      o.connect(g); g.connect(ctx.destination)
      o.start(ctx.currentTime + i * 0.09); o.stop(ctx.currentTime + i * 0.09 + 0.08)
    })
  } catch {}
}
function play(name) { new Audio(`sounds/${name}.mp3`).play().catch(() => beep(name)) }
async function buzz() {
  try { await Haptics.vibrate({ duration: 500 }) } catch { navigator.vibrate?.([200, 80, 200, 80, 300]) }
}
function shake() { app.classList.remove('shake'); void app.offsetWidth; app.classList.add('shake') }
function toast(t) {
  const d = document.createElement('div'); d.className = 'toast'; d.textContent = t
  document.body.appendChild(d); setTimeout(() => d.remove(), 3000)
}

/* ---------- piezas visuales ---------- */
const hash = (id) => [...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0)
const colorOf = (p) => PAL[(Number.isInteger(p?.avatar) ? p.avatar : hash(p?.id || '')) % PAL.length]
const initials = (n) => esc((n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase())
const stOf = (id) => online[id] || 'offline'
const contactOf = (id) => contacts.find((c) => c.id === id)

const person = (c) => `<svg viewBox="0 0 100 100" aria-hidden="true"><ellipse cx="50" cy="82" rx="33" ry="22" fill="${c}" stroke="#0003" stroke-width="2"/><circle cx="50" cy="34" r="18" fill="${c}" stroke="#0003" stroke-width="2"/><ellipse cx="44" cy="27" rx="9" ry="5" fill="#fff" opacity=".5"/><ellipse cx="50" cy="73" rx="17" ry="5" fill="#fff" opacity=".4"/></svg>`
const mini = (c) => `<svg class="mini" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4.6" fill="${c}"/><ellipse cx="12" cy="19" rx="8" ry="5" fill="${c}"/></svg>`
const badge = (st) => `<span class="bst">${mini(SCOL[st])}</span>`
const tint = (c) => `linear-gradient(180deg,${c}33,${c}77)`
const big = (p, st, cls = '') => { const c = colorOf(p); return `<div class="ava ${cls}" style="background-image:${tint(c)}">${person(c)}${st ? badge(st) : ''}</div>` }
const tile = (p, st) => `<div class="tile" style="background:${colorOf(p)}">${initials(p.display_name)}${badge(st)}</div>`

const LOGO = `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="9" cy="8" r="5" fill="#fff"/><circle cx="16.5" cy="12.5" r="4.5" fill="#d6e9ff"/><circle cx="8" cy="17" r="3.2" fill="#fff"/></svg>`
const WB = `<span class="wb"><i>–</i><i>▢</i><i class="x">✕</i></span>`
function frame(inner, float = false) {
  app.className = float ? 'float' : ''
  app.innerHTML = `<div class="win"><div class="tb">${LOGO}<span class="t">Retro Messenger</span>${WB}</div>
  <div class="mb">${['File', 'Contacts', 'Actions', 'Tools', 'Help!'].map((m) => `<span data-m="${m}">${m}</span>`).join('')}</div>${inner}</div>`
  document.querySelectorAll('.mb span').forEach((el) => (el.onclick = () => toast(el.dataset.m === 'Help!' ? 'Retro Messenger · hecho para la familia' : 'Próximamente')))
}

/* ---------- login / registro ---------- */
const ERR = (m = '') => {
  const t = m.toLowerCase()
  if (t.includes('invalid login')) return 'Correo o contraseña incorrectos.'
  if (t.includes('already registered')) return 'Ese correo ya tiene cuenta. Inicia sesión.'
  if (t.includes('at least 6')) return 'La contraseña debe tener mínimo 6 caracteres.'
  if (t.includes('not confirmed')) return 'Correo sin confirmar. Desactiva "Confirm email" en Supabase.'
  if (t.includes('rate limit')) return 'Demasiados intentos. Espera un momento.'
  if (t.includes('valid email') || t.includes('missing email')) return 'Escribe un correo válido.'
  return m
}
const setErr = (t) => { const e = $('#err'); if (e) e.textContent = t }

const picker = () => `<div class="pick">${PAL.map((c, i) => `<button type="button" class="pk ${i === regAvatar ? 'on' : ''}" data-i="${i}">${person(c)}</button>`).join('')}</div>`
function wirePicker() {
  document.querySelectorAll('.pk').forEach((b) => (b.onclick = () => {
    regAvatar = +b.dataset.i; avTouched = true
    document.querySelectorAll('.pk').forEach((x) => x.classList.toggle('on', x === b))
    const c = PAL[regAvatar], a = $('#bigava')
    a.style.backgroundImage = tint(c); a.innerHTML = person(c)
  }))
}

function renderLogin(email, note = '') {
  screen = 'login'
  if (email === undefined) email = LS.get('rem', '1') === '1' ? LS.get('email') : ''
  const pass = LS.get('rpw', '0') === '1' ? LS.get('pass') : ''
  const c = PAL[regAvatar]
  frame(`<div class="body form">
    <div class="helprow"><span id="help">Help ▾</span></div>
    <div class="ava huge" id="bigava" style="background-image:${tint(c)}">${person(c)}</div>
    ${picker()}
    <label>E-mail address:</label><input id="email" type="email" autocomplete="email" value="${esc(email)}" />
    <label>Password:</label><input id="pass" type="password" autocomplete="current-password" value="${esc(pass)}" />
    <div class="signas"><span>Sign in as:</span>${mini(SCOL.online)}
      <select id="sas">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === myStatus ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <label class="chk"><input type="checkbox" id="rem" ${LS.get('rem', '1') === '1' ? 'checked' : ''} /> Remember me</label>
    <label class="chk"><input type="checkbox" id="rpw" ${LS.get('rpw', '0') === '1' ? 'checked' : ''} /> Remember my password</label>
    <label class="chk"><input type="checkbox" id="auto" ${LS.get('auto', '1') === '1' ? 'checked' : ''} /> Sign me in automatically</label>
    <div class="err" id="err">${esc(note)}</div>
    <button class="btnp cta" id="in">Sign in</button>
    <button class="lnk" id="goup">Crear cuenta</button>
  </div>`, true)
  wirePicker()
  $('#help').onclick = () => toast('Escribe tu correo y contraseña, o crea una cuenta nueva')
  $('#goup').onclick = () => renderRegister($('#email').value)
  $('#in').onclick = async () => {
    const em = $('#email').value.trim(), password = $('#pass').value
    const rem = $('#rem').checked, rpw = $('#rpw').checked, auto = $('#auto').checked
    if (!em || !password) return setErr('Escribe tu correo y contraseña.')
    myStatus = $('#sas').value; LS.set('status', myStatus)
    $('#in').disabled = true; setErr('Entrando…')
    const { error } = await sb.auth.signInWithPassword({ email: em, password })
    if (error) { $('#in').disabled = false; return setErr(ERR(error.message)) }
    LS.set('rem', rem ? '1' : '0'); LS.set('rpw', rpw ? '1' : '0'); LS.set('auto', auto ? '1' : '0')
    rem ? LS.set('email', em) : LS.del('email')
    rpw ? LS.set('pass', password) : LS.del('pass')
    if (avTouched) LS.set('pav', String(regAvatar))
    start()
  }
}

function renderRegister(email = '') {
  screen = 'register'
  const c = PAL[regAvatar]
  frame(`<div class="body form">
    <div class="ava huge" id="bigava" style="background-image:${tint(c)}">${person(c)}</div>
    ${picker()}
    <label>Tu nombre:</label><input id="name" type="text" autocomplete="nickname" />
    <label>E-mail address:</label><input id="email" type="email" autocomplete="email" value="${esc(email)}" />
    <label>Password (mínimo 6):</label><input id="pass" type="password" autocomplete="new-password" />
    <label>Repite el password:</label><input id="pass2" type="password" autocomplete="new-password" />
    <div class="err" id="err"></div>
    <button class="btnp cta" id="up">Crear cuenta</button>
    <button class="lnk" id="goin">Ya tengo cuenta</button>
  </div>`, true)
  wirePicker()
  $('#goin').onclick = () => renderLogin($('#email').value)
  $('#up').onclick = async () => {
    const name = $('#name').value.trim(), em = $('#email').value.trim()
    const password = $('#pass').value, pass2 = $('#pass2').value
    if (!name) return setErr('Escribe tu nombre.')
    if (!em) return setErr('Escribe tu correo.')
    if (password.length < 6) return setErr('La contraseña debe tener mínimo 6 caracteres.')
    if (password !== pass2) return setErr('Las contraseñas no coinciden.')
    $('#up').disabled = true; setErr('Creando cuenta…')
    const { data, error } = await sb.auth.signUp({ email: em, password, options: { data: { display_name: name } } })
    if (error) { $('#up').disabled = false; return setErr(ERR(error.message)) }
    LS.set('pav', String(regAvatar))
    if (data.session) return start()
    renderLogin(em, 'Cuenta creada. Ya puedes iniciar sesión.')
  }
}

/* ---------- datos ---------- */
async function boot() {
  const { data: { session } } = await sb.auth.getSession()
  if (session && LS.get('auto', '1') !== '1') { await sb.auth.signOut(); return renderLogin() }
  start()
}
async function start() {
  const { data: { session } } = await sb.auth.getSession()
  if (!session) return renderLogin()
  me = session.user
  const pav = LS.get('pav')
  if (pav !== '') { await sb.from('profiles').update({ avatar: +pav }).eq('id', me.id); LS.del('pav') }
  const { data: p } = await sb.from('profiles').select('*').eq('id', me.id).maybeSingle()
  profile = p || { id: me.id, display_name: (me.email || 'Yo').split('@')[0], personal_message: '' }
  conn = 'conectando'; tab = 'contacts'; query = ''
  await loadContacts()
  connect()
  renderContacts()
}
async function loadContacts() {
  const { data } = await sb.from('profiles').select('*').neq('id', me.id).order('display_name')
  contacts = data || []
}
async function logout() {
  await sb.auth.signOut(); sb.removeAllChannels(); me = null; online = {}; renderLogin()
}
function refresh() { if (screen === 'contacts') fillList() }

function connect() {
  sb.removeAllChannels(); synced = false
  presenceCh = sb.channel('presence', { config: { presence: { key: me.id } } })
  presenceCh
    .on('presence', { event: 'sync' }, () => {
      const st = presenceCh.presenceState(), prev = online
      online = {}
      for (const k in st) online[k] = st[k][0].status
      if (synced) for (const k in online) if (!prev[k] && k !== me.id) { play('online'); const c = contactOf(k); if (c) toast(`${c.display_name} se ha conectado`) }
      synced = true
      refresh()
      if (screen === 'chat') updateChatHead()
    })
    .subscribe((s) => {
      if (s === 'SUBSCRIBED') { presenceCh.track({ status: myStatus }); conn = 'conectado' }
      else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') conn = 'sin conexión'
      const e = $('#conn'); if (e) e.textContent = conn
    })

  sb.channel('db')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${me.id}` }, ({ new: m }) => onMessage(m))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, async () => { await loadContacts(); refresh(); if (screen === 'chat') updateChatHead() })
    .subscribe()

  sb.channel(`inbox:${me.id}`)
    .on('broadcast', { event: 'nudge' }, ({ payload }) => onNudge(payload.from))
    .subscribe()
}

/* ---------- contactos ---------- */
function renderContacts() {
  screen = 'contacts'; current = null
  frame(`
  <div class="hero">
    <div id="myava">${big(profile, myStatus)}</div>
    <div class="me">
      <div class="nm"><b>${esc(profile.display_name)}</b>${mini(SCOL[myStatus])}
        <select id="st">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === myStatus ? 'selected' : ''}>(${v})</option>`).join('')}</select></div>
      <input id="pm" maxlength="80" placeholder="Escribe un mensaje personal" value="${esc(profile.personal_message)}" />
    </div>
    <div class="hbtns"><button class="sq" id="pen">✎</button><button class="sq" id="out">Salir</button></div>
  </div>
  <div class="searchrow">
    <div class="sbox"><span>🔍</span><input id="q" placeholder="Buscar contactos o en la web…" value="${esc(query)}" /></div>
    <button class="sq" id="add">+ Añadir</button>
  </div>
  <div class="tabs"><button id="t1" class="${tab === 'contacts' ? 'on' : ''}">Contactos</button><button id="t2" class="${tab === 'chats' ? 'on' : ''}">Conversaciones</button></div>
  <div class="list" id="list"></div>
  <div class="banner"><div><b>Retro Messenger</b> <span>2009</span><small>Vuelve a conectar con tus amigos como antes</small></div><button class="sq" id="ban">Gratis</button></div>
  <div class="foot"><span class="fl">${mini(SCOL.online)}<span id="conn">${conn}</span></span><button id="grp">Agrupar: ${groupBy === 'estado' ? 'Estado' : 'Nombre'} ▾</button></div>`)

  $('#out').onclick = logout
  $('#pen').onclick = () => $('#pm').focus()
  $('#ban').onclick = () => toast('¡Ya estás conectado con tu familia!')
  $('#add').onclick = () => toast('Todos los que crean cuenta aparecen aquí automáticamente')
  $('#t1').onclick = () => { tab = 'contacts'; renderContacts() }
  $('#t2').onclick = () => { tab = 'chats'; renderContacts() }
  $('#grp').onclick = () => { groupBy = groupBy === 'estado' ? 'nombre' : 'estado'; renderContacts() }
  $('#q').oninput = (e) => { query = e.target.value; fillList() }
  $('#st').onchange = (e) => { myStatus = e.target.value; LS.set('status', myStatus); presenceCh?.track({ status: myStatus }); renderContacts() }
  $('#pm').onchange = async (e) => {
    profile.personal_message = e.target.value
    await sb.from('profiles').update({ personal_message: e.target.value }).eq('id', me.id)
  }
  $('#myava').onclick = async () => {
    const i = Number.isInteger(profile.avatar) ? profile.avatar : hash(me.id) % PAL.length
    profile.avatar = (i + 1) % PAL.length
    renderContacts()
    await sb.from('profiles').update({ avatar: profile.avatar }).eq('id', me.id)
  }
  fillList()
}

const group = (k, t, arr, row) => arr.length
  ? `<div class="group" data-k="${k}"><span>${collapsed[k] ? '▸' : '▾'}</span><b>${t}</b><i>(${arr.length})</i><em>…</em></div>${collapsed[k] ? '' : arr.map(row).join('')}`
  : ''
function wireList(box) {
  box.querySelectorAll('.group').forEach((el) => (el.onclick = () => { collapsed[el.dataset.k] = !collapsed[el.dataset.k]; fillList() }))
  box.querySelectorAll('.contact').forEach((el) => (el.onclick = () => openChat(el.dataset.id)))
}
async function fillList() {
  const box = $('#list'); if (!box) return
  if (tab === 'chats') return fillChats(box)
  const q = query.trim().toLowerCase()
  const list = contacts.filter((c) => !q || c.display_name.toLowerCase().includes(q))
  const row = (c) => {
    const st = stOf(c.id), n = unread[c.id]
    return `<div class="contact" data-id="${c.id}">${tile(c, st)}<div class="grow"><b>${esc(c.display_name)}</b><small>${esc(c.personal_message || (st === 'offline' ? 'Desconectado' : STATUS[st]))}</small></div>${n ? `<span class="num">${n}</span>` : ''}</div>`
  }
  let html
  if (!contacts.length) html = '<div class="empty">Aún no hay contactos. Pide a tu familia que cree su cuenta.</div>'
  else if (groupBy === 'estado') {
    html = group('on', 'En línea', list.filter((c) => stOf(c.id) !== 'offline'), row) + group('off', 'Desconectados', list.filter((c) => stOf(c.id) === 'offline'), row)
  } else html = group('all', 'Todos', list, row)
  box.innerHTML = html
  wireList(box)
}
async function fillChats(box) {
  box.innerHTML = '<div class="empty">Cargando…</div>'
  const { data } = await sb.from('messages').select('*').or(`sender_id.eq.${me.id},receiver_id.eq.${me.id}`).order('created_at', { ascending: false }).limit(200)
  if (tab !== 'chats' || screen !== 'contacts') return
  const seen = new Set(), rows = []
  for (const m of data || []) {
    const o = m.sender_id === me.id ? m.receiver_id : m.sender_id
    if (seen.has(o)) continue
    seen.add(o)
    const c = contactOf(o); if (c) rows.push({ c, m })
  }
  box.innerHTML = rows.length
    ? rows.map(({ c, m }) => `<div class="contact" data-id="${c.id}">${tile(c, stOf(c.id))}<div class="grow"><b>${esc(c.display_name)}</b><small>${m.sender_id === me.id ? 'Tú: ' : ''}${esc(m.body)}</small></div>${unread[c.id] ? `<span class="num">${unread[c.id]}</span>` : ''}</div>`).join('')
    : '<div class="empty">Todavía no tienes conversaciones.</div>'
  wireList(box)
}

/* ---------- chat ---------- */
function line(m) {
  const mine = m.sender_id === me.id
  const name = mine ? profile.display_name : contactOf(m.sender_id)?.display_name
  return `<div class="m ${mine ? 'mine' : ''}"><div class="who">${esc(name)} dice:</div>${esc(m.body)}</div>`
}
function addToLog(html) {
  const log = $('#log'); if (!log) return
  log.insertAdjacentHTML('beforeend', html); log.scrollTop = log.scrollHeight
}
const sys = (t) => addToLog(`<div class="sys">${esc(t)}</div>`)
function updateChatHead() {
  const c = contactOf(current), box = $('#ch'); if (!c || !box) return
  const st = stOf(c.id)
  box.innerHTML = `${tile(c, st)}<div class="grow"><b>${esc(c.display_name)}</b><small>${esc(c.personal_message || (st === 'offline' ? 'Desconectado' : STATUS[st]))}</small></div>`
}
async function openChat(id) {
  screen = 'chat'; current = id; unread[id] = 0
  history.pushState({ chat: id }, '')
  frame(`
  <div class="chathead"><button class="sq" id="back">‹</button><div id="ch" class="chinfo"></div><button class="sq" id="nudge">Zumbido</button></div>
  <div class="log" id="log"></div>
  <div class="compose"><input id="msg" placeholder="Escribe un mensaje…" autocomplete="off" /><button class="btnp" id="send">Enviar</button></div>`)
  updateChatHead()
  $('#back').onclick = () => history.back()
  $('#nudge').onclick = sendNudge
  $('#send').onclick = send
  $('#msg').onkeydown = (e) => { if (e.key === 'Enter') send() }
  const { data } = await sb.from('messages').select('*')
    .or(`and(sender_id.eq.${me.id},receiver_id.eq.${id}),and(sender_id.eq.${id},receiver_id.eq.${me.id})`)
    .order('created_at', { ascending: false }).limit(100)
  if (current !== id) return
  addToLog((data || []).reverse().map(line).join(''))
}
window.addEventListener('popstate', () => { if (screen === 'chat') renderContacts() })

async function send() {
  const input = $('#msg'), body = input.value.trim()
  if (!body) return
  input.value = ''
  const { data, error } = await sb.from('messages').insert({ sender_id: me.id, receiver_id: current, body }).select().single()
  error ? sys('No se pudo enviar el mensaje.') : addToLog(line(data))
}
function onMessage(m) {
  play('message')
  if (screen === 'chat' && current === m.sender_id) return addToLog(line(m))
  unread[m.sender_id] = (unread[m.sender_id] || 0) + 1
  toast(`${contactOf(m.sender_id)?.display_name || 'Alguien'}: ${m.body.slice(0, 60)}`)
  refresh()
}

/* ---------- zumbido ---------- */
async function sendNudge() {
  if (Date.now() - lastNudge < 4000) return sys('Espera unos segundos antes de enviar otro zumbido.')
  lastNudge = Date.now()
  const ch = sb.channel(`inbox:${current}`)
  ch.subscribe(async (s) => {
    if (s === 'SUBSCRIBED') { await ch.send({ type: 'broadcast', event: 'nudge', payload: { from: me.id } }); sb.removeChannel(ch) }
  })
  sys('Has enviado un zumbido.'); play('nudge'); shake(); buzz()
}
function onNudge(from) {
  const name = contactOf(from)?.display_name || 'Alguien'
  play('nudge'); shake(); buzz()
  if (screen === 'chat' && current === from) sys(`${name} te ha enviado un zumbido.`)
  else toast(`${name} te ha enviado un zumbido`)
}

boot()
