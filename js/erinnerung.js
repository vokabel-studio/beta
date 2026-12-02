// Erinnerungen ohne Server: Die App kann selbst keine Nachrichten schicken (dafür bräuchte sie einen Push-Server).
// Stattdessen trägt man Lernzeit, Abendrunde und Vokabeltests in den eigenen Kalender ein – der erinnert zuverlässig.
// Zwei Wege: Kalender-Datei (.ics, für iPhone, Outlook, Samsung) und Google-Kalender-Links (Android).
// Außerdem: Zahl der fälligen Vokabeln auf dem App-Symbol (wo das Gerät es kann) und die „Abendrunde“ auf der Startseite.
import * as db from './db.js';
import { esc, $, $$, toast, plural } from './util.js';
import * as L from './lernen.js';
import { LS_PREFIX, NEUE_ADRESSE } from './config.js';

export const TAGE = [['MO', 'Mo'], ['TU', 'Di'], ['WE', 'Mi'], ['TH', 'Do'], ['FR', 'Fr'], ['SA', 'Sa'], ['SU', 'So']];
const JS_TAG = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
export const STANDARD = { zeit: '17:00', tage: ['MO', 'TU', 'WE', 'TH', 'FR'], abend: true, abendZeit: '19:30', tests: true };

export const einstellung = (profil) => ({ ...STANDARD, ...(profil?.einstellungen?.erinnerung || {}) });

// ---------- Hilfen ----------
const zwei = (n) => String(n).padStart(2, '0');
const tagKompakt = (iso) => iso.replace(/-/g, '');
/** Erster Termin ab jetzt, an dem die Erinnerung stattfindet (heute, falls die Uhrzeit noch kommt) */
export function ersterTag(zeit, tage, jetzt = new Date()) {
  const [h, m] = zeit.split(':').map(Number);
  for (let i = 0; i < 8; i++) {
    const d = new Date(jetzt.getFullYear(), jetzt.getMonth(), jetzt.getDate() + i, h, m);
    const kuerzel = Object.keys(JS_TAG).find((k) => JS_TAG[k] === d.getDay());
    if (tage.includes(kuerzel) && d > jetzt) return L.isoTag(d);
  }
  return L.isoTag(jetzt);
}
const lokal = (iso, zeit, plusMin = 0) => {
  const [h, m] = zeit.split(':').map(Number);
  const d = new Date(`${iso}T${zwei(h)}:${zwei(m)}:00`);
  d.setMinutes(d.getMinutes() + plusMin);
  return `${L.isoTag(d).replace(/-/g, '')}T${zwei(d.getHours())}${zwei(d.getMinutes())}00`;
};
const rrule = (tage) => (tage.length === 7 ? 'RRULE:FREQ=DAILY' : `RRULE:FREQ=WEEKLY;BYDAY=${tage.join(',')}`);

/** Die Ereignisse, die eingetragen werden (für Datei und Google-Links gleich) */
export function ereignisse(profil, e, termine) {
  const name = profil?.name ? ` (${profil.name})` : '';
  const text = `Vokabel-Studio öffnen: ${NEUE_ADRESSE}`;
  const liste = [];
  if (e.tage.length) {
    liste.push({ uid: `lernzeit-${profil.id}`, titel: `📚 Vokabeln lernen${name}`, text: `${text}\nErst „Fällige wiederholen“, dann neue Vokabeln.`,
      tag: ersterTag(e.zeit, e.tage), zeit: e.zeit, dauer: 15, wiederholung: rrule(e.tage) });
  }
  if (e.abend && e.tage.length) {
    liste.push({ uid: `abendrunde-${profil.id}`, titel: `🌙 Abendrunde${name}`, text: `${text}\n5 Minuten die Wörter von heute wiederholen – im Schlaf festigen sie sich besonders gut.`,
      tag: ersterTag(e.abendZeit, e.tage), zeit: e.abendZeit, dauer: 5, wiederholung: rrule(e.tage) });
  }
  if (e.tests) {
    for (const t of termine) {
      liste.push({ uid: `test-${t.id}`, titel: `📝 ${t.titel}${name}`, text: `${text}\nIm Lernplan stehen die Aufgaben für jeden Tag.`, ganzerTag: true, tag: t.datum });
    }
  }
  return liste;
}

// ---------- Kalender-Datei (iCalendar, RFC 5545) ----------
const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Zeilen über 75 Byte umbrechen (Folgezeile beginnt mit Leerzeichen), ohne ein Zeichen zu zerteilen */
function falte(zeile) {
  const enc = new TextEncoder();
  const teile = [];
  let akt = '', bytes = 0;
  for (const z of zeile) {
    const b = enc.encode(z).length;
    if (bytes + b > (teile.length ? 74 : 75)) { teile.push(akt); akt = ''; bytes = 0; }
    akt += z; bytes += b;
  }
  teile.push(akt);
  return teile.join('\r\n ');
}

export function kalenderDatei(liste, jetzt = new Date()) {
  const stamp = jetzt.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const zeilen = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vokabel-Studio//Erinnerungen//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const ev of liste) {
    zeilen.push('BEGIN:VEVENT', `UID:${ev.uid}@vokabel-studio`, `DTSTAMP:${stamp}`);
    if (ev.ganzerTag) {
      zeilen.push(`DTSTART;VALUE=DATE:${tagKompakt(ev.tag)}`, `DTEND;VALUE=DATE:${tagKompakt(L.plusTage(ev.tag, 1))}`);
    } else {
      zeilen.push(`DTSTART:${lokal(ev.tag, ev.zeit)}`, `DTEND:${lokal(ev.tag, ev.zeit, ev.dauer)}`);
      if (ev.wiederholung) zeilen.push(ev.wiederholung);
    }
    zeilen.push(`SUMMARY:${icsText(ev.titel)}`, `DESCRIPTION:${icsText(ev.text)}`, `URL:${NEUE_ADRESSE}`,
      // Erinnerung: zur Lernzeit selbst, beim Test am Vortag um 17 Uhr
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(ev.titel)}`, `TRIGGER:${ev.ganzerTag ? '-PT7H' : 'PT0M'}`, 'END:VALARM',
      'END:VEVENT');
  }
  zeilen.push('END:VCALENDAR');
  return zeilen.map(falte).join('\r\n') + '\r\n';
}

// ---------- Google Kalender ----------
export function googleLink(ev) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: ev.titel, details: ev.text });
  if (ev.ganzerTag) q.set('dates', `${tagKompakt(ev.tag)}/${tagKompakt(L.plusTage(ev.tag, 1))}`);
  else {
    q.set('dates', `${lokal(ev.tag, ev.zeit)}/${lokal(ev.tag, ev.zeit, ev.dauer)}`);
    try { q.set('ctz', Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { /* ohne Zeitzone */ }
    if (ev.wiederholung) q.set('recur', ev.wiederholung);
  }
  return `https://calendar.google.com/calendar/render?${q}`;
}

// ---------- App-Symbol ----------
/** Zahl der fälligen Vokabeln auf dem App-Symbol (Android-Chrome kann das nicht, iPhone nur mit erlaubten Mitteilungen) */
export function symbolZahl(n) {
  try {
    if (!('setAppBadge' in navigator)) return;
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  } catch { /* egal */ }
}

// ---------- Abendrunde ----------
const abendKey = (profilId) => `${LS_PREFIX}abendrunde-${profilId}`;
/** Vokabeln, die heute geübt wurden – Vorschlag für die Abendrunde ab 18 Uhr (nur einmal pro Tag) */
export async function abendrunde(profil, jetzt = new Date()) {
  const h = jetzt.getHours();
  if (h < 18 || h >= 23) return null;
  try { if (localStorage.getItem(abendKey(profil.id)) === L.heute()) return null; } catch { /* ohne Speicher trotzdem anbieten */ }
  const heute = L.heute();
  const ev = (await db.byIndex('ereignisse', 'profilId', profil.id)).filter((x) => x.vokabelId && x.zeitpunkt && L.isoTag(x.zeitpunkt) === heute && ['karte', 'tippen', 'mc'].includes(x.modus));
  if (!ev.length) return null;
  const erlaubt = new Set((await L.vokabelnFuerUnits(await L.profilUnitIds(profil))).map((v) => v.id));   // nur Fächer des Profils
  const ids = [...new Set(ev.map((x) => x.vokabelId))].filter((id) => erlaubt.has(id));
  return ids.length >= 3 ? { vokabelIds: ids } : null;
}
export function abendrundeGestartet(profilId) {
  try { localStorage.setItem(abendKey(profilId), L.heute()); } catch { /* egal */ }
}
export function abendKarte(a) {
  return `<div class="card abend">
    <div class="check-head"><strong class="grow">🌙 Abendrunde</strong></div>
    <p style="margin:6px 0">Du hast heute ${plural(a.vokabelIds.length, 'Vokabel', 'Vokabeln')} geübt. Wiederhole sie kurz vor dem Schlafen – dann festigen sie sich über Nacht besonders gut.</p>
    <button class="btn block" id="abendrunde">🌙 Abendrunde starten (5 Minuten)</button></div>`;
}

// ---------- Seite „Erinnerungen“ ----------
export async function erinnerungView(_p, ctx) {
  if (!ctx.profil) { ctx.go('profile'); return null; }
  const e = einstellung(ctx.profil);
  const termine = (await db.byIndex('termine', 'profilId', ctx.profil.id)).filter((t) => t.datum >= L.heute()).sort((a, b) => a.datum.localeCompare(b.datum));
  const html = `
    <p>Die App selbst kann dir keine Nachricht schicken. Trag die Lernzeit deshalb einmal in deinen <strong>Kalender</strong> ein – der erinnert dich dann zuverlässig, auch wenn die App zu ist.</p>
    <div class="card">
      <h2 data-h="3" style="margin-top:0">📚 Lernzeit</h2>
      <label for="er-zeit">Uhrzeit</label>
      <input id="er-zeit" type="time" value="${esc(e.zeit)}">
      <fieldset class="tage-wahl"><legend>An welchen Tagen?</legend>
        ${TAGE.map(([k, t]) => `<label class="tag-chip"><input type="checkbox" class="er-tag" value="${k}" ${e.tage.includes(k) ? 'checked' : ''}><span>${t}</span></label>`).join('')}
      </fieldset>
    </div>
    <div class="card">
      <h2 data-h="3" style="margin-top:0">🌙 Abendrunde</h2>
      <label class="switch"><input type="checkbox" id="er-abend" ${e.abend ? 'checked' : ''}> Abends kurz wiederholen</label>
      <label for="er-abend-zeit">Uhrzeit (am besten kurz vor dem Schlafengehen)</label>
      <input id="er-abend-zeit" type="time" value="${esc(e.abendZeit)}">
      <p class="small muted">Was Kinder abends wiederholen, festigt sich im Schlaf besonders gut. Ab 18 Uhr schlägt die Startseite dafür die Wörter vom Tag vor.</p>
    </div>
    <div class="card">
      <h2 data-h="3" style="margin-top:0">📝 Vokabeltests</h2>
      <label class="switch"><input type="checkbox" id="er-tests" ${e.tests ? 'checked' : ''}> Anstehende Tests eintragen (mit Erinnerung am Vortag um 17 Uhr)</label>
      <p class="small muted">${termine.length ? `Eingetragen werden: ${termine.map((t) => `${esc(t.titel)} am ${esc(L.datumLang(t.datum))}`).join(', ')}` : 'Gerade ist kein Test eingetragen. Neue Tests trägst du im <a href="#/plan">Lernplan</a> ein.'}</p>
    </div>
    <h2 data-h="3">In den Kalender eintragen</h2>
    <div class="card">
      <h3 data-h="4" style="margin-top:0">📱 iPhone, iPad, Outlook, Samsung</h3>
      <button class="btn block" id="er-ics">📅 Kalender-Datei erstellen</button>
      <p class="small muted">iPhone: im Teilen-Menü „In Dateien sichern“ wählen, dann die Datei in der Dateien-App antippen und „Alle hinzufügen“.</p>
    </div>
    <div class="card">
      <h3 data-h="4" style="margin-top:0">🤖 Android mit Google Kalender</h3>
      <p class="small muted" style="margin-top:0">Jeden Eintrag einzeln antippen und im Google Kalender speichern.</p>
      <div id="er-google" class="btn-spalte"></div>
    </div>
    <p class="small muted">Lernzeit geändert? Dann den alten Eintrag im Kalender löschen und neu eintragen. Bei mehreren Kindern: für jedes Profil einzeln eintragen.<br>
      Datenschutz: Beim Google-Kalender wird nur der Text des Eintrags an Google übergeben – in dein eigenes Konto.</p>`;
  return {
    title: 'Erinnerungen', back: 'einstellungen', html,
    bind(root) {
      const lies = () => ({
        zeit: $('#er-zeit', root).value || STANDARD.zeit, tage: $$('.er-tag:checked', root).map((c) => c.value),
        abend: $('#er-abend', root).checked, abendZeit: $('#er-abend-zeit', root).value || STANDARD.abendZeit, tests: $('#er-tests', root).checked
      });
      const zeige = () => {
        const liste = ereignisse(ctx.profil, lies(), termine);
        $('#er-google', root).innerHTML = liste.length
          ? liste.map((ev) => `<a class="btn secondary block" href="${esc(googleLink(ev))}" target="_blank" rel="noopener">${esc(ev.titel)}${ev.ganzerTag ? ` · ${esc(L.datumLang(ev.tag))}` : ` · ${esc(ev.zeit)} Uhr`}</a>`).join('')
          : '<p class="muted small">Wähle mindestens einen Tag oder einen Test.</p>';
      };
      const speichern = async () => {
        const p = await db.get('profile', ctx.profil.id);
        p.einstellungen = { ...(p.einstellungen || {}), erinnerung: lies() };
        await db.put('profile', p);
        ctx.profil = p;
      };
      $$('input', root).forEach((i) => i.addEventListener('change', () => { zeige(); speichern(); }));
      zeige();
      $('#er-ics', root).onclick = async () => {
        const liste = ereignisse(ctx.profil, lies(), termine);
        if (!liste.length) { toast('Wähle mindestens einen Tag oder einen Test.'); return; }
        await speichern();
        const { speichereDatei } = await import('./backup.js');
        const r = await speichereDatei(`vokabel-studio-${(ctx.profil.name || 'lernen').toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-')}.ics`, kalenderDatei(liste), 'text/calendar');
        if (r !== 'abgebrochen') toast('Kalender-Datei erstellt 📅');
      };
    }
  };
}
