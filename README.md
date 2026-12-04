# Tavern Odds

A Hearthstone Battlegrounds overlay. When you are offered heroes or trinkets, it puts the numbers directly on the game, above each card, with the best pick outlined in gold. There is nothing to open or look up. It also helps in Arena: which card to draft, which starting cards to keep, and what to cut when the Underground lets you redraft after a loss. See [Arena](#arena).

## Start it

Double-click `start.cmd`, then play. It starts minimized, and the overlay stays out of sight until a Battlegrounds game needs it. To stop it, close the minimized Tavern Odds window on your taskbar.

You need [Node.js](https://nodejs.org) 20 or newer and the .NET 10 runtime. If `overlay\dist` is missing, the first start builds the overlay, which needs the .NET 10 SDK.

## What appears on the game

| When | What you see |
|---|---|
| Choosing a hero | Above each hero: expected finish, how it compares with the best option, top 4 rate and win rate. The best pick is a solid gold plate, and anything too close to call has a gold outline. Locked heroes are marked and never recommended |
| Choosing a trinket | Above each trinket: its tier (the same S to D as the dashboard's Trinkets tab, or "Too few games to rank"), expected finish, how it compares, how often it gets picked |
| In the Timewarped Tavern (turns 6 and 9 from Season 15) | A small badge just above each card you can buy, in Bob's row where the Tavern sells them: the card's tier against the other Timewarped cards of its tavern tier, the average finish of players who bought it, and how it compares with the best (gold for the best pick). Rest the cursor on a badge for the full verdict and how many plays it rests on. After a purchase the badges follow the cards as the row closes up, and a card you can no longer afford gets none. Bob's shop tags wait until you leave |
| Choosing Sir Finley's Hero Power | The same badge and tier above each power, using the numbers of the hero the power belongs to (there are no stats for Finley with a borrowed power), with that hero named on the badge |
| Hovering a hero, trinket or Finley's power while choosing | How to play it, its best comps, each rated Strong, Okay or Weak, and your own record with it. Trinkets and powers repeat their tier in the heading |
| During the game | A panel at the right: the turn, whether your last board was ahead of the average, the average board now and next turn, the comp you are building with its rating, how many key cards you have and portraits of the ones you are missing, and the best comps for your hero in this lobby |
| A card you need is in Bob's shop | A gold alert beside the panel naming it. Before you have a comp, it watches for key cards of your hero's strongest comps |
| Bob's shop is open | A tag under each of his minions that belongs to a comp in this lobby. A gold **Key card** tag marks the same cards the gold alert looks for; the others say whether the minion is core in some builds or how many it fits. Rest the cursor on a tag for those builds, each with its tier and whether the minion is core or addon there, plus how games where it was played finished at your MMR |
| Turns 2 to 8, with HDT running | **Early fights** in the panel: Bob's Buddy's chance of winning each of your fights from turn 2, one bar each (blue favoured, grey even, ember underdog), their average win chance, how often your past games with early fights like these made the top 4, and from the third fight whether they look like your top-4 or your bottom-4 games |
| Your early fights average under even odds | From 3 fights on, an ember plate says so, asks for board before anything else, and says how many losses at the damage cap your health is sure to survive. If "Hold the level" is up too, it carries the same line instead |
| Your shop is about to end with gold left | Under about 12 seconds, with 3 gold or more unspent, a reminder beside the panel |
| Resting the cursor on your hero or hero power for a second during a game | How to play your hero and its best comps |
| Hovering your trinkets during a game | How to play the trinkets you picked |
| Hovering or clicking the "Comp tiers" tab, top right, whenever Hearthstone is open | A tier list of every comp possible in this lobby, with the lobby's tribes at the top and your comp marked. Each row is its own bar on a 0 to 100% track: filled as far as the comp's top-4 rate, with the share it wins outright (1st place) in blue at its start, both for your bracket. Click Tier, Top 4 or 1st over the list to sort by it. Hover a comp for its full guide: tier, difficulty, how to play, when to commit, core and addon cards, and example boards from high-MMR games. Cards you already have are ticked, and cards in the shop are tagged |

Gold always means the same thing: take this.

## Arena

| When | What you see |
|---|---|
| Choosing your hero for a draft | Above each hero: its class's win rate in this Arena mode and patch, and its share of runs ("Win rate · 23% of runs"), the best class in gold |
| Resting the cursor on a hero | Under the heroes: that class's six cards to look out for, as the game shows them, each with its win rate when drawn and how far that is over the class's average |
| Drafting, once the three cards are on screen | Above each card: how often decks won once they drew it, and what to do. The pick to take is a solid gold plate, anything too close to call has a gold outline, and the rest say how many points worse they are. The line under the verdict says when your curve needs that cost ("Needs 2-drops") or has plenty of it |
| Resting the cursor on a draft card | Its win rate when drawn and with it in the deck, how it compares with your class's average, what it does for your curve, and how many cards of its cost you have against winning decks at this pick |
| Redrafting after a loss in the Underground, picking the 5 new cards | The same badges as the draft, with "Makes your best 30" or "Misses your best 30" under the verdict: whether the card would earn a place in your deck at all |
| Editing the deck back to 30 after the redraft | A panel on the board's left edge: which cards to take out, which new cards to put in, and which new cards to leave out, with each card's win rate when drawn. A cut made for the curve says so ("6 4-drops, winning decks run 5"), and the one decision that could easily go either way is named |
| An Arena game, from the mulligan on | Your deck list on the right edge: every card you brought, cheapest first, with ×2 while two copies are still in the deck, and how many cards the deck holds. Cards with no copies left fade but stay in place, and Legendaries are in gold. Rest the cursor on a card to see the whole card beside the list. Drag it by its top line, and click the arrow to fold it; both are remembered |
| An Arena game, from the mulligan on, on the left edge | Your opponent's likely cards: the 15 cards of their class found in the most of its decks, cheapest first, each with the share of that class's decks holding it. The mana they will have next turn is on top (on their turn, the mana they have now), and cards costing more fade. A card they have already played says "played". Rest the cursor on a row to see the whole card; drag and fold it like the deck list |
| The mulligan in an Arena game | Above each starting card: Keep in gold, Toss in ember, or Either way, with the card's name and how many points keeping it is worth. "Keep vs Shaman" means the advice leans on games against that class |
| Resting the cursor on a mulligan badge | Its win rate from the opening hand and from anywhere in the deck, and how many players keep it |

**Signature cards can't be read.** Their art is drawn separately from the standard card's, and there is no public picture of it to compare with. Such a card's badge says "Can't read this card", and the gold plate is then the best of the other two. Golden cards are read, though they score lower than standard ones (see below).

The first draft with a class takes a few seconds longer: the app fetches that class's card stats and about 330 small card pictures (around 15 MB), once. The first hero choice fetches a picture of every hero portrait in the game, about 800 (around 35 MB), also once. Each hero choice also fetches the card stats of the three classes on offer, so the draft starts ready, and the pictures of their cards to look out for (about 0.5 MB each, kept for later). The draft's first pick, a Legendary group, is rated on the Legendary alone, not on the cards that come with it.

### How the draft cards are read

Hearthstone's `Arena.log` names your class and every card you take, but never the three cards on offer, and names a hero only once you click it. Other trackers read those from the game's memory, which this app does not do. Instead, while the hero choice or the draft waits for you and Hearthstone is the window in front, the overlay copies the small area around each picture, about 90 by 100 pixels, and the app compares it with the official pictures of every hero or every card your class can be offered. A hero only needs its class recognised, so two skins of one class never cause doubt. A choice counts as read once two copies in a row agree, which takes about a second. Nothing is sent anywhere or kept, with one exception: if a picture can't be read for 8 seconds, the overlay says so, and what it saw is saved as `data/arena-unreadable-<slot>.png` (`-hero-<slot>` for heroes), so the positions can be checked.

The positions were measured on a 1920x1080 screenshot of the hero choice from 14 November 2026, by aligning hero pictures on it and Arena Tracker's screenshots of the draft board (normal and Underground Arena share a layout). On those, the right card scored 0.97 to 0.99 against every other card, the right hero 0.90 to 0.96 against all 800 hero portraits, and nothing else above 0.69. So a card is named from 0.8 with a lead of 0.12 over the next one. A golden card's tinted, moving art scores lower: a golden Evasive Wyrm scored 0.70, with the next card at 0.48. So a card is also named from 0.6 when it leads by 0.18 or more. No patch of screen without a card has come within 0.13 of its runner-up.

After reading, the overlay keeps checking that the cards are still there. When most of them are gone, it reads the screen afresh: at the next pick, or when you open a card or Legendary group up close. That way the badges never sit over the wrong cards.

Hearthstone logs `Client chooses` every time you click a card, and on the first pick, every Legendary group you open to look at. So until you take an ordinary card, each Legendary you open replaces the previous one, and only the last counts as your pick. The extra cards a Legendary group brings are never logged, so the pick count and curve leave them out. The mulligan needs no copying: `Power.log` names your starting hand. Its badge positions follow HDT's mulligan guide and were not measured here, which is why each badge names its card.

### How to read the Arena numbers

- **Win rate when drawn** is from Firestone's public Arena stats for the current patch. It uses your class's own numbers when the card has 200 drawn games or more in that class, otherwise every class's. A card with few games is pulled toward your class's average. Players who track their games win more than most, so averages run well above 50% for most classes.
- **Share of runs** is how many of Firestone's tracked Arena runs this patch played the class. Each class's games are divided by how long a run lasts at its win rate: normal Arena runs end at 5 wins or 2 losses, Underground runs at 12 wins or 3 losses. Counting games alone would favour strong classes, whose runs last longer. It is not a pick rate, which would need to know which heroes each player was offered, and nothing public records that. A class can also be rare because the game seldom offers it.
- **Cards to look out for** are the class's own cards with the best win rate when drawn, the same measure the draft badges use, pulled toward the class's average while their games are few. Legendaries are left out (they come in the first pick's Legendary groups), as are cards drawn fewer than 1,000 times. A card that only comes with a Legendary group can still appear, since the stats don't say which ones those are.
- **Likely cards** count only the opponent's class cards: every class runs the same neutral cards, so those say nothing about this opponent. The share is of Firestone's tracked decks of that class in this Arena mode and patch. Their mana comes from `Power.log`, plus one crystal on your turn, so cards that add or destroy mana crystals can put it off by one. A card counts as played once it has been on the board, as a secret, or used up. Cards made during the game don't count.
- **The curve** compares your deck with the mana curve of recent 10 to 12 win decks of your class (from Firestone's deck lists, each deck weighted by its wins). A card whose cost your deck is short of, against where those decks are at this pick, gets up to 2 points; one whose cost you have too many of loses up to 2. It counts 0.4 points per card early in the draft, rising to 1.6 by the last pick, because there are fewer picks left to fix a gap. It settles close calls but can't make up a gap bigger than 2 points.
- **Too close** means within 0.75 points. Drawn win rates also favour cards that good players pick, so treat small gaps as ties.
- **Keep or toss** compares decks that start with the card in hand with decks that only hold it somewhere in the deck. 0.75 points better is a keep, 0.75 worse a toss. Against a known class, that matchup's own numbers are blended in as they add up.
- Normal and Underground Arena have separate stats. The app uses the mode of your last Arena game, and normal Arena until it has seen one. A redraft only happens in the Underground, so it always uses the Underground's.
- **The redraft cut** keeps the best 30 of your 35 cards. Each card is worth its win-rate edge over your class's average plus what it does for the curve, at the full 1.6 points per card of the last pick. The cards worth least go one at a time, and the curve is recounted after each cut, so cutting one 4-drop makes the next 4-drop more worth keeping. New cards and old ones are judged alike, and on a tie the new card is left out, so the deck changes no more than it has to.
- The redraft needs your deck with every copy, which `Arena.log` doesn't give: it lists each card once. So the app takes the deck code `Decks.log` writes at the start of each Arena game, which after a loss is your deck as it stands. If that's missing (no `[Decks]` section in `log.config`, or the deck changed since), each card counts once, and the panel says so.
- **The deck list** in a game is the deck code `Decks.log` wrote as the game started. `Power.log` names each card of yours as it leaves the deck: drawn, played or destroyed straight from it. A card put back, as in the mulligan, counts as in the deck again. Cards other cards shuffle in add to the "cards left" count but have no row. The log runs a little ahead of the animations, so a draw can show a moment before you see it.
- Firestone files a card reprinted in the Core set under one of its ids, and the game may log another (`CORE_SW_066` for `SW_066`). The app then uses the numbers of the card with the same name and cost.

## Controls while you play

| Do this | To get this |
|---|---|
| Press **F8** | Hide everything for this game, or bring it back. The next game always starts with the overlay showing |
| Press **F9** during a fight | Skip the rest of the fight and get that time back in the shop. See below |
| Click the arrow on the panel | Fold the panel down to the turn and your pace, or open it again |
| Click the Comp tiers tab | Keep the tier list open |
| Click **Tier**, **Top 4** or **1st** over the tier list | Group the comps by tier, or rank them by top-4 or 1st-place rate. The underlined one is in use, and your choice is remembered |
| Click a comp | Keep its guide open. The × or a second click closes it, and clicking the tab again closes everything. In a pinned guide, hover 1, 2 or 3 to switch between example boards |
| Drag a dotted grip | Move the panel or the Comp tiers tab. A pinned guide moves by its title |

### Skipping fights with F9

Your shop opens on Blizzard's server, and its clock starts, while the fight before it is still playing on your screen. In your logged games that costs a median of about 15 seconds of shop time on turns 2 and 3, and about 40 seconds from turn 8 on. While that is happening, a blue plate under the panel counts how long your shop has been open and about how much of it is left. Hearthstone shows its own countdown once the shop is on your screen, but not before.

Press F9 then, and Tavern Odds closes Hearthstone's connection to the game server. Hearthstone reconnects in a few seconds, straight into the shop, so you skip the rest of the fight. It only touches that one connection, which Hearthstone names in `GameNetLogger.log`, not your Battle.net login.

- Closing another program's connection needs administrator rights, so `start.cmd` asks for them each time it starts. Say yes to use F9. Saying no only turns F9 off. The small helper that holds the rights stops by itself when Tavern Odds does.
- It only pays while plenty of the fight is left, because the reconnect itself takes a few seconds. Early in a long fight is best.
- Outside a fight F9 does nothing, and pressing it again right after a skip is ignored.
- A reconnect can occasionally hang, and the shop clock does not wait for you.
- This is a known trick that players have used for years. Blizzard has not said it is allowed or banned. It is your account and your call.

The overlay only reads the keys while Hearthstone is in front, and the game still receives every press. Positions and the folded panel are remembered in `data/overlay-layout.json`; delete that file to put everything back.

On real end-of-game boards, comp recognition names the exact comp 81.5% of the time and the right tribe 95% of the time.

In the browser page, the number keys 1 to 6 switch sections and / jumps to the search.

The overlay cannot take focus, stays out of Alt+Tab, and hides whenever Hearthstone is not the window in front. Clicks pass through to the game everywhere except on the tab, an open tier list, a pinned guide, the grips and the panel's header.

## How to read the numbers

- **Expected finish:** lower is better. Trackers are used by better-than-average players, so the field averages about 4.0 rather than 4.5.
- The estimate starts from your MMR bracket, which is picked automatically from your HDT rating, and leans on wider brackets when yours has few games on that option.
- **Too close** means the gap is within what chance could produce. Pick whichever you play better.
- A rarely picked trinket with a great average is often only good in the right situation.
- **Timewarped cards** come from the same card stats as the minion list: the average finish of games where the card was played, steadied toward wider brackets. A card is ranked only against Timewarped cards of its own tavern tier (tier 3 cards on turn 6, tier 5 cards on turn 9), and gets a tier letter from 50 plays at your bracket. Until Season 15's numbers come in, these cards were only played when a hero handed them out, so the first day's ranking describes a different game than the Tavern's.
- **Early fights** count ties as half a win. Across 92 of your games with Bob's Buddy's odds, those whose turn 2 to 7 fights averaged under 50% finished bottom 4 about half the time (average 4.46). At 50% or better it was about a fifth (average 3.31). It is a warning, not a sentence: 6 of those 39 games still finished 1st.
- **Top 4 chance** under the early fights comes from 98 of your own games (5 October to 13 November, 63% top 4), fitted separately for each number of fights so far and rounded to the nearest 5%. One fight says little: a lost first fight only moves it to 55%. After six fights it runs from about 40%, if Bob's Buddy had you losing them all, to about 85% if it had you winning them all. `node scripts/fit-early-fights.js` refits it from your newer games.
- **How many losses your health survives** assumes every loss costs the full damage cap, which Hearthstone raises from 5 to 10 on turn 4 and to 15 on turn 8. Most losses cost less, so this is the floor.
- **The shop clock** under F9 counts down to when the server will end your shop. The log does not state it, so it is worked out from your shop time and the length of the fight before it. It errs early: in 30 shops from 12 November the real end came a median 3.6 seconds after it reached zero, and in 4 the shop ended up to 5 seconds before.
- **Comp tiers** rank comps by where they finish once they reach the top 4. A game only counts for a comp when its final board holds the comp's key cards, so a comp built on tier 5 and 6 cards is rarely named on the boards of players who went out early, and its plain average flatters it. By the time four players are left, every comp has had time to come together. What this cannot show is how often a comp gets you to the top 4. Firestone's own Compositions page grades comps by its guide writers' judgement instead, so the two lists can differ. The Top 4 and 1st figures beside each comp are shares of all the games it was named in, steadied toward the wider brackets when your bracket has few games. They share that bias: early exits are rarely named, so most comps show well over 50% top 4.
- **Build tags** list the comps in this lobby whose guides name the minion. A minion in no guide gets no tag, which is most minions on early turns. The "games where it was played" line compares those games with everyone else who played a card on the same turn. It is a correlation from Firestone's data, not proof that the minion wins games.
- **Lobby tribes** are worked out from what Bob offers, usually all 5 by turns 4 to 8, and comps from other tribes are then dropped. Hearthstone does not write the tribes to its log, so at hero select, before the first shop, the hero estimates and comp lists cannot account for them.

## If you want to browse

The full stats are at http://127.0.0.1:4873/ while the app runs: tier lists for heroes, trinkets, comps and minions, plus your own results by hero and your MMR over time. There you can also change the bracket or time period the overlay uses, and mark lobby tribes to refine the estimates.

## Where the data comes from

| Data | Source |
|---|---|
| Hero, trinket, comp and minion stats, and strategy tips | Public files published for the [Firestone](https://github.com/Zero-to-Heroes/firestone) app on `static.zerotoheroes.com` |
| Card names and art | [HearthstoneJSON](https://hearthstonejson.com) and the same Firestone host |
| Your hero offers, picks and finishes | Hearthstone's own `Power.log` |
| Your MMR | Hearthstone Deck Tracker's `BgsLastGames.xml`, if you use HDT |
| Bob's Buddy's odds on your fights | HDT's own log, `%APPDATA%HearthstoneDeckTrackerLogshdt_log.txt`, which HDT writes as each fight starts |
| Arena card win rates, mulligan stats, class win rates and winning decks | Firestone's public Arena stats on `static.zerotoheroes.com` |
| Your Arena class, picks and the screen Hearthstone is on | Hearthstone's own `Arena.log` and `LoadingScreen.log` |
| The cards shown when you rest the cursor on the Arena deck list | HearthstoneJSON's 512-pixel card pictures, fetched once per card into `data/renders` (about 0.5 MB each) |
| Your Arena deck with every copy, for the redraft and the deck list | Hearthstone's own `Decks.log`, written at the start of each game |
| Which of your cards have left the deck in an Arena game | Hearthstone's own `Power.log` |
| The three cards offered in an Arena draft | The screen, compared with HearthstoneJSON's card pictures (see [How the draft cards are read](#how-the-draft-cards-are-read)) |

HSReplay is not used: its Battlegrounds stats are a paid subscription, and this app does not touch your HSReplay login.

Firestone's files are not a documented public API, so they could change or disappear. The app keeps its last good copy in `data/`, refreshes at most every 8 hours, and only re-downloads files that changed.

The app reads log and data files and draws its own window over the game. Two things go further: F9, which closes Hearthstone's game-server connection when you press it, and the Arena draft, where the overlay copies the screen around the three cards on offer. It does not read Hearthstone's memory, change the game, or send your games anywhere. Blizzard has tolerated log-reading overlays such as HDT for years, but this is your account and your call.

## If something is wrong

**Nothing appears on the game.** Hearthstone may not be writing `Power.log`. HDT sets this up for you; without HDT, add this to `%LOCALAPPDATA%\Blizzard\Hearthstone\log.config` and restart the game:

```ini
[Power]
LogLevel=1
FilePrinting=true
ConsolePrinting=false
ScreenPrinting=false
Verbose=true
```

**Nothing appears in Arena.** Arena advice also needs `[Arena]` and `[LoadingScreen]` sections in `log.config`, written like the `[Power]` one above, and the redraft advice a `[Decks]` section. HDT adds them too.

**"Can't read the cards on screen" in an Arena draft.** Move the cursor off the cards: the game enlarges the one under it. If it stays, check `data/arena-unreadable-0.png` to `-2.png`: each should show one card's picture, roughly centred. If not, the positions in `src/arenaview.js` (`DRAFT_LAYOUT`) and `overlay/ArenaStage.cs` need adjusting to your screen.

**Hearthstone is installed somewhere unusual.** Set the `HS_DIR` environment variable to the install folder.

**The overlay is behind the game.** Run Hearthstone in borderless or windowed mode.

**A badge is not lined up with its card.** Each badge shows the option's name, so you can always tell which card it belongs to. The positions are constants at the top of `overlay/Stage.cs`. The tags under Bob's minions use `ShopStep`, `ShopRowOffset` and `ShopTagTop`, which were estimated rather than measured, so check those first.

## For tinkering

```bash
npm test
```

```bash
npm run verify-logs
```

`verify-logs` runs every log you have through the parser and compares the hero and placement with what HDT recorded. `node scripts/verify-boards.js` does the same for final boards, and `node scripts/verify-comps.js` measures comp recognition against the source's labelled boards.

```bash
npm run sync -- --force
```

Replay an old game through the overlay without playing. Offers pause for 15 seconds so you can read them, and replays never write to your history:

```bash
node src/server.js --port=4874 --replay="C:/Program Files (x86)/Hearthstone/Logs/<session folder>/Power.log" --speed=40 --hold=15000
```

```bash
overlay/dist/TavernOdds.Overlay.exe --port=4874 --always-show
```

Add `--hdt-log=<an old hdt_log file>` to the replay to see the early-fights panel. HDT renames its log each time it starts, so pick the `hdt_log_*.txt` from the same evening. To save what the overlay draws mid-game as a picture:

```bash
overlay/dist/TavernOdds.Overlay.exe --port=4874 --snapshot=shop.png --wait=playing --turn=6 --tavern --hover=shop:0
```

A copy of Season 14's last stats (heroes, trinkets, comps, minions and guides, as downloaded on 30 November 2026, the day before Season 15) is kept in `data/archive/season-14-2026-11-30`, because the next download replaces them. To try the Timewarped Tavern badges without playing, replay a Season 15 log with a visit in it, or the Season 12 log that Firestone keeps for its own tests (`test-tools/timewarped.log` in [its repository](https://github.com/Zero-to-Heroes/firestone)), and wait for `--wait=timewarp-offer` (add `--turn=9` for the second visit, and `--hover=<slot>` for a badge's details). `GET /api/timewarped?mmr=10` lists the Timewarped cards with their tiers.
