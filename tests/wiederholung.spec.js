// 2.15: Wiederholungsplan mit Langzeit-Kästen, Erinnerungen über den Kalender, Abendrunde, Problemwörter, Wochenbericht
import { test, expect, geh, profilAnlegen, demoLaden, alle, app, elternPinSetzen } from './helfer.js';

test('Wiederholungsplan: Langzeit-Kästen, Fehler nur einen Kasten zurück, nur fällige Wörter steigen auf', async ({ page }) => {
  await profilAnlegen(page);
  const r = await app(page, async (m) => {
    const L = m.L, h = L.heute(), plus = (n) => L.plusTage(h, n);
    const a = L.naechsterStand({ box: 0, richtig: 0, falsch: 0, serieRichtig: 0 }, 'richtig', 'fd');   // neu → Kasten 1, morgen
    const b = L.naechsterStand(a, 'richtig', 'fd');                                                     // am selben Tag nochmal: nicht fällig → bleibt
    const c = L.naechsterStand({ box: 5, richtig: 6, falsch: 0, serieRichtig: 3, faelligAm: h }, 'richtig', 'fd');   // 5 → Langzeit
    const d = L.naechsterStand({ ...c, box: 8, faelligAm: h }, 'falsch', 'fd');                          // aus Langzeit 3 zurück auf Kasten 5
    const e = L.naechsterStand(d, 'richtig', 'fd');                                                     // Nachlernen: bleibt in Kasten 5
    const f = L.naechsterStand({ box: 3, richtig: 2, falsch: 0, faelligAm: h }, 'falsch', 'fd');         // 3 → 2
    const g = L.naechsterStand({ box: 4, richtig: 4, falsch: 0, faelligAm: h }, 'richtig', 'fd', plus(3)); // Test in 4 Tagen: spätestens am Vortag
    const fastNichtFaellig = L.naechsterStand({ box: 4, richtig: 4, falsch: 0, faelligAm: plus(5) }, 'fast', 'df');
    return {
      a, b, c, d, e, f, g, fastNichtFaellig, h, morgen: plus(1), in3: plus(3), in35: plus(35),
      leicht: L.abstand(5, { richtig: 10, falsch: 0 }), schwer: L.abstand(5, { richtig: 3, falsch: 5 }), lang: L.abstand(8, { richtig: 20, falsch: 0 })
    };
  });
  expect(r.a).toMatchObject({ box: 1, faelligAm: r.morgen });
  expect(r.b).toMatchObject({ box: 1, faelligAm: r.morgen, richtig: 2 });
  expect(r.c).toMatchObject({ box: 6, faelligAm: r.in35 });
  expect(r.d).toMatchObject({ box: 5, faelligAm: r.h, nachlernen: true });
  expect(r.e.box).toBe(5);
  expect(r.e.nachlernen).toBe(false);
  expect(r.e.faelligAm > r.h).toBe(true);
  expect(r.f.box).toBe(2);
  expect(r.g).toMatchObject({ box: 5, faelligAm: r.in3 });
  expect(r.fastNichtFaellig).toMatchObject({ box: 4, faelligAm: r.morgen });   // Tippfehler: morgen nochmal, auch wenn noch nicht fällig
  expect(r.leicht).toBe(16);
  expect(r.schwer).toBeLessThan(r.leicht);
  expect(r.schwer).toBeGreaterThanOrEqual(8);
  expect(r.lang).toBe(150);
});

test('Wiederholungsplan: Vokabeltest als Anker, Kasten vor der Antwort wird protokolliert', async ({ page }) => {
  await profilAnlegen(page);
  await demoLaden(page);
  const r = await app(page, async (m) => {
    const p = (await m.db.all('profile'))[0];
    const v = (await m.db.all('vokabeln'))[0];
    const h = m.L.heute();
    await m.db.put('termine', { id: 'tm1', profilId: p.id, titel: 'Vokabeltest', datum: m.L.plusTage(h, 4), unitIds: [v.unitId], plan: [] });
    await m.db.put('lernstand', { key: `${p.id}|${v.id}|fd`, profilId: p.id, vokabelId: v.id, richtung: 'fd', box: 4, richtig: 4, falsch: 0, serieRichtig: 4, faelligAm: h });
    await m.L.bewerte(p.id, v.id, 'fd', 'richtig', { modus: 'tippen' });
    const ls = await m.db.get('lernstand', `${p.id}|${v.id}|fd`);
    const ev = await m.db.byIndex('ereignisse', 'profilId', p.id);
    return { box: ls.box, faellig: ls.faelligAm, vortag: m.L.plusTage(h, 3), boxVorher: ev[0].boxVorher };
  });
  expect(r.box).toBe(5);
  expect(r.faellig).toBe(r.vortag);     // ohne Test wären es 16 Tage
  expect(r.boxVorher).toBe(4);
});

test('Erinnerungen: Kalender-Datei und Google-Links', async ({ page }) => {
  await profilAnlegen(page, 'Mia');
  const r = await app(page, async (m) => {
    const p = (await m.db.all('profile'))[0];
    const test1 = { id: 'tm1', titel: 'Vokabeltest Unit 3, Teil A', datum: m.L.plusTage(m.L.heute(), 10) };
    const liste = m.E.ereignisse(p, { ...m.E.STANDARD }, [test1]);
    const ics = m.E.kalenderDatei(liste);
    const enc = new TextEncoder();
    const alleTage = m.E.ersterTag('07:00', ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);
    return {
      ics, anzahl: liste.length, google: liste.map((e) => m.E.googleLink(e)),
      zuLang: ics.split('\r\n').filter((z) => enc.encode(z).length > 75).length,
      alleTage, heute: m.L.heute(), morgen: m.L.plusTage(m.L.heute(), 1)
    };
  });
  expect(r.anzahl).toBe(3);                                         // Lernzeit, Abendrunde, Test
  expect(r.ics).toContain('BEGIN:VCALENDAR');
  expect(r.ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
  expect(r.ics).toContain('TRIGGER:-PT7H');                         // Test: Erinnerung am Vortag
  expect(r.ics).toContain('DTSTART;VALUE=DATE:');
  expect(r.ics.replace(/\r\n /g, '')).toContain('SUMMARY:📝 Vokabeltest Unit 3\\, Teil A (Mia)');   // Komma maskiert, Zeilen wieder zusammengesetzt
  expect(r.zuLang).toBe(0);                                         // Zeilen höchstens 75 Byte
  expect(r.ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  expect(r.google[0]).toContain('action=TEMPLATE');
  expect(decodeURIComponent(r.google[0])).toContain('recur=RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
  expect(r.google[2]).toMatch(/dates=\d{8}%2F\d{8}/);
  expect([r.heute, r.morgen]).toContain(r.alleTage);
});

test('Erinnerungen: Seite merkt sich die Auswahl', async ({ page }) => {
  await profilAnlegen(page);
  await geh(page, 'einstellungen');
  await page.getByRole('link', { name: /Erinnerungen/ }).click();
  await expect(page.locator('#er-google a')).toHaveCount(2);        // Lernzeit + Abendrunde
  await page.uncheck('#er-abend');
  await expect(page.locator('#er-google a')).toHaveCount(1);
  await page.locator('.tag-chip', { hasText: 'Sa' }).click();
  await page.fill('#er-zeit', '16:30');
  await page.locator('#er-zeit').dispatchEvent('change');
  await expect(page.locator('#er-google a').first()).toContainText('16:30 Uhr');
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.locator('#er-abend')).not.toBeChecked();
  await expect(page.locator('.er-tag[value="SA"]')).toBeChecked();
  await expect(page.locator('#er-zeit')).toHaveValue('16:30');
});

test('Abendrunde: ab 18 Uhr die Wörter vom Tag wiederholen', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 2, 14, 0));
  await profilAnlegen(page);
  await demoLaden(page);
  await app(page, async (m) => {
    const p = (await m.db.all('profile'))[0];
    const voks = await m.L.vokabelnFuerUnits(await m.L.profilUnitIds(p));
    for (const v of voks.slice(0, 4)) await m.L.bewerte(p.id, v.id, 'fd', 'richtig', { modus: 'karte' });
    const latein = (await m.db.all('vokabeln')).find((v) => !voks.some((x) => x.id === v.id));
    if (latein) await m.L.bewerte(p.id, latein.id, 'fd', 'richtig', { modus: 'karte' });   // anderes Fach: zählt nicht mit
  });
  await geh(page, 'home');
  await expect(page.locator('h2', { hasText: 'Hallo' })).toBeVisible();
  await expect(page.locator('#abendrunde')).toHaveCount(0);        // nachmittags noch nicht
  await page.clock.setFixedTime(new Date(2026, 11, 2, 19, 30));
  await page.reload();
  await expect(page.getByText('Du hast heute 4 Vokabeln geübt')).toBeVisible();
  await page.click('#abendrunde');
  await expect(page.locator('h1')).toContainText('Abendrunde');
  await expect(page.locator('.sess-head')).toContainText('1 / 4');
  await geh(page, 'home');
  await expect(page.locator('h2', { hasText: 'Hallo' })).toBeVisible();
  await expect(page.locator('#abendrunde')).toHaveCount(0);        // nur einmal am Tag
});

test('Problemwörter: Verwechslung erkennen, gezielt üben, verschwinden nach 3× richtig', async ({ page }) => {
  await profilAnlegen(page);
  await demoLaden(page);
  const [v, w] = await app(page, async (m) => {
    const p = (await m.db.all('profile'))[0];
    const voks = await m.db.all('vokabeln');
    const v = voks[0], w = voks.find((x) => x.unitId === v.unitId && x.id !== v.id);
    for (let i = 0; i < 2; i++) await m.L.bewerte(p.id, v.id, 'fd', 'falsch', { modus: 'tippen', antwort: w.bedeutungen[0] });
    return [v, w];
  });
  await geh(page, 'lernen');
  await expect(page.getByRole('heading', { name: /Deine Problemwörter \(1\)/ })).toBeVisible();
  await expect(page.locator('.problem-liste')).toContainText(`verwechselt mit „${w.wort}“`);
  await page.click('#h-problem');
  await expect(page.locator('h1')).toContainText('Problemwörter');
  await expect(page.locator('.sess-head')).toContainText('1 / 1');
  await app(page, async (m, id) => {
    const p = (await m.db.all('profile'))[0];
    for (let i = 0; i < 3; i++) await m.L.bewerte(p.id, id, 'fd', 'richtig', { modus: 'tippen' });
  }, v.id);
  const probleme = await app(page, async (m) => (await m.A.problemwoerter((await m.db.all('profile'))[0])).length);
  expect(probleme).toBe(0);
});

test('Wochenbericht im Eltern-Bereich: Lerntage, Behaltensquote, teilen', async ({ page }) => {
  await profilAnlegen(page, 'Ben');
  await demoLaden(page);
  const b = await app(page, async (m) => {
    const p = (await m.db.all('profile'))[0];
    const voks = (await m.db.all('vokabeln')).slice(0, 4);
    // zwei Vokabeln schon früher gelernt (Wiederholung): eine sitzt, eine nicht
    for (const [i, v] of voks.slice(0, 2).entries()) {
      await m.db.put('lernstand', { key: `${p.id}|${v.id}|fd`, profilId: p.id, vokabelId: v.id, richtung: 'fd', box: 3, richtig: 3, falsch: 0, serieRichtig: 3, faelligAm: m.L.heute(), erstmalsAm: '2026-01-01' });
      await m.L.bewerte(p.id, v.id, 'fd', i === 0 ? 'richtig' : 'falsch', { modus: 'tippen' });
    }
    for (const v of voks.slice(2)) await m.L.bewerte(p.id, v.id, 'fd', 'richtig', { modus: 'karte' });
    return m.A.wochenbericht(p);
  });
  expect(b.lerntage).toBe(1);
  expect(b.wiederholungen).toBe(2);
  expect(b.behaltenProzent).toBe(50);
  expect(b.neu).toBe(2);
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }));
  await elternPinSetzen(page);
  await expect(page.getByText('WOCHENBERICHT (LETZTE 7 TAGE)')).toBeVisible();
  await expect(page.locator('.bericht-zahlen')).toContainText('1/7');
  await expect(page.locator('.bericht-zahlen')).toContainText('50 %');
  await page.getByRole('button', { name: /Wochenbericht teilen/ }).click();
  await expect(page.locator('#toast')).toContainText('Bericht kopiert');
});

test('Kasten-Anzeige zeigt Langzeit-Kasten', async ({ page }) => {
  await profilAnlegen(page);
  await demoLaden(page);
  await app(page, async (m) => {
    const p = (await m.db.all('profile'))[0];
    const v = (await m.db.all('vokabeln'))[0];
    await m.db.put('lernstand', { key: `${p.id}|${v.id}|fd`, profilId: p.id, vokabelId: v.id, richtung: 'fd', box: 7, richtig: 9, falsch: 0, serieRichtig: 9, faelligAm: m.L.plusTage(m.L.heute(), 50) });
  });
  const stat = await app(page, async (m) => { const p = (await m.db.all('profile'))[0]; return m.L.kastenStatistik(p.id); });
  expect(stat.zaehl).toHaveLength(7);
  expect(stat.langzeit).toBe(1);
  expect(stat.sicher).toBe(1);
  await geh(page, 'plan');
  await expect(page.getByText('Langzeit-Kästen (∞)')).toBeVisible();
  const alleLs = await alle(page, 'lernstand');
  expect(alleLs[0].box).toBe(7);
});
