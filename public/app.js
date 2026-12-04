// Tavern Odds front end. Every string that came from the network goes through the html`` tag, which escapes it.
const $ = sel => document.querySelector(sel);

const raw = text => ({ __html: text });
const piece = v => {
  if (v == null || v === false || v === true) return '';
  if (Array.isArray(v)) return v.map(piece).join('');
  if (typeof v === 'object' && '__html' in v) return v.__html;
  return String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
};
const html = (strings, ...values) => raw(strings.reduce((out, s, i) => out + s + (i < values.length ? piece(values[i]) : ''), ''));

const f2 = x => (x == null ? '–' : x.toFixed(2));
const signed = x => (x == null ? '–' : `${Math.abs(x) < 0.005 ? '' : x > 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`);
const pct = (x, digits = 0) => (x == null ? '–' : `${x.toFixed(digits)}%`);
const pct01 = x => (x == null ? '–' : `${(x * 100).toFixed(0)}%`);
const int = x => (x == null ? '–' : Math.round(x).toLocaleString('en-US'));
const signedInt = x => (x == null ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(Math.round(x)).toLocaleString('en-US')}`);
const ordinal = n => `${n}${['th', 'st', 'nd', 'rd'][n % 100 >= 11 && n % 100 <= 13 ? 0 : n % 10] ?? 'th'}`;
const monthYear = date => (date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '');
function ago(iso) {
  if (!iso) return 'never';
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 2) return 'just now';
  if (minutes < 90) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const TABS = [['live', 'Live game'], ['heroes', 'Heroes'], ['timewarped', 'Timewarp'], ['comps', 'Comps'], ['minions', 'Minions'], ['me', 'My games']];
const BRACKETS = [[100, 'Everyone'], [50, 'Top 50%'], [25, 'Top 25%'], [10, 'Top 10%'], [1, 'Top 1%']];
const bracketLabel = id => BRACKETS.find(([b]) => b === id)?.[1] ?? 'Everyone';
const PLACES = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
const TIER_ORDER = ['S', 'A', 'B', 'C', 'D', null];
const IN_GAME = ['hero-select', 'trinket-offer', 'power-offer', 'playing', 'starting'];

const isOverlay = new URLSearchParams(location.search).get('view') === 'overlay';
if (isOverlay) {
  document.documentElement.classList.add('overlay');
  document.title = 'Tavern Odds live';
}

const initialView = isOverlay ? 'live' : TABS.some(([id]) => id === location.hash.slice(1)) ? location.hash.slice(1) : 'heroes';
// Solo only: Duos stats are left off the dashboard.
const S = { view: initialView, meta: null, live: null, data: null, mode: 'solo', warp: 3, warpTribe: null, season: 'current', order: 'best', tavern: null, search: '', sort: null, lastOffer: null };

const api = async (path, options) => {
  const res = await fetch(path, options);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
};
const post = (path, body) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/* ---------- small pieces ---------- */

const art = (id, cls) => html`<img class="${cls}" src="/art/${id}.jpg" alt="" loading="lazy">`;

/* Whole cards. Any card picture opens the card full size, so its own text can be read there too. */
const cardImg = id => html`<img src="/card/${id}.png" alt="" loading="lazy" width="256" height="388">`;
const zoomable = (card, inner, cls = 'cardpic') => html`<button class="${cls}" data-act="zoom" data-value="${card.id}" data-name="${card.name}" aria-label="Show ${card.name} full size">${inner}</button>`;

/** A card big enough to recognise, with its text written out underneath at a size meant for reading. */
function cardTile(card, { stats = '', badge = '' } = {}) {
  return html`<li class="cardtile">
    ${zoomable(card, html`${cardImg(card.id)}${badge}`)}
    <div class="cardinfo">
      <h3>${card.name}</h3>
      ${card.text ? html`<p class="cardtext">${card.text}</p>` : ''}
      ${stats}
    </div>
  </li>`;
}

/** A small card with its name under it, for rows of key cards. */
const miniCard = (card, extra = '') => html`<li class="mini ${extra}">${zoomable(card, html`${cardImg(card.id)}<span>${card.name}</span>`, 'minipic')}</li>`;
const miniCards = (cards, label) => (cards?.length ? html`<ul class="minis" aria-label="${label}">${cards.map(c => miniCard(c))}</ul>` : '');

/** Numbers under a card: the first one is the one to read. */
const cardStats = items => html`<dl class="cardstats">${items.map(([label, value], i) => html`<div class="${i === 0 ? 'lead' : ''}"><dt>${label}</dt><dd>${value}</dd></div>`)}</dl>`;

/** Cards grouped under big tier letters, best group first. */
function tierGroups(rows, tile) {
  const groups = TIER_ORDER.map(tier => [tier, rows.filter(r => r.tier === tier)]).filter(([, g]) => g.length);
  return groups.map(([tier, group]) => html`<section class="cardgroup tier-${tier ?? 'none'}">
    <h2 class="grouphead"><span class="tierletter">${tier ?? 'Too few games to rank'}</span></h2>
    <ul class="cardgrid">${group.map(tile)}</ul>
  </section>`);
}

function ladder(places, max, size = '') {
  if (!places) return '';
  const summary = places.map((p, i) => `${PLACES[i]} ${p.toFixed(0)}%`).join(', ');
  return html`<span class="ladder ${size}" role="img" aria-label="Finishes: ${summary}">${places.map((p, i) =>
    raw(`<i class="${i < 4 ? 'hi' : ''}" style="height:${Math.min(100, Math.max(4, (p / max) * 100)).toFixed(1)}%" data-tip="${PLACES[i]}|${p.toFixed(1)}% of games"></i>`))}</span>`;
}

const ladderLegend = html`<span class="legend"><span><b class="hi"></b>Top 4</span><span><b></b>Bottom 4</span></span>`;

function niceTicks(lo, hi, count = 4) {
  const span = hi - lo || 1;
  const rough = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(m => m * magnitude).find(s => s >= rough);
  const ticks = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + step / 2; v += step) ticks.push(+v.toFixed(6));
  return ticks;
}

const charts = new Map();
let chartSeq = 0;

/** points: [{ x: axis label, y: value, tip: [value text, description] }] */
function lineChart({ points, title, yFormat = int, unit = '' }) {
  if (points.length < 2) return '';
  const W = 640, H = 210, L = 50, R = 58, T = 18, B = 26;
  const ticks = niceTicks(Math.min(...points.map(p => p.y)), Math.max(...points.map(p => p.y)));
  const x = i => L + (i / (points.length - 1)) * (W - L - R);
  const y = v => T + (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0])) * (H - T - B);
  const id = `chart${++chartSeq}`;
  charts.set(id, { W, L, R, points, coords: points.map((p, i) => [x(i), y(p.y)]) });
  // A point marked gap starts a new stretch of line, as at a season reset.
  const path = points.map((p, i) => `${i && !p.gap ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.y).toFixed(1)}`).join(' ');
  const every = Math.max(1, Math.ceil(points.length / 9));
  const last = points.length - 1;
  return html`<figure class="chart">
    <figcaption>${title}</figcaption>
    <svg viewBox="0 0 ${W} ${H}" data-chart="${id}" role="img" aria-label="${title}">
      ${ticks.map(t => html`<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"></line><text class="axis" x="${L - 8}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${yFormat(t)}</text>`)}
      ${points.map((p, i) => (i % every === 0 ? html`<text class="axis" x="${x(i).toFixed(1)}" y="${H - 7}" text-anchor="middle">${p.x}</text>` : ''))}
      <path class="line" d="${path}"></path>
      <line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"></line>
      <circle class="dot" cx="${x(last).toFixed(1)}" cy="${y(points[last].y).toFixed(1)}" r="5"></circle>
      <text class="endlabel" x="${(x(last) + 10).toFixed(1)}" y="${(y(points[last].y) + 5).toFixed(1)}" text-anchor="start">${yFormat(points[last].y)}${unit}</text>
    </svg>
    <details class="twin"><summary>Show as table</summary><table>${points.map(p => html`<tr><th>${p.x}</th><td>${yFormat(p.y)}${unit}</td></tr>`)}</table></details>
  </figure>`;
}

function tipBlock(tip) {
  if (!tip) return '';
  return html`<p class="pick-text">${tip.text}${tip.date ? html` <span class="when">Tip from ${monthYear(tip.date)}</span>` : ''}</p>`;
}

/* ---------- boards ---------- */

function board({ columns, rows }) {
  const sort = S.sort;
  const header = html`<thead><tr><th class="left" aria-label="Tier"></th>${columns.map(c => {
    const active = sort?.key === c.key;
    return html`<th class="${c.left ? 'left' : ''} ${c.opt ? 'opt' : ''}" ${active ? raw(`aria-sort="${sort.dir === 1 ? 'ascending' : 'descending'}"`) : ''}>${c.sort ? html`<button data-act="sort" data-value="${c.key}" title="Sort by ${c.label}">${c.head ?? c.label}</button>` : (c.head ?? c.label)}</th>`;
  })}</tr></thead>`;

  const cells = row => columns.map(c => html`<td class="${c.left ? 'left' : ''} ${c.opt ? 'opt' : ''} ${c.strong ? 'strong' : ''}">${c.cell(row)}</td>`);

  if (sort) {
    const column = columns.find(c => c.key === sort.key);
    const sorted = [...rows].sort((a, b) => (column.sort(a) - column.sort(b)) * sort.dir);
    return html`<table class="board">${header}<tbody>${sorted.map(r => html`<tr><td class="tiercell"><span class="tiermini ${r.tier ?? ''}">${r.tier ?? ''}</span></td>${cells(r)}</tr>`)}</tbody></table>`;
  }

  const groups = TIER_ORDER.map(tier => [tier, rows.filter(r => r.tier === tier)]).filter(([, g]) => g.length);
  return html`<table class="board">${header}${groups.map(([tier, group]) => html`<tbody class="tier-${tier ?? 'none'}">${group.map((r, i) => html`<tr class="${tier ? '' : 'lowsample'}">${i === 0 ? html`<td class="tiercell" rowspan="${group.length}"><span class="tierletter">${tier ?? 'Too few games to rank'}</span></td>` : ''}${cells(r)}</tr>`)}</tbody>`)}</table>`;
}

const matches = name => name.toLowerCase().includes(S.search.trim().toLowerCase());
const emptySearch = what => html`<p class="page-note">No ${what} matches “${S.search}”. Check the spelling or clear the search.</p>`;

function heroesBoard(d) {
  const rows = d.rows.filter(r => matches(r.name));
  if (!rows.length) return emptySearch('hero');
  const max = Math.max(...d.rows.filter(r => r.tier).flatMap(r => r.places), 25);
  return board({
    rows,
    columns: [
      { key: 'name', label: 'Hero', left: true, cell: r => html`<button class="rowname" data-act="hero" data-value="${r.id}">${art(r.id, 'thumb')}<span class="label">${r.name}</span></button>` },
      { key: 'places', label: 'Finishes', head: html`Finishes, 1st to 8th ${ladderLegend}`, opt: true, cell: r => ladder(r.places, max) },
      { key: 'avg', label: 'Average place', strong: true, sort: r => r.avg, cell: r => f2(r.avg) },
      { key: 'delta', label: 'Against the field', opt: true, sort: r => r.delta, cell: r => signed(r.delta) },
      { key: 'top4', label: 'Top 4', sort: r => -r.top4, cell: r => pct(r.top4) },
      { key: 'win', label: 'Wins', opt: true, sort: r => -r.win, cell: r => pct(r.win) },
      { key: 'pick', label: 'Picked', opt: true, sort: r => -(r.pick ?? 0), cell: r => pct01(r.pick) },
      { key: 'games', label: 'Games', sort: r => -r.games, cell: r => int(r.games) },
    ],
  });
}

const WARPS = [[3, 'Turn 6 · Minor'], [5, 'Turn 9 · Major']];

const WARP_TRIBES = [
  ['ABERRATION', 'Aberration'], ['BEAST', 'Beast'], ['DEMON', 'Demon'], ['DRAGON', 'Dragon'], ['ELEMENTAL', 'Elemental'], ['MECHANICAL', 'Mech'],
  ['MURLOC', 'Murloc'], ['NAGA', 'Naga'], ['PIRATE', 'Pirate'], ['QUILBOAR', 'Quilboar'], ['UNDEAD', 'Undead'],
];
// A minion of every tribe counts for each one. Spells and minions without a tribe fit any board, so they get their own button.
const ofTribe = (r, tribe) => !tribe || (tribe === 'none' ? !r.races?.length : r.races?.includes(tribe) || r.races?.includes('ALL'));
const warpVisit = () => (S.data?.rows ?? []).filter(r => r.tavernTier === S.warp);

function warpTribeSeg() {
  const visit = warpVisit();
  const present = WARP_TRIBES.filter(([id]) => S.warpTribe === id || visit.some(r => r.races?.includes(id)));
  return seg('warpTribe', [['', 'All tribes'], ...present, ['none', 'No tribe', 'Spells and minions without a tribe, which fit any board']], S.warpTribe ?? '', 'Tribe');
}

function timewarpBoard(d) {
  const visit = d.rows.filter(r => r.tavernTier === S.warp && ofTribe(r, S.warpTribe));
  const rows = visit.filter(r => matches(r.name));
  if (!visit.length) return html`<p class="page-note">This visit sells no ${WARP_TRIBES.find(([id]) => id === S.warpTribe)?.[1] ?? ''} cards. Pick another tribe or the other visit.</p>`;
  if (!rows.length) return emptySearch('Timewarped card');
  return tierGroups(rows, r => cardTile(r, {
    stats: cardStats([
      ['Average place', f2(r.est)],
      ['Against this visit’s other cards', signed(r.delta)],
      ['Times played', int(r.games)],
    ]),
  }));
}

/** The guide writers' key cards, or the minions most often on the comp's final boards when there is no guide. */
const keyCardsOf = r => (r.guideCards?.length ? r.guideCards : (r.core ?? []).slice(0, 4));

function compsBoard(d) {
  const rows = d.rows.filter(r => matches(r.name) || matches(r.tribeName));
  if (!rows.length) return emptySearch('comp');
  const max = Math.max(...d.rows.filter(r => r.tier).flatMap(r => r.places ?? [0]), 25);
  return board({
    rows,
    columns: [
      { key: 'name', label: 'Comp', left: true, cell: r => html`<button class="rowname" data-act="comp" data-value="${r.id}"><span><span class="label">${r.name}</span><span class="sub">${r.tribeName}${r.difficulty ? `, ${r.difficulty.toLowerCase()} to play` : ''}</span></span></button>${miniCards(keyCardsOf(r), `Key cards of ${r.name}`)}` },
      { key: 'places', label: 'Finishes', head: html`Finishes, 1st to 8th ${ladderLegend}`, opt: true, cell: r => ladder(r.places, max) },
      { key: 'topAvg', label: 'Place once in the top 4', strong: true, sort: r => r.topAvg ?? 9, cell: r => f2(r.topAvg) },
      { key: 'delta', label: 'Against the field', opt: true, sort: r => r.delta ?? 9, cell: r => signed(r.delta) },
      { key: 'avg', label: 'Average place', opt: true, sort: r => r.avg ?? 9, cell: r => f2(r.avg) },
      { key: 'top4', label: 'Top 4', opt: true, sort: r => -(r.top4 ?? 0), cell: r => pct(r.top4) },
      { key: 'win', label: 'Wins', sort: r => -(r.win ?? 0), cell: r => pct(r.win) },
      { key: 'games', label: 'Games', sort: r => -r.games, cell: r => int(r.games) },
    ],
  });
}

/** The server's word for how players who played a minion finished against players who played another card that turn. */
const PLAY_WORDS = { strong: 'Strong', good: 'Good', average: 'Average', below: 'Below average', weak: 'Weak', few: 'Too few games' };
const PLAY_RANK = Object.keys(PLAY_WORDS);
const playDetail = r => (r.impact == null
  ? ''
  : `Players who played it finished ${f2(Math.abs(r.impact))} places ${r.impact < 0 ? 'higher' : 'lower'} than players who played another card on the same turn, over ${int(r.played)} plays.`);
const playWord = r => html`<span class="play-${r.rating}" title="${playDetail(r)}">${PLAY_WORDS[r.rating] ?? '–'}</span>`;

const MINION_ORDERS = [
  // impact is a place difference, so lower is better within each word.
  ['best', 'Best first', r => PLAY_RANK.indexOf(r.rating) * 10 + (r.impact ?? 0)],
  ['played', 'Most played', r => -r.played],
];

function minionsBoard(d) {
  const rows = d.rows.filter(r => (S.tavern == null || r.tier === S.tavern) && matches(r.name));
  if (!rows.length) return emptySearch('minion');
  const key = (MINION_ORDERS.find(([id]) => id === S.order) ?? MINION_ORDERS[0])[2];
  return html`<ul class="cardgrid">${[...rows].sort((a, b) => key(a) - key(b)).map(r => cardTile(r, {
    stats: cardStats([
      ['When played', playWord(r)],
      ['Times played', int(r.played)],
    ]),
  }))}</ul>`;
}

/* ---------- filters ---------- */

function seg(act, options, current, label) {
  return html`<div class="seg" role="group" aria-label="${label}">${options.map(([value, text, title]) => html`<button data-act="${act}" data-value="${value}" aria-pressed="${String(String(value) === String(current))}" ${title ? raw(`title="${piece(title)}"`) : ''}>${text}</button>`)}</div>`;
}

function bracketSeg() {
  const meta = S.meta;
  const cutoff = id => meta?.cutoffs.find(c => c.percentile === id)?.mmr;
  const options = BRACKETS.map(([id, text]) => [id, text, id === 100 ? 'All players' : `${int(cutoff(id))} MMR and up`]);
  const rated = meta?.bracketRating?.lastSeason
    ? `last season's final rating of ${int(meta.bracketRating.rating)}, which counts until this season's rating passes it`
    : `your rating of ${int(meta?.rating)}`;
  // Everyone is the default; your own bracket is there to switch to, next to it.
  const yours = bracketLabel(meta?.myBracket);
  if (meta?.rating && meta.myBracket !== 100) {
    options.splice(1, 0, ['auto', `My bracket (${yours})`, `${yours}, by ${rated}. It holds far fewer games than everyone's stats, so it is off unless you pick it.`]);
  }
  return seg('mmr', options, meta?.settings.mmr ?? 100, 'MMR bracket');
}

function filtersFor(view) {
  const search = placeholder => html`<input class="search" id="search" type="search" placeholder="${placeholder}" aria-label="${placeholder}" value="${S.search}">`;
  if (view === 'heroes') return html`<div class="filters">${bracketSeg()}${search('Find a hero')}</div>`;
  if (view === 'timewarped') return html`<div class="filters">${bracketSeg()}${seg('warp', WARPS, S.warp, 'Which Timewarp visit')}${warpTribeSeg()}${search('Find a card')}</div>`;
  if (view === 'comps') return html`<div class="filters">${bracketSeg()}${search('Find a comp or tribe')}</div>`;
  if (view === 'minions') return html`<div class="filters">${bracketSeg()}${seg('tavern', [['', 'All tiers'], ...[1, 2, 3, 4, 5, 6, 7].map(n => [n, `Tier ${n}`])], S.tavern ?? '', 'Tavern tier')}${seg('order', MINION_ORDERS, S.order, 'Order')}${search('Find a minion')}</div>`;
  if (view === 'me') return html`<div class="filters">${bracketSeg()}${S.data?.seasonCount > 1 ? seg('season', [['current', 'This season'], ['all', 'All seasons']], S.season, 'Which games') : ''}</div>`;
  return '';
}

const dayMonth = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Which games every table comes from: this season's alone, or early in a season Firestone's last three days. */
// Stats are rebuilt up to a day apart, so the old season's last games drop out up to half a day after a window clears it.
const cleanBy = iso => dayMonth(new Date(Date.parse(iso) + 12 * 3_600_000).toISOString());

function seasonNote() {
  const s = S.meta?.season;
  if (!s?.seasonStart) return '';
  // Only the hero drawer's charts use board stats and combats won by turn.
  const boards = S.view === 'heroes' && s.boardsPureFrom ? ` Board stats and combats won by turn are always Firestone's last seven days, so they still hold last season's games until around ${cleanBy(s.boardsPureFrom)}.` : '';
  if (s.pure) return ` Only this season's games, from ${dayMonth(s.since)}.${boards}`;
  const clean = s.pureFrom ? cleanBy(s.pureFrom) : null;
  return ` Firestone has no stats for this season alone yet, so these are its last three days, from ${dayMonth(s.since)}: mostly this season (since ${dayMonth(s.seasonStart)}) and about a day of the last one${clean ? `, until around ${clean}` : ''}.${boards}`;
}

const NOTES = {
  heroes: d => `${int(d.games)} games. Lower is better; the field averages ${f2(d.mean)} here because players who use trackers beat their lobbies. Select a hero for its comps and tribes.`,
  timewarped: () => 'Cards the Timewarped Tavern can sell this season. Turn 6 sells tier 3 cards and turn 9 tier 5 ones, so each is graded against the other cards of its own visit. Average place is of players who played the card. Select a card to read it full size.',
  comps: d => `${int(d.games)} games. A comp is only named on final boards that hold its key cards, so comps built on tier 5 and 6 cards miss most early exits and their plain average flatters them. Tiers compare where comps finish once they reach the top 4, where the field averages ${f2(d.topMean)}.`,
  minions: () => 'Each minion is rated by where players who played it finished, compared with players who played a different card on the same turn. Strong and Good mean they finished higher, Below average and Weak lower. Under 100 plays is too few to tell. Select a card to read it full size.',
};

/* ---------- live ---------- */

function tribeChips(L) {
  const marked = new Set(L.lobby);
  const done = L.lobby.length;
  const text = done === 0 ? `Tap the ${L.lobbySize} tribes in this lobby to sharpen the estimates` : done < L.lobbySize ? `${done} of ${L.lobbySize} tribes marked` : 'Lobby marked. Estimates include which tribes are in and out';
  return html`<div class="tribes"><div class="tribes-label">${text}</div><div class="chips">${L.tribes.map(t => html`<button data-act="tribe" data-value="${t.id}" aria-pressed="${String(marked.has(t.id))}">${t.name}</button>`)}</div></div>`;
}

function verdictText(o) {
  if (o.verdict === 'best') return 'Best pick';
  if (o.verdict === 'close') return `Too close to call, ${f2(o.gap)} behind`;
  if (o.verdict === 'weaker') return `${f2(o.gap)} places worse`;
  if (o.verdict === 'locked') return 'Locked';
  return 'No stats for this one yet';
}

/** The always-on-top panel has to fit every option without scrolling, so only the top one gets its tip. */
const roomForTip = o => !isOverlay || o.verdict === 'best';

function heroPick(o, max) {
  return html`<li class="pick ${o.verdict}">
    ${art(o.id, 'portrait')}
    <h3>${o.name}</h3>
    <p class="verdict">${verdictText(o)}</p>
    <div class="figure"><b>${f2(o.est)}</b><span>expected place</span></div>
    <div class="pick-meta">
      ${ladder(o.places, max, 'mid')}
      <span>Top 4 <b>${pct(o.top4)}</b></span>
      <span>Wins <b>${pct(o.win)}</b></span>
      <span>${int(o.games)} games</span>
      ${o.mine ? html`<span>You: <b>${f2(o.mine.avg)}</b> in ${o.mine.games}</span>` : ''}
      ${Math.abs(o.tribeShift) >= 0.01 ? html`<span>Lobby <b>${signed(o.tribeShift)}</b></span>` : ''}
    </div>
    ${roomForTip(o) ? tipBlock(o.tip) : ''}
  </li>`;
}

function trinketPick(o) {
  return html`<li class="pick ${o.verdict}">
    ${art(o.id, 'portrait card')}
    <h3>${o.name}</h3>
    <p class="verdict">${verdictText(o)}</p>
    <div class="figure"><b>${f2(o.est)}</b><span>expected place</span></div>
    <div class="pick-meta">${o.tier ? html`<span>Tier <b>${o.tier}</b></span>` : ''}<span>Picked <b>${pct01(o.pick)}</b> when offered</span><span>${int(o.games)} games</span></div>
    <p class="pick-text">${o.text}</p>
    ${roomForTip(o) ? tipBlock(o.tip) : ''}
  </li>`;
}

/** A Hero Power Sir Finley can take, shown with the numbers of the hero it belongs to. */
function powerPick(o) {
  return html`<li class="pick ${o.verdict}">
    ${art(o.id, 'portrait card')}
    <h3>${o.name}</h3>
    <p class="verdict">${verdictText(o)}</p>
    <div class="figure"><b>${f2(o.est)}</b><span>${o.hero ? `expected place for ${o.hero}` : 'expected place'}</span></div>
    <div class="pick-meta">${o.tier ? html`<span>Tier <b>${o.tier}</b></span>` : ''}${o.hero ? html`<span>Top 4 <b>${pct(o.top4)}</b></span><span>${int(o.games)} games</span>` : html`<span>Not a hero's own power</span>`}</div>
    ${roomForTip(o) ? tipBlock(o.tip) : ''}
  </li>`;
}

function liveContext(L) {
  return html`Compared with ${L.bracket === 100 ? 'all players' : `${bracketLabel(L.bracket).toLowerCase()} players`}${L.rating ? `. Your MMR: ${int(L.rating)}` : ''}`;
}

const wordClass = word => (word ?? '').toLowerCase().replace(/\s+/g, '-');

function shopAlert(info) {
  if (!info.shopPicks?.length) return '';
  return html`<ul class="shop-alert" aria-label="Key cards in the shop">${info.shopPicks.map(p => html`<li>${art(p.id, 'thumb')}<div><span>${p.forCurrent ? 'In the shop now' : `In the shop, for ${p.comp}`}</span><b>${p.name}</b></div></li>`)}</ul>`;
}

function paceBlock(info) {
  if (!info.pace || !info.yourBoard || !info.yourBoardAverage) return '';
  const share = Math.min(100, (info.yourBoard / info.yourBoardAverage) * 50);
  return html`<div class="pace">
    <p class="pace-line"><b class="pace-word ${wordClass(info.pace)}">${info.pace}</b><span class="quiet">Last fight ${int(info.yourBoard)}, average ${int(info.yourBoardAverage)}</span></p>
    <div class="gauge" role="img" aria-label="Your last board against the average, which is the mark in the middle"><i class="${wordClass(info.pace)}" style="width:${share.toFixed(1)}%"></i></div>
  </div>`;
}

function yourComp(L) {
  const c = L.heroInfo.current;
  if (!c) return html`<h2 class="section-h">Your comp</h2><p class="quiet">No clear comp yet. It appears once your board holds a key card.</p>`;
  return html`<h2 class="section-h">Your comp</h2>
    <div class="yourcomp">
      <div class="top"><span class="nm">${c.name}</span><span class="rating ${wordClass(c.rating)}">${c.rating}</span></div>
      ${c.total ? html`<p class="comp-progress"><span class="pips" aria-hidden="true">${Array.from({ length: c.total }, (_, i) => raw(`<i class="${i < c.have ? 'on' : ''}"></i>`))}</span>${c.have} of ${c.total} key cards</p>` : ''}
      ${c.needCards?.length ? html`<p class="quiet small needs-label">Still missing${c.needCards.some(n => L.shopCards?.includes(n.id)) ? ', gold is in the shop now' : ''}</p><ul class="minis" aria-label="Key cards still missing">${c.needCards.map(n => miniCard(n, L.shopCards?.includes(n.id) ? 'selling' : ''))}</ul>` : ''}
    </div>`;
}

function viewPlaying(L) {
  const info = L.heroInfo;
  if (!info) return html`<h1 class="live-title">In game</h1>`;
  return html`
    <h1 class="live-title">${info.name}</h1>
    <p class="live-sub">Turn ${L.turn || 1}. ${liveContext(L)}</p>
    ${shopAlert(info)}
    ${paceBlock(info)}
    <div class="benchmarks">
      ${info.boardNow != null ? html`<div><b>${int(info.boardNow)}</b><span>average board this turn</span></div>` : ''}
      ${info.boardNext != null ? html`<div><b>${int(info.boardNext)}</b><span>next turn</span></div>` : ''}
      ${info.combatNow != null ? html`<div><b>${pct(info.combatNow)}</b><span>of combats won this turn</span></div>` : ''}
    </div>
    ${yourComp(L)}
    ${info.comps.length ? html`<h2 class="section-h">Best for your hero</h2>
      <ol class="complist">${info.comps.slice(0, 4).map(c => html`<li>
        <div class="top"><span class="nm">${c.name}</span><span class="val"><span class="rating ${wordClass(c.rating)}">${c.rating}</span> ${f2(c.est)} <small>in ${int(c.n)} games</small></span></div>
        ${c.coreCards?.length ? miniCards(c.coreCards, `Key cards of ${c.name}`) : html`<div class="cards">${c.core.join(', ')}</div>`}
        ${c.when ? html`<div class="when">Commit when you have ${c.when}</div>` : ''}
      </li>`)}</ol>` : ''}
    ${L.trinketsPicked?.length ? html`<h2 class="section-h">Trinkets taken</h2><p class="quiet">${L.trinketsPicked.map(t => t.name).join(', ')}</p>` : ''}
    ${tribeChips(L)}
    ${info.tip ? html`<h2 class="section-h">Tip for this hero</h2><p class="quiet">${info.tip.text}</p>` : ''}
  `;
}

const overlayHelp = html`<section class="howto">
  <h2>On the game</h2>
  <dl class="keys">
    <dt><kbd>F8</kbd></dt><dd>Hide everything for this game. Press again to bring it back.</dd>
    <dt>Comp tiers tab</dt><dd>Click to keep the list open, then click a comp to keep its guide open.</dd>
    <dt>Dotted grips</dt><dd>Drag the panel or the tab anywhere. The arrow folds the panel to one line.</dd>
    <dt>Gold</dt><dd>The best pick, or a card your comp needs that is in the shop right now.</dd>
  </dl>
</section>`;

function viewLive() {
  const L = S.live;
  if (!L) return html`<div class="live waiting"><p>Connecting…</p></div>`;
  const setupWarning = S.meta && !L.replay && (!S.meta.logs.found
    ? html`<p class="warn">Hearthstone's Logs folder was not found. Set HS_DIR to your Hearthstone install folder and restart this app.</p>`
    : !S.meta.logs.enabled ? html`<p class="warn">Hearthstone is not writing Power.log yet. The README shows the two lines to add to log.config.</p>` : '');
  switch (L.status) {
    case 'no-data':
      return html`<div class="live waiting"><h1 class="live-title">Downloading stats</h1><p>Odds appear here as soon as the download finishes.</p></div>`;
    case 'other-mode':
      return html`<div class="live waiting"><h1 class="live-title">Not a Battlegrounds game</h1><p>Odds appear here when you queue for Battlegrounds.</p></div>`;
    case 'starting':
      return html`<div class="live waiting"><h1 class="live-title">Game starting</h1><p>Your hero options will show up here.</p>${overlayHelp}</div>`;
    case 'hero-select': {
      const max = Math.max(20, ...L.heroes.flatMap(h => h.places ?? []));
      return html`<div class="live"><h1 class="live-title">Choose your hero</h1><p class="live-sub">${liveContext(L)}</p>${tribeChips(L)}<ol class="picks ${S.reveal ? 'reveal' : ''}">${L.heroes.map(h => heroPick(h, max))}</ol></div>`;
    }
    case 'trinket-offer':
      return html`<div class="live"><h1 class="live-title">Choose a ${L.trinket.kind} trinket</h1><p class="live-sub">${liveContext(L)}</p><ol class="picks ${S.reveal ? 'reveal' : ''}">${L.trinket.options.map(trinketPick)}</ol></div>`;
    case 'power-offer':
      return html`<div class="live"><h1 class="live-title">Choose a Hero Power for Sir Finley</h1><p class="live-sub">${liveContext(L)}. Each power shows how its own hero does.</p><ol class="picks ${S.reveal ? 'reveal' : ''}">${L.powers.map(powerPick)}</ol></div>`;
    case 'playing':
      return html`<div class="live">${viewPlaying(L)}</div>`;
    case 'finished':
      return html`<div class="live waiting"><h1 class="live-title">${L.placement ? `You finished ${ordinal(L.placement)}` : 'Game over'}</h1><p>${L.heroInfo ? `With ${L.heroInfo.name}. ` : ''}Saved to My games. Odds for your next game appear here when it starts.</p>${overlayHelp}</div>`;
    default:
      return html`<div class="live waiting"><h1 class="live-title">Waiting for your next game</h1><p>Hero and trinket odds appear on the game by themselves when you start Battlegrounds, and here too if you have a second screen.</p>${setupWarning}${overlayHelp}</div>`;
  }
}

/* ---------- my games ---------- */

function viewMe(d) {
  if (!d.games) return html`<div class="setup"><h1>No games yet</h1><p>Finish a Battlegrounds game with this app or Hearthstone Deck Tracker running and it will land here.</p></div>`;
  const maxCount = Math.max(...d.places, 1);
  const line = d.ratingLine.map((g, i) => ({ x: i + 1, y: g.rating, gap: g.newSeason, tip: [`${int(g.rating)} MMR`, `${ordinal(g.place)} with ${g.hero}${g.newSeason ? ', first game of a new season' : ''}`] }));
  const thisSeason = d.season === 'current' && d.seasonCount > 1;
  const dec = d.decisions;
  const totalDecisions = dec.followed.games + dec.ignored.games;
  return html`<div class="me">
    <div class="me-figures">
      ${d.rating ? html`<div class="hero-figure"><b>${int(d.rating)}</b><span>Your MMR</span></div>` : ''}
      <div class="tile"><b>${f2(d.avg)}</b><span>Average place</span></div>
      <div class="tile"><b>${pct01(d.top4)}</b><span>Top 4</span></div>
      <div class="tile"><b>${pct01(d.winRate)}</b><span>Wins</span></div>
      <div class="tile"><b>${signedInt(d.mmrChange)}</b><span>${thisSeason ? 'MMR this season' : d.seasonCount > 1 ? 'MMR, each season counted from its start' : 'MMR over these games'}</span></div>
      <div class="tile"><b>${int(d.games)}</b><span>${thisSeason ? 'Games this season' : 'Games recorded'}</span></div>
    </div>
    <div class="me-grid">
      <div>${line.length >= 2 ? lineChart({ points: line, title: thisSeason ? 'MMR after each game this season' : 'MMR after each game, the line breaks where a season starts' }) : ''}</div>
      <div>
        <figure class="chart"><figcaption>Where you finished</figcaption>
          <div class="columns">${d.places.map((n, i) => html`<div data-tip="${PLACES[i]}|${n} ${n === 1 ? 'game' : 'games'}"><em>${n || ''}</em><i class="${i < 4 ? 'hi' : ''}" style="height:${n ? Math.max(4, (n / maxCount) * 82).toFixed(1) : 0}%"></i></div>`)}</div>
          <div class="column-caps">${PLACES.map(p => html`<span>${p}</span>`)}</div>
        </figure>
        ${totalDecisions ? html`<h2 class="section-h">When you follow the odds</h2>
        <p class="verdict-box">In <b>${dec.followed.games}</b> of ${totalDecisions} hero picks you took the best option or one too close to call, and finished <b>${f2(dec.followed.avg)}</b> on average.${dec.ignored.games ? html` In the other ${dec.ignored.games} you finished <b>${f2(dec.ignored.avg)}</b>.` : ''} This uses today's stats, and ${totalDecisions} games is a small sample.</p>` : ''}
      </div>
    </div>
    <h2 class="section-h">By hero</h2>
    <table class="board"><thead><tr><th class="left">Hero</th><th>Games</th><th>Your average</th><th class="opt">Others in your bracket</th><th>Difference</th><th class="opt">Top 4</th><th class="opt">MMR</th></tr></thead>
      <tbody>${d.heroes.map(h => html`<tr><td class="left"><button class="rowname" data-act="hero" data-value="${h.id}">${art(h.id, 'thumb')}<span class="label">${h.name}</span></button></td><td>${h.games}</td><td class="strong">${f2(h.avg)}</td><td class="opt">${f2(h.global)}</td><td>${signed(h.diff)}</td><td class="opt">${pct01(h.top4)}</td><td class="opt">${signedInt(h.mmr)}</td></tr>`)}</tbody></table>
    <h2 class="section-h">Recent games</h2>
    <ol class="recent">${d.recent.map(g => html`<li><span class="place ${g.placement <= 4 ? 'top' : 'low'}">${g.placement}</span><div><span class="nm">${g.heroName}</span>${g.trinkets.length ? html`<div class="sub">${g.trinkets.join(', ')}</div>` : ''}</div><span class="mmr">${g.change != null ? signedInt(g.change) : ''}</span></li>`)}</ol>
  </div>`;
}

/* ---------- drawers ---------- */

const drawer = $('#drawer');
const zoom = $('#zoom');

/** One card at full size, its text readable. Any click or Escape closes it, and focus goes back to the card. */
function openZoom(id, name) {
  zoom.innerHTML = html`<figure><img src="/card-large/${id}.png" alt="${name}" width="512" height="776"><figcaption>${name}. Click anywhere or press Escape to close.</figcaption></figure>`.__html;
  zoom.showModal();
}

function openDrawer(content) {
  drawer.innerHTML = content.__html;
  if (!drawer.open) drawer.showModal();
  drawer.scrollTop = 0;
}

async function openHero(id) {
  const query = new URLSearchParams({ mode: S.mode });
  const d = await api(`/api/hero/${encodeURIComponent(id)}?${query}`).catch(() => null);
  if (!d) return;
  const maxEffect = Math.max(0.5, ...d.tribes.map(t => Math.abs(t.effect)));
  const warband = d.warband.filter(([turn]) => turn <= 16).map(([turn, value]) => ({ x: turn, y: value, tip: [int(value), `average board stats on turn ${turn}`] }));
  const combat = d.combat.filter(([turn]) => turn <= 16).map(([turn, value]) => ({ x: turn, y: value, tip: [pct(value), `of combats won on turn ${turn}`] }));
  openDrawer(html`
    <div class="drawer-head">${art(d.id, '')}<h2>${d.name}</h2><button class="drawer-close" data-act="close">Close</button></div>
    ${d.power ? html`<p class="power"><b>${d.power.name}.</b> ${d.power.text}</p>` : ''}
    ${d.bracketUsed !== S.meta?.bracket ? html`<p class="power small">Too few games in your bracket, so these numbers are from ${bracketLabel(d.bracketUsed).toLowerCase()}.</p>` : ''}
    <div class="stats-line">
      <div><b>${f2(d.avg)}</b><span>Average place</span></div>
      <div><b>${pct(d.top4)}</b><span>Top 4</span></div>
      <div><b>${pct(d.win)}</b><span>Wins</span></div>
      <div><b>${pct01(d.pick)}</b><span>Picked when offered</span></div>
      ${d.mine ? html`<div><b>${f2(d.mine.avg)}</b><span>You, in ${d.mine.games} ${d.mine.games === 1 ? 'game' : 'games'}</span></div>` : ''}
    </div>
    <h3 class="section-h">Finishes</h3>
    <div style="margin-top:10px">${ladder(d.places, Math.max(...d.places), 'big')}</div>
    <div class="ladder-caps">${d.places.map(p => html`<span>${p.toFixed(0)}%</span>`)}</div>
    ${d.comps.length ? html`<h3 class="section-h">Best comps for this hero</h3><ol class="complist">${d.comps.map(c => html`<li><div class="top"><span class="nm">${c.name}</span><span class="val">${f2(c.est)} <small>in ${int(c.n)} games</small></span></div>${c.coreCards?.length ? miniCards(c.coreCards, `Key cards of ${c.name}`) : html`<div class="cards">${c.core.join(', ')}</div>`}</li>`)}</ol>` : ''}
    <h3 class="section-h">Lobby tribes</h3>
    <p class="quiet small">Change in average place when the tribe is in the lobby compared with when it is out. <span class="legend"><span><b class="hi"></b>Finishes higher</span><span><b class="bad"></b>Finishes lower</span></span></p>
    <div class="tribe-rows">${d.tribes.map(t => html`<span>${t.name}</span><div class="tribe-track"><i class="${t.effect < 0 ? 'good' : 'bad'}" style="width:${((Math.abs(t.effect) / maxEffect) * 50).toFixed(1)}%" data-tip="${t.name}|${signed(t.effect)} (in ${int(t.n)} games, out ${int(t.nOff)})"></i></div><span class="num">${signed(t.effect)}</span>`)}</div>
    ${warband.length >= 2 ? lineChart({ points: warband, title: 'Average board stats by turn' }) : ''}
    ${combat.length >= 2 ? lineChart({ points: combat, title: 'Combats won by turn', yFormat: v => `${Math.round(v)}%` }) : ''}
    ${d.tips.length ? html`<h3 class="section-h">Tips</h3><ul class="tips">${d.tips.map(t => html`<li>${t.text}<span class="when">Tip from ${monthYear(t.date)}</span></li>`)}</ul>` : ''}
  `);
}

function openComp(id) {
  const c = S.data?.rows.find(r => r.id === id);
  if (!c) return;
  openDrawer(html`
    <div class="drawer-head"><h2>${c.name}</h2><button class="drawer-close" data-act="close">Close</button></div>
    <p class="power">${c.tribeName}${c.difficulty ? `, ${c.difficulty.toLowerCase()} to play` : ''}</p>
    <div class="stats-line">
      <div><b>${f2(c.topAvg)}</b><span>Place once in the top 4</span></div>
      <div><b>${f2(c.avg)}</b><span>Average place</span></div>
      <div><b>${pct(c.top4)}</b><span>Top 4</span></div>
      <div><b>${pct(c.win)}</b><span>Wins</span></div>
      <div><b>${int(c.games)}</b><span>Games</span></div>
    </div>
    ${c.places ? html`<h3 class="section-h">Finishes</h3><div style="margin-top:10px">${ladder(c.places, Math.max(...c.places), 'big')}</div><div class="ladder-caps">${c.places.map(p => html`<span>${p.toFixed(0)}%</span>`)}</div>` : ''}
    ${c.tips.length ? html`<h3 class="section-h">How to play it</h3><ul class="tips">${c.tips.map(t => html`<li>${t.text}${t.when ? html`<span class="when">Commit when you have ${t.when}</span>` : ''}<span class="when">Guide from ${monthYear(t.date)}</span></li>`)}</ul>` : ''}
    ${c.guideCards.length ? html`<h3 class="section-h">Key cards</h3><ul class="cardgrid in-drawer">${c.guideCards.map(k => cardTile(k))}</ul>` : ''}
    <h3 class="section-h">On the final board</h3>
    <ul class="cardgrid in-drawer">${c.core.map(m => cardTile(m, { stats: cardStats([['On the final board', pct01(m.share)]]) }))}</ul>
    ${c.bestHeroes.length ? html`<h3 class="section-h">Heroes that do best with it</h3><ol class="complist">${c.bestHeroes.map(h => html`<li><div class="top"><button class="nm" data-act="hero" data-value="${h.id}">${h.name}</button><span class="val">${f2(h.avg)} <small>in ${int(h.n)} games</small></span></div></li>`)}</ol>` : ''}
  `);
}

/* ---------- rendering ---------- */

function renderTop() {
  const m = S.meta;
  const inGame = S.live && IN_GAME.includes(S.live.status);
  const syncing = m?.sync.running;
  if (isOverlay) {
    $('#top').innerHTML = html`<div class="masthead"><span class="brand">Tavern Odds</span><span class="freshness"><a href="/" target="_blank" rel="noopener">Full stats</a></span></div>`.__html;
    return;
  }
  $('#top').innerHTML = html`<div class="masthead">
    <span class="brand">Tavern Odds</span>
    <nav class="tabs" aria-label="Sections">${TABS.map(([id, label], index) => html`<button data-act="tab" data-value="${id}" title="Press ${index + 1}" ${S.view === id ? raw('aria-current="page"') : ''}>${label}${id === 'live' && inGame ? html`<span class="now">${S.live.status === 'playing' && S.live.turn ? `Turn ${S.live.turn}` : 'Now'}</span>` : ''}</button>`)}</nav>
    <div class="freshness">${syncing ? html`<span>Downloading stats ${m.sync.done} of ${m.sync.total}</span>` : m?.statsUpdated ? html`<span>Stats updated ${ago(m.statsUpdated)}</span>` : ''}${m?.failures?.length && !syncing ? html`<span>${m.failures.length} files failed last time</span>` : ''}<button data-act="refresh" ${syncing ? raw('disabled') : ''}>Refresh stats</button></div>
  </div>`.__html;
}

function contentFor(view, d) {
  if (view === 'heroes') return heroesBoard(d);
  if (view === 'timewarped') return timewarpBoard(d);
  if (view === 'comps') return compsBoard(d);
  if (view === 'minions') return minionsBoard(d);
  return '';
}

function renderContent() {
  const target = $('#content');
  if (!target || !S.data) return;
  charts.clear();
  const body = contentFor(S.view, S.data);
  target.innerHTML = html`<div class="board-wrap">${body}</div>`.__html;
}

function setupScreen() {
  const m = S.meta;
  const share = m?.sync.total ? (100 * m.sync.done) / m.sync.total : 0;
  return html`<div class="setup"><h1>Downloading stats</h1><p>This takes about half a minute the first time, and the data then stays on this computer.</p><div class="progress"><i style="width:${share.toFixed(0)}%"></i></div></div>`;
}

function refocus(active) {
  if (!active) return;
  const again = document.querySelector(`[data-act="${CSS.escape(active.act)}"][data-value="${CSS.escape(active.value)}"]`);
  again?.focus();
}

function render() {
  renderTop();
  const main = $('#main');
  const active = document.activeElement?.dataset?.act ? { act: document.activeElement.dataset.act, value: document.activeElement.dataset.value ?? '' } : null;
  charts.clear();
  if (S.meta && !S.meta.ready && S.view !== 'live') {
    main.innerHTML = setupScreen().__html;
    return;
  }
  if (S.view === 'live') main.innerHTML = viewLive().__html;
  else if (S.view === 'me') main.innerHTML = html`${filtersFor('me')}${S.data ? viewMe(S.data) : ''}`.__html;
  else {
    const note = S.data && NOTES[S.view] ? NOTES[S.view](S.data) + seasonNote() : null;
    main.innerHTML = html`${filtersFor(S.view)}${note ? html`<p class="page-note">${note}</p>` : ''}<div id="content"></div>`.__html;
    renderContent();
  }
  refocus(active);
}

let loadSeq = 0;
async function load() {
  const view = S.view;
  if (view === 'live' || !S.meta?.ready) {
    render();
    return;
  }
  const seq = ++loadSeq;
  $('#content')?.classList.add('busy');
  const query = new URLSearchParams({ mode: S.mode, season: S.season });
  try {
    const data = await api(`/api/${view}?${query}`);
    if (seq !== loadSeq) return;
    S.data = data;
  } catch (err) {
    if (seq !== loadSeq) return;
    $('#main').innerHTML = html`<div class="setup"><h1>Could not load this page</h1><p>${err.message}</p></div>`.__html;
    return;
  }
  render();
}

async function refreshMeta() {
  S.meta = await api('/api/meta');
  renderTop();
  if (S.meta.sync.running) setTimeout(() => refreshMeta().then(() => { if (!S.meta.sync.running) load(); else if (!S.meta.ready) render(); }), 1000);
}

/* ---------- interaction ---------- */

const actions = {
  tab(value) {
    if (S.view === value) return;
    S.view = value;
    S.sort = null;
    S.search = '';
    S.data = null;
    location.hash = value;
    load();
  },
  async mmr(value) {
    S.meta = await post('/api/settings', { mmr: value === 'auto' ? 'auto' : Number(value) });
    load();
  },
  mode(value) { S.mode = value; load(); },
  warp(value) { S.warp = Number(value); render(); },
  warpTribe(value) { S.warpTribe = value || null; render(); },
  order(value) { S.order = value; render(); },
  season(value) { S.season = value; load(); },
  zoom(id, el) { openZoom(id, el?.dataset.name ?? ''); },
  tavern(value) { S.tavern = value === '' ? null : Number(value); render(); },
  sort(key) {
    if (S.sort?.key !== key) S.sort = { key, dir: 1 };
    else if (S.sort.dir === 1) S.sort = { key, dir: -1 };
    else S.sort = null;
    renderContent();
  },
  hero(id) { openHero(id); },
  comp(id) { openComp(id); },
  close() { drawer.close(); },
  async tribe(value) {
    const id = Number(value);
    const lobby = new Set(S.live?.lobby ?? []);
    if (lobby.has(id)) lobby.delete(id);
    else lobby.add(id);
    await post('/api/live/tribes', { tribes: [...lobby] });
  },
  async refresh() {
    await post('/api/sync', { force: true });
    refreshMeta();
  },
};

document.addEventListener('click', event => {
  if (zoom.open) {
    zoom.close();
    return;
  }
  if (event.target === drawer) {
    drawer.close();
    return;
  }
  const el = event.target.closest('[data-act]');
  if (el) actions[el.dataset.act]?.(el.dataset.value ?? '', el);
});

document.addEventListener('input', event => {
  if (event.target.id === 'search') {
    S.search = event.target.value;
    renderContent();
  }
});

// Card art that does not exist yet should leave a blank space, not a broken-image icon.
document.addEventListener('error', event => {
  if (event.target.tagName === 'IMG') event.target.classList.add('noart');
}, true);

window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (!isOverlay && TABS.some(([t]) => t === id) && id !== S.view) actions.tab(id);
});

// Number keys switch sections and / jumps to the search, so a quick lookup between turns needs no aiming.
document.addEventListener('keydown', event => {
  if (isOverlay || event.ctrlKey || event.metaKey || event.altKey || drawer.open || zoom.open) return;
  const typing = event.target.matches?.('input, textarea, select');
  if (event.key === '/' && !typing) {
    const search = $('#search');
    if (search) {
      event.preventDefault();
      search.focus();
    }
  } else if (!typing && /^[1-6]$/.test(event.key)) {
    actions.tab(TABS[Number(event.key) - 1][0]);
  }
});

const tipEl = $('#tip');
function showTip(event, strong, rest) {
  tipEl.replaceChildren();
  const b = document.createElement('strong');
  b.textContent = strong;
  tipEl.append(b, document.createTextNode(rest));
  tipEl.hidden = false;
  const box = tipEl.getBoundingClientRect();
  tipEl.style.left = `${Math.min(event.clientX + 14, innerWidth - box.width - 8)}px`;
  tipEl.style.top = `${Math.max(event.clientY - box.height - 10, 8)}px`;
}
function hideTip() {
  tipEl.hidden = true;
}

function chartHover(svg, event) {
  const chart = charts.get(svg.dataset.chart);
  if (!chart) return;
  const rect = svg.getBoundingClientRect();
  const px = ((event.clientX - rect.left) / rect.width) * chart.W;
  let nearest = 0;
  chart.coords.forEach(([x], i) => {
    if (Math.abs(x - px) < Math.abs(chart.coords[nearest][0] - px)) nearest = i;
  });
  const cross = svg.querySelector('.cross');
  cross.setAttribute('x1', chart.coords[nearest][0]);
  cross.setAttribute('x2', chart.coords[nearest][0]);
  cross.setAttribute('visibility', 'visible');
  const [value, label] = chart.points[nearest].tip;
  showTip(event, value, label);
}

document.addEventListener('pointermove', event => {
  const target = event.target;
  if (!(target instanceof Element)) return hideTip();
  document.querySelectorAll('svg[data-chart] .cross[visibility="visible"]').forEach(line => {
    if (line.ownerSVGElement !== target.closest('svg')) line.setAttribute('visibility', 'hidden');
  });
  const svg = target.closest('svg[data-chart]');
  if (svg) return chartHover(svg, event);
  const mark = target.closest('[data-tip]');
  if (!mark) return hideTip();
  const [strong, rest] = mark.dataset.tip.split('|');
  showTip(event, strong, rest ?? '');
});

/* ---------- live stream ---------- */

function offerKey(L) {
  if (L.status === 'hero-select') return `h:${L.heroes?.map(h => h.id).join()}`;
  if (L.status === 'trinket-offer') return `t:${L.trinket?.options.map(o => o.id).join()}`;
  if (L.status === 'power-offer') return `p:${L.powers?.map(o => o.id).join()}`;
  return null;
}

let firstLiveMessage = true;

new EventSource('/api/live/stream').onmessage = event => {
  S.live = JSON.parse(event.data);
  // Opened with no section in the address during a game: the game is what you came for.
  if (firstLiveMessage && !isOverlay && !location.hash && IN_GAME.includes(S.live.status)) actions.tab('live');
  firstLiveMessage = false;
  const key = offerKey(S.live);
  S.reveal = key != null && key !== S.lastOffer;
  S.lastOffer = key;
  if (S.view === 'live') {
    // Marking tribes re-renders this list; moving focus into the search or a button would be lost otherwise.
    render();
    S.reveal = false;
  } else {
    renderTop();
  }
};

refreshMeta().then(() => {
  if (S.meta.sync.running && !S.meta.ready) render();
  load();
}).catch(() => {
  $('#main').innerHTML = html`<div class="setup"><h1>Could not reach the app</h1><p>Start it again with start.cmd.</p></div>`.__html;
});
