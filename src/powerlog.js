// Turns Hearthstone's Power.log into Battlegrounds game state: which heroes, trinkets and Timewarped cards you were offered,
// what you picked, the turn, and where you finished. It only reads text the game itself writes to disk.
import { EventEmitter } from 'node:events';

const LINE = /^[A-Z] (\d{2}):(\d{2}):(\d{2})\.\d+ GameState\.(\w+)\(\) - (.*)$/;
const ENTITY = /^Entities\[\d+\]=\[entityName=(.*?) id=(\d+) zone=\w+ zonePos=(\d+) cardId=(\S*) player=(\d+)\]/;
const CHOICE_HEADER = /^id=(\d+) Player=(.+?) TaskList=\d* ChoiceType=(\w+) CountMin=\d+ CountMax=\d+/;
const CHOSEN_HEADER = /^id=(\d+) Player=(.+?) EntitiesCount=\d+/;
const SOURCE_ENTITY = /^Source=\[entityName=(.*?) id=\d+ .*?cardId=(\S*) player=\d+\]/;
const LEADERBOARD = /^TAG_CHANGE Entity=\[entityName=.*? id=(\d+) .*?cardId=(\S*) player=(\d+)\] tag=PLAYER_LEADERBOARD_PLACE value=(\d+)/;
const PLAYER_BLOCK = /^Player EntityID=(\d+) PlayerID=(\d+)/;
const UPDATE_ENTITY = /^(?:CHANGE_ENTITY|SHOW_ENTITY) - Updating Entity=(?:\[entityName=.*? id=(\d+) .*?\]|(\d+)) CardID=(\S+)/;
const SCREEN_TURN = /PowerTaskList\.DebugPrintPower\(\) - +TAG_CHANGE Entity=GameEntity tag=TURN value=(\d+)/;
const SEND_HEADER = /^id=(\d+) ChoiceType=/;
const TRACKED_TAG = /^TAG_CHANGE Entity=(?:\[entityName=.*? id=(\d+) zone=.*?\]|(\d+)) tag=(ZONE_POSITION|BACON_LOCKED_MULLIGAN_HERO|ZONE|CONTROLLER|CARDTYPE|ATK|HEALTH|DAMAGE|ARMOR|COST|PLAYER_ID|PLAYER_TECH_LEVEL|NEXT_OPPONENT_PLAYER_ID) value=(\S+)/;
const ANY_PLACE = /^TAG_CHANGE Entity=(?:\[entityName=.*? id=(\d+) zone=.*?\]|(\d+)) tag=PLAYER_LEADERBOARD_PLACE value=(\d+)/;
const PLAYER_GOLD = /^TAG_CHANGE Entity=(.+?) tag=(RESOURCES|RESOURCES_USED|TEMP_RESOURCES) value=(\d+)/;
/** Arena: each player's mana crystals, and whose turn it is. Players are named here, the opponent by their own name. */
const PLAYER_TURN_TAG = /^TAG_CHANGE Entity=(.+?) tag=(RESOURCES|CURRENT_PLAYER) value=(\d+)/;
const BLOCK_GOLD = /^tag=(RESOURCES|RESOURCES_USED|TEMP_RESOURCES) value=(\d+)/;
const DAMAGE_CAP = /tag=(BACON_COMBAT_DAMAGE_CAP(?:_ENABLED)?) value=(\d+)/;
const PLAYER_TIMEOUT = /^TAG_CHANGE Entity=(.+?) tag=TIMEOUT value=(\d+)/;
const ALT_TAVERN = /tag=BACON_ALT_TAVERN_IN_PROGRESS value=(\d+)/;

/**
 * The server lets the fight play out before it ends your shop, and how long it allows grows with the fight.
 * The log has no tag for it. Fitted on 47 logged fights: the shop ended before this allowance ran out in 8 of them,
 * by a second or two at most, so a clock counting down to it errs on the early side.
 */
const FIGHT_ALLOWANCE_BASE = 14;
const FIGHT_ALLOWANCE_PER_ATTACK = 1.2;
const FIRST_SHOP_ALLOWANCE = 1; // no fight comes before the first shop

/** Numbers kept for heroes and the level-up button. Minions carry some of these too, but nothing needs them. */
const PIECE_NUMBERS = { DAMAGE: 'damage', ARMOR: 'armor', COST: 'cost', PLAYER_ID: 'playerId', PLAYER_TECH_LEVEL: 'tier', NEXT_OPPONENT_PLAYER_ID: 'nextOpponent' };

export const TRINKET_SOURCES = { BG30_Trinket_1st: 'lesser', BG30_Trinket_2nd: 'greater' };
/** Sir Finley's "Adventure!": at the start of the game, Discover another hero's Hero Power. */
const isPowerSource = id => /^TB_BaconShop_HP_057/.test(id ?? '');

/**
 * The Timewarped Tavern (turns 6 and 9 from Season 15, as in Season 12) offers its stock as one choice made by the
 * "Timewarped Tavern System" (BG34_BlackMarket in Season 12). The name is checked too, in case the card is renewed.
 */
const isTimewarpSource = (cardId, name) => /BlackMarket/.test(cardId ?? '') || /^Timewarped Tavern/.test(name ?? '');
/** Its "Exit the Timewarped Tavern" card is not for sale, so it never counts as an option. */
const isTimewarpExit = id => /BlackMarket/.test(id ?? '');

const isTrinketCard = id => /MagicItem/.test(id);
const baseName = name => (name ?? '').split('#')[0];
const isRealHero = id => /HERO/.test(id) && !/_PH$/.test(id) && !/_Buddy/.test(id);

/**
 * GameState lines are written when the server's data arrives, which during a game runs 25 to 50 seconds
 * ahead of what the player is watching. This is the one PowerTaskList line needed: the phase changing on screen.
 */
export const isScreenTurn = line => line.includes('tag=TURN ') && SCREEN_TURN.test(line);

function newGame(at) {
  return {
    startedAt: at,
    endedAt: null,
    gameType: null,
    isBg: false,
    isArena: false,
    mulligan: null, // Arena: { choiceId, entityIds, done } for your starting hand
    opponentMana: null, // Arena: the opponent's mana crystals, once a turn has changed them
    opponentTurn: null, // Arena: whether it is the opponent's turn, once a player named in the log takes one
    currentPlayerId: null, // Arena: whose turn the game starts on, logged by entity before the log says which player is you
    duos: false,
    friendly: false,
    localPlayerId: null,
    localName: null,
    turn: 0,
    heroOffer: null,
    hero: null,
    heroEntity: null,
    trinkets: [],
    timewarps: [], // each Timewarped Tavern offer: { choiceId, turn, phase, options, chosen }
    altTavernOpen: false, // the game's own flag for the Timewarped Tavern being open; a new phase always closes it
    powerOffer: null,
    placement: null,
    complete: false,
    entities: new Map(),
    playerBlock: null,
    playerHeroes: new Map(),
    blockEntity: null,
    entityPlaces: new Map(),
    zonePositions: new Map(),
    lockedHeroes: new Set(),
    pieces: new Map(),
    phaseTurn: 0,
    phaseAt: null, // when the server started the current phase
    screenPhase: 0, // the phase the player can see, which trails phaseTurn; 0 until the log has shown one
    board: [],
    botPlayerId: null,
    shopSeen: new Set(),
    gold: new Map(), // player id -> the tags that add up to their gold
    damageCap: null,
    damageCapOn: true,
    inGameEntityBlock: false,
    fightOpponent: null, // the player being fought, until their board has been read
    lastMet: new Map(), // player id -> the board they had the last time you fought them
    playerEntities: new Map(), // a player's own entity id -> their player id
    timeouts: new Map(), // player id -> seconds the server gives that player's next shop
    combatAttacks: 0, // swings in the fight the server is running now
    shopEndsAt: null, // when the server will end the shop it has open, as best the log can tell
    lastAt: at, // the newest line's time, which in a replay stands in for "now"
  };
}

export class PowerLogParser extends EventEmitter {
  /** @param {{ sessionDate?: Date }} options the date of the log's session, from its folder name */
  constructor({ sessionDate = new Date() } = {}) {
    super();
    this.day = new Date(sessionDate.getFullYear(), sessionDate.getMonth(), sessionDate.getDate());
    this.lastSeconds = null;
    this.game = null;
    this.previous = null; // an unfinished game, kept in case the next CREATE_GAME is a reconnect
    this.block = null;
    this.sendingChoice = null;
    this.version = 0;
  }

  _stamp(h, m, s) {
    const seconds = h * 3600 + m * 60 + s;
    if (this.lastSeconds != null && seconds < this.lastSeconds - 43_200) this.day = new Date(this.day.getTime() + 86_400_000);
    this.lastSeconds = seconds;
    return new Date(this.day.getFullYear(), this.day.getMonth(), this.day.getDate(), h, m, s).toISOString();
  }

  feed(line) {
    if (isScreenTurn(line)) {
      this._screenTurn(line);
      return;
    }
    if (!line.includes('GameState.')) return;
    const match = LINE.exec(line);
    if (!match) return;
    const fn = match[4];
    const body = match[5].trimStart();
    const at = this._stamp(+match[1], +match[2], +match[3]);
    if (this.game) this.game.lastAt = at;

    // Choice blocks span several consecutive lines, so any other line closes the one in progress.
    if (fn === 'DebugPrintEntityChoices' || fn === 'DebugPrintEntitiesChosen') {
      this._choiceLine(fn, body);
      return;
    }
    this.flush();
    if (fn === 'DebugPrintPower') this._power(body, at);
    else if (fn === 'DebugPrintGame') this._gameInfo(body);
    else if (fn === 'SendChoices') this._sendChoices(body);
  }

  _screenTurn(line) {
    const game = this.game;
    const phase = +SCREEN_TURN.exec(line)[1];
    if (!game || phase === game.screenPhase) return;
    game.screenPhase = phase;
    this.version++;
  }

  /** Written the moment you click. The server's confirmation comes later and, if you get disconnected, never. */
  _sendChoices(body) {
    const header = SEND_HEADER.exec(body);
    if (header) {
      this.sendingChoice = +header[1];
      const mulligan = this.game?.mulligan;
      if (mulligan?.choiceId === +header[1] && !mulligan.done) {
        // Confirming the mulligan. Keeping every card writes nothing after this line, so this line is the signal.
        mulligan.done = true;
        this.version++;
      }
      return;
    }
    const id = this.sendingChoice;
    this.sendingChoice = null;
    const game = this.game;
    if (id == null || !game?.isBg || !body.startsWith('m_chosenEntities')) return;
    const offer = game.heroOffer?.choiceId === id ? game.heroOffer
      : game.powerOffer?.choiceId === id ? game.powerOffer
        : game.trinkets.findLast(t => t.choiceId === id) ?? game.timewarps.findLast(t => t.choiceId === id);
    if (offer && !offer.picked) {
      offer.picked = true;
      this.version++;
    }
  }

  flush() {
    const block = this.block;
    if (!block) return;
    this.block = null;
    const game = this.game;
    if (game?.isArena) {
      this._arenaChoice(block);
      return;
    }
    if (!game?.isBg) return;
    // In Duos the log can also show your partner's choices.
    if (game.localName && baseName(block.player) !== baseName(game.localName)) return;
    if (block.kind === 'choices') this._offered(block);
    else this._chosen(block);
  }

  _choiceLine(fn, body) {
    if (fn === 'DebugPrintEntityChoices') {
      const header = CHOICE_HEADER.exec(body);
      if (header) {
        this.flush();
        this.block = { kind: 'choices', id: +header[1], player: header[2], type: header[3], source: null, sourceName: null, sourceIsGame: false, entities: [] };
        return;
      }
      if (this.block?.kind === 'choices' && body.startsWith('Source=')) {
        if (body.startsWith('Source=GameEntity')) this.block.sourceIsGame = true;
        else {
          const source = SOURCE_ENTITY.exec(body);
          if (source) {
            this.block.sourceName = source[1];
            this.block.source = source[2];
          }
        }
        return;
      }
    } else {
      const header = CHOSEN_HEADER.exec(body);
      if (header) {
        this.flush();
        this.block = { kind: 'chosen', id: +header[1], player: header[2], entities: [] };
        return;
      }
    }
    const entity = ENTITY.exec(body);
    if (entity && this.block) {
      this.block.entities.push({ name: entity[1], entityId: +entity[2], zonePos: +entity[3], cardId: entity[4], player: +entity[5] });
    }
  }

  /**
   * Your starting hand. The choice is printed before the cards are turned over in it, so it is kept as entity ids
   * and looked up when shown. Hearthstone prints the opponent's mulligan too, under their name, with no cards.
   */
  _arenaChoice(block) {
    const game = this.game;
    if (!game.localName || baseName(block.player) !== baseName(game.localName)) return;
    if (block.kind === 'choices' && block.type === 'MULLIGAN' && !game.mulligan) {
      game.mulligan = { choiceId: block.id, entityIds: block.entities.map(e => e.entityId), done: false };
      this.version++;
    } else if (block.kind === 'chosen' && game.mulligan?.choiceId === block.id && !game.mulligan.done) {
      game.mulligan.done = true;
      this.version++;
    }
  }

  _offered(block) {
    const game = this.game;
    const options = block.entities.map(({ name, entityId, cardId, zonePos }) => ({ name, entityId, cardId, zonePos }));
    if (!options.length) return;
    if (block.type === 'MULLIGAN' && block.sourceIsGame && options.every(o => isRealHero(o.cardId))) {
      game.localPlayerId ??= block.entities[0].player;
      game.localName ??= block.player;
      game.heroOffer = { choiceId: block.id, options, chosen: null };
      this.version++;
      return;
    }
    if (isPowerSource(block.source)) {
      // A reconnect offers it again under the same id, which simply replaces the first.
      game.powerOffer = { choiceId: block.id, phase: game.phaseTurn, options, chosen: null };
      this.version++;
      return;
    }
    if (isTimewarpSource(block.source, block.sourceName)) {
      // A reconnect asks again under the same id, which replaces the first. Whatever else the game asks later is a new offer.
      const forSale = options.filter(o => !isTimewarpExit(o.cardId));
      if (!forSale.length) return;
      const repeat = game.timewarps.findIndex(t => t.choiceId === block.id && !t.chosen);
      // After a purchase the game asks again with only the cards you can still afford, yet every unsold card stays in
      // Bob's row, closed up around the gap. So where each card sits comes from the visit's stock, less what you bought.
      const previous = repeat >= 0 ? game.timewarps[repeat] : game.timewarps.at(-1);
      const sameVisit = previous && previous.phase === game.phaseTurn && (repeat >= 0 || previous.chosenEntity != null);
      const left = sameVisit ? previous.stock.filter(id => repeat >= 0 || id !== previous.chosenEntity) : [];
      const stock = forSale.every(o => left.includes(o.entityId)) ? left : forSale.map(o => o.entityId);
      const offer = { choiceId: block.id, turn: repeat >= 0 ? game.timewarps[repeat].turn : game.turn, phase: game.phaseTurn, options: forSale, stock, chosen: null };
      if (repeat >= 0) game.timewarps[repeat] = offer;
      else game.timewarps.push(offer);
      this.version++;
      return;
    }
    const kind = TRINKET_SOURCES[block.source];
    if (kind || options.every(o => isTrinketCard(o.cardId))) {
      // After a reconnect the game offers the same choice again, under the same id. It replaces the first one.
      const repeat = game.trinkets.findIndex(t => t.choiceId === block.id && !t.chosen);
      const offer = { choiceId: block.id, kind: kind ?? 'other', turn: repeat >= 0 ? game.trinkets[repeat].turn : game.turn, phase: game.phaseTurn, options, chosen: null };
      if (repeat >= 0) game.trinkets[repeat] = offer;
      else game.trinkets.push(offer);
      this.version++;
    }
  }

  _chosen(block) {
    const game = this.game;
    const picked = block.entities[0];
    if (!picked) return;
    if (game.heroOffer && game.heroOffer.choiceId === block.id && !game.heroOffer.chosen) {
      game.heroOffer.chosen = picked.cardId;
      game.hero = picked.cardId;
      game.heroEntity = picked.entityId;
      this.version++;
      this._maybeResumeReconnect();
      return;
    }
    if (game.powerOffer?.choiceId === block.id && !game.powerOffer.chosen) {
      game.powerOffer.chosen = picked.cardId;
      this.version++;
      return;
    }
    for (let i = game.trinkets.length - 1; i >= 0; i--) {
      const trinket = game.trinkets[i];
      if (trinket.choiceId === block.id && !trinket.chosen) {
        trinket.chosen = picked.cardId;
        this.version++;
        return;
      }
    }
    const timewarp = game.timewarps.findLast(t => t.choiceId === block.id && !t.chosen);
    if (timewarp) {
      timewarp.chosen = picked.cardId;
      timewarp.chosenEntity = picked.entityId;
      this.version++;
    }
  }

  _gameInfo(body) {
    const game = this.game;
    if (!game) return;
    const type = body.match(/^GameType=(\w+)/);
    if (type) {
      game.gameType = type[1];
      game.isBg = type[1].startsWith('GT_BATTLEGROUNDS');
      game.isArena = type[1] === 'GT_ARENA' || type[1] === 'GT_UNDERGROUND_ARENA';
      game.duos = /DUO/.test(type[1]);
      game.friendly = /FRIENDLY|AI_VS_AI|VS_AI/.test(type[1]);
      this.version++;
      return;
    }
    const player = body.match(/^PlayerID=(\d+), PlayerName=(.*)$/);
    if (player && player[2].includes('#') && game.localPlayerId == null) {
      game.localPlayerId = +player[1];
      game.localName = player[2];
      this._adoptLocalHeroEntity();
    } else if (player && !player[2].includes('#')) {
      game.botPlayerId ??= +player[1]; // the tavern's side of the board
    }
  }

  /** The start of a game lists every player's hero before saying which player is you, so this runs once both are known. */
  _adoptLocalHeroEntity() {
    const game = this.game;
    const entity = game.playerHeroes.get(game.localPlayerId);
    if (entity == null) return;
    game.heroEntity ??= entity;
    this._resolveHeroFromEntity();
  }

  _power(body, at) {
    if (body.startsWith('CREATE_GAME')) {
      if (this.game?.isBg && !this.game.complete && this.game.hero) this.previous = this.game;
      this.game = newGame(at);
      this.version++;
      return;
    }
    const game = this.game;
    if (!game) return;

    if (!body.startsWith('tag=')) {
      game.blockEntity = null;
      game.inGameEntityBlock = body.startsWith('GameEntity EntityID=');
    } else if (game.blockEntity != null) {
      const tag = /^tag=(\w+) value=(\S+)/.exec(body);
      // After a reconnect these blocks are the only place your current rank appears, and they
      // go past before the log says which player you are, so every hero's rank is kept for now.
      if (tag?.[1] === 'PLAYER_LEADERBOARD_PLACE') game.entityPlaces.set(game.blockEntity, +tag[2]);
      else if (tag) this._pieceTag(game.blockEntity, tag[1], tag[2]);
    } else if (game.inGameEntityBlock) {
      const cap = DAMAGE_CAP.exec(body);
      if (cap) this._damageCap(cap[1], cap[2]);
      this._altTavern(body);
      // A reconnect, which F9 causes, states the turn here once instead of changing it, so without this it reads as turn 1.
      const turn = /^tag=TURN value=(\d+)/.exec(body);
      if (turn) {
        game.phaseTurn = +turn[1];
        game.phaseAt = at;
        game.turn = Math.ceil(+turn[1] / 2);
        game.shopEndsAt = null; // the fight that set it is gone; the first connection's deadline is carried over instead
        this.version++;
      }
    } else if (game.playerBlock != null) {
      const gold = BLOCK_GOLD.exec(body);
      if (gold) this._playerGold(game.playerBlock, gold[1], gold[2]);
      const timeout = /^tag=TIMEOUT value=(\d+)/.exec(body);
      if (timeout) game.timeouts.set(game.playerBlock, +timeout[1]);
    }

    if (body.startsWith('Player EntityID=')) {
      const player = PLAYER_BLOCK.exec(body);
      game.playerBlock = +(player?.[2] ?? 0) || null;
      if (game.playerBlock) game.playerEntities.set(+player[1], game.playerBlock);
      return;
    }
    if (body.startsWith('FULL_ENTITY - Creating ID=')) {
      game.playerBlock = null;
      const created = body.match(/^FULL_ENTITY - Creating ID=(\d+) CardID=(\S*)/);
      if (created?.[2]) game.entities.set(+created[1], created[2]);
      if (created) game.pieces.set(+created[1], { id: +created[1], cardId: created[2], controller: null, zone: null, type: null, atk: 0, health: 0 });
      game.blockEntity = created ? +created[1] : null;
      this._resolveHeroFromEntity();
      return;
    }
    if (body.startsWith('CHANGE_ENTITY') || body.startsWith('SHOW_ENTITY')) {
      const updated = UPDATE_ENTITY.exec(body);
      if (updated) {
        const entity = +(updated[1] ?? updated[2]);
        this._entityUpdated(entity, updated[3]);
        game.blockEntity = entity;
      }
      return;
    }
    if (body.startsWith('tag=HERO_ENTITY ') && game.playerBlock != null) {
      game.playerHeroes.set(game.playerBlock, +body.match(/value=(\d+)/)[1]);
      this._adoptLocalHeroEntity();
      return;
    }
    if (body.startsWith('BLOCK_START BlockType=ATTACK')) {
      if (game.phaseTurn % 2 === 0) game.combatAttacks++;
      this._fightStarted();
      return;
    }
    // The first one is written before the log says what game this is, so it is read before the Battlegrounds check.
    if (body.includes('tag=TIMEOUT ')) {
      const timeout = PLAYER_TIMEOUT.exec(body);
      if (timeout) this._timeout(timeout[1], +timeout[2]);
      return;
    }
    // An Arena game never goes into your Battlegrounds history; it only needs to be known as over.
    if (game.isArena && !game.complete && body.includes('Entity=GameEntity') && /tag=STATE value=COMPLETE/.test(body)) {
      game.complete = true;
      game.endedAt = at;
      this.version++;
      return;
    }
    // Arena: the opponent's mana and whose turn it is, for the cards they could play next.
    // The first turn is set before the log says what game this is, so that one is read in any game.
    if ((game.isArena || !game.gameType) && body.startsWith('TAG_CHANGE') && (body.includes('tag=RESOURCES ') || body.includes('tag=CURRENT_PLAYER '))) {
      const tag = PLAYER_TURN_TAG.exec(body);
      const byEntity = tag && /^\d+$/.test(tag[1]) ? game.playerEntities.get(+tag[1]) : null;
      if (byEntity != null) {
        if (tag[2] === 'CURRENT_PLAYER' && +tag[3] === 1) game.currentPlayerId = byEntity;
        this.version++;
      } else if (tag && game.localName) {
        const mine = baseName(tag[1]) === baseName(game.localName);
        if (tag[2] === 'RESOURCES' && !mine) game.opponentMana = +tag[3];
        else if (tag[2] === 'CURRENT_PLAYER' && +tag[3] === 1) game.opponentTurn = !mine;
        this.version++;
      }
      return;
    }
    // Arena: cards moving in and out of your deck, for the deck list.
    if (game.isArena && body.startsWith('TAG_CHANGE') && (body.includes('tag=ZONE ') || body.includes('tag=CONTROLLER '))) {
      const tracked = TRACKED_TAG.exec(body);
      if (tracked && (tracked[3] === 'ZONE' || tracked[3] === 'CONTROLLER')) this._pieceTag(+(tracked[1] ?? tracked[2]), tracked[3], tracked[4]);
      return;
    }
    if (!game.isBg || !body.startsWith('TAG_CHANGE')) return;

    const tracked = TRACKED_TAG.exec(body);
    if (tracked) {
      const entity = +(tracked[1] ?? tracked[2]);
      const [tag, value] = [tracked[3], tracked[4]];
      if (tag === 'ZONE_POSITION' || tag === 'BACON_LOCKED_MULLIGAN_HERO') {
        if (tag === 'ZONE_POSITION') {
          game.zonePositions.set(entity, +value);
          this._pieceTag(entity, tag, value);
        } else if (+value) game.lockedHeroes.add(entity);
        else game.lockedHeroes.delete(entity);
        if (game.heroOffer && !game.heroOffer.chosen) this.version++;
      } else {
        this._pieceTag(entity, tag, value);
      }
      return;
    }
    if (body.includes('Entity=GameEntity')) {
      const turn = body.match(/tag=TURN value=(\d+)/);
      if (turn) {
        // The game counts shop and combat phases separately: odd is shop, even is combat. Boards are
        // rebuilt out of copies during combat, so what you built is captured as the combat starts.
        if (+turn[1] % 2 === 0) {
          game.board = readBoard(game);
          game.fightOpponent = heroOfPlayer(game, game.localPlayerId)?.nextOpponent ?? null;
          game.combatAttacks = 0;
          game.shopEndsAt = null;
        } else {
          game.shopEndsAt = shopDeadline(game, +turn[1], at);
        }
        game.altTavernOpen = false; // it opens again, after the turn starts, when this shop has a visit
        game.phaseTurn = +turn[1];
        game.phaseAt = at;
        game.turn = Math.ceil(+turn[1] / 2);
        this.version++;
      } else if (/tag=STATE value=COMPLETE/.test(body)) {
        this._finish(at);
      } else if (!this._altTavern(body)) {
        const cap = DAMAGE_CAP.exec(body);
        if (cap) this._damageCap(cap[1], cap[2]);
      }
      return;
    }
    if (body.includes('RESOURCES')) {
      const gold = PLAYER_GOLD.exec(body);
      if (gold && baseName(gold[1]) === baseName(game.localName)) this._playerGold(game.localPlayerId, gold[2], gold[3]);
      return;
    }
    if (body.includes('tag=PLAYER_LEADERBOARD_PLACE')) {
      const anyone = ANY_PLACE.exec(body);
      if (anyone) game.entityPlaces.set(+(anyone[1] ?? anyone[2]), +anyone[3]);
      const place = LEADERBOARD.exec(body);
      if (place && +place[3] === game.localPlayerId && !game.complete) {
        game.placement = +place[4];
        this.version++;
      }
      return;
    }
    if (body.includes('tag=HERO_ENTITY') && game.localName && !game.hero) {
      const heroEntity = body.match(/^TAG_CHANGE Entity=(.+?) tag=HERO_ENTITY value=(\d+)/);
      if (heroEntity && baseName(heroEntity[1]) === baseName(game.localName)) {
        game.heroEntity = +heroEntity[2];
        this._resolveHeroFromEntity();
      }
    }
  }

  _pieceTag(entityId, tag, value) {
    const game = this.game;
    const piece = game.pieces.get(entityId);
    if (!piece) return;
    if (tag === 'ZONE') {
      piece.zone = value;
      piece.startZone ??= value; // where the card began: DECK for the cards you brought
    } else if (tag === 'CONTROLLER') {
      piece.controller = +value;
      piece.owner ??= +value;
    } else if (tag === 'CREATOR' || tag === 'CREATOR_DBID') {
      // Made by another card during the game, such as a card shuffled into the deck: not one of the deck's own.
      piece.created = true;
      return;
    }
    else if (tag === 'CARDTYPE') piece.type = value;
    else if (tag === 'ATK') piece.atk = +value;
    else if (tag === 'HEALTH') piece.health = +value;
    else if (tag === 'ZONE_POSITION') piece.zonePos = +value;
    else if (PIECE_NUMBERS[tag] && piece.type !== 'MINION') piece[PIECE_NUMBERS[tag]] = +value;
    else return;
    if (piece.controller === game.localPlayerId) this.version++;
    else if (piece.controller === game.botPlayerId && (tag === 'ZONE' || tag === 'CONTROLLER' || tag === 'ZONE_POSITION')) this.version++; // Bob's stock changed or moved

    // Bob's shop only sells minions from this lobby's tribes, so what he offers reveals them.
    // During combat the same side of the board holds your opponent's copies, which prove nothing.
    const inCombat = game.phaseTurn > 0 && game.phaseTurn % 2 === 0;
    if (!inCombat && (tag === 'ZONE' || tag === 'CONTROLLER' || tag === 'CARDTYPE')
      && piece.controller === game.botPlayerId && piece.zone === 'PLAY' && piece.type === 'MINION'
      && piece.cardId && !game.shopSeen.has(piece.cardId)) {
      game.shopSeen.add(piece.cardId);
      this.version++;
    }
  }

  /** The game flags the Timewarped Tavern as open on its own entity; this runs on that entity's tags only. */
  _altTavern(body) {
    const flag = ALT_TAVERN.exec(body);
    if (!flag) return false;
    this.game.altTavernOpen = +flag[1] === 1;
    this.version++;
    return true;
  }

  _damageCap(tag, value) {
    const game = this.game;
    if (tag === 'BACON_COMBAT_DAMAGE_CAP') game.damageCap = +value;
    else game.damageCapOn = +value !== 0;
    this.version++;
  }

  /** A player is named by their BattleTag, or by their entity id before the log has said who is who. */
  _timeout(entity, seconds) {
    const game = this.game;
    const player = /^\d+$/.test(entity)
      ? game.playerEntities.get(+entity)
      : game.localName && baseName(entity) === baseName(game.localName) ? game.localPlayerId : null;
    if (player != null) game.timeouts.set(player, seconds);
  }

  _playerGold(playerId, tag, value) {
    const game = this.game;
    if (!game.gold.has(playerId)) game.gold.set(playerId, {});
    game.gold.get(playerId)[tag] = +value;
    this.version++;
  }

  /** The first swing is the last moment the opponent's board is whole: every copy is out and nothing has died yet. */
  _fightStarted() {
    const game = this.game;
    if (game.fightOpponent == null) return;
    const board = minionsOf(game, game.botPlayerId).map(({ cardId, atk, health }) => ({ cardId, atk, health }));
    if (board.length) game.lastMet.set(game.fightOpponent, { turn: game.turn, board });
    game.fightOpponent = null;
  }

  _entityUpdated(entityId, cardId) {
    const game = this.game;
    game.entities.set(entityId, cardId);
    const piece = game.pieces.get(entityId);
    if (piece) piece.cardId = cardId;
    const offered = game.heroOffer?.chosen ? null : game.heroOffer?.options.find(o => o.entityId === entityId);
    if (offered && offered.cardId !== cardId && isRealHero(cardId)) {
      offered.cardId = cardId;
      offered.name = null; // the display name now comes from the card database
      this.version++;
    }
  }

  /** On a reconnect there is no hero offer in the log, so the hero comes from the player's HERO_ENTITY tag. */
  _resolveHeroFromEntity() {
    const game = this.game;
    if (game.hero || game.heroOffer || game.heroEntity == null) return;
    const cardId = game.entities.get(game.heroEntity);
    if (cardId && isRealHero(cardId)) {
      game.hero = cardId;
      game.placement ??= game.entityPlaces.get(game.heroEntity) ?? null;
      this.version++;
      this._maybeResumeReconnect();
    }
  }

  /** A reconnect replays CREATE_GAME. Carry over what the first connection saw, as long as it is the same hero. */
  _maybeResumeReconnect() {
    const game = this.game;
    const previous = this.previous;
    this.previous = null;
    if (!previous || previous.hero !== game.hero) return;
    game.startedAt = previous.startedAt;
    game.heroOffer ??= previous.heroOffer;
    game.powerOffer ??= previous.powerOffer;
    game.trinkets = [...previous.trinkets, ...game.trinkets];
    game.timewarps = [...previous.timewarps, ...game.timewarps];
    game.lastMet = new Map([...previous.lastMet, ...game.lastMet]);
    // The board you last fought with and the shop's tribes are only rebuilt by later changes, so they come across too.
    if (!game.board.length) game.board = previous.board;
    game.shopSeen = new Set([...previous.shopSeen, ...game.shopSeen]);
    if (game.placement == null) game.placement = previous.placement;
    // F9 reconnects while the server's shop is open. Its deadline came from the fight before, which a reconnect never shows.
    if (previous.phaseTurn === game.phaseTurn) game.shopEndsAt ??= previous.shopEndsAt;
  }

  _finish(at) {
    const game = this.game;
    if (game.complete) return;
    game.complete = true;
    game.endedAt = at;
    this.version++;
    if (game.hero) this.emit('gameEnd', toRecord(game));
  }
}

function minionsOf(game, controller) {
  return [...game.pieces.values()].filter(p => p.controller === controller && p.zone === 'PLAY' && p.type === 'MINION' && p.cardId);
}

/** The minions currently on your side of the board. */
export function readBoard(game) {
  return minionsOf(game, game.localPlayerId).map(({ cardId, atk, health }) => ({ cardId, atk, health }));
}

/** What Bob is selling right now. Only meaningful in a shop phase: in combat his side of the board holds your opponent's copies. */
export function readShop(game) {
  return minionsOf(game, game.botPlayerId).map(p => p.cardId);
}

/** Everything Bob is selling, left to right as it stands on screen. His spell shares the row, after the minions. */
function readShopRow(game) {
  return [...game.pieces.values()]
    .filter(p => p.controller === game.botPlayerId && p.zone === 'PLAY' && p.cardId && (p.type === 'MINION' || p.type === 'BATTLEGROUND_SPELL'))
    .map((p, order) => ({ cardId: p.cardId, spell: p.type !== 'MINION', at: p.zonePos ?? 0, order }))
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .map(({ cardId, spell }, slot) => ({ cardId, slot, spell }));
}

/** When the server will end the shop that opens at `phaseTurn`: your shop time plus what it allows for the fight before it. */
function shopDeadline(game, phaseTurn, at) {
  const seconds = game.timeouts.get(game.localPlayerId);
  if (seconds == null) return null;
  const allowance = phaseTurn === 1 ? FIRST_SHOP_ALLOWANCE : FIGHT_ALLOWANCE_BASE + FIGHT_ALLOWANCE_PER_ATTACK * game.combatAttacks;
  return new Date(Date.parse(at) + (seconds + allowance) * 1000).toISOString();
}

/** A player's hero on the leaderboard. Every fight makes more copies of it, but the original comes first and is the one kept up to date. */
function heroOfPlayer(game, playerId) {
  for (const piece of game.pieces.values()) {
    if (piece.playerId === playerId && piece.type === 'HERO' && isRealHero(piece.cardId)) return piece;
  }
  return null;
}

const heroHealth = hero => hero.health + (hero.armor ?? 0) - (hero.damage ?? 0);

/** The fight coming up. All of it is on the player's screen as well: the leaderboard marks who is next and shows their health and tier. */
function readNextFight(game) {
  const me = heroOfPlayer(game, game.localPlayerId);
  if (!me?.nextOpponent || heroHealth(me) <= 0) return null;
  const them = heroOfPlayer(game, me.nextOpponent);
  if (!them) return null;
  const { RESOURCES = 0, RESOURCES_USED = 0, TEMP_RESOURCES = 0 } = game.gold.get(game.localPlayerId) ?? {};
  const levelUp = [...game.pieces.values()].find(p => p.controller === game.localPlayerId && p.zone === 'PLAY' && p.cardId?.includes('TechUp'));
  return {
    opponent: them.cardId,
    opponentHealth: heroHealth(them),
    opponentTier: them.tier ?? 1, // the tag is only written once a player levels
    opponentPlace: game.entityPlaces.get(them.id) ?? null,
    health: heroHealth(me),
    gold: Math.max(0, RESOURCES + TEMP_RESOURCES - RESOURCES_USED),
    levelCost: levelUp?.cost ?? null,
    damageCap: game.damageCapOn ? game.damageCap : null,
    lastMet: game.lastMet.get(me.nextOpponent) ?? null,
  };
}

/** What gets saved about a finished game. Deliberately contains no player names. */
export function toRecord(game) {
  return {
    start: game.startedAt,
    end: game.endedAt,
    hero: game.hero,
    placement: game.placement,
    duos: game.duos,
    friendly: game.friendly,
    turns: game.turn,
    offered: game.heroOffer?.options.filter(o => !game.lockedHeroes.has(o.entityId)).map(o => o.cardId) ?? [],
    trinkets: game.trinkets.map(t => ({ kind: t.kind, offered: t.options.map(o => o.cardId), chosen: t.chosen })),
    timewarps: game.timewarps.map(t => ({ turn: t.turn, offered: t.options.map(o => o.cardId), chosen: t.chosen })),
  };
}

/**
 * Numbers each option by where it sits on screen, left to right. Heroes are re-sorted just before they
 * are shown, so the position written on the offer itself is stale and the latest position update wins.
 * Trinkets have no position at all and appear in the order they are listed.
 */
function inScreenOrder(game, options) {
  const position = o => game.zonePositions.get(o.entityId) ?? o.zonePos;
  const ordered = options.some(o => position(o) > 0) ? [...options].sort((a, b) => position(a) - position(b)) : options;
  return ordered.map((o, slot) => ({ cardId: o.cardId, name: o.name, slot, locked: game.lockedHeroes.has(o.entityId) }));
}

/**
 * A Timewarped offer as the screen shows it: size is how many cards stand in Bob's row, and each card on offer keeps
 * its place among them. A card you can no longer afford still stands there, but is not offered, so it has no slot here.
 */
function inStockOrder(offer) {
  const stock = offer.stock ?? offer.options.map(o => o.entityId);
  return {
    turn: offer.turn,
    size: stock.length,
    options: offer.options.map(o => ({ cardId: o.cardId, name: o.name, slot: stock.indexOf(o.entityId), locked: false })),
  };
}

const isCoin = cardId => /COIN/.test(cardId ?? '') || cardId === 'GAME_005';

/** An Arena game: your starting hand while you choose what to keep, and both heroes. */
function arenaState(game) {
  const heroOf = playerId => {
    const entity = game.playerHeroes.get(playerId);
    return entity == null ? null : game.entities.get(entity) ?? null;
  };
  const opponentId = [...game.playerHeroes.keys()].find(id => id !== game.localPlayerId) ?? null;
  const open = game.mulligan && !game.mulligan.done && !game.complete;
  const hand = open
    ? game.mulligan.entityIds.map(id => game.entities.get(id) ?? null).filter(id => id && !isCoin(id))
    : null;
  return {
    status: game.complete ? 'finished' : 'arena-game',
    arena: true,
    startedAt: game.startedAt,
    arenaMode: game.gameType === 'GT_UNDERGROUND_ARENA' ? 'arena-underground' : 'arena',
    hero: heroOf(game.localPlayerId),
    opponentHero: opponentId == null ? null : heroOf(opponentId),
    mulligan: hand?.length ? hand.map((cardId, slot) => ({ cardId, slot })) : null,
    deck: deckProgress(game),
    opponentMana: game.opponentMana ?? (opponentId == null ? 0 : game.gold.get(opponentId)?.RESOURCES ?? 0),
    opponentTurn: game.opponentTurn ?? (game.currentPlayerId != null && game.localPlayerId != null && game.currentPlayerId !== game.localPlayerId),
    opponentSeen: opponentId == null ? {} : opponentSeen(game, opponentId),
    logTime: game.lastAt,
  };
}

/** Where a card has been played to, or used up: on the board, a secret, or gone. */
const PLAYED_ZONES = new Set(['PLAY', 'SECRET', 'GRAVEYARD']);

/**
 * The opponent's own cards seen so far: played, or otherwise out of their hand and deck. Cards made during the game
 * are left out, since they say nothing about what the deck holds.
 */
function opponentSeen(game, opponentId) {
  const seen = {};
  for (const piece of game.pieces.values()) {
    if (piece.owner !== opponentId || piece.created || !piece.cardId || piece.type === 'HERO' || piece.type === 'HERO_POWER') continue;
    if (PLAYED_ZONES.has(piece.zone)) seen[piece.cardId] = (seen[piece.cardId] ?? 0) + 1;
  }
  return seen;
}

/**
 * Your deck during the game: which of the cards you brought have left it (drawn, played or destroyed straight from
 * the deck), and how many cards it holds now. A card leaving the deck shows its id; one put back, as in the
 * mulligan, counts as in the deck again. Cards other cards shuffle in are counted in `inDeck` only.
 */
function deckProgress(game) {
  if (game.localPlayerId == null) return null;
  const out = {};
  let own = 0;
  let inDeck = 0;
  for (const piece of game.pieces.values()) {
    if (piece.controller === game.localPlayerId && piece.zone === 'DECK') inDeck++;
    if (piece.startZone !== 'DECK' || piece.owner !== game.localPlayerId || piece.created) continue;
    own++;
    if (piece.zone !== 'DECK' && piece.cardId) out[piece.cardId] = (out[piece.cardId] ?? 0) + 1;
  }
  return own ? { gone: out, inDeck, size: own } : null;
}

/** The current game, reduced to what the live view needs. */
export function liveState(game) {
  if (!game) return { status: 'idle' };
  if (game.isArena) return arenaState(game);
  if (game.gameType && !game.isBg) return { status: 'other-mode' };
  if (!game.isBg) return { status: 'idle' };

  const inCombat = game.phaseTurn > 0 && game.phaseTurn % 2 === 0;
  // The log runs ahead of the screen, so "the shop" does not exist for the player until the fight before it has played out.
  const watchingFight = inCombat || (game.screenPhase > 0 && game.screenPhase < game.phaseTurn);
  // The server opens your shop, and starts its clock, while the fight before it is still playing on screen.
  const shopOpenSince = !game.complete && game.phaseTurn % 2 === 1 && game.screenPhase > 0 && game.screenPhase === game.phaseTurn - 1 ? game.phaseAt : null;
  const latest = game.trinkets.filter(t => t.kind !== 'other').at(-1) ?? null;
  const openTrinket = latest && !latest.chosen && !latest.picked && latest.phase === game.phaseTurn && !watchingFight ? latest : null;
  const warp = game.timewarps.at(-1) ?? null;
  const openWarp = warp && !warp.chosen && !warp.picked && warp.phase === game.phaseTurn && !watchingFight ? warp : null;
  // Bob's own shop waits behind the Timewarped Tavern, so nothing in it is for sale until you leave.
  const inTimewarp = !game.complete && game.altTavernOpen && !watchingFight;
  const offerOpen = game.heroOffer && !game.heroOffer.chosen && !game.heroOffer.picked;
  const power = game.powerOffer;
  const openPower = power && !power.chosen && !power.picked && power.phase === game.phaseTurn && !watchingFight ? power : null;
  let status = 'playing';
  if (game.complete) status = 'finished';
  else if (offerOpen) status = 'hero-select';
  else if (openTrinket) status = 'trinket-offer';
  else if (openPower) status = 'power-offer';
  else if (openWarp) status = 'timewarp-offer';
  else if (!game.hero) status = 'starting';

  return {
    status,
    startedAt: game.startedAt,
    duos: game.duos,
    friendly: game.friendly,
    turn: game.turn,
    hero: game.hero,
    heroOffer: offerOpen ? inScreenOrder(game, game.heroOffer.options) : null,
    openTrinket: openTrinket ? { kind: openTrinket.kind, options: inScreenOrder(game, openTrinket.options) } : null,
    powerOffer: openPower ? inScreenOrder(game, openPower.options) : null,
    trinketsPicked: game.trinkets.filter(t => t.chosen).map(t => ({ kind: t.kind, cardId: t.chosen })),
    timewarpOffer: openWarp ? inStockOrder(openWarp) : null,
    inTimewarp,
    placement: game.placement,
    board: game.phaseTurn % 2 === 1 ? readBoard(game) : game.board,
    lastFightBoard: game.board,
    inCombat,
    shopOpenSince,
    shop: watchingFight || inTimewarp ? [] : readShop(game),
    shopRow: watchingFight || inTimewarp ? [] : readShopRow(game),
    shopEndsAt: !game.complete && game.phaseTurn % 2 === 1 ? game.shopEndsAt : null,
    logTime: game.lastAt,
    shopSeen: [...game.shopSeen],
    // The log knows the next pairing while the fight before it is still playing out, so this waits for the shop too.
    nextFight: watchingFight || game.duos ? null : readNextFight(game),
  };
}

/** Log folders are named Hearthstone_YYYY_MM_DD_HH_MM_SS. */
export function sessionDateFromPath(file) {
  const m = String(file).match(/Hearthstone_(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : new Date();
}
