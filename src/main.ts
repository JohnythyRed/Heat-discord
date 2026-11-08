import './ui/styles.css';
import { champGrid, champPick, champRace, champStandings, createChamp, finishChampRace, MAX_SPECIALS, openGarage, racePoints, type Champ } from './engine/champ';
import {
  ABILITY_INFO,
  CHAMP_RACES,
  COLOR_NAMES,
  COLORS,
  DIFFICULTIES,
  EVENT_INFO,
  getTrack,
  LONG_TRACKS,
  PERSONALITY_INFO,
  SECTOR_INFO,
  TRACKS,
  WEATHER_INFO,
} from './engine/data';
import {
  advance,
  boostCost,
  canAccelerate,
  canAdrenalineMove,
  canSalvage,
  canBoost,
  canScrap,
  canSlipstream,
  createGame,
  discardCards,
  distToCorner,
  draftTarget,
  DRAFT_PICKS,
  effectiveLimit,
  evalCorners,
  finishPos,
  humanCar,
  isClutteredForGear,
  isDiscardable,
  isPlayable,
  lapOf,
  nextCorner,
  pickDraft,
  placeOf,
  plusCount,
  previewCorners,
  raceOrder,
  randomSeed,
  react,
  sectorAt,
  sectorIndexAt,
  shiftOptions,
  slipLength,
  submitPlan,
  sumAbility,
  type ReactAction,
} from './engine/engine';
import type { BotType, Card, CarColor, GameState, Gear, RaceLength, Settings, Track } from './engine/types';
import { bigCardHtml, cardDetail, cardHtml } from './ui/cards';
import { Net } from './net/client';
import { type ClientMsg, type LobbySettings, type ServerMsg } from './net/protocol';
import { buildGeometry } from './ui/geometry';
import { icon, installIcons } from './ui/icons';
import { CAR_FILL, carSvg, TrackView } from './ui/trackView';

const SAVE_KEY = 'heat-save-v3';
const PREFS_KEY = 'heat-prefs-v2';
const CHAMP_KEY = 'heat-champ-v1';

const app = document.getElementById('app')!;
let state: GameState | null = null;
let view: TrackView | null = null;
let timer = 0;
let champ: Champ | null = load<Champ>(CHAMP_KEY);
/** Online hra (Discord / server). null = lokální hra jednoho hráče. */
let net: Net | null = null;
let lobbyMsg: Extract<ServerMsg, { t: 'lobby' }> | null = null;
let netStatus: 'connecting' | 'online' | 'offline' = 'connecting';
if (champ?.version !== 1) champ = null;

type Overlay = null | 'log' | 'menu' | 'help' | 'info';

const ui = {
  round: -1,
  gear: 1 as Gear,
  selected: [] as number[],
  discardSel: [] as number[],
  draftSel: null as number | null,
  overlay: null as Overlay,
  infoHtml: '',
  confirmQuit: false,
  pin: null as number | null,
  fxSeen: 0,
  error: '',
  speedShown: -1,
  champSel: null as number | null,
};

const LAYOUTS = ['auto', 'phone', 'compact'] as const;
const LAYOUT_NAMES: Record<(typeof LAYOUTS)[number], string> = {
  auto: 'Automaticky',
  phone: 'Telefon',
  compact: 'Razr venku',
};

interface Prefs {
  trackId: string;
  bots: number;
  botBonus: number;
  playerColor: CarColor;
  fast: boolean;
  /** Rozložení: automaticky, telefon, nebo malé široké okno (vnější displej Razr nad fotoaparáty). */
  layout: 'auto' | 'phone' | 'compact';
  garage: boolean;
  length: RaceLength;
  mode: 'race' | 'champ';
  botType: BotType;
  weather: boolean;
}

const prefs: Prefs = {
  trackId: TRACKS[0].id,
  bots: 4,
  botBonus: 0,
  playerColor: 'red',
  fast: false,
  layout: 'auto',
  garage: true,
  length: 'short',
  mode: 'race',
  botType: 'mix',
  weather: true,
  ...load<Partial<Prefs>>(PREFS_KEY),
};
if (!TRACKS.some((t) => t.id === prefs.trackId) && !LONG_TRACKS.some((t) => t.id === prefs.trackId)) prefs.trackId = TRACKS[0].id;
if (!(LAYOUTS as readonly string[]).includes(prefs.layout)) prefs.layout = 'compact';

function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function store(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* privátní režim apod. – hra jede i bez ukládání */
  }
}

/**
 * Auto, za které hraje tento klient. Online je to auto přidělené serverem; divák dostane
 * jako náhradu první lidské auto (karty stejně nevidí).
 */
function meCar(s: GameState) {
  if (!net) return humanCar(s);
  const id = net.game?.carId;
  return id !== null && id !== undefined ? s.cars[id] : s.cars.find((c) => c.isHuman) ?? s.cars[0];
}

function spectating(): boolean {
  return !!net && (net.game?.carId ?? null) === null;
}

/** Jméno auta pro tohoto hráče (vlastní auto = „Ty“). */
function carLabel(s: GameState, id: number): string {
  const c = s.cars[id];
  if (c.isHuman && (!net || net.game?.carId === id)) return 'Ty';
  return c.isHuman ? c.name : COLOR_NAMES[c.color];
}

/** Pošle akci na server, nebo ji lokálně provede v enginu. */
function act(msg: ClientMsg, local: () => string | undefined) {
  if (net) {
    // Do odpovědi serveru panel zamkneme, ať dvojí ťuknutí nepošle tah dvakrát.
    net.send(msg);
    document.getElementById('panel')?.classList.add('sending');
    return;
  }
  const err = local();
  if (err) ui.error = err;
  save();
  render();
  pump();
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function plural(n: number, one: string, few: string, many: string) {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}

// ---------- Náhled trati (miniatura) ----------

function trackThumb(t: Track, cls = 'thumb'): string {
  const g = buildGeometry(t);
  const b = g.bounds;
  const m = 2;
  const pts = g.dense.filter((_, i) => i % 2 === 0).map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  const corners = t.corners
    .map((c) => {
      const p = g.boundaries[c.space + 1] ?? g.boundaries[0];
      return `<circle cx="${p.x}" cy="${p.y}" r="1.1" fill="#fff" stroke="#e53935" stroke-width=".45"/><text x="${p.x}" y="${p.y + 0.05}" font-size="1.3" text-anchor="middle" dominant-baseline="central" fill="#111" font-weight="800">${c.limit}</text>`;
    })
    .join('');
  const s = g.boundaries[0];
  return `<svg class="${cls}" viewBox="${b.minX - m} ${b.minY - m} ${b.maxX - b.minX + 2 * m} ${b.maxY - b.minY + 2 * m}" aria-hidden="true">
    <polygon points="${pts}" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="2.2" stroke-linejoin="round"/>
    <polygon points="${pts}" fill="none" stroke="currentColor" stroke-width=".9" stroke-linejoin="round"/>
    <rect x="${s.x - 0.9}" y="${s.y - 0.9}" width="1.8" height="1.8" fill="#fff"/>${corners}</svg>`;
}

// ---------- Úvodní obrazovka ----------

function renderSetup() {
  clearTimeout(timer);
  state = null;
  view = null;
  const saved = load<GameState>(SAVE_KEY);
  const canResume = saved && saved.version === 4 && saved.phase !== 'gameover';
  const champActive = champ && champ.stage !== 'done';
  const list = prefs.length === 'long' ? LONG_TRACKS : TRACKS;
  const sel = getTrack(prefs.trackId, prefs.length);
  app.innerHTML = `
    <div class="setup">
      <header class="hero">
        <div class="logo"><span class="heat">HEAT</span><span class="sub">karetní závody pro telefon</span></div>
        <div class="hero-track">${trackThumb(sel, 'thumb hero-thumb')}</div>
      </header>
      ${champActive ? `<button class="primary big" data-action="resume">${icon('play')} Pokračovat v šampionátu (${champ!.idx + 1}/${CHAMP_RACES})</button>`
        : canResume ? `<button class="primary big" data-action="resume">${icon('play')} Pokračovat v rozehraném závodě</button>` : ''}
      <section>
        <h2>Režim</h2>
        <div class="seg two">
          <button class="${prefs.mode === 'race' ? 'on' : ''}" data-action="mode" data-v="race">Jeden závod<small>vybraná trať</small></button>
          <button class="${prefs.mode === 'champ' ? 'on' : ''}" data-action="mode" data-v="champ">Šampionát<small>${CHAMP_RACES} náhodné tratě, body</small></button>
        </div>
      </section>
      <section ${prefs.mode === 'champ' ? 'hidden' : ''}>
        <h2>Trať <small>3 kola</small></h2>
        <div class="tracks" id="tracks">
          ${list.map((t) => `<button class="trackcard ${prefs.trackId === t.id ? 'on' : ''}" data-action="track" data-v="${t.id}">
            ${trackThumb(t)}
            <b>${esc(t.name)}</b>
            <span class="blurb">${esc(t.blurb)}</span>
            <span class="meta">${t.corners.length} zatáček · ${t.length} polí · limity ${Math.min(...t.corners.map((c) => c.limit))}–${Math.max(...t.corners.map((c) => c.limit))}</span>
          </button>`).join('')}
        </div>
      </section>
      <section>
        <h2>Délka závodu</h2>
        <div class="seg two">
          <button class="${prefs.length === 'short' ? 'on' : ''}" data-action="length" data-v="short">Krátký<small>≈ 16–25 tahů</small></button>
          <button class="${prefs.length === 'long' ? 'on' : ''}" data-action="length" data-v="long">Dlouhý<small>≈ 28–36 tahů</small></button>
        </div>
      </section>
      <section>
        <h2>Soupeři</h2>
        <div class="opponents">
          <div class="stepper">
            <button data-action="bots" data-v="-1" aria-label="Méně soupeřů">−</button>
            <b>${prefs.bots}</b>
            <button data-action="bots" data-v="1" aria-label="Více soupeřů">+</button>
          </div>
          <div class="seg three">
            ${(['legends', 'pilots', 'mix'] as BotType[]).map((b) => `<button class="${prefs.botType === b ? 'on' : ''}" data-action="bottype" data-v="${b}">${{ legends: 'Legendy', pilots: 'Piloti', mix: 'Mix' }[b]}</button>`).join('')}
          </div>
        </div>
        <p class="note">${{ legends: 'Legendy jezdí podle karet Legend jako v deskovce: rychle na rovinkách, opatrně v zatáčkách.', pilots: 'Piloti hrají s kartami jako ty a mají povahu: agresivní, opatrný nebo taktik.', mix: 'Napůl piloti s kartami, napůl Legendy.' }[prefs.botType]}</p>
      </section>
      <section class="row2">
        <div ${prefs.mode === 'champ' ? 'hidden' : ''}>
          <h2>Garáž</h2>
          <button class="toggle ${prefs.garage ? 'on' : ''}" data-action="garage" aria-pressed="${prefs.garage}">
            <span class="knob"></span><span>${prefs.garage ? 'Speciální karty' : 'Základní hra'}</span>
          </button>
        </div>
        <div>
          <h2>Počasí</h2>
          <button class="toggle ${prefs.weather ? 'on' : ''}" data-action="weather" aria-pressed="${prefs.weather}">
            <span class="knob"></span><span>${prefs.weather ? 'Náhodné' : 'Vypnuto'}</span>
          </button>
        </div>
      </section>
      <section>
        <h2>Obtížnost soupeřů</h2>
        <div class="seg">
          ${DIFFICULTIES.map((d) => `<button class="${prefs.botBonus === d.bonus ? 'on' : ''}" data-action="diff" data-v="${d.bonus}">${d.label}</button>`).join('')}
        </div>
      </section>
      <section>
        <h2>Tvoje auto</h2>
        <div class="cars">
          ${COLORS.map((c) => `<button class="carpick ${prefs.playerColor === c ? 'on' : ''}" data-action="color" data-v="${c}" aria-label="${COLOR_NAMES[c]}">
            <svg viewBox="-0.55 -0.35 1.1 0.7">${carSvg(c)}</svg></button>`).join('')}
        </div>
      </section>
      <section>
        <h2>Displej</h2>
        <div class="seg three">
          ${LAYOUTS.map((l) => `<button class="${prefs.layout === l ? 'on' : ''}" data-action="layout" data-v="${l}">${LAYOUT_NAMES[l]}</button>`).join('')}
        </div>
        <p class="note">Na vnějším displeji Razru se hra přepne do malého okna sama; kdyby ne, zvol „Razr venku“.</p>
      </section>
      <div class="setup-foot">
        <button class="link" data-action="help">${icon('info')} Jak se hraje</button>
        <button class="primary big" data-action="start">${prefs.mode === 'champ' ? 'Začít šampionát' : 'Na start!'}</button>
      </div>
    </div>
    <div id="overlay"></div>`;
  renderOverlay();
  document.querySelector('.trackcard.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

// ---------- Hra ----------

function startGame() {
  const settings: Settings = {
    trackId: prefs.trackId,
    bots: prefs.bots,
    botBonus: prefs.botBonus,
    playerColor: prefs.playerColor,
    seed: randomSeed(),
    garage: prefs.garage,
    length: prefs.length,
    botType: prefs.botType,
    weather: prefs.weather,
  };
  if (prefs.mode === 'champ') {
    const { trackId: _t, seed: _s, ...base } = settings;
    champ = createChamp(base, randomSeed());
    store(CHAMP_KEY, champ);
    state = champRace(champ, randomSeed());
  } else {
    champ = null;
    store(CHAMP_KEY, null);
    state = createGame(settings);
  }
  startState();
}

function startState() {
  ui.round = -1;
  ui.pin = null;
  ui.draftSel = null;
  save();
  if (state!.phase === 'draft') renderDraft();
  else mountGame();
}

/** Karusel karet k výběru: všechno je na kartě, tlačítko dole vybere kartu uprostřed. */
function pickerHtml(offer: Card[], action: string): string {
  return `
    <p class="pick-hint">${icon('slipBoost')} Přejížděj prstem mezi ${offer.length} kartami, pak ťukni dole na <b>Vybrat</b>.</p>
    <div class="carousel" id="carousel">
      ${offer.map((c, i) => `<article class="slide" style="--i:${i}" data-slide="${i}" data-id="${c.id}">${bigCardHtml(c)}</article>`).join('')}
    </div>
    <div class="pick-foot">
      <div class="dots" id="dots">${offer.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>
      <button class="primary big pickbtn" id="pickbtn" data-action="${action}" data-v="${offer[0].id}"><span>Vybrat kartu <span id="pickno">1</span> z ${offer.length}</span></button>
    </div>`;
}

function deckStrip(cards: Card[], title: string): string {
  if (!cards.length) return '';
  return `<div class="deckstrip"><span>${title}</span><div>${cards.map((c) => cardHtml(c, 'static mini')).join('') || '<em>zatím nic</em>'}</div></div>`;
}

/** Tečky a tlačítko „Vybrat“ podle karty uprostřed karuselu; ťuknutí na kartu ji přisune doprostřed. */
function bindCarousel() {
  const car = document.getElementById('carousel');
  const dots = document.getElementById('dots');
  const btn = document.getElementById('pickbtn');
  if (!car || !dots || !btn) return;
  const slides = [...car.querySelectorAll<HTMLElement>('.slide')];
  const update = () => {
    const mid = car.scrollLeft + car.clientWidth / 2;
    const dist = (sl: HTMLElement) => Math.abs(sl.offsetLeft + sl.offsetWidth / 2 - mid);
    const best = slides.reduce((b, sl, i) => (dist(sl) < dist(slides[b]) ? i : b), 0);
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i === best));
    slides.forEach((sl, i) => sl.classList.toggle('center', i === best));
    btn.dataset.v = slides[best].dataset.id;
    document.getElementById('pickno')!.textContent = String(best + 1);
  };
  car.addEventListener('scroll', update, { passive: true });
  slides.forEach((sl) => sl.addEventListener('click', () => sl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })));
  update();
}

function renderDraft() {
  const s = state!;
  const me = meCar(s);
  const d = s.drafts[me.id];
  const p = me.player!;
  const picked = p.deck.filter((c) => c.kind === 'special');
  app.innerHTML = `
    <div class="draft picker">
      ${champ ? `<div class="champ-banner">${champBanner()}</div>` : ''}
      <header>
        <div class="steps">${Array.from({ length: DRAFT_PICKS }, (_, i) => `<i class="${i < d.pick - 1 ? 'done' : i === d.pick - 1 ? 'now' : ''}">${i + 1}</i>`).join('')}<span class="eyebrow">Garáž · karta ${d.pick} ze ${DRAFT_PICKS}</span></div>
        <h1>Vyber kartu do balíčku</h1>
      </header>
      ${deckStrip(picked, 'Tvoje vybrané karty')}
      ${pickerHtml(d.offer, 'draftpick')}
    </div>
    <div id="overlay"></div>`;
  bindCarousel();
}

function mountGame() {
  app.innerHTML = `
    <div class="game">
      <header class="topbar" id="topbar"></header>
      <div class="standings" id="standings"></div>
      <div class="trackwrap">
        <svg id="track" preserveAspectRatio="xMidYMid meet"></svg>
        <div class="hud" id="hud"></div>
        <div class="trackbtns">
          <button data-action="follow" id="followBtn" aria-label="Vycentrovat na moje auto">${icon('target')}</button>
          <button data-action="fit" aria-label="Celá trať">${icon('fit')}</button>
          <button data-action="log" aria-label="Záznam závodu">${icon('log')}</button>
        </div>
        <div class="pininfo" id="pininfo"></div>
      </div>
      <div class="dash" id="dash"></div>
      <div class="panel" id="panel"></div>
    </div>
    <div id="overlay"></div>`;
  view = new TrackView(document.getElementById('track') as unknown as SVGSVGElement, {
    onTapSpace: (space) => {
      ui.pin = ui.pin === space ? null : space;
      renderPin();
    },
    onTapSector: (i) => showSector(i),
    onTapCorner: (i) => showCorner(i),
    onCameraMode: (m) => document.getElementById('followBtn')?.classList.toggle('on', m === 'follow'),
  });
  view.animSpeed = prefs.fast ? 2.2 : 1;
  view.setTrack(state!);
  document.getElementById('followBtn')?.classList.add('on');
  ui.fxSeen = state!.fxCounter;
  render();
  pump();
}

function save() {
  // V šampionátu necháme uložený i dojetý závod, aby se po návratu daly zapsat body.
  if (state) store(SAVE_KEY, state.phase === 'gameover' && !champ ? null : state);
}

/** Posouvá vyhodnocení kola po jednom autě s pauzou na animaci. */
function pump() {
  clearTimeout(timer);
  if (net || !state || state.phase !== 'resolve' || state.pending) return;
  if (meCar(state).retired) {
    // Hráč dojel – zbytek závodu dojede bez animací.
    let guard = 0;
    while (state.phase === 'resolve' && !state.pending && guard++ < 10000) advance(state);
    save();
    render();
    return;
  }
  const before = state.cars.map((c) => c.pos + ':' + c.spot).join();
  advance(state);
  const moved = before !== state.cars.map((c) => c.pos + ':' + c.spot).join();
  save();
  render();
  timer = window.setTimeout(pump, moved ? (prefs.fast ? 380 : 820) : 60);
}

function render() {
  if (!state || !view) return;
  const s = state;
  const me = meCar(s);
  const p = me.player!;
  if (ui.round !== s.round) {
    ui.round = s.round;
    ui.gear = p.gear;
    ui.selected = [];
    ui.discardSel = [];
  }

  // Horní lišta
  const lap = lapOf(s, Math.max(0, me.pos));
  document.getElementById('topbar')!.innerHTML = `
    <button class="icon" data-action="menu" aria-label="Menu">${icon('menu')}</button>
    <div class="tb-item"><small>Tah</small><b>${s.round}</b></div>
    <div class="tb-item"><small>Kolo</small><b>${me.retired ? s.track.laps : lap}<i>/${s.track.laps}</i></b></div>
    <div class="tb-item"><small>Pořadí</small><b>${placeOf(s, me.id)}<i>/${s.cars.length}</i></b></div>
    <div class="tb-item"><small>Do cíle</small><b>${Math.max(0, finishPos(s) - me.pos)}</b></div>
    ${net ? `<div class="tb-item timer ${myTurn() ? 'mine' : ''}" id="timer"><small>${myTurn() ? 'Tvůj čas' : 'Čas'}</small><b>${timerText()}</b></div>` : ''}`;

  // Pořadí
  const order = [...s.results.map((id) => s.cars[id]), ...raceOrder(s)];
  document.getElementById('standings')!.innerHTML = order
    .map((c, i) => {
      const g = net?.game;
      const off = g && c.isHuman && g.connected[c.id] === false;
      const avatar = g?.avatars[c.id];
      return `<span class="chip ${c.id === me.id && !spectating() ? 'me' : ''} ${c.retired ? 'fin' : ''} ${off ? 'off' : ''} ${s.turn?.carId === c.id || (s.phase === 'resolve' && !s.turn && s.turnOrder[s.turnIdx] === c.id) ? 'active' : ''}">
      <b>${i + 1}</b>${avatar ? `<img src="${esc(avatar)}" alt="" style="--c:${CAR_FILL[c.color]}">` : `<i style="--c:${CAR_FILL[c.color]}"></i>`}${esc(carLabel(s, c.id))}${c.autopilot ? '<em>bot</em>' : ''}${g?.waiting.includes(c.id) ? icon('play', 'ic wait') : ''}${c.retired ? icon('flag') : ''}</span>`;
    })
    .join('');
  renderVoteBar();

  // HUD: příští zatáčka + úsek, kde stojím
  const hud = document.getElementById('hud')!;
  if (me.retired) hud.innerHTML = '';
  else {
    const nc = nextCorner(s, me.pos);
    const secI = sectorIndexAt(s, me.pos);
    const sec = SECTOR_INFO[s.sectors[secI]];
    hud.innerHTML = `
      ${nc ? `<button class="hud-chip" data-action="corner" data-v="${nc.idx}"><span class="sign">${effectiveLimit(s, nc.idx)}</span>zatáčka za ${nc.abs - me.pos + 1}</button>` : `<span class="hud-chip">${icon('flag')} cíl za ${finishPos(s) - me.pos}</span>`}
      <button class="hud-chip" data-action="sector" data-v="${secI}" style="--sc:${sec.color}">${icon(sectorIcon(s.sectors[secI]))}${sec.short}</button>
      ${s.weather ? `<button class="hud-chip" data-action="weatherinfo" style="--sc:#ce93d8">${icon(WEATHER_INFO[s.weather].icon)}${WEATHER_INFO[s.weather].name}</button>` : ''}
      ${s.event ? `<button class="hud-chip" data-action="eventinfo" style="--sc:#ffb020">${icon('flag')}${EVENT_INFO[s.event].name}</button>` : ''}`;
  }

  // Palubní deska
  const heatPips = Array.from({ length: Math.max(p.engine.length, 1) }, (_, i) => `<i class="${i < p.engine.length ? 'on' : ''}"></i>`).join('');
  document.getElementById('dash')!.innerHTML = `
    <div class="gauge engine" title="Heat v motoru"><small>Motor</small><b>${icon('heat')}${p.engine.length}</b><span class="pips">${heatPips}</span></div>
    <div class="gauge"><small>Balíček</small><b>${icon('deck')}${p.deck.length}</b></div>
    <div class="gauge"><small>Odhoz</small><b>${icon('discard')}${p.discard.length}</b></div>
    <div class="gauge gear"><small>Převod</small><b class="gearnum">${p.gear}</b></div>`;

  view.update(s);
  renderPanel();
  renderPin();
  renderOverlay();
  playFx();
}

function playFx() {
  const s = state!;
  for (const f of s.fx) {
    if (f.n <= ui.fxSeen) continue;
    view?.playFx(f.type, f.carId, f.value);
  }
  ui.fxSeen = s.fxCounter;
}

function renderPin() {
  const s = state;
  const box = document.getElementById('pininfo');
  if (!s || !view || !box) return;
  if (ui.pin === null) {
    view.setPin(null);
    box.innerHTML = '';
    return;
  }
  const me = meCar(s);
  const L = s.track.length;
  const mySpace = ((me.pos % L) + L) % L;
  const ahead = (((ui.pin - mySpace) % L) + L) % L;
  view.setPin(ui.pin, ahead ? `+${ahead}` : 'ty');
  const sec = SECTOR_INFO[sectorAt(s, ui.pin)];
  box.innerHTML = `<button class="hud-chip" data-action="unpin">
    <b>${ahead ? `${ahead} ${plural(ahead, 'pole', 'pole', 'polí')} před tebou` : 'Tady stojíš'}</b>
    · do zatáčky ${distToCorner(s, ui.pin)} · ${sec.short} ${icon('close')}</button>`;
}

function sortHand(cards: Card[]): Card[] {
  const rank = (c: Card) => ({ basic: 0, upgrade: 1, special: 2, stress: 3, heat: 4 })[c.kind];
  return [...cards].sort((a, b) => rank(a) - rank(b) || (a.value ?? 0) - (b.value ?? 0));
}

function handHtml(cards: Card[], mode: 'plan' | 'discard' | 'view') {
  return `<div class="hand">${sortHand(cards)
    .map((c) => {
      let cls = '';
      if (mode === 'plan') cls = !isPlayable(c) ? 'disabled' : ui.selected.includes(c.id) ? 'selected' : '';
      else if (mode === 'discard') cls = !isDiscardable(c) ? 'disabled' : ui.discardSel.includes(c.id) ? 'selected discard' : '';
      else cls = 'view';
      return cardHtml(c, cls);
    })
    .join('')}</div>`;
}

function cornersHtml(from: number, to: number, speed: number, heat: number, label = '', bonus = 0): string {
  const s = state!;
  const checks = previewCorners(s, from, to, speed, bonus);
  if (!checks.length) return '';
  const ev = evalCorners(checks, heat);
  const parts = checks.map((c) => `<span class="cz ${c.over ? 'over' : 'ok'}"><span class="sign">${c.limit}</span>${c.over ? `${icon('heat')}${c.over}` : 'OK'}</span>`);
  return `<div class="corners">${label}${parts.join('')}${ev.spin ? `<span class="cz spin">SMYK!</span>` : ''}</div>`;
}

function waitingNames(s: GameState): string {
  const ids = (net?.game?.waiting ?? []).filter((id) => id !== net?.game?.carId);
  return ids.map((id) => esc(carLabel(s, id))).join(', ');
}

function renderPanel() {
  const s = state!;
  const me = meCar(s);
  const p = me.player!;
  const panel = document.getElementById('panel')!;
  panel.classList.remove('sending');
  view!.setPlan(null);

  if (net && s.phase !== 'gameover') {
    // Online: divák, čekání v Garáži, nebo už odehraný plán – čekáme na ostatní.
    const waitHtml = (title: string) =>
      `<div class="sheet-title wait">${title}</div>${waitingNames(s) ? `<div class="hint">Čeká se na: ${waitingNames(s)}</div>` : ''}${spectating() ? '' : handHtml(p.hand, 'view')}`;
    if (spectating()) {
      panel.innerHTML = waitHtml(`${icon('target')} Sleduješ závod jako divák`);
      return;
    }
    if (s.phase === 'draft') {
      panel.innerHTML = waitHtml('Ostatní ještě vybírají karty v Garáži…');
      return;
    }
    if (s.phase === 'plan' && p.plan) {
      panel.innerHTML = waitHtml(`${icon('flag')} Tah naplánovaný, čeká se na ostatní…`);
      return;
    }
    if (me.autopilot) {
      panel.innerHTML = waitHtml(`${icon('info')} Tvoje auto teď řídí bot. Až budeš zpátky, převezmeš ho.`);
      return;
    }
  }

  if (s.phase === 'gameover') {
    const podium = s.results.slice(0, 3);
    panel.innerHTML = `
      <div class="results">
        <h2>${spectating() ? 'Výsledky' : placeOf(s, me.id) === 1 ? 'Vítězství!' : `Dojel jsi ${placeOf(s, me.id)}.`}</h2>
        <div class="podium">${[1, 0, 2].map((k) => {
          const id = podium[k];
          if (id === undefined) return '<div></div>';
          const c = s.cars[id];
          return `<div class="step s${k + 1} ${c.id === me.id ? 'me' : ''}"><svg viewBox="-0.55 -0.35 1.1 0.7">${carSvg(c.color, c.isHuman)}</svg><b>${k + 1}</b><span>${esc(carLabel(s, c.id))}</span></div>`;
        }).join('')}</div>
        <ol start="4">${s.results.slice(3).map((id) => {
          const c = s.cars[id];
          return `<li class="${c.id === me.id ? 'me' : ''}"><i style="--c:${CAR_FILL[c.color]}"></i>${esc(c.isHuman ? carLabel(s, c.id) : c.name)}</li>`;
        }).join('')}</ol>
        ${net
          ? net.game?.hostId === net.you
            ? `<button class="primary big" data-action="tolobby">Zpět do lobby</button>`
            : '<p class="hint">Hostitel vrátí všechny do lobby.</p>'
          : champ
            ? `<button class="primary big" data-action="champnext">Výsledky šampionátu ${icon('play')}</button>`
            : '<button class="primary big" data-action="newgame">Nový závod</button>'}
      </div>`;
    return;
  }

  if (s.phase === 'plan' && !me.retired) {
    const opts = shiftOptions(p);
    const opt = opts.find((o) => o.gear === ui.gear)!;
    const cluttered = isClutteredForGear(p, ui.gear);
    const sel = ui.selected.map((id) => p.hand.find((c) => c.id === id)!).filter(Boolean);
    const need = cluttered ? p.hand.filter(isPlayable).length : ui.gear;
    let preview = '';
    if (cluttered) {
      preview = `<div class="warn">Ucpaná ruka: málo hratelných karet pro ${ui.gear}. převod. Auto se nepohne a převod spadne na 1.</div>`;
    } else if (sel.length) {
      const fixed = sel.reduce((a, c) => a + (plusCount(c) ? 0 : c.value ?? 0), 0);
      const k = sel.reduce((a, c) => a + plusCount(c), 0);
      const min = fixed + k;
      const max = fixed + 4 * k;
      const costHeat = sel.reduce((a, c) => a + (c.cost?.heat ?? 0), 0);
      const heat = p.engine.length - opt.cost - costHeat;
      const bonus = sumAbility(sel, 'limitUp');
      const notes = [
        costHeat ? `${icon('heat')}${costHeat} cena karet${heat < 0 ? ' – <b>nemáš dost, karta se nahradí +</b>' : ''}` : '',
        bonus ? `limity zatáček +${bonus}` : '',
      ].filter(Boolean);
      preview = `<div class="speed">Rychlost <b>${min === max ? min : `${min}–${max}`}</b>${sel.length < need ? ` <small>vyber ještě ${need - sel.length}</small>` : ''}</div>
        ${notes.length ? `<div class="hint">${notes.join(' · ')}</div>` : ''}
        ${cornersHtml(me.pos, me.pos + max, max, Math.max(0, heat), '', bonus)}`;
      view!.setPlan({ from: me.pos, min, max, color: me.color });
    } else {
      preview = `<div class="hint">Zvol převod a vyber ${ui.gear} ${plural(ui.gear, 'kartu', 'karty', 'karet')}. Podrž kartu pro popis.</div>`;
    }
    const ready = cluttered || sel.length === ui.gear;
    panel.innerHTML = `
      <div class="planrow">
        <div class="shifter" role="group" aria-label="Převod">
          ${opts.map((o) => `<button class="gearbtn ${o.gear === ui.gear ? 'on' : ''} ${o.gear === p.gear ? 'cur' : ''}" data-action="gear" data-v="${o.gear}" ${o.allowed ? '' : 'disabled'}>
            ${o.gear}${o.cost ? `<i>${icon('heat')}1</i>` : ''}</button>`).join('')}
        </div>
        <div class="preview">${preview}</div>
      </div>
      ${handHtml(p.hand, 'plan')}
      ${ui.error ? `<div class="error">${esc(ui.error)}</div>` : ''}
      <button class="primary go" data-action="go" ${ready ? '' : 'disabled'}>${cluttered ? 'Pokračovat (ucpaná ruka)' : 'Odhalit a jet'}</button>`;
    return;
  }

  if (s.pending?.type === 'react' && s.turn && s.pending.carId === me.id) {
    const t = s.turn;
    const heat = p.engine.length;
    const slip = canSlipstream(s);
    const slen = slipLength(s);
    const dt = draftTarget(s);
    const pop = ui.speedShown !== t.speed ? 'pop' : '';
    ui.speedShown = t.speed;
    const actions: string[] = [];
    if (!t.slipCount) {
      actions.push(`<button class="act boost" data-action="react" data-v="boost" ${canBoost(s) ? '' : 'disabled'}>${icon('boost')}<span>Boost<small>${boostCost(s) ? `${icon('heat')}1 · ` : 'zdarma · '}+1–4</small></span></button>`);
      if (t.adrenaline) actions.push(`<button class="act adr" data-action="react" data-v="adrenaline" ${canAdrenalineMove(s) ? '' : 'disabled'}>${icon('adrenaline')}<span>Adrenalin<small>+1 pole</small></span></button>`);
      if (t.draftLeft) actions.push(`<button class="act draft" data-action="react" data-v="draft" ${dt !== undefined ? '' : 'disabled'}>${icon('draft')}<span>Dojezd<small>${dt !== undefined ? `+${dt - me.pos} za auto` : `nikdo do ${t.draftLeft}`}</small></span></button>`);
    }
    if (t.accel && !t.slipCount) actions.push(`<button class="act boost" data-action="react" data-v="accelerate" ${canAccelerate(s) ? '' : 'disabled'}>${icon('accelerate')}<span>Zrychlení<small>+${t.accel} rychlost</small></span></button>`);
    if (t.salvageLeft) actions.push(`<button class="act" data-action="react" data-v="salvage" ${canSalvage(s) ? '' : 'disabled'}>${icon('salvage')}<span>Recyklace<small>${t.salvageLeft} z odhazu</small></span></button>`);
    if (t.scrapLeft) actions.push(`<button class="act" data-action="react" data-v="scrap" ${canScrap(s) ? '' : 'disabled'}>${icon('scrap')}<span>Koš<small>${t.scrapLeft} z balíčku</small></span></button>`);
    actions.push(`<button class="act slip" data-action="react" data-v="slipstream" ${slip ? '' : 'disabled'}>${icon(t.slipCount ? 'doubleSlip' : 'slipBoost')}<span>${t.slipCount ? 'Předjet znovu' : 'Předjetí'}<small>+${slen} pole${t.slipMax > 1 ? ` · ${t.slipMax - t.slipCount}×` : ''}</small></span></button>`);
    panel.innerHTML = `
      <div class="info">
        <div class="sheet-title"><span>Rychlost</span><b class="${pop}">${t.speed}</b>${t.adrenaline ? '<span class="tag adr">Adrenalin</span>' : ''}${t.slipCount ? '<span class="tag">po předjetí</span>' : ''}</div>
        <div class="preview">
          ${cornersHtml(t.startPos, me.pos, t.speed, heat, '', t.limitBonus) || '<div class="hint">V tomhle tahu žádná zatáčka.</div>'}
          ${slip ? cornersHtml(t.startPos, me.pos + slen, t.speed, heat, '<span class="lbl">s předjetím:</span>', t.limitBonus) : ''}
        </div>
      </div>
      <div class="actions">${actions.join('')}</div>
      ${handHtml(p.hand, 'view')}
      <button class="primary go" data-action="react" data-v="continue">Pokračovat ${icon('play')}</button>`;
    if (slip) view!.setPlan({ from: me.pos, min: slen, max: slen, color: me.color });
    return;
  }
  ui.speedShown = -1;

  if (s.pending?.type === 'discard' && s.pending.carId === me.id) {
    const n = ui.discardSel.length;
    panel.innerHTML = `
      <div class="sheet-title"><span>Odhoď, co nechceš</span><small>nepovinné · Stress a Heat nejdou</small></div>
      ${handHtml(p.hand, 'discard')}
      <button class="primary go" data-action="discard">${n ? `Odhodit ${n} a dobrat` : 'Nic neodhazovat'}</button>`;
    return;
  }

  // Čekání na ostatní
  const activeId = s.turn ? s.turn.carId : s.turnOrder[s.turnIdx];
  const active = activeId !== undefined ? s.cars[activeId] : undefined;
  panel.innerHTML = `
    <div class="sheet-title wait">${active && active.id !== me.id ? `<i class="dot" style="--c:${CAR_FILL[active.color]}"></i> ${active.isHuman && net?.game?.waiting.includes(active.id) ? `Hraje ${esc(active.name)}…` : `Jede ${esc(active.isHuman ? active.name : active.name)}…`}` : 'Vyhodnocuji…'}</div>
    ${handHtml(p.hand, 'view')}
    <button class="secondary go" data-action="fast">${icon('ff')} ${prefs.fast ? 'Normální rychlost' : 'Zrychlit'}</button>`;
}

// ---------- Šampionát ----------

function champBanner(): string {
  const ch = champ!;
  // V Garáži mezi závody se už ukazuje následující závod.
  const i = ch.stage === 'garage' ? ch.idx + 1 : ch.idx;
  const t = getTrack(ch.tracks[i], ch.base.length);
  const e = EVENT_INFO[ch.events[i]];
  return `<span class="eyebrow">Šampionát · závod ${i + 1}/${CHAMP_RACES}</span><b>${esc(t.name)}</b><span>${icon('flag')} ${e.name}: ${e.desc}</span>`;
}

function standingsHtml(ch: Champ, highlightRace = true): string {
  const last = ch.history[ch.history.length - 1] ?? [];
  return `<ol class="standings-table">${champStandings(ch)
    .map(({ car, pts }) => {
      const place = last.indexOf(car.id);
      const gain = place >= 0 && highlightRace ? `<em>+${racePoints({ ...ch, idx: ch.history.length - 1 }, place)}</em>` : '';
      return `<li class="${car.isHuman ? 'me' : ''}"><i style="--c:${CAR_FILL[car.color]}"></i><span>${car.isHuman ? 'Ty' : esc(car.name)}${car.personality ? `<small>${PERSONALITY_INFO[car.personality].desc}</small>` : ''}</span>${gain}<b>${pts}</b></li>`;
    })
    .join('')}</ol>`;
}

function renderChamp() {
  clearTimeout(timer);
  view = null;
  const ch = champ!;
  if (ch.stage === 'race') {
    state = load<GameState>(SAVE_KEY) ?? champRace(ch, randomSeed());
    return startState();
  }
  const raceNo = ch.history.length;
  const lastTrack = getTrack(ch.tracks[raceNo - 1], ch.base.length);
  let body = '';
  if (ch.stage === 'standings') {
    body = `
      <header>
        <div class="eyebrow">Šampionát · po závodě ${raceNo}/${CHAMP_RACES}</div>
        <h1>${esc(lastTrack.name)}</h1>
        <p>Body ${ch.events[raceNo - 1] === 'doublePoints' ? '(dnes dvojnásobné!) ' : ''}za umístění: 9, 6, 4, 3, 2, 1.</p>
      </header>
      ${standingsHtml(ch)}
      <p class="note">Další závod: <b>${esc(getTrack(ch.tracks[raceNo], ch.base.length).name)}</b>. Startovní rošt se staví podle bodů – kdo jich má nejméně, startuje vpředu.</p>
      <button class="primary big" data-action="champgarage">Do garáže ${icon('play')}</button>`;
  } else if (ch.stage === 'garage') {
    const mine = ch.specials[0] ?? [];
    const full = mine.length >= MAX_SPECIALS;
    const grid = champGrid(ch);
    const sel = ch.offer!.find((c) => c.id === ui.champSel);
    if (!sel) {
      body = `
        <div class="champ-banner">${champBanner()}</div>
        <header>
          <div class="eyebrow">Garáž mezi závody · startuješ ${grid.indexOf(0) + 1}. z ${grid.length}</div>
          <h1>Vyber novou kartu</h1>
        </header>
        ${deckStrip(mine, `Tvoje speciální karty ${mine.length}/${MAX_SPECIALS}`)}
        <button class="link center" data-action="champskip">Nic nebrat a jet dál</button>
        ${pickerHtml(ch.offer!, 'champsel')}`;
    } else {
      body = `
        <div class="champ-banner">${champBanner()}</div>
        <header>
          <div class="eyebrow">Garáž · krok 2 ze 2</div>
          <h1>Kam s novou kartou?</h1>
        </header>
        <div class="chosen">${bigCardHtml(sel)}</div>
        <button class="primary big" data-action="champadd" ${full ? 'disabled' : ''}>${icon('deck')} ${full ? `Balíček je plný (${MAX_SPECIALS})` : 'Přidat do balíčku a na start'}</button>
        ${mine.length ? `<h4>${full ? 'Vyměň ji za jednu ze svých karet' : 'Nebo ji vyměň za svou starou kartu'}</h4>
        <div class="swaps">${mine.map((c) => `<button class="swap" data-action="champswap" data-v="${c.id}">${cardHtml(c, 'static')}<span>${icon('salvage')} Vyměnit</span></button>`).join('')}</div>` : ''}
        <button class="link center" data-action="champback">${icon('close')} Zpět na výběr karty</button>`;
    }
  } else {
    const top = champStandings(ch);
    const win = top[0].car;
    body = `
      <header class="trophy">
        <div class="cup">${icon('flag', 'ic big')}</div>
        <div class="eyebrow">Šampionát skončil</div>
        <h1>${win.isHuman ? 'Jsi mistr světa!' : `Mistr: ${esc(win.name)}`}</h1>
        <p>${win.isHuman ? 'Gratulace, vyhrál jsi celý šampionát.' : `Skončil jsi ${top.findIndex((x) => x.car.isHuman) + 1}. z ${top.length}.`}</p>
      </header>
      ${standingsHtml(ch, false)}
      <button class="primary big" data-action="newchamp">Hotovo</button>`;
  }
  app.innerHTML = `<div class="draft champ">${body}</div><div id="overlay"></div>`;
  bindCarousel();
}

// ---------- Online: lobby, odpočet, hlasování ----------

function myTurn(): boolean {
  const g = net?.game;
  return !!g && g.carId !== null && g.waiting.includes(g.carId);
}

function timerText(): string {
  const d = net?.game?.deadline;
  if (!d) return '–';
  const sec = Math.max(0, Math.ceil((d - Date.now()) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

// Odpočet se překresluje každou sekundu jen v liště, ne celá obrazovka.
setInterval(() => {
  const el = document.querySelector('#timer b');
  if (!el || !net?.game) return;
  el.textContent = timerText();
  const d = net.game.deadline;
  document.getElementById('timer')?.classList.toggle('urgent', !!d && d - Date.now() < 30_000 && myTurn());
}, 1000);

function voteMenuHtml(s: GameState): string {
  const myId = net!.game!.carId!;
  const used = s.votesUsed.includes(myId);
  const targets = s.cars.filter((c) => c.isHuman && c.id !== myId && !c.autopilot);
  if (!targets.length) return '';
  return `<h4>Nahradit hráče botem</h4>
    <p class="note">Když někomu spadl internet, můžete ho nahradit botem. Musí souhlasit všichni ostatní hráči. ${used ? '<b>Své hlasování jsi už v této hře použil.</b>' : 'Hlasování můžeš zahájit jednou za hru.'}</p>
    <div class="vote-targets">${targets
      .map((c) => {
        const off = net!.game!.connected[c.id] === false;
        return `<button class="secondary" data-action="votestart" data-v="${c.id}" ${used || s.vote ? 'disabled' : ''}><i class="dot" style="--c:${CAR_FILL[c.color]}"></i>${esc(c.name)}${off ? ' <small>(odpojený)</small>' : ''}</button>`;
      })
      .join('')}</div>`;
}

function renderVoteBar() {
  const s = state;
  let bar = document.getElementById('votebar');
  if (!s || !net?.game || !s.vote) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'votebar';
    document.querySelector('.game')?.appendChild(bar);
  }
  const v = s.vote;
  const myId = net.game.carId;
  const target = s.cars[v.target];
  const voters = s.cars.filter((c) => c.isHuman && !c.autopilot && c.id !== v.target);
  const canVote = myId !== null && voters.some((c) => c.id === myId) && !v.yes.includes(myId);
  bar.className = 'votebar';
  bar.innerHTML = `<div><b>${esc(s.cars[v.initiator].name)}</b> navrhuje nahradit hráče <b>${myId === v.target ? 'tebe' : esc(target.name)}</b> botem.
      <small>Souhlasí ${v.yes.length} z ${voters.length}</small></div>
    ${canVote ? `<div class="vote-btns"><button class="secondary" data-action="vote" data-v="no">Nesouhlasím</button><button class="primary" data-action="vote" data-v="yes">Souhlasím</button></div>` : ''}`;
}

function lobbySetting(k: string, v: string): Partial<LobbySettings> {
  const cur = lobbyMsg?.settings;
  switch (k) {
    case 'bots':
      return { bots: Math.max(0, (cur?.bots ?? 0) + Number(v)) };
    case 'botBonus':
      return { botBonus: Number(v) };
    case 'weather':
    case 'garage':
      return { [k]: !cur?.[k] };
    default:
      return { [k]: v };
  }
}

function renderLobby() {
  const m = lobbyMsg!;
  clearTimeout(timer);
  view = null;
  state = null;
  const meP = m.players.find((p) => p.id === net!.you);
  const host = !!meP?.isHost;
  const st = m.settings;
  const list = st.length === 'long' ? LONG_TRACKS : TRACKS;
  const humans = m.players.length;
  const maxBots = Math.max(0, 12 - humans);
  const taken = new Set(m.players.filter((p) => p !== meP).map((p) => p.color));
  const dis = host ? '' : 'disabled';
  const track = getTrack(st.trackId, st.length);
  app.innerHTML = `
    <div class="setup lobby">
      <header class="lobby-head">
        <div class="logo"><span class="heat">HEAT</span><span class="sub">lobby · ${humans} ${plural(humans, 'hráč', 'hráči', 'hráčů')}</span></div>
        ${netStatus !== 'online' ? `<span class="netstate">${netStatus === 'connecting' ? 'Připojuji…' : 'Spojení ztraceno, zkouším znovu…'}</span>` : ''}
      </header>
      <section>
        <h2>Hráči <small>${humans}/9 · min. ${m.minPlayers}</small></h2>
        <ul class="lobby-players">${m.players
          .map(
            (p) => `<li class="${p.connected ? '' : 'off'} ${p.id === net!.you ? 'me' : ''}">
            ${p.avatar ? `<img src="${esc(p.avatar)}" alt="">` : `<span class="avatar" style="--c:${CAR_FILL[p.color]}">${esc(p.name[0] ?? '?')}</span>`}
            <i class="dot" style="--c:${CAR_FILL[p.color]}"></i>
            <span class="pname">${esc(p.name)}${p.isHost ? ' <em>hostitel</em>' : ''}</span>
            <span class="pstate ${p.ready || p.isHost ? 'ok' : ''}">${p.isHost ? 'spouští' : p.ready ? 'připraven' : 'čeká'}</span>
          </li>`,
          )
          .join('')}</ul>
      </section>
      ${meP ? `<section>
        <h2>Tvoje auto</h2>
        <div class="cars many">${COLORS.map((c) => `<button class="carpick ${meP.color === c ? 'on' : ''}" data-action="lcolor" data-v="${c}" ${taken.has(c) ? 'disabled' : ''} aria-label="${COLOR_NAMES[c]}"><svg viewBox="-0.55 -0.35 1.1 0.7">${carSvg(c)}</svg></button>`).join('')}</div>
      </section>` : '<p class="note">Sleduješ jako divák (lobby je plné nebo už běží závod).</p>'}
      <section>
        <h2>Závod ${host ? '' : '<small>nastavuje hostitel</small>'}</h2>
        <div class="seg two">
          <button class="${st.length === 'short' ? 'on' : ''}" data-action="lset" data-k="length" data-v="short" ${dis}>Krátký<small>≈ 16–25 tahů</small></button>
          <button class="${st.length === 'long' ? 'on' : ''}" data-action="lset" data-k="length" data-v="long" ${dis}>Dlouhý<small>≈ 28–36 tahů</small></button>
        </div>
        <div class="tracks" id="tracks">
          ${list.map((t) => `<button class="trackcard ${st.trackId === t.id ? 'on' : ''}" data-action="lset" data-k="trackId" data-v="${t.id}" ${dis}>${trackThumb(t)}<b>${esc(t.name)}</b><span class="meta">${t.corners.length} zatáček · ${t.length} polí</span></button>`).join('')}
        </div>
      </section>
      <section class="row2">
        <div>
          <h2>Boti <small>max. ${maxBots}</small></h2>
          <div class="stepper">
            <button data-action="lset" data-k="bots" data-v="-1" ${dis} aria-label="Méně botů">−</button>
            <b>${Math.min(st.bots, maxBots)}</b>
            <button data-action="lset" data-k="bots" data-v="1" ${host && st.bots < maxBots ? '' : 'disabled'} aria-label="Více botů">+</button>
          </div>
        </div>
        <div>
          <h2>Druh botů</h2>
          <div class="seg three">${(['legends', 'pilots', 'mix'] as const).map((b) => `<button class="${st.botType === b ? 'on' : ''}" data-action="lset" data-k="botType" data-v="${b}" ${dis}>${{ legends: 'Legendy', pilots: 'Piloti', mix: 'Mix' }[b]}</button>`).join('')}</div>
        </div>
      </section>
      <section>
        <h2>Obtížnost botů</h2>
        <div class="seg">${DIFFICULTIES.map((d) => `<button class="${st.botBonus === d.bonus ? 'on' : ''}" data-action="lset" data-k="botBonus" data-v="${d.bonus}" ${dis}>${d.label}</button>`).join('')}</div>
      </section>
      <section class="row2">
        <div><h2>Garáž</h2><button class="toggle ${st.garage ? 'on' : ''}" data-action="lset" data-k="garage" ${dis}><span class="knob"></span><span>${st.garage ? 'Speciální karty' : 'Základní hra'}</span></button></div>
        <div><h2>Počasí</h2><button class="toggle ${st.weather ? 'on' : ''}" data-action="lset" data-k="weather" ${dis}><span class="knob"></span><span>${st.weather ? 'Náhodné' : 'Vypnuto'}</span></button></div>
      </section>
      <div class="setup-foot">
        <span class="lobby-sum">${esc(track.name)} · ${humans + Math.min(st.bots, maxBots)} aut</span>
        ${host
          ? `<button class="primary big" data-action="lstart" ${m.canStart ? '' : 'disabled'}>${m.canStart ? 'Na start!' : humans < m.minPlayers ? `Čeká se na hráče (min. ${m.minPlayers})` : 'Čeká se na připravené'}</button>`
          : meP
            ? `<button class="${meP.ready ? 'secondary' : 'primary'} big" data-action="lready" data-v="${meP.ready ? '0' : '1'}">${meP.ready ? 'Nejsem připraven' : 'Jsem připraven'}</button>`
            : ''}
      </div>
    </div>
    <div id="overlay"></div>`;
  // Vybranou trať posuň do středu pásu, ale stránku nech nahoře.
  const strip = document.getElementById('tracks');
  const on = strip?.querySelector<HTMLElement>('.trackcard.on');
  if (strip && on) strip.scrollLeft = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2;
}

/** Krátká hláška, která sama zmizí a neblokuje ovládání. */
function toast(text: string) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(Number(el.dataset.t));
  el.dataset.t = String(window.setTimeout(() => el!.classList.remove('show'), 3000));
}

let draftKey = '';
let gameKey = '';

function onServerMessage(msg: ServerMsg) {
  switch (msg.t) {
    case 'lobby':
      lobbyMsg = msg;
      gameKey = draftKey = '';
      return renderLobby();
    case 'error':
      toast(msg.message);
      return;
    case 'game': {
      const prevRound = state?.round;
      state = msg.view;
      const s = state;
      const me = msg.carId !== null ? s.cars[msg.carId] : null;
      // Výběr v Garáži (překreslí se jen při změně nabídky, ať neskáče karusel).
      const d = me ? s.drafts[me.id] : undefined;
      if (s.phase === 'draft' && d) {
        const key = `${d.pick}:${d.offer.map((c) => c.id).join()}`;
        if (key !== draftKey) {
          draftKey = key;
          gameKey = '';
          renderDraft();
        }
        return;
      }
      draftKey = '';
      const key = `${s.track.id}:${s.sectors.join()}:${s.cars.length}`;
      if (key !== gameKey || !view) {
        gameKey = key;
        mountGame();
        return;
      }
      if (prevRound !== s.round) ui.round = -1;
      render();
      return;
    }
  }
}

/** Online hra: připojení ke hře na serveru. */
function startOnline(room: string, auth: ConstructorParameters<typeof Net>[1]) {
  net = new Net(room, auth, {
    onMessage: onServerMessage,
    onStatus: (st) => {
      netStatus = st;
      if (lobbyMsg && !state) renderLobby();
    },
  });
  app.innerHTML = '<div class="setup"><p class="note">Připojuji se ke hře…</p></div><div id="overlay"></div>';
  net.connect();
}

// ---------- Overlaye ----------

function showInfo(html: string) {
  ui.overlay = 'info';
  ui.infoHtml = html;
  renderOverlay();
}

function sectorIcon(t: string): string {
  return t === 'weather' && state?.weather ? WEATHER_INFO[state.weather].icon : t;
}

function sectorDesc(t: string): string {
  return t === 'weather' && state?.weather ? `${WEATHER_INFO[state.weather].name}: ${WEATHER_INFO[state.weather].sectorDesc}` : SECTOR_INFO[t as keyof typeof SECTOR_INFO].desc;
}

function showWeather() {
  const w = WEATHER_INFO[state!.weather!];
  showInfo(`<div class="infohead" style="--sc:#ce93d8">${icon(w.icon, 'ic big')}<div><small>Počasí na celý závod</small><h3>${w.name}</h3></div></div>
    <p><b>Na startu:</b> ${w.start}.</p><p><b>V úsecích „Počasí“:</b> ${w.sectorDesc}</p>`);
}

function showEvent() {
  const e = EVENT_INFO[state!.event!];
  showInfo(`<div class="infohead" style="--sc:#ffb020">${icon('flag', 'ic big')}<div><small>Událost závodu</small><h3>${e.name}</h3></div></div><p>${e.desc}</p>`);
}

function showSector(i: number) {
  const s = state!;
  const type = s.sectors[i];
  const info = SECTOR_INFO[type];
  showInfo(`<div class="infohead" style="--sc:${info.color}">${icon(sectorIcon(type), 'ic big')}<div><small>Úsek ${i + 1} z ${s.sectors.length}</small><h3>${type === 'weather' ? `Počasí: ${WEATHER_INFO[s.weather!].name}` : info.name}</h3></div></div>
    <p>${sectorDesc(type)}</p><p class="note">Úsek končí zatáčkou s limitem ${effectiveLimit(s, i)}. Speciality úseků se losují pro každý závod znovu.</p>`);
}

function showCorner(i: number) {
  const s = state!;
  const c = s.track.corners[i];
  const lim = effectiveLimit(s, i);
  showInfo(`<div class="infohead"><span class="sign big">${lim}</span><div><small>Zatáčka ${i + 1}</small><h3>Limit ${lim}</h3></div></div>
    <p>Projedeš-li zatáčku rychlostí vyšší než ${lim}, zaplatíš rozdíl v Heat z motoru. Když nemáš dost, dostaneš smyk.</p>
    ${lim !== c.limit ? `<p class="note">Základní limit ${c.limit}, úsek „${SECTOR_INFO[s.sectors[i]].name}“ ho mění na ${lim}.</p>` : ''}`);
}

function renderOverlay() {
  const o = document.getElementById('overlay');
  if (!o) return;
  const shell = (body: string, cls = '') =>
    `<div class="overlay" data-action="close"><div class="drawer ${cls}" data-stop><div class="grab"></div>${body}</div></div>`;
  if (ui.overlay === 'log' && state) {
    const s = state;
    o.innerHTML = shell(`
      <div class="drawer-head"><b>Záznam závodu</b><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>
      <ul class="log">${[...s.log].reverse().slice(0, 150).map((e) => {
        const c = e.carId !== undefined ? s.cars[e.carId] : undefined;
        return `<li class="${e.kind ?? ''}"><span class="r">${e.round}</span>${c ? `<i class="dot" style="--c:${CAR_FILL[c.color]}"></i>` : ''}<span>${esc(e.text)}</span></li>`;
      }).join('')}</ul>`);
  } else if (ui.overlay === 'menu' && state) {
    const s = state;
    o.innerHTML = shell(`
      <div class="drawer-head"><b>${esc(s.track.name)}</b><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>
      ${champ ? `<div class="champ-banner">${champBanner()}</div>` : ''}
      ${s.weather ? `<h4>Počasí</h4><ul class="sectors"><li style="--sc:#ce93d8">${icon(WEATHER_INFO[s.weather].icon)}<div><b>${WEATHER_INFO[s.weather].name}</b><span>Start: ${WEATHER_INFO[s.weather].start}. ${WEATHER_INFO[s.weather].sectorDesc}</span></div><span></span></li></ul>` : ''}
      ${s.event ? `<h4>Událost</h4><ul class="sectors"><li style="--sc:#ffb020">${icon('flag')}<div><b>${EVENT_INFO[s.event].name}</b><span>${EVENT_INFO[s.event].desc}</span></div><span></span></li></ul>` : ''}
      ${net && !spectating() && s.phase !== 'gameover' ? voteMenuHtml(s) : ''}
      <h4>Úseky v tomto závodě</h4>
      <ul class="sectors">${s.sectors.map((t, i) => `<li style="--sc:${SECTOR_INFO[t].color}">${icon(sectorIcon(t))}<div><b>${i + 1}. ${t === 'weather' ? `Počasí (${WEATHER_INFO[s.weather!].name})` : SECTOR_INFO[t].name}</b><span>${sectorDesc(t)}</span></div><span class="sign">${effectiveLimit(s, i)}</span></li>`).join('')}</ul>
      <div class="menu-btns">
        <button class="secondary" data-action="help">${icon('info')} Jak se hraje</button>
        <button class="secondary" data-action="fast">${icon('ff')} ${prefs.fast ? 'Animace: normální' : 'Animace: rychlé'}</button>
        <button class="secondary" data-action="layoutcycle">${icon('fit')} Displej: ${LAYOUT_NAMES[prefs.layout]}</button>
        ${net ? '' : `<button class="secondary danger" data-action="quit">${ui.confirmQuit ? 'Opravdu ukončit? Ťukni znovu' : champ ? 'Ukončit šampionát' : 'Ukončit závod'}</button>`}
      </div>`, 'menu');
  } else if (ui.overlay === 'help') {
    o.innerHTML = shell(helpHtml(), 'help');
  } else if (ui.overlay === 'info') {
    o.innerHTML = shell(`<div class="drawer-head"><span></span><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>${ui.infoHtml}`, 'info');
  } else o.innerHTML = '';
}

function helpHtml() {
  return `<div class="drawer-head"><b>Jak se hraje</b><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>
    <ol>
      <li><b>Převod</b> = kolik karet zahraješ. O 1 nahoru/dolů zdarma, o 2 stojí ${icon('heat')}1.</li>
      <li><b>Karty</b>: součet = rychlost = počet polí. Heat nejde hrát. Stress a karty s <b>+</b> přidají náhodně 1–4 za každé +.</li>
      <li><b>Zatáčky</b>: jedeš-li rychleji než limit v kolečku, zaplatíš rozdíl v ${icon('heat')} z motoru. Nemáš dost → <b>smyk</b>: zpět před zatáčku, Stress do ruky, převod 1.</li>
      <li><b>Čísla u polí</b> ukazují, kolik polí zbývá do další zatáčky (0 = těsně před ní).</li>
      <li><b>Po pohybu</b>: Boost (${icon('heat')}1, +1–4, zvýší rychlost), Předjetí/slipstream (+2 pole, stojíš-li vedle auta nebo těsně za ním; rychlost nezvyšuje).</li>
      <li><b>Chlazení</b>: na 1. převodu vrátíš 3 Heat z ruky do motoru, na 2. převodu 1. Děje se samo.</li>
      <li><b>Adrenalin</b> (od 2. tahu): poslední auto (při 5+ autech dvě) má +1 pole a +1 chlazení.</li>
      <li><b>Speciální karty</b> z Garáže: ${Object.values(ABILITY_INFO).map((a) => a.name).join(', ')}. Podrž kartu pro popis.</li>
      <li><b>Sponzorské karty</b> (zlaté s hvězdou) dostaneš za průjezd zatáčkou o 2+ nad limit nebo za předjetí, které tě zatáčkou přeneslo. Jsou silné, ale po použití zmizí.</li>
      <li><b>Cena karty</b> (červený štítek): Heat se platí při odhalení – když nemáš, karta se nahradí náhodnou (+). Koš odhodí karty z balíčku.</li>
      <li><b>Počasí</b> platí na celý závod: upraví start a úseky označené počasím.</li>
      <li><b>Soupeři</b>: Legendy jezdí podle karet Legend, piloti hrají s kartami jako ty (agresivní, opatrný, taktik).</li>
      <li><b>Šampionát</b>: ${CHAMP_RACES} závody, body 9-6-4-3-2-1. Mezi závody si v Garáži přidáš kartu, každý závod má událost. Kdo má nejméně bodů, startuje vpředu.</li>
      <li><b>Úseky</b> mezi zatáčkami mají pro každý závod náhodnou specialitu (barevný pruh a ikonka; ťukni na ni).</li>
      <li><b>Mapa</b>: táhni prstem, dvěma prsty přibliž/oddal, ťukni na pole pro vzdálenost. ${icon('target')} vycentruje na tvé auto, ${icon('fit')} ukáže celou trať.</li>
      <li>Závod má <b>3 kola</b>. Vyhrává, kdo první projede cílem počtvrté (start se počítá jako první průjezd).</li>
    </ol>`;
}

// ---------- Ovládání ----------

let longPressed = false;
let pressTimer = 0;
let pressStart: { x: number; y: number } | null = null;

app.addEventListener('pointerdown', (ev) => {
  longPressed = false;
  const cardEl = (ev.target as HTMLElement).closest<HTMLElement>('[data-card]');
  if (!cardEl) return;
  pressStart = { x: ev.clientX, y: ev.clientY };
  clearTimeout(pressTimer);
  pressTimer = window.setTimeout(() => {
    const id = Number(cardEl.dataset.card);
    const card = findCard(id);
    if (!card) return;
    longPressed = true;
    navigator.vibrate?.(15);
    showInfo(cardDetail(card));
  }, 430);
});
app.addEventListener('pointermove', (ev) => {
  if (pressStart && Math.hypot(ev.clientX - pressStart.x, ev.clientY - pressStart.y) > 10) clearTimeout(pressTimer);
});
['pointerup', 'pointercancel'].forEach((t) => app.addEventListener(t, () => clearTimeout(pressTimer)));
app.addEventListener('contextmenu', (ev) => {
  if ((ev.target as HTMLElement).closest('[data-card]')) ev.preventDefault();
});

function findCard(id: number): Card | undefined {
  const s = state;
  if (!s) return undefined;
  const p = meCar(s).player!;
  return [...p.hand, ...p.deck, ...p.play, ...p.discard, ...(s.drafts[meCar(s).id]?.offer ?? [])].find((c) => c.id === id);
}

app.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement;
  const stop = target.closest('[data-stop]');
  const actEl = target.closest<HTMLElement>('[data-action],[data-card]');
  // Klik uvnitř šuplíku nesmí probublat na „zavřít“ na pozadí overlaye.
  if (!actEl || (stop && !stop.contains(actEl))) return;
  if (longPressed) {
    longPressed = false;
    return;
  }
  ui.error = '';

  if (actEl.dataset.card && !actEl.dataset.action) return onCard(Number(actEl.dataset.card));

  const v = actEl.dataset.v ?? '';
  switch (actEl.dataset.action) {
    case 'track':
      prefs.trackId = v;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'bots':
      prefs.bots = Math.min(5, Math.max(1, prefs.bots + Number(v)));
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'diff':
      prefs.botBonus = Number(v);
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'color':
      prefs.playerColor = v as CarColor;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'length':
      prefs.length = v as RaceLength;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'mode':
      prefs.mode = v as Prefs['mode'];
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'bottype':
      prefs.botType = v as BotType;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'weather':
      prefs.weather = !prefs.weather;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'weatherinfo':
      return showWeather();
    case 'eventinfo':
      return showEvent();
    case 'champnext':
      if (champ && state) {
        finishChampRace(champ, state);
        store(CHAMP_KEY, champ);
        store(SAVE_KEY, null);
      }
      return renderChamp();
    case 'champgarage':
      openGarage(champ!);
      store(CHAMP_KEY, champ);
      ui.champSel = null;
      return renderChamp();
    case 'champsel':
      ui.champSel = Number(v);
      return renderChamp();
    case 'champback':
      ui.champSel = null;
      return renderChamp();
    case 'champadd':
    case 'champswap':
    case 'champskip': {
      const ch = champ!;
      const a = actEl.dataset.action;
      champPick(ch, a === 'champskip' ? null : ui.champSel, a === 'champswap' ? Number(v) : undefined);
      ui.champSel = null;
      store(CHAMP_KEY, ch);
      state = champRace(ch, randomSeed());
      return startState();
    }
    case 'newchamp':
      champ = null;
      store(CHAMP_KEY, null);
      return renderSetup();
    case 'garage':
      prefs.garage = !prefs.garage;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'start':
      ui.overlay = null;
      return startGame();
    case 'resume': {
      if (champ && champ.stage !== 'race') return renderChamp();
      state = load<GameState>(SAVE_KEY);
      if (!state && champ) {
        state = champRace(champ, randomSeed());
        return startState();
      }
      ui.round = -1;
      if (state?.phase === 'draft') return renderDraft();
      return mountGame();
    }
    case 'draftpick': {
      if (!state) return;
      if (net) {
        (actEl as HTMLButtonElement).disabled = true;
        return net.send({ t: 'draft', cardId: Number(v) });
      }
      pickDraft(state, meCar(state).id, Number(v));
      ui.draftSel = null;
      save();
      return state.phase === 'draft' ? renderDraft() : mountGame();
    }
    case 'help':
      ui.overlay = 'help';
      return renderOverlay();
    case 'close':
      ui.overlay = null;
      ui.confirmQuit = false;
      return renderOverlay();
    case 'menu':
      ui.overlay = 'menu';
      ui.confirmQuit = false;
      return renderOverlay();
    case 'log':
      ui.overlay = 'log';
      return renderOverlay();
    case 'sector':
      return showSector(Number(v));
    case 'corner':
      return showCorner(Number(v));
    case 'unpin':
      ui.pin = null;
      return renderPin();
    case 'quit':
      // confirm() v artefaktu nefunguje – potvrzení druhým ťuknutím.
      if (!ui.confirmQuit) {
        ui.confirmQuit = true;
        return renderOverlay();
      }
      ui.confirmQuit = false;
      store(SAVE_KEY, null);
      store(CHAMP_KEY, null);
      champ = null;
      ui.overlay = null;
      return renderSetup();
    case 'newgame':
      ui.overlay = null;
      return renderSetup();
    case 'follow':
      return view?.follow();
    case 'fit':
      return view?.fit();
    case 'layout':
      prefs.layout = v as Prefs['layout'];
      store(PREFS_KEY, prefs);
      applyLayout();
      return renderSetupKeepScroll();
    case 'layoutcycle': {
      prefs.layout = LAYOUTS[(LAYOUTS.indexOf(prefs.layout) + 1) % LAYOUTS.length];
      store(PREFS_KEY, prefs);
      applyLayout();
      renderOverlay();
      return render();
    }
    case 'fast':
      prefs.fast = !prefs.fast;
      store(PREFS_KEY, prefs);
      if (view) view.animSpeed = prefs.fast ? 2.2 : 1;
      ui.overlay = null;
      return render();
    case 'gear': {
      ui.gear = Number(v) as Gear;
      while (ui.selected.length > ui.gear) ui.selected.shift();
      return render();
    }
    case 'go': {
      const s = state!;
      const p = meCar(s).player!;
      const ids = isClutteredForGear(p, ui.gear) ? p.hand.filter(isPlayable).map((c) => c.id) : ui.selected;
      const gear = ui.gear;
      ui.selected = [];
      ui.pin = null;
      view?.follow();
      return act({ t: 'plan', gear, cardIds: ids }, () => submitPlan(s, meCar(s).id, gear, ids));
    }
    case 'react':
      return act({ t: 'react', action: v as ReactAction }, () => react(state!, v as ReactAction));
    case 'discard': {
      const ids = ui.discardSel;
      ui.discardSel = [];
      return act({ t: 'discard', cardIds: ids }, () => discardCards(state!, ids));
    }
    case 'votestart':
      ui.overlay = null;
      renderOverlay();
      return net?.send({ t: 'voteStart', target: Number(v) });
    case 'vote':
      return net?.send({ t: 'vote', yes: v === 'yes' });
    case 'tolobby':
      return net?.send({ t: 'toLobby' });
    case 'lcolor':
      return net?.send({ t: 'color', color: v as CarColor });
    case 'lready':
      return net?.send({ t: 'ready', ready: v === '1' });
    case 'lset':
      return net?.send({ t: 'settings', settings: lobbySetting(actEl.dataset.k!, v) });
    case 'lstart':
      return net?.send({ t: 'start' });
  }
});

function renderSetupKeepScroll() {
  const el = document.querySelector('.setup');
  const top = el?.scrollTop ?? 0;
  const tracksLeft = document.getElementById('tracks')?.scrollLeft ?? 0;
  renderSetup();
  const el2 = document.querySelector('.setup');
  if (el2) el2.scrollTop = top;
  const t2 = document.getElementById('tracks');
  if (t2) t2.scrollLeft = tracksLeft;
}

function onCard(id: number) {
  const s = state;
  if (!s) return;
  const p = meCar(s).player!;
  const card = p.hand.find((c) => c.id === id);
  if (!card) return;
  if (s.phase === 'plan') {
    if (!isPlayable(card)) return;
    if (ui.selected.includes(id)) ui.selected = ui.selected.filter((x) => x !== id);
    else {
      ui.selected.push(id);
      while (ui.selected.length > ui.gear) ui.selected.shift();
    }
    navigator.vibrate?.(8);
    return render();
  }
  if (s.pending?.type === 'discard' && s.pending.carId === meCar(s).id) {
    if (!isDiscardable(card)) return;
    ui.discardSel = ui.discardSel.includes(id) ? ui.discardSel.filter((x) => x !== id) : [...ui.discardSel, id];
    return render();
  }
  // Mimo výběr ťuknutí na kartu ukáže její popis.
  showInfo(cardDetail(card));
}

/**
 * Malé široké okno (vnější displej Razru dává aplikaci okno nad fotoaparáty, ≈415×300 bodů)
 * → rozložení „compact“: mapa vlevo, ovládání vpravo, karty dole.
 */
function isCompact(): boolean {
  if (prefs.layout !== 'auto') return prefs.layout === 'compact';
  return window.innerHeight < 470 && window.innerWidth / window.innerHeight >= 1.1;
}

function applyLayout(): boolean {
  const root = document.documentElement;
  const compact = isCompact();
  const changed = root.classList.contains('compact') !== compact;
  root.classList.toggle('compact', compact);
  return changed;
}

window.addEventListener('resize', () => {
  if (applyLayout() && state && view) render();
});

applyLayout();
installIcons();

// Online hra se spustí s ?room=… (vývoj bez Discordu: ?room=test&name=Alice).
const params = new URLSearchParams(location.search);
const room = params.get('room');
if (room) {
  let devId = load<string>('heat-dev-id');
  if (!devId) {
    devId = Math.random().toString(36).slice(2, 10);
    store('heat-dev-id', devId);
  }
  startOnline(room, { dev: { id: `${devId}-${params.get('name') ?? ''}`, name: params.get('name') ?? 'Hráč' } });
} else renderSetup();
