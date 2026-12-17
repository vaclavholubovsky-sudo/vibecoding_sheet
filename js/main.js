/*
 * Herní logika VR aplikace Tank + Výherní automat.
 * Komponenty: hra-tank, kolo-veze, tlacitko-akce, vyherni-automat.
 */

// Parametry typů munice (rychlost m/s pro reálnou balistiku s gravitací 9,81 m/s²)
var TYPY_MUNICE = {
  STD:    { nazev: 'STD',    rychlost: 26.0, poskozeni: 1, splash: 0.0, barva: '#5cff77', btnBarva: '#2a8a38', info: 'STD: 1 DMG | 26 m/s' },
  AP:     { nazev: 'AP',     rychlost: 42.0, poskozeni: 2, splash: 0.0, barva: '#ffe047', btnBarva: '#9e821c', info: 'AP: 2 DMG | 42 m/s' },
  APHE:   { nazev: 'APHE',   rychlost: 34.0, poskozeni: 3, splash: 3.2, barva: '#ff8a33', btnBarva: '#a84718', info: 'APHE: 3 DMG + PLOCH | 34 m/s' },
  APFSDS: { nazev: 'APFSDS', rychlost: 72.0, poskozeni: 4, splash: 0.0, barva: '#3cf0ff', btnBarva: '#167d8a', info: 'APFSDS: 4 DMG | 72 m/s' }
};

var PORADI_MUNICE = ['STD', 'AP', 'APHE', 'APFSDS'];
var HODNOTY_SAZEK = [1, 2, 3, 5, 10];
var GRAVITACE = 9.81;

// Definice 6 palebných linií (azimut ve stupních, vzdálenost v metrech)
var LINIE_CILU = [
  { azimut: -42, vzdalenost: 26, vychoziTyp: 'lehky' },
  { azimut: -26, vzdalenost: 31, vychoziTyp: 'tezky' },
  { azimut: -10, vzdalenost: 24, vychoziTyp: 'stredni' },
  { azimut: 8,   vzdalenost: 30, vychoziTyp: 'lehky' },
  { azimut: 24,  vzdalenost: 25, vychoziTyp: 'tezky' },
  { azimut: 40,  vzdalenost: 32, vychoziTyp: 'stredni' }
];

// Parametry tříd nepřátelských tanků
var TYPY_TANKU = {
  lehky:   { nazev: 'LEHKY',   hp: 1, odmena: 2, barva: '#df392a', barvaVeze: '#c92e20', meritko: 0.85 },
  stredni: { nazev: 'STREDNI', hp: 2, odmena: 4, barva: '#b52020', barvaVeze: '#991818', meritko: 1.00 },
  tezky:   { nazev: 'TEZKY',   hp: 3, odmena: 6, barva: '#7a1212', barvaVeze: '#610c0c', meritko: 1.18 }
};

// Syntetizátor zvuků pomocí Web Audio API (bez externích souborů)
var Zvuky = {
  ctx: null,
  sumBuffer: null,
  hlubokySumBuffer: null,
  saturaceKrivka: null,
  kompresor: null,
  odomkni: function () {
    if (!this.ctx) {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) { return; }
      this.ctx = new AudioCtx();
      var delka = Math.floor(this.ctx.sampleRate * 2.8);
      this.sumBuffer = this.ctx.createBuffer(1, delka, this.ctx.sampleRate);
      this.hlubokySumBuffer = this.ctx.createBuffer(1, delka, this.ctx.sampleRate);
      var data = this.sumBuffer.getChannelData(0);
      var hData = this.hlubokySumBuffer.getChannelData(0);
      var posledni = 0;
      for (var i = 0; i < delka; i++) {
        var bily = Math.random() * 2 - 1;
        data[i] = bily;
        // Hlubší "brown" šum pro realistickou tlakovou vlnu a ozvěnu děla
        posledni = (posledni + 0.06 * bily) / 1.06;
        hData[i] = Math.max(-1, Math.min(1, posledni * 3.5));
      }
      // Měkká saturace (přetížení vzduchu/kabiny při výstřelu z děla)
      var krivka = new Float32Array(256);
      for (var s = 0; s < 256; s++) {
        var x = s * 2 / 255 - 1;
        krivka[s] = Math.tanh(x * 2.6);
      }
      this.saturaceKrivka = krivka;
      this.kompresor = this.ctx.createDynamicsCompressor();
      this.kompresor.threshold.value = -12;
      this.kompresor.knee.value = 18;
      this.kompresor.ratio.value = 6;
      this.kompresor.attack.value = 0.002;
      this.kompresor.release.value = 0.22;
      this.kompresor.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') { this.ctx.resume(); }
  },
  sumPasmo: function (buffer, typFiltru, f1, f2, q, trvani, hlasitost, zpozdeni, saturovat) {
    if (!this.ctx || !buffer) { return; }
    var now = this.ctx.currentTime + (zpozdeni || 0);
    var src = this.ctx.createBufferSource();
    src.buffer = buffer;
    var filtr = this.ctx.createBiquadFilter();
    filtr.type = typFiltru;
    filtr.frequency.setValueAtTime(f1, now);
    if (f2 !== f1) { filtr.frequency.exponentialRampToValueAtTime(Math.max(25, f2), now + trvani); }
    filtr.Q.value = q;
    var gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(hlasitost, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + trvani);
    src.connect(filtr);
    var cil = this.kompresor || this.ctx.destination;
    if (saturovat && this.saturaceKrivka) {
      var shaper = this.ctx.createWaveShaper();
      shaper.curve = this.saturaceKrivka;
      filtr.connect(shaper);
      shaper.connect(gain);
    } else {
      filtr.connect(gain);
    }
    gain.connect(cil);
    src.start(now, Math.random() * 0.4);
    src.stop(now + trvani + 0.05);
  },
  ton: function (typ, f1, f2, trvani, hlasitost, zpozdeni) {
    if (!this.ctx) { return; }
    var now = this.ctx.currentTime + (zpozdeni || 0);
    var osc = this.ctx.createOscillator();
    var gain = this.ctx.createGain();
    osc.type = typ;
    osc.frequency.setValueAtTime(f1, now);
    if (f2 !== f1) { osc.frequency.exponentialRampToValueAtTime(Math.max(20, f2), now + trvani); }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(hlasitost, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + trvani);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + trvani + 0.02);
  },
  sum: function (filtrFreq, q, trvani, hlasitost, zpozdeni) {
    if (!this.ctx || !this.sumBuffer) { return; }
    var now = this.ctx.currentTime + (zpozdeni || 0);
    var src = this.ctx.createBufferSource();
    src.buffer = this.sumBuffer;
    var filtr = this.ctx.createBiquadFilter();
    filtr.type = 'lowpass';
    filtr.frequency.setValueAtTime(filtrFreq, now);
    filtr.frequency.exponentialRampToValueAtTime(80, now + trvani);
    filtr.Q.value = q;
    var gain = this.ctx.createGain();
    gain.gain.setValueAtTime(hlasitost, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + trvani);
    src.connect(filtr);
    filtr.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + trvani + 0.03);
  },
  vystrel: function (typ) {
    this.odomkni();
    if (!this.ctx) { return; }
    var p = {
      STD:    { praskF: 2800, boomF: 520, subF1: 112, subF2: 26, ozvenaDelka: 1.55, kovF: 780,  sila: 0.90 },
      AP:     { praskF: 3600, boomF: 640, subF1: 126, subF2: 28, ozvenaDelka: 1.45, kovF: 940,  sila: 0.95 },
      APHE:   { praskF: 2200, boomF: 430, subF1: 98,  subF2: 22, ozvenaDelka: 1.95, kovF: 640,  sila: 1.08 },
      APFSDS: { praskF: 4800, boomF: 820, subF1: 148, subF2: 32, ozvenaDelka: 1.25, kovF: 1280, sila: 0.98 }
    }[typ] || { praskF: 2800, boomF: 520, subF1: 112, subF2: 26, ozvenaDelka: 1.55, kovF: 780, sila: 0.90 };

    // 1. Kovové cvaknutí/úder závěru uvnitř ocelové věže
    this.sumPasmo(this.sumBuffer, 'highpass', 1800, 900, 1.2, 0.032, 0.42 * p.sila, 0.0, false);
    this.ton('square', p.kovF * 1.4, p.kovF * 0.45, 0.028, 0.14 * p.sila, 0.0);

    // 2. Nadzvukové prásknutí úsťové tlakové vlny (krátký ostrý šleh)
    this.sumPasmo(this.sumBuffer, 'bandpass', p.praskF, 480, 0.85, 0.11, 0.78 * p.sila, 0.004, true);
    this.sumPasmo(this.sumBuffer, 'highpass', 1100, 320, 0.7, 0.075, 0.52 * p.sila, 0.002, true);

    // 3. Těžké spálení prachové náplně + sub-basový ráz do trupu tanku
    this.sumPasmo(this.hlubokySumBuffer, 'lowpass', p.boomF, 65, 1.1, 0.72, 0.95 * p.sila, 0.008, true);
    this.sumPasmo(this.sumBuffer, 'lowpass', p.boomF * 1.6, 90, 0.9, 0.42, 0.65 * p.sila, 0.006, true);
    this.ton('sine', p.subF1, p.subF2, 0.56, 0.72 * p.sila, 0.005);
    this.ton('triangle', p.subF1 * 0.72, 22, 0.48, 0.42 * p.sila, 0.012);

    // 4. Zpětný zákluz hlavně (hydraulické tlumení a dunění oceli věže)
    this.sumPasmo(this.hlubokySumBuffer, 'bandpass', 240, 95, 2.2, 0.28, 0.34 * p.sila, 0.09, false);
    this.ton('sawtooth', p.kovF * 0.55, p.kovF * 0.28, 0.12, 0.09 * p.sila, 0.075);

    // 5. Valivá ozvěna výstřelu z děla v krajině
    this.sumPasmo(this.hlubokySumBuffer, 'lowpass', 420, 85, 0.8, 0.85, 0.38 * p.sila, 0.26, false);
    this.sumPasmo(this.hlubokySumBuffer, 'lowpass', 290, 68, 0.7, p.ozvenaDelka * 0.65, 0.24 * p.sila, 0.60, false);
    this.sumPasmo(this.hlubokySumBuffer, 'lowpass', 210, 55, 0.6, p.ozvenaDelka * 0.55, 0.14 * p.sila, 1.05, false);

    // 6. Jemné kovové cinknutí vyhozené nábojnice uvnitř tanku
    this.ton('triangle', 1420, 1180, 0.05, 0.055, 0.92);
    this.ton('triangle', 1680, 1340, 0.04, 0.035, 1.03);
  },
  vystrelNepritele: function () {
    this.odomkni();
    if (!this.ctx) { return; }
    // Tlumený vzdálený výstřel nepřátelského děla s nízkou ozvěnou
    this.sumPasmo(this.sumBuffer, 'bandpass', 1100, 260, 0.9, 0.14, 0.30, 0.0, true);
    this.sumPasmo(this.hlubokySumBuffer, 'lowpass', 300, 58, 0.9, 0.95, 0.45, 0.02, false);
    this.ton('sine', 82, 24, 0.48, 0.28, 0.01);
    this.sumPasmo(this.hlubokySumBuffer, 'lowpass', 190, 50, 0.7, 0.95, 0.18, 0.42, false);
  },
  koloCvak: function () {
    this.odomkni();
    // Jemné mechanické cvaknutí zubů šnekové převodovky při točení kolečkem
    this.sumPasmo(this.sumBuffer, 'bandpass', 950, 420, 2.5, 0.025, 0.09, 0.0, false);
    this.ton('square', 210, 115, 0.02, 0.035, 0.0);
  },
  zasah: function (zniceno) {
    this.odomkni();
    if (zniceno) {
      this.sum(1400, 0.8, 0.85, 0.55);
      this.ton('sawtooth', 95, 24, 0.55, 0.32);
      this.ton('triangle', 480, 180, 0.20, 0.18, 0.05);
    } else {
      // Kovový odraz pancíře
      this.ton('square', 680, 290, 0.16, 0.16);
      this.ton('triangle', 1250, 740, 0.12, 0.12);
    }
  },
  zasahHrace: function () {
    this.odomkni();
    this.sum(950, 1.5, 0.45, 0.50);
    this.ton('sawtooth', 140, 38, 0.38, 0.32);
    this.ton('square', 340, 110, 0.18, 0.18);
  },
  klik: function () {
    this.odomkni();
    this.ton('triangle', 520, 360, 0.045, 0.08);
  },
  chyba: function () {
    this.odomkni();
    this.ton('sawtooth', 190, 130, 0.14, 0.15);
    this.ton('sawtooth', 145, 110, 0.16, 0.15, 0.11);
  },
  automatTick: function (krok) {
    this.odomkni();
    this.ton('square', 380 + (krok % 6) * 45, 420 + (krok % 6) * 45, 0.04, 0.06);
  },
  automatStop: function (idx) {
    this.odomkni();
    this.ton('triangle', 320 + idx * 110, 260 + idx * 95, 0.09, 0.16);
  },
  automatVyhra: function (jackpot) {
    this.odomkni();
    var tony = jackpot ? [523, 659, 784, 1047, 784, 1047, 1319, 1568] : [523, 659, 784, 1047];
    for (var i = 0; i < tony.length; i++) {
      this.ton('triangle', tony[i], tony[i] * 1.01, jackpot ? 0.24 : 0.18, 0.18, i * 0.09);
    }
  },
  automatProhra: function () {
    this.odomkni();
    this.ton('sawtooth', 310, 250, 0.18, 0.12, 0);
    this.ton('sawtooth', 240, 150, 0.28, 0.14, 0.16);
  }
};

// Pomocná funkce: vytvoří realisticky vypadající model tanku z primitiv
function vytvorModelTanku(typ, id) {
  var cfg = TYPY_TANKU[typ];
  var koren = document.createElement('a-entity');
  koren.setAttribute('id', 'tank-' + id);

  var telo = document.createElement('a-entity');
  telo.setAttribute('scale', cfg.meritko + ' ' + cfg.meritko + ' ' + cfg.meritko);
  koren.appendChild(telo);

  function pridej(tag, attrs, rodic) {
    var e = document.createElement(tag);
    for (var k in attrs) { e.setAttribute(k, attrs[k]); }
    (rodic || telo).appendChild(e);
    return e;
  }

  // Pásy vlevo a vpravo
  pridej('a-box', { position: '-1.38 0.42 0', width: 0.56, height: 0.72, depth: 5.1, color: '#1d1f1d' });
  pridej('a-box', { position: '1.38 0.42 0', width: 0.56, height: 0.72, depth: 5.1, color: '#1d1f1d' });
  // Boční ochranné kryty pásů (střední a těžký)
  if (typ !== 'lehky') {
    pridej('a-box', { position: '-1.67 0.72 0', width: 0.08, height: 0.36, depth: 4.9, color: cfg.barvaVeze });
    pridej('a-box', { position: '1.67 0.72 0', width: 0.08, height: 0.36, depth: 4.9, color: cfg.barvaVeze });
  }

  // Pojezdová kola na obou bocích
  var pocetKol = typ === 'tezky' ? 6 : 5;
  for (var w = 0; w < pocetKol; w++) {
    var kz = -1.9 + w * (3.8 / (pocetKol - 1));
    pridej('a-cylinder', { position: '-1.67 0.33 ' + kz.toFixed(2), rotation: '0 0 90', radius: 0.28, height: 0.14, color: '#333633' });
    pridej('a-cylinder', { position: '-1.74 0.33 ' + kz.toFixed(2), rotation: '0 0 90', radius: 0.11, height: 0.05, color: '#171917' });
    pridej('a-cylinder', { position: '1.67 0.33 ' + kz.toFixed(2), rotation: '0 0 90', radius: 0.28, height: 0.14, color: '#333633' });
    pridej('a-cylinder', { position: '1.74 0.33 ' + kz.toFixed(2), rotation: '0 0 90', radius: 0.11, height: 0.05, color: '#171917' });
  }

  // Korba a šikmý přední pancíř (glacis)
  pridej('a-box', { position: '0 0.78 0', width: 2.35, height: 0.62, depth: 4.8, color: cfg.barva });
  pridej('a-box', { position: '0 0.72 2.48', rotation: '35 0 0', width: 2.30, height: 0.56, depth: 0.65, color: cfg.barvaVeze });
  pridej('a-box', { position: '0 0.88 -2.35', width: 2.20, height: 0.42, depth: 0.65, color: '#3a1414' });

  // Reaktivní pancíř (ERA bloky) na těžkém tanku
  if (typ === 'tezky') {
    for (var b = -0.75; b <= 0.76; b += 0.5) {
      pridej('a-box', { position: b.toFixed(2) + ' 0.86 2.52', rotation: '35 0 0', width: 0.38, height: 0.16, depth: 0.14, color: '#520c0c' });
    }
  }

  // Věž tanku a její detaily
  var vezWidth = typ === 'tezky' ? 2.15 : (typ === 'stredni' ? 1.85 : 1.55);
  var vezHeight = typ === 'tezky' ? 0.84 : 0.72;
  var vezDepth = typ === 'tezky' ? 2.75 : 2.30;
  pridej('a-box', { position: '0 ' + (1.1 + vezHeight * 0.45).toFixed(2) + ' 0.1', width: vezWidth, height: vezHeight, depth: vezDepth, color: cfg.barvaVeze });
  // Zadní zásobník na věži
  pridej('a-box', { position: '0 1.46 -1.25', width: (vezWidth * 0.82).toFixed(2), height: 0.48, depth: 0.7, color: '#4d0f0f' });
  // Velitelská kupole s poklopem
  pridej('a-cylinder', { position: '-0.38 ' + (1.1 + vezHeight + 0.08).toFixed(2) + ' -0.1', radius: 0.34, height: 0.22, color: cfg.barva });
  pridej('a-cylinder', { position: '0.45 ' + (1.1 + vezHeight + 0.35).toFixed(2) + ' -0.9', radius: 0.018, height: 1.25, color: '#222' });

  // Hlavní kanón mířící vpřed (+Z v lokálních souřadnicích tanku)
  var delkaHlavne = typ === 'tezky' ? 3.5 : (typ === 'stredni' ? 2.9 : 2.3);
  var rHlavne = typ === 'tezky' ? 0.13 : (typ === 'stredni' ? 0.105 : 0.085);
  pridej('a-cylinder', { position: '0 1.42 ' + (1.05 + delkaHlavne * 0.5).toFixed(2), rotation: '90 0 0', radius: rHlavne, height: delkaHlavne, color: '#2a2222' });
  pridej('a-box', { position: '0 1.42 ' + (1.05 + delkaHlavne).toFixed(2), width: (rHlavne * 2.8).toFixed(2), height: (rHlavne * 2.5).toFixed(2), depth: 0.34, color: '#1b1818' });

  // Záblesk ústí hlavně před výstřelem (telegraph)
  var zablesk = pridej('a-sphere', {
    position: '0 1.42 ' + (1.28 + delkaHlavne).toFixed(2),
    radius: 0.42,
    material: 'shader: flat; color: #ffbb33; transparent: true; opacity: 0.9',
    visible: 'false'
  });

  // Plovoucí štítek třídy, odměny a HP lišta nad tankem
  var hud = document.createElement('a-entity');
  hud.setAttribute('position', '0 ' + (2.75 * cfg.meritko).toFixed(2) + ' 0');
  koren.appendChild(hud);

  var popisek = document.createElement('a-text');
  popisek.setAttribute('value', cfg.nazev + ' +' + cfg.odmena);
  popisek.setAttribute('width', '5');
  popisek.setAttribute('scale', '0.95 0.95 0.95');
  popisek.setAttribute('align', 'center');
  popisek.setAttribute('position', '0 0.42 0');
  popisek.setAttribute('color', '#ffffff');
  hud.appendChild(popisek);

  var hpPozadi = document.createElement('a-box');
  hpPozadi.setAttribute('width', '2.1');
  hpPozadi.setAttribute('height', '0.24');
  hpPozadi.setAttribute('depth', '0.08');
  hpPozadi.setAttribute('material', 'shader: flat; color: #2b0b0b');
  hud.appendChild(hpPozadi);

  var hpVypln = document.createElement('a-box');
  hpVypln.setAttribute('width', '2.04');
  hpVypln.setAttribute('height', '0.18');
  hpVypln.setAttribute('depth', '0.10');
  hpVypln.setAttribute('position', '0 0 0.02');
  hpVypln.setAttribute('material', 'shader: flat; color: #ff3b30');
  hud.appendChild(hpVypln);

  return { el: koren, zablesk: zablesk, hpVypln: hpVypln, hud: hud, delkaHlavne: delkaHlavne * cfg.meritko, vyskaHlavne: 1.42 * cfg.meritko };
}

// Hlavní komponenta hry: tank, balistika, nepřátelé, střely, HUD
AFRAME.registerComponent('hra-tank', {
  init: function () {
    var self = this;

    // Reference na prvky scény
    this.svet = document.getElementById('svet-venku');
    this.interier = document.getElementById('tank-interier');
    this.hlavenPivot = document.getElementById('hlaven-pivot');
    this.neprateleKontejner = document.getElementById('nepratele-kontejner');
    this.strelyKontejner = document.getElementById('strely-kontejner');
    this.efektyKontejner = document.getElementById('efekty-kontejner');
    this.koloEl = document.getElementById('kolo-veze');

    // HUD a zaměřovač
    this.hpBar = document.getElementById('hp-bar');
    this.hudHp = document.getElementById('hud-hp');
    this.hudSkore = document.getElementById('hud-skore');
    this.hudDalkomer = document.getElementById('hud-dalkomer');
    this.hudUhly = document.getElementById('hud-uhly');
    this.hudMunice = document.getElementById('hud-aktivni-munice');
    this.hudZasahInfo = document.getElementById('hud-zasah-info');
    this.municeInfoText = document.getElementById('munice-info-text');
    this.ryska15 = document.getElementById('ryska-15');
    this.ryska20 = document.getElementById('ryska-20');
    this.ryska25 = document.getElementById('ryska-25');
    this.ryskaZasah = document.getElementById('ryska-zasah');
    this.blesky = [
      document.getElementById('blesk-horni'),
      document.getElementById('blesk-dolni'),
      document.getElementById('blesk-levy'),
      document.getElementById('blesk-pravy')
    ];
    this.konecPanel = document.getElementById('konec-panel');
    this.konecDuvod = document.getElementById('konec-duvod');
    this.konecStat = document.getElementById('konec-stat');

    // Stavy a pole
    this.nepratele = [];
    this.strely = [];
    this.efekty = [];
    this.respawnCasy = [0, 0, 0, 0, 0, 0];
    this.zbyvaOtres = 0;
    this.zbyvaBlesk = 0;
    this.zpravaCas = 0;
    this.zpravaText = 'PRIPRAVEN';
    this.dalsiId = 1;
    this.automatToceni = false;

    this.restart(true);

    // Volitelné ovládání z klávesnice pro snadné testování na PC
    window.addEventListener('keydown', function (e) {
      if (e.code === 'ArrowLeft') { self.upravVez(-3.0); }
      else if (e.code === 'ArrowRight') { self.upravVez(3.0); }
      else if (e.code === 'ArrowUp') { self.upravElevaci(0.8); }
      else if (e.code === 'ArrowDown') { self.upravElevaci(-0.8); }
      else if (e.code === 'Space') { e.preventDefault(); self.vystrel(); }
      else if (e.key === '1') { self.vyberMunici('STD'); }
      else if (e.key === '2') { self.vyberMunici('AP'); }
      else if (e.key === '3') { self.vyberMunici('APHE'); }
      else if (e.key === '4') { self.vyberMunici('APFSDS'); }
    });
  },

  restart: function (prvni) {
    if (!prvni) { Zvuky.klik(); }
    this.hp = 20;
    this.maxHp = 20;
    this.munice = { STD: 12, AP: 0, APHE: 0, APFSDS: 0 };
    this.vybranaMunice = 'STD';
    this.uhelVeze = 0;
    this.elevace = 3.0;
    this.sazkaIndex = 1; // výchozí sázka: 2 STD
    this.zabito = 0;
    this.maxMunice = 12;
    this.konec = false;
    this.zbyvaOtres = 0;
    this.zbyvaBlesk = 0;
    this.zpravaText = 'PRIPRAVEN';
    this.zpravaCas = 0;
    this.dalsiVystrelCas = 0;

    // Vyčistit staré objekty
    this.neprateleKontejner.innerHTML = '';
    this.strelyKontejner.innerHTML = '';
    this.efektyKontejner.innerHTML = '';
    this.nepratele = [];
    this.strely = [];
    this.efekty = [];
    this.respawnCasy = [0, 0, 0, 0, 0, 0];

    this.konecPanel.setAttribute('visible', 'false');
    this.konecPanel.setAttribute('position', '0 -5 -0.55');
    this.interier.object3D.position.set(0, 0, 0);

    // Spawn všech 6 tanků v liniích
    for (var i = 0; i < LINIE_CILU.length; i++) {
      this.spawnNepritele(i, LINIE_CILU[i].vychoziTyp, 20.0 + i * 3.0);
    }

    this.aktualizujUhel();
    this.aktualizujHud();
    this.aktualizujZamerovac();
    var automat = document.getElementById('automat-skrin');
    if (automat && automat.components['vyherni-automat']) {
      automat.components['vyherni-automat'].aktualizujSazku(this.ziskejSazku());
      automat.components['vyherni-automat'].nastavStav('ROZTOC TO!', '#39ff14');
    }
  },

  ziskejSazku: function () {
    return HODNOTY_SAZEK[this.sazkaIndex];
  },

  celkemMunice: function () {
    return this.munice.STD + this.munice.AP + this.munice.APHE + this.munice.APFSDS;
  },

  spawnNepritele: function (slot, typ, uvodniCooldown) {
    var linie = LINIE_CILU[slot];
    if (!typ) {
      var r = Math.random();
      typ = r < 0.40 ? 'lehky' : (r < 0.75 ? 'stredni' : 'tezky');
    }
    var cfg = TYPY_TANKU[typ];
    var rad = THREE.MathUtils.degToRad(linie.azimut);
    var x = linie.vzdalenost * Math.sin(rad);
    var z = -linie.vzdalenost * Math.cos(rad);
    var model = vytvorModelTanku(typ, this.dalsiId++);

    // Natočit tank lehce šikmo směrem k hráči (lepší viditelnost tvaru tanku)
    var smerKHraci = Math.atan2(0 - x, 0 - z);
    model.el.setAttribute('position', x.toFixed(2) + ' 0 ' + z.toFixed(2));
    model.el.setAttribute('rotation', '0 ' + THREE.MathUtils.radToDeg(smerKHraci + (slot % 2 === 0 ? 0.42 : -0.42)).toFixed(1) + ' 0');
    model.hud.setAttribute('rotation', '0 ' + THREE.MathUtils.radToDeg(smerKHraci - (smerKHraci + (slot % 2 === 0 ? 0.42 : -0.42))).toFixed(1) + ' 0');

    this.neprateleKontejner.appendChild(model.el);

    this.nepratele.push({
      slot: slot,
      typ: typ,
      azimut: linie.azimut,
      vzdalenost: linie.vzdalenost,
      x: x,
      z: z,
      hp: cfg.hp,
      maxHp: cfg.hp,
      odmena: cfg.odmena,
      radiusZasahu: 2.35 * cfg.meritko,
      vyskaZasahu: 2.35 * cfg.meritko,
      el: model.el,
      zablesk: model.zablesk,
      hpVypln: model.hpVypln,
      hud: model.hud,
      delkaHlavne: model.delkaHlavne,
      vyskaHlavne: model.vyskaHlavne,
      smerKHraci: smerKHraci,
      strelbaCas: uvodniCooldown || (20.0 + Math.random() * 8.0),
      telegraph: 0
    });
  },

  upravVez: function (deltaDeg) {
    if (this.konec) { return; }
    this.uhelVeze = THREE.MathUtils.clamp(this.uhelVeze + deltaDeg, -52, 52);
    this.aktualizujUhel();
    Zvuky.klik();
  },

  nastavVez: function (novyUhel) {
    if (this.konec) { return; }
    this.uhelVeze = THREE.MathUtils.clamp(novyUhel, -52, 52);
    this.aktualizujUhel();
  },

  upravElevaci: function (deltaDeg) {
    if (this.konec) { return; }
    this.elevace = THREE.MathUtils.clamp(Math.round((this.elevace + deltaDeg) * 10) / 10, -2, 14);
    this.aktualizujUhel();
    Zvuky.klik();
  },

  aktualizujUhel: function () {
    this.svet.object3D.rotation.y = THREE.MathUtils.degToRad(this.uhelVeze);
    this.hlavenPivot.setAttribute('rotation', this.elevace + ' 0 0');
    if (this.koloEl && this.koloEl.components['kolo-veze'] && !this.koloEl.components['kolo-veze'].drzeno) {
      this.koloEl.object3D.rotation.z = -THREE.MathUtils.degToRad(this.uhelVeze * 8);
    }
    this.aktualizujZamerovac();
  },

  vyberMunici: function (typ) {
    if (this.konec || !TYPY_MUNICE[typ]) { return; }
    if (this.munice[typ] <= 0) {
      Zvuky.chyba();
      this.nastavZpravu('PRAZDNA ' + typ + '!');
      return;
    }
    this.vybranaMunice = typ;
    Zvuky.klik();
    this.nastavZpravu('VYBRANO: ' + typ);
    this.aktualizujHud();
    this.aktualizujZamerovac();
  },

  zmenSazku: function (delta) {
    if (this.konec || this.automatToceni) { return; }
    this.sazkaIndex = THREE.MathUtils.clamp(this.sazkaIndex + delta, 0, HODNOTY_SAZEK.length - 1);
    Zvuky.klik();
    var automat = document.getElementById('automat-skrin');
    if (automat && automat.components['vyherni-automat']) {
      automat.components['vyherni-automat'].aktualizujSazku(this.ziskejSazku());
    }
  },

  nastavZpravu: function (text) {
    this.zpravaText = text;
    this.zpravaCas = 2.0;
    this.hudZasahInfo.setAttribute('value', text);
  },

  // Spočítá svislou polohu balistické rysky na skle průzoru (z = -0.945) pro vzdálenost D
  spocitejRyskuY: function (v0, elevRad, D) {
    var dm = Math.max(1.0, D - 1.02);
    var vx = v0 * Math.cos(elevRad);
    var t = dm / vx;
    var y = 1.15 + v0 * Math.sin(elevRad) * t - 0.5 * GRAVITACE * t * t;
    return 0.945 * (y - 1.20) / D;
  },

  aktualizujZamerovac: function () {
    var cfg = TYPY_MUNICE[this.vybranaMunice];
    var elevRad = THREE.MathUtils.degToRad(this.elevace);
    var elSign = this.elevace >= 0 ? '+' : '';
    this.hudUhly.setAttribute('value', 'VEZ:' + Math.round(this.uhelVeze) + ' EL:' + elSign + this.elevace.toFixed(1));

    var rysky = [
      { el: this.ryska15, d: 15 },
      { el: this.ryska20, d: 20 },
      { el: this.ryska25, d: 25 }
    ];
    for (var i = 0; i < rysky.length; i++) {
      var yr = this.spocitejRyskuY(cfg.rychlost, elevRad, rysky[i].d);
      var viditelna = yr >= -0.24 && yr <= 0.24;
      rysky[i].el.setAttribute('visible', viditelna ? 'true' : 'false');
      if (viditelna) { rysky[i].el.object3D.position.y = yr; }
    }

    // Najdi nejbližší nepřátelský tank poblíž osy kříže pro dálkoměr
    var nejblizsi = null;
    var minRozdil = 10.5;
    for (var j = 0; j < this.nepratele.length; j++) {
      var n = this.nepratele[j];
      var diff = Math.abs(n.azimut - this.uhelVeze);
      if (diff < minRozdil) { minRozdil = diff; nejblizsi = n; }
    }

    if (nejblizsi) {
      this.hudDalkomer.setAttribute('value', 'CIL: ' + nejblizsi.vzdalenost + 'm ' + TYPY_TANKU[nejblizsi.typ].nazev);
      var yZasah = this.spocitejRyskuY(cfg.rychlost, elevRad, nejblizsi.vzdalenost);
      if (yZasah >= -0.24 && yZasah <= 0.24) {
        this.ryskaZasah.setAttribute('visible', 'true');
        this.ryskaZasah.object3D.position.y = yZasah;
      } else {
        this.ryskaZasah.setAttribute('visible', 'false');
      }
    } else {
      this.hudDalkomer.setAttribute('value', 'CIL: -- m');
      this.ryskaZasah.setAttribute('visible', 'false');
    }
  },

  aktualizujHud: function () {
    var celkem = this.celkemMunice();
    if (celkem > this.maxMunice) { this.maxMunice = celkem; }

    var hpRatio = Math.max(0, this.hp / this.maxHp);
    this.hudHp.setAttribute('value', 'VYDRZ: ' + this.hp + '/' + this.maxHp);
    this.hpBar.setAttribute('width', (Math.max(0.01, 0.44 * hpRatio)).toFixed(3));
    this.hpBar.object3D.position.x = -0.28 - 0.22 * (1 - hpRatio);
    var hpBarva = hpRatio > 0.5 ? '#35d44c' : (hpRatio > 0.25 ? '#f5b82e' : '#ff2e2e');
    this.hpBar.setAttribute('material', 'color', hpBarva);

    this.hudSkore.setAttribute('value', 'NABOJU: ' + celkem + ' | MAX: ' + this.maxMunice + ' | ZABITO: ' + this.zabito);
    this.hudMunice.setAttribute('value', 'MUNICE: ' + this.vybranaMunice + ' (' + this.munice[this.vybranaMunice] + ')');
    this.municeInfoText.setAttribute('value', TYPY_MUNICE[this.vybranaMunice].info);

    // Přepni zvýraznění tlačítek munice
    for (var i = 0; i < PORADI_MUNICE.length; i++) {
      var k = PORADI_MUNICE[i];
      var btn = document.getElementById('btn-mun-' + k);
      var txt = document.getElementById('txt-mun-' + k);
      if (btn) {
        var barva = this.vybranaMunice === k ? TYPY_MUNICE[k].btnBarva : (this.munice[k] > 0 ? '#323833' : '#241c1c');
        btn.setAttribute('material', 'color', barva);
      }
      if (txt) {
        txt.setAttribute('value', k + '\n' + this.munice[k]);
      }
    }
  },

  vystrel: function () {
    if (this.konec) { return; }
    var ted = performance.now();
    if (ted < this.dalsiVystrelCas) { return; }

    var typ = this.vybranaMunice;
    if (this.munice[typ] <= 0) {
      this.automatickyVyberMunici();
      typ = this.vybranaMunice;
      if (this.munice[typ] <= 0) {
        Zvuky.chyba();
        this.zkontrolujKonec();
        return;
      }
    }

    this.munice[typ] -= 1;
    this.dalsiVystrelCas = ted + 320;
    var cfg = TYPY_MUNICE[typ];

    // Přepočet ústí hlavně a směru výstřelu do lokálních souřadnic #svet-venku
    var vezRad = THREE.MathUtils.degToRad(this.uhelVeze);
    var elevRad = THREE.MathUtils.degToRad(this.elevace);
    var sinV = Math.sin(vezRad);
    var cosV = Math.cos(vezRad);

    var sx = 1.02 * sinV;
    var sy = 1.15;
    var sz = -1.02 * cosV;

    var vh = cfg.rychlost * Math.cos(elevRad);
    var vy = cfg.rychlost * Math.sin(elevRad);
    var vx = vh * sinV;
    var vz = -vh * cosV;

    var strela = document.createElement('a-sphere');
    strela.setAttribute('radius', typ === 'APFSDS' ? 0.09 : 0.14);
    strela.setAttribute('material', 'shader: flat; color: ' + cfg.barva);
    strela.object3D.position.set(sx, sy, sz);
    this.strelyKontejner.appendChild(strela);

    this.strely.push({
      jeHracova: true,
      typ: typ,
      poskozeni: cfg.poskozeni,
      splash: cfg.splash,
      x: sx, y: sy, z: sz,
      vx: vx, vy: vy, vz: vz,
      vek: 0,
      el: strela
    });

    this.zbyvaOtres = 0.12;
    Zvuky.vystrel(typ);
    this.vytvorVybusnyEfekt(sx, sy, sz, cfg.barva, 0.35, 0.15);

    if (this.munice[typ] <= 0) { this.automatickyVyberMunici(); }
    this.aktualizujHud();
  },

  automatickyVyberMunici: function () {
    for (var i = 0; i < PORADI_MUNICE.length; i++) {
      var k = PORADI_MUNICE[i];
      if (this.munice[k] > 0) { this.vybranaMunice = k; return; }
    }
  },

  nepritelVystrel: function (n) {
    var rad = THREE.MathUtils.degToRad(n.azimut);
    var sx = n.x + Math.sin(n.smerKHraci) * (n.delkaHlavne + 0.5);
    var sz = n.z + Math.cos(n.smerKHraci) * (n.delkaHlavne + 0.5);
    var sy = n.vyskaHlavne;

    // Pomalý viditelný tracer s reálnou parabolickou dráhou směrem k našemu tanku
    var T = 2.0 + Math.random() * 0.6;
    var vx = (0 - sx) / T;
    var vz = (0 - sz) / T;
    var vy = (1.18 - sy + 0.5 * GRAVITACE * T * T) / T;

    var strela = document.createElement('a-sphere');
    strela.setAttribute('radius', 0.22);
    strela.setAttribute('material', 'shader: flat; color: #ff6e1a');
    strela.object3D.position.set(sx, sy, sz);
    this.strelyKontejner.appendChild(strela);

    this.strely.push({
      jeHracova: false,
      x: sx, y: sy, z: sz,
      vx: vx, vy: vy, vz: vz,
      vek: 0,
      el: strela
    });
    this.vytvorVybusnyEfekt(sx, sy, sz, '#ffae33', 0.55, 0.2);
    Zvuky.vystrelNepritele();
  },

  vytvorVybusnyEfekt: function (x, y, z, barva, maxR, doba) {
    var e = document.createElement('a-sphere');
    e.setAttribute('radius', '0.1');
    e.setAttribute('material', 'shader: flat; color: ' + barva + '; transparent: true; opacity: 0.9');
    e.object3D.position.set(x, y, z);
    this.efektyKontejner.appendChild(e);
    this.efekty.push({ el: e, cas: 0, doba: doba, maxR: maxR });
  },

  zasahniNepritele: function (index, poskozeni, jeSplash) {
    var n = this.nepratele[index];
    if (!n) { return; }
    n.hp -= poskozeni;

    if (n.hp <= 0) {
      this.munice.STD += n.odmena;
      this.zabito += 1;
      this.respawnCasy[n.slot] = 3.5;
      this.vytvorVybusnyEfekt(n.x, 1.2, n.z, '#ff5511', 3.4, 0.65);
      this.vytvorVybusnyEfekt(n.x, 2.2, n.z, '#ffea55', 2.0, 0.45);
      if (n.el.parentNode) { n.el.parentNode.removeChild(n.el); }
      this.nepratele.splice(index, 1);
      Zvuky.zasah(true);
      this.nastavZpravu('ZNICEN! +' + n.odmena + ' STD');
    } else {
      var ratio = n.hp / n.maxHp;
      n.hpVypln.setAttribute('width', Math.max(0.05, 2.04 * ratio).toFixed(2));
      n.hpVypln.object3D.position.x = -1.02 * (1 - ratio);
      if (!jeSplash) {
        Zvuky.zasah(false);
        this.nastavZpravu('ZASAH! ZBYVA ' + n.hp + ' HP');
      }
    }
    this.aktualizujHud();
    this.aktualizujZamerovac();
  },

  zkontrolujKonec: function () {
    if (this.konec) { return; }
    if (this.hp <= 0) {
      this.ukonciHru('TANK BYL ZNICEN (0 HP)');
      return;
    }
    var zadneHracovy = true;
    for (var i = 0; i < this.strely.length; i++) {
      if (this.strely[i].jeHracova) { zadneHracovy = false; break; }
    }
    if (this.celkemMunice() <= 0 && zadneHracovy && !this.automatToceni) {
      this.ukonciHru('VSECHNY NABOJE VYCERPANY');
    }
  },

  ukonciHru: function (duvod) {
    this.konec = true;
    this.konecDuvod.setAttribute('value', duvod);
    this.konecStat.setAttribute('value', 'ZABITO: ' + this.zabito + ' | MAX NABOJU: ' + this.maxMunice);
    this.konecPanel.setAttribute('position', '0 1.15 -0.55');
    this.konecPanel.setAttribute('visible', 'true');
  },

  tick: function (t, dtMs) {
    var dt = Math.min(dtMs || 16, 50) / 1000;

    // Vyčištění textové zprávy na zaměřovači
    if (this.zpravaCas > 0) {
      this.zpravaCas -= dt;
      if (this.zpravaCas <= 0) { this.hudZasahInfo.setAttribute('value', 'PRIPRAVEN'); }
    }

    // Otřes interiéru a červený záblesk při zásahu
    if (this.zbyvaOtres > 0) {
      this.zbyvaOtres = Math.max(0, this.zbyvaOtres - dt);
      var sila = this.zbyvaOtres * 0.09;
      this.interier.object3D.position.set((Math.random() - 0.5) * sila, (Math.random() - 0.5) * sila, 0);
      if (this.zbyvaOtres === 0) { this.interier.object3D.position.set(0, 0, 0); }
    }
    if (this.zbyvaBlesk > 0) {
      this.zbyvaBlesk = Math.max(0, this.zbyvaBlesk - dt);
      var op = (this.zbyvaBlesk / 0.45) * 0.65;
      for (var b = 0; b < this.blesky.length; b++) {
        this.blesky[b].setAttribute('material', 'opacity', op);
      }
    }

    // Animace výbuchů
    for (var e = this.efekty.length - 1; e >= 0; e--) {
      var ef = this.efekty[e];
      ef.cas += dt;
      if (ef.cas >= ef.doba) {
        if (ef.el.parentNode) { ef.el.parentNode.removeChild(ef.el); }
        this.efekty.splice(e, 1);
      } else {
        var p = ef.cas / ef.doba;
        var r = 0.1 + ef.maxR * p;
        ef.el.object3D.scale.set(r * 10, r * 10, r * 10);
        ef.el.setAttribute('material', 'opacity', Math.max(0, (1 - p) * 0.85));
      }
    }

    if (this.konec) { return; }

    // Respawn zničených nepřátelských tanků
    for (var s = 0; s < this.respawnCasy.length; s++) {
      if (this.respawnCasy[s] > 0) {
        this.respawnCasy[s] -= dt;
        if (this.respawnCasy[s] <= 0) { this.spawnNepritele(s, null, 20.0 + Math.random() * 8.0); }
      }
    }

    // Střelba nepřátel s jasným varovným zábleskem
    for (var i = 0; i < this.nepratele.length; i++) {
      var n = this.nepratele[i];
      n.strelbaCas -= dt;
      if (n.telegraph > 0) {
        n.telegraph -= dt;
        n.zablesk.setAttribute('visible', 'true');
        if (n.telegraph <= 0) {
          n.zablesk.setAttribute('visible', 'false');
          this.nepritelVystrel(n);
          n.strelbaCas = 20.0 + Math.random() * 8.0;
        }
      } else if (n.strelbaCas <= 0) {
        n.telegraph = 0.65;
      }
    }

    // Fyzika letících střel s gravitací a vyhodnocení zásahů
    for (var k = this.strely.length - 1; k >= 0; k--) {
      var st = this.strely[k];
      st.vek += dt;
      st.vy -= GRAVITACE * dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      st.z += st.vz * dt;
      st.el.object3D.position.set(st.x, st.y, st.z);

      var odstranit = false;

      if (st.jeHracova) {
        // Kontrola zásahu nepřátelských tanků
        for (var j = this.nepratele.length - 1; j >= 0; j--) {
          var cil = this.nepratele[j];
          var dx = st.x - cil.x;
          var dz = st.z - cil.z;
          if (Math.hypot(dx, dz) <= cil.radiusZasahu && st.y >= 0 && st.y <= cil.vyskaZasahu) {
            this.vytvorVybusnyEfekt(st.x, st.y, st.z, st.typ === 'APHE' ? '#ff7711' : '#ffee66', st.splash > 0 ? 2.4 : 0.9, 0.3);
            this.zasahniNepritele(j, st.poskozeni, false);

            // Plošné poškození pro APHE
            if (st.splash > 0) {
              for (var sp = this.nepratele.length - 1; sp >= 0; sp--) {
                var soused = this.nepratele[sp];
                if (soused !== cil && Math.hypot(soused.x - st.x, soused.z - st.z) <= st.splash) {
                  this.zasahniNepritele(sp, 1, true);
                }
              }
            }
            odstranit = true;
            break;
          }
        }
        // Dopad na zem nebo mimo dosah
        if (!odstranit && (st.y <= 0.05 || st.vek > 4.0)) {
          this.vytvorVybusnyEfekt(st.x, Math.max(0.15, st.y), st.z, '#8b7e5b', 1.1, 0.32);
          odstranit = true;
        }
      } else {
        // Nepřátelská střela zasahující náš tank
        if (Math.hypot(st.x, st.z) <= 1.15 && st.y <= 2.3 && st.vek > 0.35) {
          this.hp = Math.max(0, this.hp - 1);
          this.zbyvaOtres = 0.28;
          this.zbyvaBlesk = 0.45;
          Zvuky.zasahHrace();
          this.nastavZpravu('ZASAH DO TANKU! -1 HP');
          this.aktualizujHud();
          odstranit = true;
        } else if (st.y <= 0 || st.vek > 5.0) {
          odstranit = true;
        }
      }

      if (odstranit) {
        if (st.el.parentNode) { st.el.parentNode.removeChild(st.el); }
        this.strely.splice(k, 1);
      }
    }

    this.zkontrolujKonec();
  }
});

// Kolečko pro otáčení věže (chycení rukou v Meta Quest 3, převod 8:1 jako u tanku z 2. sv. války)
AFRAME.registerComponent('kolo-veze', {
  init: function () {
    var self = this;
    this.drzeno = false;
    this.vychoziPos = this.el.object3D.position.clone();
    this.svetPoz = new THREE.Vector3();
    this.startX = 0;
    this.startUhel = 0;
    this.posledniCvakUhel = 0;
    this.hraEl = document.getElementById('hra-tank');

    this.el.addEventListener('mouseenter', function () {
      self.el.children[0].setAttribute('material', 'color', '#595f52');
    });
    this.el.addEventListener('mouseleave', function () {
      if (!self.drzeno) { self.el.children[0].setAttribute('material', 'color', '#3b3f37'); }
    });

    this.el.addEventListener('uchopeno', function () {
      Zvuky.odomkni();
      var hra = self.hraEl.components['hra-tank'];
      self.drzeno = true;
      self.el.object3D.getWorldPosition(self.svetPoz);
      self.startX = self.svetPoz.x;
      self.startUhel = hra ? hra.uhelVeze : 0;
      self.posledniCvakUhel = self.startUhel;
      self.el.children[0].setAttribute('material', 'color', '#737a69');
    });

    this.el.addEventListener('pusteno', function () {
      var hra = self.hraEl && self.hraEl.components['hra-tank'];
      self.drzeno = false;
      self.el.children[0].setAttribute('material', 'color', '#3b3f37');
      self.el.object3D.position.copy(self.vychoziPos);
      // Po puštění zůstane kolo natočené v převodu podle skutečného úhlu věže
      self.el.object3D.rotation.set(0, 0, -THREE.MathUtils.degToRad((hra ? hra.uhelVeze : 0) * 8));
    });
  },
  tick: function () {
    var hra = this.hraEl && this.hraEl.components['hra-tank'];
    if (!this.drzeno || !hra) {
      if (!this.drzeno && this.el.object3D.position.distanceTo(this.vychoziPos) > 0.005) {
        this.el.object3D.position.copy(this.vychoziPos);
      }
      return;
    }
    this.el.object3D.getWorldPosition(this.svetPoz);
    var deltaX = this.svetPoz.x - this.startX;
    hra.nastavVez(this.startUhel + deltaX * 190);
    if (Math.abs(hra.uhelVeze - this.posledniCvakUhel) >= 2.0) {
      this.posledniCvakUhel = hra.uhelVeze;
      Zvuky.koloCvak();
    }
  }
});

// Propojení dotykových/paprskových tlačítek s akcemi ve hře a v automatu
AFRAME.registerComponent('tlacitko-akce', {
  schema: {
    akce: { default: '' },
    parametr: { default: '' }
  },
  init: function () {
    var self = this;
    this.el.addEventListener('dotyk', function () {
      Zvuky.odomkni();
      var hraEl = document.getElementById('hra-tank');
      var hra = hraEl && hraEl.components['hra-tank'];
      var automatEl = document.getElementById('automat-skrin');
      var automat = automatEl && automatEl.components['vyherni-automat'];
      if (!hra) { return; }

      switch (self.data.akce) {
        case 'vystrel': hra.vystrel(); break;
        case 'otoc-vlevo': hra.upravVez(-4.5); break;
        case 'otoc-vpravo': hra.upravVez(4.5); break;
        case 'elevace-nahoru': hra.upravElevaci(1.0); break;
        case 'elevace-dolu': hra.upravElevaci(-1.0); break;
        case 'munice': hra.vyberMunici(self.data.parametr); break;
        case 'sazka-minus': hra.zmenSazku(-1); break;
        case 'sazka-plus': hra.zmenSazku(1); break;
        case 'tocit': if (automat) { automat.spustit(); } break;
        case 'restart': hra.restart(false); break;
      }
    });
  }
});

// Barevný neonový výherní automat se sázkou a lepšími typy munice
AFRAME.registerComponent('vyherni-automat', {
  init: function () {
    this.symboly = ['STD', 'AP', 'HE', 'FS', '77'];
    this.barvySymbolu = {
      STD: { bg: '#0c3b15', text: '#39ff14' },
      AP:  { bg: '#473600', text: '#ffe033' },
      HE:  { bg: '#4a1c00', text: '#ff771c' },
      FS:  { bg: '#003c47', text: '#00f5ff' },
      '77':{ bg: '#4f0047', text: '#ff36f7' }
    };
    this.paletaLed = ['#ff00ff', '#00f5ff', '#ffff00', '#39ff14', '#ff4d00', '#ff007f'];
    this.valceBg = [document.getElementById('valec-bg-0'), document.getElementById('valec-bg-1'), document.getElementById('valec-bg-2')];
    this.valceTxt = [document.getElementById('valec-txt-0'), document.getElementById('valec-txt-1'), document.getElementById('valec-txt-2')];
    this.stavEl = document.getElementById('automat-stav');
    this.sazkaEl = document.getElementById('automat-sazka');
    this.ledky = [];
    for (var i = 0; i < 12; i++) { this.ledky.push(document.getElementById('led-' + i)); }

    this.toceni = false;
    this.casToceni = 0;
    this.tickCas = 0;
    this.tickKrok = 0;
    this.vysledek = ['77', 'FS', 'AP'];
    this.zastaveno = [true, true, true];
    this.ledCas = 0;
    this.ledFaze = 0;
    this.partyCas = 0;
    this.aktivniSazka = 2;
  },

  aktualizujSazku: function (sazka) {
    this.sazkaEl.setAttribute('value', 'SAZKA: ' + sazka + ' STD');
  },

  nastavStav: function (text, barva) {
    this.stavEl.setAttribute('value', text);
    this.stavEl.setAttribute('color', barva || '#39ff14');
  },

  zobrazValec: function (idx, sym) {
    var b = this.barvySymbolu[sym];
    this.valceTxt[idx].setAttribute('value', sym);
    this.valceTxt[idx].setAttribute('color', b.text);
    this.valceBg[idx].setAttribute('material', 'color', b.bg);
  },

  nahodnySymbol: function () {
    var r = Math.random() * 100;
    if (r < 30) { return 'STD'; }
    if (r < 56) { return 'AP'; }
    if (r < 75) { return 'HE'; }
    if (r < 90) { return 'FS'; }
    return '77';
  },

  spustit: function () {
    var hra = document.getElementById('hra-tank').components['hra-tank'];
    if (!hra || hra.konec || this.toceni) { return; }

    var sazka = hra.ziskejSazku();
    if (hra.munice.STD < sazka) {
      Zvuky.chyba();
      this.nastavStav('MALO STD! (' + hra.munice.STD + '/' + sazka + ')', '#ff4444');
      return;
    }

    // Okamžitě strhnout sázku (při prohře náboje propadnou)
    hra.munice.STD -= sazka;
    this.aktivniSazka = sazka;
    this.toceni = true;
    hra.automatToceni = true;
    this.casToceni = 0;
    this.tickCas = 0;
    this.tickKrok = 0;
    this.zastaveno = [false, false, false];
    this.vysledek = [this.nahodnySymbol(), this.nahodnySymbol(), this.nahodnySymbol()];
    // Mírné zvýšení šance na výhru (~63,6 % místo 56,7 %) při zachování stejných výher a vzácných symbolů
    if (this.vysledek[0] !== this.vysledek[1] && this.vysledek[1] !== this.vysledek[2] && this.vysledek[0] !== this.vysledek[2] && Math.random() < 0.16) {
      this.vysledek[2] = this.vysledek[Math.random() < 0.5 ? 0 : 1];
    }
    this.nastavStav('TOCI SE... DRZ PALCE!', '#ffff00');
    hra.aktualizujHud();
  },

  vyhodnot: function () {
    var hra = document.getElementById('hra-tank').components['hra-tank'];
    this.toceni = false;
    hra.automatToceni = false;

    var r1 = this.vysledek[0], r2 = this.vysledek[1], r3 = this.vysledek[2];
    var b = this.aktivniSazka;
    var vyhra = null;
    var msg = '';
    var jackpot = false;

    if (r1 === r2 && r2 === r3) {
      if (r1 === '77') { vyhra = { STD: b * 6, APFSDS: 2 }; msg = 'JACKPOT! +' + (b * 6) + ' STD +2 FS'; jackpot = true; }
      else if (r1 === 'FS') { vyhra = { APFSDS: Math.max(2, b), STD: b }; msg = '3x FS! +' + Math.max(2, b) + ' FS +' + b + ' STD'; jackpot = true; }
      else if (r1 === 'HE') { vyhra = { APHE: Math.max(2, b) }; msg = '3x HE! +' + Math.max(2, b) + ' APHE'; }
      else if (r1 === 'AP') { vyhra = { AP: Math.max(2, b * 2) }; msg = '3x AP! +' + Math.max(2, b * 2) + ' AP'; }
      else { vyhra = { STD: b * 4 }; msg = '3x STD! +' + (b * 4) + ' STD'; }
    } else {
      var par = (r1 === r2 || r1 === r3) ? r1 : (r2 === r3 ? r2 : null);
      if (par === '77') { vyhra = { STD: Math.round(b * 1.5) + 1 }; msg = '2x 77! +' + vyhra.STD + ' STD'; }
      else if (par === 'FS') { vyhra = { APFSDS: Math.max(1, Math.floor(b / 2)) }; msg = '2x FS! +' + vyhra.APFSDS + ' APFSDS'; }
      else if (par === 'HE') { vyhra = { APHE: Math.max(1, Math.ceil(b / 2)) }; msg = '2x HE! +' + vyhra.APHE + ' APHE'; }
      else if (par === 'AP') { vyhra = { AP: Math.max(1, Math.ceil(b / 2)) }; msg = '2x AP! +' + vyhra.AP + ' AP'; }
      else if (par === 'STD') { vyhra = { STD: b + 1 }; msg = '2x STD! +' + vyhra.STD + ' STD'; }
    }

    if (vyhra) {
      for (var k in vyhra) {
        hra.munice[k] += vyhra[k];
      }
      this.partyCas = jackpot ? 4.0 : 2.0;
      this.nastavStav(msg, jackpot ? '#ffff00' : '#39ff14');
      Zvuky.automatVyhra(jackpot);
      hra.automatickyVyberMunici();
    } else {
      this.nastavStav('PROHRA! -' + b + ' STD', '#ff4d6d');
      Zvuky.automatProhra();
    }
    hra.aktualizujHud();
    hra.zkontrolujKonec();
  },

  tick: function (t, dtMs) {
    var dt = Math.min(dtMs || 16, 50) / 1000;

    // Stále blikající barevné LED žárovky (rychlejší při točení a výhře)
    var rychlostLed = this.partyCas > 0 ? 0.06 : (this.toceni ? 0.09 : 0.22);
    this.ledCas += dt;
    if (this.partyCas > 0) { this.partyCas = Math.max(0, this.partyCas - dt); }
    if (this.ledCas >= rychlostLed) {
      this.ledCas = 0;
      this.ledFaze += 1;
      for (var i = 0; i < this.ledky.length; i++) {
        var idx = (i + this.ledFaze) % this.paletaLed.length;
        this.ledky[i].setAttribute('material', 'color', this.paletaLed[idx]);
      }
    }

    if (!this.toceni) { return; }

    this.casToceni += dt;
    this.tickCas += dt;

    // Postupné zastavování válců
    var stopCasy = [0.75, 1.30, 1.95];
    for (var v = 0; v < 3; v++) {
      if (!this.zastaveno[v] && this.casToceni >= stopCasy[v]) {
        this.zastaveno[v] = true;
        this.zobrazValec(v, this.vysledek[v]);
        Zvuky.automatStop(v);
      }
    }

    if (this.tickCas >= 0.075) {
      this.tickCas = 0;
      this.tickKrok += 1;
      for (var r = 0; r < 3; r++) {
        if (!this.zastaveno[r]) {
          this.zobrazValec(r, this.symboly[(this.tickKrok + r * 2) % this.symboly.length]);
        }
      }
      Zvuky.automatTick(this.tickKrok);
    }

    if (this.zastaveno[0] && this.zastaveno[1] && this.zastaveno[2]) {
      this.vyhodnot();
    }
  }
});
