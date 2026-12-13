import './style.css'
import { createClient } from '@supabase/supabase-js'
import { Haptics } from '@capacitor/haptics'

const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
const $ = (s) => document.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const app = $('#app')

const STATUS = { online: 'En línea', busy: 'Ocupado', away: 'Ausente' }
let me = null, profile = null, contacts = [], online = {}, myStatus = 'online'
let screen = 'login', current = null, unread = {}, presenceCh = null, lastNudge = 0, synced = false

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
function play(name) {
  const a = new Audio(`sounds/${name}.mp3`)
  a.play().catch(() => beep(name))
}
async function buzz() {
  try { await Haptics.vibrate({ duration: 500 }) } catch { navigator.vibrate?.([200, 80, 200, 80, 300]) }
}
function shake() {
  app.classList.remove('shake'); void app.offsetWidth; app.classList.add('shake')
}
function toast(t) {
  const d = document.createElement('div'); d.className = 'toast'; d.textContent = t
  document.body.appendChild(d); setTimeout(() => d.remove(), 3000)
}

/* ---------- utilidades de UI ---------- */
const colors = ['#4d7ea8', '#8a6fa8', '#b0605c', '#5f9a7a', '#b88a3e', '#5c7f96', '#9a6a8a']
const colorOf = (id) => colors[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % colors.length]
const initial = (n) => esc((n || '?').trim().charAt(0).toUpperCase())
const stOf = (id) => online[id] || 'offline'
const avatar = (p, st, small) =>
  `<div class="avatar ${small ? 'sm' : ''}" style="background:${colorOf(p.id)}">${initial(p.display_name)}<span class="dot ${st}"></span></div>`

/* ---------- login / registro ---------- */
const ERR = (m = '') => {
  const t = m.toLowerCase()
  if (t.includes('invalid login')) return 'Correo o contraseña incorrectos.'
  if (t.includes('already registered')) return 'Ese correo ya tiene cuenta. Ve a Iniciar sesión.'
  if (t.includes('at least 6')) return 'La contraseña debe tener mínimo 6 caracteres.'
  if (t.includes('not confirmed')) return 'Correo sin confirmar. Desactiva "Confirm email" en Supabase.'
  if (t.includes('rate limit')) return 'Demasiados intentos. Espera un momento.'
  if (t.includes('valid email') || t.includes('missing email')) return 'Escribe un correo válido.'
  return m
}
const setErr = (t) => { const e = $('#err'); if (e) e.textContent = t }

function renderLogin(email = '') {
  screen = 'login'
  app.innerHTML = `
  <div class="titlebar">Retro Messenger</div>
  <div class="panel login">
    <div class="big">☻</div>
    <label>Correo</label><input id="email" type="email" autocomplete="email" value="${esc(email)}" />
    <label>Contraseña</label><input id="pass" type="password" autocomplete="current-password" />
    <div class="err" id="err"></div>
    <button class="btn primary" id="in">Iniciar sesión</button>
    <button class="btn" id="goup">¿No tienes cuenta? Crear cuenta</button>
  </div>`
  $('#in').onclick = async () => {
    const email = $('#email').value.trim(), password = $('#pass').value
    if (!email || !password) return setErr('Escribe tu correo y contraseña.')
    $('#in').disabled = true; setErr('Entrando…')
    const { error } = await sb.auth.signInWithPassword({ email, password })
    if (error) { $('#in').disabled = false; return setErr(ERR(error.message)) }
    start()
  }
  $('#goup').onclick = () => renderRegister($('#email').value)
}

function renderRegister(email = '') {
  screen = 'register'
  app.innerHTML = `
  <div class="titlebar">Crear cuenta</div>
  <div class="panel login">
    <label>Tu nombre</label><input id="name" autocomplete="nickname" />
    <label>Correo</label><input id="email" type="email" autocomplete="email" value="${esc(email)}" />
    <label>Contraseña (mínimo 6 caracteres)</label><input id="pass" type="password" autocomplete="new-password" />
    <label>Repite la contraseña</label><input id="pass2" type="password" autocomplete="new-password" />
    <div class="err" id="err"></div>
    <button class="btn primary" id="up">Crear cuenta</button>
    <button class="btn" id="goin">Ya tengo cuenta</button>
  </div>`
  $('#up').onclick = async () => {
    const name = $('#name').value.trim(), email = $('#email').value.trim()
    const password = $('#pass').value, pass2 = $('#pass2').value
    if (!name) return setErr('Escribe tu nombre.')
    if (!email) return setErr('Escribe tu correo.')
    if (password.length < 6) return setErr('La contraseña debe tener mínimo 6 caracteres.')
    if (password !== pass2) return setErr('Las contraseñas no coinciden.')
    $('#up').disabled = true; setErr('Creando cuenta…')
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { display_name: name } } })
    if (error) { $('#up').disabled = false; return setErr(ERR(error.message)) }
    if (data.session) return start()
    renderLogin(email); setErr('Cuenta creada. Ya puedes iniciar sesión.')
  }
  $('#goin').onclick = () => renderLogin($('#email').value)
}

/* ---------- datos ---------- */
async function start() {
  const { data: { session } } = await sb.auth.getSession()
  if (!session) return renderLogin()
  me = session.user
  const { data: p } = await sb.from('profiles').select('*').eq('id', me.id).maybeSingle()
  profile = p || { id: me.id, display_name: (me.email || 'Yo').split('@')[0], personal_message: '' }
  await loadContacts()
  connect()
  renderContacts()
}
async function loadContacts() {
  const { data } = await sb.from('profiles').select('*').neq('id', me.id).order('display_name')
  contacts = data || []
}
function refresh() { if (screen === 'contacts') renderContacts() }

function connect() {
  sb.removeAllChannels(); synced = false
  presenceCh = sb.channel('presence', { config: { presence: { key: me.id } } })
  presenceCh
    .on('presence', { event: 'sync' }, () => {
      const st = presenceCh.presenceState(), prev = online
      online = {}
      for (const k in st) online[k] = st[k][0].status
      if (synced) for (const k in online) if (!prev[k] && k !== me.id) { play('online'); const c = contacts.find((x) => x.id === k); if (c) toast(`${c.display_name} se ha conectado`) }
      synced = true
      refresh()
      if (screen === 'chat') updateChatHead()
    })
    .subscribe((s) => { if (s === 'SUBSCRIBED') presenceCh.track({ status: myStatus }) })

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
  const on = contacts.filter((c) => stOf(c.id) !== 'offline')
  const off = contacts.filter((c) => stOf(c.id) === 'offline')
  const row = (c) => {
    const st = stOf(c.id), n = unread[c.id]
    return `<div class="contact ${st === 'offline' ? 'off' : ''}" data-id="${c.id}">
      ${avatar(c, st)}<div class="grow"><b>${esc(c.display_name)}</b><small>${esc(c.personal_message || (st === 'offline' ? 'Desconectado' : STATUS[st]))}</small></div>
      ${n ? `<span class="badge">${n}</span>` : ''}</div>`
  }
  app.innerHTML = `
  <div class="titlebar">Retro Messenger <span style="flex:1"></span><button class="linkbtn" id="out">Salir</button></div>
  <div class="panel">
    <div class="hero">${avatar(profile, myStatus)}
      <div class="me"><b>${esc(profile.display_name)}</b>
        <select id="st">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === myStatus ? 'selected' : ''}>(${v})</option>`).join('')}</select>
        <input id="pm" maxlength="80" placeholder="Escribe un mensaje personal" value="${esc(profile.personal_message)}" />
      </div></div>
    <div class="group">En línea (${on.length})</div>${on.map(row).join('')}
    <div class="group">Desconectados (${off.length})</div>${off.map(row).join('')}
  </div>`
  $('#out').onclick = async () => { await sb.auth.signOut(); sb.removeAllChannels(); renderLogin() }
  $('#st').onchange = (e) => { myStatus = e.target.value; presenceCh.track({ status: myStatus }); renderContacts() }
  $('#pm').onchange = async (e) => {
    profile.personal_message = e.target.value
    await sb.from('profiles').update({ personal_message: e.target.value }).eq('id', me.id)
  }
  document.querySelectorAll('.contact').forEach((el) => (el.onclick = () => openChat(el.dataset.id)))
}

/* ---------- chat ---------- */
const contactOf = (id) => contacts.find((c) => c.id === id)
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
  const c = contactOf(current); if (!c) return
  const st = stOf(c.id)
  $('#ch').innerHTML = `${avatar(c, st, true)}<div class="grow"><b>${esc(c.display_name)}</b><small style="display:block;color:#6b7a8a">${esc(c.personal_message || (st === 'offline' ? 'Desconectado' : STATUS[st]))}</small></div>`
}
async function openChat(id) {
  screen = 'chat'; current = id; unread[id] = 0
  app.innerHTML = `
  <div class="titlebar"><button class="linkbtn" id="back">‹ Contactos</button></div>
  <div class="panel">
    <div class="chathead"><div id="ch" class="row" style="flex:1;align-items:center"></div><button class="btn" id="nudge">Zumbido</button></div>
    <div class="log" id="log"></div>
    <div class="compose"><input id="msg" placeholder="Escribe un mensaje…" autocomplete="off" /><button class="btn primary" id="send">Enviar</button></div>
  </div>`
  updateChatHead()
  $('#back').onclick = renderContacts
  $('#nudge').onclick = sendNudge
  $('#send').onclick = send
  $('#msg').onkeydown = (e) => { if (e.key === 'Enter') send() }
  const { data } = await sb.from('messages').select('*')
    .or(`and(sender_id.eq.${me.id},receiver_id.eq.${id}),and(sender_id.eq.${id},receiver_id.eq.${me.id})`)
    .order('created_at', { ascending: false }).limit(100)
  if (current !== id) return
  addToLog((data || []).reverse().map(line).join(''))
}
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
  const target = current, ch = sb.channel(`inbox:${target}`)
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

start()
