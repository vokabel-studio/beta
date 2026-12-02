// Fehleranalyse aus dem Antwortprotokoll („ereignisse“, die letzten 60 Tage):
// - Problemwörter: Vokabeln, die in letzter Zeit mehrmals falsch waren und noch nicht wieder sitzen
// - Fehlerart: Rechtschreibung (knapp daneben), Verwechslung (Antwort gehört zu einer anderen Vokabel) oder nicht gewusst
// - Wochenbericht für Eltern: Lerntage, Behaltensquote (Wiederholungen, die saßen), neue Wörter, Problemwörter
import * as db from './db.js';
import * as L from './lernen.js';

const VOKABEL_MODI = ['karte', 'tippen', 'mc', 'test', 'abfrage'];
const RICHTUNG_TEXT = { fd: 'Fremdsprache → Deutsch', df: 'Deutsch → Fremdsprache' };

async function protokoll(profilId, seitTag) {
  const alle = await db.byIndex('ereignisse', 'profilId', profilId);
  return alle.filter((e) => e.vokabelId && VOKABEL_MODI.includes(e.modus) && (!seitTag || L.isoTag(e.zeitpunkt) >= seitTag))
    .sort((a, b) => a.zeitpunkt.localeCompare(b.zeitpunkt));
}

/** Nachschlagetabelle: akzeptierte Schreibweise → Vokabel-IDs (je Richtung), um Verwechslungen zu erkennen */
function loesungsIndex(voks) {
  const idx = { fd: new Map(), df: new Map() };
  for (const v of voks) {
    for (const r of ['fd', 'df']) {
      for (const l of L.loesungen(v, r)) {
        for (const n of L.varianten(l)) {
          if (!idx[r].has(n)) idx[r].set(n, new Set());
          idx[r].get(n).add(v.id);
        }
      }
    }
  }
  return idx;
}

/** Wozu passt eine falsche Antwort? Gibt die ID einer anderen Vokabel zurück (Verwechslung) oder null */
function verwechseltMit(e, idx) {
  const n = L.normAntwort(e.antwort);
  if (!n) return null;
  const treffer = idx[e.richtung]?.get(n);
  if (!treffer) return null;
  return [...treffer].find((id) => id !== e.vokabelId) || null;
}

/**
 * Problemwörter eines Profils. Ergebnis: [{ v, richtung, falsch, fast, art, mit, zuletzt }]
 * art: 'verwechslung' | 'rechtschreibung' | 'unbekannt'
 * Ein Wort gilt als Problem, wenn es in den letzten `tage` Tagen mindestens 2× falsch war (Tippfehler zählen halb)
 * und die letzten 3 Antworten nicht alle richtig waren.
 */
export async function problemwoerter(profil, { tage = 30, max = 20, unitIds = null } = {}) {
  const seit = L.plusTage(L.heute(), -tage);
  const ev = await protokoll(profil.id, seit);
  if (!ev.length) return [];
  const voks = await L.vokabelnFuerUnits(unitIds || (await L.profilUnitIds(profil)));
  const nachId = new Map(voks.map((v) => [v.id, v]));
  const idx = loesungsIndex(voks);
  const je = new Map();
  for (const e of ev) {
    if (!nachId.has(e.vokabelId)) continue;
    const k = `${e.vokabelId}|${e.richtung || 'fd'}`;
    if (!je.has(k)) je.set(k, { vokabelId: e.vokabelId, richtung: e.richtung || 'fd', falsch: 0, fast: 0, verwechslungen: new Map(), verlauf: [], zuletzt: '' });
    const s = je.get(k);
    const ok = e.ergebnis === 'richtig' || (e.ergebnis === 'fast' && e.richtung !== 'df');
    s.verlauf.push(ok);
    s.zuletzt = e.zeitpunkt;
    if (e.ergebnis === 'fast' && e.richtung === 'df') s.fast++;
    if (e.ergebnis === 'falsch') {
      s.falsch++;
      const mit = verwechseltMit(e, idx);
      if (mit) s.verwechslungen.set(mit, (s.verwechslungen.get(mit) || 0) + 1);
    }
  }
  const liste = [];
  for (const s of je.values()) {
    const fehler = s.falsch + s.fast / 2;
    const letzte3 = s.verlauf.slice(-3);
    if (fehler < 2 || (letzte3.length === 3 && letzte3.every(Boolean))) continue;
    const [mitId, mitN] = [...s.verwechslungen].sort((a, b) => b[1] - a[1])[0] || [];
    const art = mitN && mitN * 2 >= s.falsch ? 'verwechslung' : s.fast > s.falsch ? 'rechtschreibung' : 'unbekannt';
    liste.push({ v: nachId.get(s.vokabelId), richtung: s.richtung, falsch: s.falsch, fast: s.fast, fehler, art, mit: mitId ? nachId.get(mitId) : null, zuletzt: s.zuletzt });
  }
  liste.sort((a, b) => b.fehler - a.fehler || b.zuletzt.localeCompare(a.zuletzt));
  // je Vokabel nur einmal (die schwierigere Richtung)
  const gesehen = new Set();
  return liste.filter((p) => !gesehen.has(p.v.id) && gesehen.add(p.v.id)).slice(0, max);
}

export const ART_TEXT = {
  verwechslung: (p) => `verwechselt mit „${p.mit?.wort || '?'}“`,
  rechtschreibung: () => 'Rechtschreibung',
  unbekannt: () => 'noch unsicher'
};

/** Session-Konfiguration für „Problemwörter üben“: jeweils in der schwierigen Richtung */
export function problemSitzung(liste) {
  return { modus: 'problem', vokabelIds: liste.map((p) => p.v.id), richtungen: Object.fromEntries(liste.map((p) => [p.v.id, p.richtung])) };
}

/**
 * Wochenbericht (die letzten 7 Tage inkl. heute).
 * Behaltensquote: Anteil der Wiederholungen (Wort schon früher gelernt), die beim ersten Versuch des Tages saßen.
 */
export async function wochenbericht(profil) {
  const heute = L.heute();
  const seit = L.plusTage(heute, -6);
  const alle = await protokoll(profil.id, null);
  const woche = alle.filter((e) => L.isoTag(e.zeitpunkt) >= seit);
  const lerntage = new Set(woche.map((e) => L.isoTag(e.zeitpunkt))).size;
  const richtig = woche.filter((e) => e.korrekt).length;
  // erster Versuch je Wort, Richtung und Tag; Wiederholung = Wort war vorher schon dran
  const erstesMal = new Map(), gesehen = new Set();
  let wdh = 0, wdhOk = 0;
  for (const e of alle) {
    const tag = L.isoTag(e.zeitpunkt), k = `${e.vokabelId}|${e.richtung}`;
    const istWdh = e.boxVorher !== undefined ? e.boxVorher >= 1 : (erstesMal.has(k) && erstesMal.get(k) < tag);
    if (!erstesMal.has(k)) erstesMal.set(k, tag);
    if (tag < seit || e.modus === 'test') continue;
    const kt = `${k}|${tag}`;
    if (gesehen.has(kt)) continue;
    gesehen.add(kt);
    if (istWdh) { wdh++; if (e.korrekt) wdhOk++; }
  }
  const lernstand = await db.byIndex('lernstand', 'profilId', profil.id);
  const neu = new Set(lernstand.filter((l) => l.erstmalsAm >= seit).map((l) => l.vokabelId)).size;
  const probleme = await problemwoerter(profil, { tage: 14, max: 5 });
  return {
    seit, lerntage, antworten: woche.length, richtigProzent: woche.length ? Math.round(richtig / woche.length * 100) : null,
    wiederholungen: wdh, behaltenProzent: wdh ? Math.round(wdhOk / wdh * 100) : null, neu, probleme
  };
}

/** Kurzer Text zum Teilen (z. B. an den anderen Elternteil) */
export function berichtText(profil, b) {
  const zeilen = [
    `Vokabel-Studio – Wochenbericht für ${profil.name} (${b.seit.split('-').reverse().join('.')} bis heute)`,
    `• Gelernt an ${b.lerntage} von 7 Tagen, ${b.antworten} Antworten${b.richtigProzent !== null ? ` (${b.richtigProzent} % richtig)` : ''}`,
    `• ${b.neu} neue Vokabeln`,
    b.behaltenProzent !== null ? `• Wiederholungen, die saßen: ${b.behaltenProzent} % (${b.wiederholungen} Wiederholungen)` : null,
    b.probleme.length ? `• Noch üben: ${b.probleme.map((p) => `${p.v.wort} (${ART_TEXT[p.art](p)})`).join(', ')}` : null
  ];
  return zeilen.filter(Boolean).join('\n');
}

export { RICHTUNG_TEXT };
