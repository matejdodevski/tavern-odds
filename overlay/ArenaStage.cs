using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using static TavernOdds.Overlay.Theme;

namespace TavernOdds.Overlay;

/// <summary>
/// Arena advice over the game: a badge above each card offered in the draft, with the pick to take in gold, and a
/// Keep or Toss badge above each card of your starting hand. Same frame as <see cref="Stage"/>: 1080 units tall.
/// </summary>
internal static class ArenaStage
{
    public const string ArenaHover = "arena:";

    // The draft cards, measured on a screenshot of the user's own draft screen; src/arenaview.js reads the cards from the same numbers.
    private const double DraftCardX = -585.9; // left edge of the first card's render, from the window's centre
    private const double DraftStep = 280.6;
    private const double RenderScale = 1.1465; // units per pixel of a 256-pixel card render
    private const double DraftBadgeTop = 120; // the strip above the cards, clear of their portraits and of the capture

    // The hero choice before the draft, from the same screenshot (HERO_LAYOUT in src/arenaview.js).
    private const double HeroX = -687.0;
    private const double HeroStep = 307.5;
    private const double HeroScale = 1.556;
    private const double HeroArchCentre = 135; // the arch's middle, in pixels of a 256-pixel hero render
    private const double HeroBadgeTop = 110; // over "Choose Your Hero", just above the arches
    private const double HeroHalfWidth = 118; // the arch is about 230 units wide
    private const double HeroBottom = 565; // under the hero's name

    // Resting the cursor on a hero shows its class's best cards in the empty space under the heroes, where the draft
    // will later show your picks and curve.
    private const double StandoutTop = 610;
    private const double StandoutWidth = 150;
    private const double StandoutHeight = 227; // a card's own proportions
    private const double StandoutGap = 12;
    private const double DraftCardBottom = 612;
    private const double DraftCardHalfWidth = 120;
    private const double StatusTop = 72;

    // The starting hand, laid out like HDT's mulligan guide: evenly over 1020 units, a little right of centre.
    private const double MulliganSpan = 1020;
    private const double MulliganOffset = 3;
    private const double MulliganBadgeTop = 218;

    private const double BadgeWidth = 262;
    private const double BadgeHeight = 66;
    private const double DetailsWidth = 470;
    private const double StatusWidth = 560;
    private const double EdgeGap = 8;

    // The redraft advice, on the board's left frame: the deck list it refers to is on the right of the screen, and the
    // middle may show the cards being edited.
    private const double CutsLeft = 8;
    private const double CutsTop = 64;
    private const double CutsWidth = 330;

    // Your deck list in an Arena game: by default on the right edge, over the deck piles, like other trackers put it.
    public const string DeckKey = "arena-deck";
    public const string DeckCollapseKey = "arena-deck-collapse";
    /// <summary>Saved beside the panel positions; its presence means the deck list is folded away.</summary>
    public const string DeckCollapsedKey = "arena-deck-collapsed";
    private const double DeckWidth = 236;
    private const double DeckTop = 130;
    private const double DeckHeaderRow = 28;
    private const double DeckCollapseColumn = 30;
    private const double DeckGripColumn = 14;
    private const double DeckListGap = 6;
    private const double DeckRowHeight = 23;
    public const string DeckCardHover = "deckcard:";
    private const double OpponentWidth = 262;

    /// <summary>The keys of one draggable, foldable card list: its saved position, its fold arrow, its folded flag and its rows.</summary>
    public sealed record ListKeys(string Panel, string Collapse, string Collapsed, string CardHover);
    public static readonly ListKeys DeckKeys = new(DeckKey, DeckCollapseKey, DeckCollapsedKey, DeckCardHover);
    /// <summary>The opponent's likely cards, on the left edge by default.</summary>
    public static readonly ListKeys OpponentKeys = new("arena-opponent", "arena-opponent-collapse", "arena-opponent-collapsed", "oppcard:");
    /// <summary>Each list's fold arrow, with the list it folds.</summary>
    public static readonly IReadOnlyDictionary<string, ListKeys> Folds = new Dictionary<string, ListKeys>
    {
        [DeckKeys.Collapse] = DeckKeys,
        [OpponentKeys.Collapse] = OpponentKeys,
    };

    // Shown about as big as the game shows a card you rest the cursor on, from a 512-pixel render so the text stays sharp.
    private const double CardPictureWidth = 320;
    private const double CardPictureHeight = 485;

    public static bool HasContent(LiveState state) => state.Arena switch
    {
        { Phase: "draft" or "heroes" } a => a.Options is { Length: > 0 } || a.Unreadable || !a.StatsReady || a.LoadingPortraits > 0,
        { Phase: "mulligan" } a => a.Options is { Length: > 0 } || a.Deck is { Cards.Length: > 0 } || a.Opponent != null,
        { Phase: "game" } a => a.Deck is { Cards.Length: > 0 } || a.Opponent != null,
        { Phase: "cuts" } => true,
        _ => false,
    };

    public static void Build(Canvas canvas, Layout layout, ArenaView arena, double frameWidth, string? hover, IReadOnlyDictionary<string, Point> positions)
    {
        if (arena.Phase == "draft") Draft(canvas, layout, arena, frameWidth, hover);
        else if (arena.Phase == "heroes") Heroes(canvas, layout, arena, frameWidth, hover);
        else if (arena.Phase == "mulligan") Mulligan(canvas, layout, arena, frameWidth, hover);
        else if (arena.Phase == "cuts") Cuts(canvas, arena);
        if (arena.Phase is "mulligan" or "game" && arena.Deck is { Cards.Length: > 0 } deck) DeckList(canvas, layout, deck, frameWidth, hover, positions);
        if (arena.Phase is "mulligan" or "game" && arena.Opponent is { } opponent) OpponentList(canvas, layout, opponent, frameWidth, hover, positions);
    }

    /// <summary>
    /// Every card you brought, cheapest first, with how many copies are still in the deck. A card with none left is
    /// faded rather than removed, so the list never jumps about. Drag it by its top line; the arrow folds it away.
    /// </summary>
    private static void DeckList(Canvas canvas, Layout layout, ArenaDeck deck, double frameWidth, string? hover, IReadOnlyDictionary<string, Point> positions)
    {
        var rows = deck.Cards.Select(card => (card.Id, (FrameworkElement)DeckRow(card))).ToArray();
        var left = $"{deck.InDeck} {(deck.InDeck == 1 ? "card" : "cards")} left";
        CardList(canvas, layout, DeckKeys, "Deck", left, null, rows, DeckWidth, new Point(frameWidth - DeckWidth - EdgeGap, DeckTop), frameWidth, hover, positions);
    }

    /// <summary>
    /// The cards your opponent most likely brought: their class's own cards in the most of its decks, cheapest first,
    /// with how many of its decks hold each. Those they can afford on their next turn stand out; the ones they have
    /// played say so. On the left edge by default, facing your deck list.
    /// </summary>
    private static void OpponentList(Canvas canvas, Layout layout, ArenaOpponent opponent, double frameWidth, string? hover, IReadOnlyDictionary<string, Point> positions)
    {
        var className = ClassName(opponent.ClassName);
        var intro = new StackPanel { Margin = new Thickness(0, 2, 0, 0) };
        if (!opponent.StatsReady)
        {
            intro.Children.Add(Wrapped($"Getting {className} card stats…", 15, Chalk));
        }
        else
        {
            var mana = opponent.TheirTurn ? $"{opponent.Mana} mana this turn" : $"Up to {opponent.Mana} mana next turn";
            intro.Children.Add(Text(mana, 15.5, Gold, FontWeights.SemiBold));
            intro.Children.Add(Text($"% of {className} decks with the card", 13.5, ChalkDim, FontWeights.Normal));
        }
        var rows = opponent.Cards.Select(card => (card.Id, (FrameworkElement)LikelyRow(card, opponent.Mana))).ToArray();
        CardList(canvas, layout, OpponentKeys, className, "likely cards", intro, rows, OpponentWidth, new Point(EdgeGap, DeckTop), frameWidth, hover, positions);
    }

    private static Grid LikelyRow(ArenaLikely card, int mana)
    {
        // Cards they can't afford yet fade, so what they could do next turn reads at a glance.
        var row = new Grid { Height = DeckRowHeight, Opacity = (card.Cost ?? 0) <= mana ? 1 : 0.4 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var cost = Text(card.Cost?.ToString(CultureInfo.InvariantCulture) ?? "", 15.5, Blue, FontWeights.Bold);
        cost.VerticalAlignment = VerticalAlignment.Center;
        row.Children.Add(cost);
        var name = Text(card.Name, 15.5, card.Rarity == "LEGENDARY" ? Gold : Chalk, FontWeights.SemiBold);
        name.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(name, 1);
        row.Children.Add(name);
        var right = card.Seen > 0
            ? Text(card.Seen > 1 ? $"played ×{card.Seen}" : "played", 14, Ember, FontWeights.SemiBold)
            : Text(Percent(card.Share), 14.5, ChalkDim, FontWeights.Normal);
        right.VerticalAlignment = VerticalAlignment.Center;
        right.Margin = new Thickness(8, 0, 0, 0);
        Grid.SetColumn(right, 2);
        row.Children.Add(right);
        return row;
    }

    /// <summary>
    /// A list of cards in a panel you can drag by its top line and fold with its arrow. Resting the cursor on a row
    /// shows the whole card beside the list, on whichever side has room.
    /// </summary>
    private static void CardList(Canvas canvas, Layout layout, ListKeys keys, string title, string note, FrameworkElement? intro,
        (string Id, FrameworkElement Row)[] rows, double width, Point fallback, double frameWidth, string? hover, IReadOnlyDictionary<string, Point> positions)
    {
        var collapsed = positions.ContainsKey(keys.Collapsed);
        var stack = new StackPanel();

        var header = new Grid { Height = DeckHeaderRow };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(DeckCollapseColumn) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(DeckGripColumn) });
        var heading = Text(title, 21, Chalk, FontWeights.Bold);
        heading.VerticalAlignment = VerticalAlignment.Center;
        header.Children.Add(heading);
        var aside = Text(note, 15.5, ChalkDim, FontWeights.Normal);
        aside.VerticalAlignment = VerticalAlignment.Center;
        aside.Margin = new Thickness(10, 2, 0, 0);
        Grid.SetColumn(aside, 1);
        header.Children.Add(aside);
        var chevron = ChevronIcon(collapsed, hover == keys.Collapse ? Chalk : ChalkDim);
        Grid.SetColumn(chevron, 2);
        header.Children.Add(chevron);
        var grip = GripIcon();
        grip.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetColumn(grip, 3);
        header.Children.Add(grip);
        stack.Children.Add(header);

        if (!collapsed)
        {
            if (intro != null) stack.Children.Add(intro);
            var list = new StackPanel { Margin = new Thickness(0, DeckListGap, 0, 0) };
            foreach (var (id, row) in rows)
            {
                list.Children.Add(row);
                ArtCache.Card(id); // fetched ahead, so resting on a row shows the card at once
            }
            stack.Children.Add(list);
        }

        var panel = Panel(stack, width);
        panel.Measure(new Size(width, double.PositiveInfinity));
        var height = panel.DesiredSize.Height;
        var saved = positions.TryGetValue(keys.Panel, out var at) ? at : fallback;
        var where = new Point(
            Math.Clamp(saved.X, EdgeGap, Math.Max(EdgeGap, frameWidth - width - EdgeGap)),
            Math.Clamp(saved.Y, EdgeGap, Math.Max(EdgeGap, Stage.FrameHeight - height - EdgeGap)));
        Place(canvas, panel, where.X, where.Y);

        var gripHeight = PanelPaddingTop + DeckHeaderRow + 3;
        layout.Anchors[keys.Panel] = where;
        layout.Grips.Add((new Rect(where.X, where.Y, width, gripHeight), keys.Panel));
        layout.Zones.Add((new Rect(where.X + width - 1 - PanelPaddingX - DeckGripColumn - DeckCollapseColumn, where.Y, DeckCollapseColumn, gripHeight), keys.Collapse));
        if (collapsed) return;

        var listTop = where.Y + 1 + PanelPaddingTop + DeckHeaderRow + (intro?.DesiredSize.Height ?? 0) + DeckListGap;
        for (var i = 0; i < rows.Length; i++)
        {
            layout.Zones.Add((new Rect(where.X, listTop + i * DeckRowHeight, width, DeckRowHeight), keys.CardHover + rows[i].Id));
        }
        var shown = hover?.StartsWith(keys.CardHover) == true ? Array.FindIndex(rows, r => keys.CardHover + r.Id == hover) : -1;
        if (shown >= 0 && ArtCache.Card(rows[shown].Id) is { } picture)
        {
            var image = new Image { Source = picture, Width = CardPictureWidth, Height = CardPictureHeight, Stretch = Stretch.Uniform };
            var x = where.X - CardPictureWidth - EdgeGap;
            if (x < EdgeGap) x = where.X + width + EdgeGap;
            var rowCentre = listTop + (shown + 0.5) * DeckRowHeight;
            var y = Math.Clamp(rowCentre - CardPictureHeight / 2, EdgeGap, Stage.FrameHeight - CardPictureHeight - EdgeGap);
            Place(canvas, image, x, y);
        }
    }

    private static Grid DeckRow(DeckCard card)
    {
        var row = new Grid { Height = DeckRowHeight, Opacity = card.Left > 0 ? 1 : 0.35 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var cost = Text(card.Cost?.ToString(CultureInfo.InvariantCulture) ?? "", 15.5, Blue, FontWeights.Bold);
        cost.VerticalAlignment = VerticalAlignment.Center;
        row.Children.Add(cost);
        var name = Text(card.Name, 15.5, card.Rarity == "LEGENDARY" ? Gold : Chalk, FontWeights.SemiBold);
        name.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(name, 1);
        row.Children.Add(name);
        // One copy left needs no number; two or more say how many, as Hearthstone's own deck list does.
        if (card.Left > 1)
        {
            var count = Text($"×{card.Left}", 15.5, Chalk, FontWeights.Bold);
            count.VerticalAlignment = VerticalAlignment.Center;
            count.Margin = new Thickness(6, 0, 0, 0);
            Grid.SetColumn(count, 2);
            row.Children.Add(count);
        }
        return row;
    }

    /// <summary>
    /// After a loss in the Underground, with the five new cards drafted: what to take out of the deck, which new
    /// cards to put in, and which to leave out, so the 30 that remain are the best of the lot.
    /// </summary>
    private static void Cuts(Canvas canvas, ArenaView arena)
    {
        var stack = new StackPanel();
        stack.Children.Add(Title("Redraft", 25));
        var takeOut = arena.TakeOut ?? [];
        var putIn = arena.PutIn ?? [];
        var leaveOut = arena.LeaveOut ?? [];
        var added = putIn.Sum(c => c.Count) + leaveOut.Sum(c => c.Count);
        stack.Children.Add(Wrapped(arena.Exact ? $"The best 30 of your {30 + added} cards, by win rate and curve" : "The best of your cards, by win rate and curve", 14.5, ChalkDim));

        if (!arena.StatsReady)
        {
            var wait = Wrapped("Getting Underground stats for this class…", 16, Chalk);
            wait.Margin = new Thickness(0, 10, 0, 0);
            stack.Children.Add(wait);
            Place(canvas, Panel(stack, CutsWidth), CutsLeft, CutsTop);
            return;
        }

        CutSection(stack, "Take out", Ember, takeOut, "Nothing: keep your deck as it is", showNotes: true);
        CutSection(stack, "Put in", Gold, putIn, "None of the new cards");
        if (leaveOut.Length > 0) CutSection(stack, "Leave out", ChalkDim, leaveOut, "");

        stack.Children.Add(Divider(10));
        if (arena.Close is { } close)
        {
            var line = Wrapped($"Close call: {close.Out} or {close.In}. Either is fine.", 14.5, Chalk);
            line.Margin = new Thickness(0, 7, 0, 0);
            stack.Children.Add(line);
        }
        var footer = Wrapped($"% won when drawn. {ClassName(arena.ClassName)} decks win {Rate(arena.ClassWinrate)}.", 14.5, ChalkDim);
        footer.Margin = new Thickness(0, 5, 0, 0);
        stack.Children.Add(footer);
        if (!arena.Exact)
        {
            var copies = Wrapped("Your deck's copies aren't known until it has played a game, so each card counts once.", 14.5, ChalkDim);
            copies.Margin = new Thickness(0, 5, 0, 0);
            stack.Children.Add(copies);
        }
        Place(canvas, Panel(stack, CutsWidth), CutsLeft, CutsTop);
    }

    private static void CutSection(StackPanel stack, string heading, Brush brush, ArenaCut[] cards, string empty, bool showNotes = false)
    {
        var title = Text(heading, 17, brush, FontWeights.Bold);
        title.Margin = new Thickness(0, 11, 0, 3);
        stack.Children.Add(title);
        if (cards.Length == 0)
        {
            stack.Children.Add(Text(empty, 15.5, ChalkDim, FontWeights.Normal));
            return;
        }
        foreach (var card in cards)
        {
            var row = new Grid { Margin = new Thickness(0, 1, 0, 1) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var cost = Text(card.Cost?.ToString(CultureInfo.InvariantCulture) ?? "", 16, Blue, FontWeights.Bold);
            var name = Text(card.Count > 1 ? $"{card.Name} ×{card.Count}" : card.Name, 16, Chalk, FontWeights.SemiBold);
            var rate = Text(Rate(card.DrawnWinrate), 15.5, ChalkDim, FontWeights.Normal);
            rate.Margin = new Thickness(8, 0, 0, 0);
            Grid.SetColumn(name, 1);
            Grid.SetColumn(rate, 2);
            row.Children.Add(cost);
            row.Children.Add(name);
            row.Children.Add(rate);
            stack.Children.Add(row);
            if (showNotes && card.Note is { } note)
            {
                var why = Text(note, 13.5, ChalkDim, FontWeights.Normal);
                why.Margin = new Thickness(24, -1, 0, 2);
                stack.Children.Add(why);
            }
        }
    }

    private static double HeroCentre(double frameWidth, int slot) => frameWidth / 2 + HeroX + slot * HeroStep + HeroArchCentre * HeroScale;

    /// <summary>
    /// Above each hero: its class's win rate in this Arena mode and its share of runs, the best class in gold. Resting
    /// the cursor on a hero shows the class's best cards underneath.
    /// </summary>
    private static void Heroes(Canvas canvas, Layout layout, ArenaView arena, double frameWidth, string? hover)
    {
        var options = arena.Options ?? [];
        foreach (var option in options)
        {
            // The class is on the game's own banner below.
            var detail = option.RunShare is { } share ? $"Win rate · {Percent(share)} of runs" : $"Win rate, {Compact(option.Games)} games";
            var centre = HeroCentre(frameWidth, option.Slot);
            Place(canvas, PickBadge(option with { Note = detail }), centre - BadgeWidth / 2, HeroBadgeTop);
            layout.Zones.Add((new Rect(centre - HeroHalfWidth, HeroBadgeTop, HeroHalfWidth * 2, HeroBottom - HeroBadgeTop), ArenaHover + option.Slot));
            foreach (var card in option.Standouts ?? []) ArtCache.Card(card.Id); // fetched ahead, so the cards show at once
        }
        if (hover?.StartsWith(ArenaHover) == true && int.TryParse(hover[ArenaHover.Length..], out var hovered)
            && options.FirstOrDefault(o => o.Slot == hovered) is { } shown)
        {
            var strip = Standouts(shown);
            var width = strip.Width;
            var left = Math.Clamp(HeroCentre(frameWidth, 1) - width / 2, EdgeGap, Math.Max(EdgeGap, frameWidth - width - EdgeGap));
            Place(canvas, strip, left, StandoutTop);
        }
        if (options.Length > 0) return;
        var status = arena switch
        {
            { Unreadable: true } => "Can't read the heroes on screen. Keep the cursor off them for a moment.",
            { StatsReady: false } => "Getting Arena class win rates…",
            { LoadingPortraits: > 0 } => $"Getting hero pictures to recognise the heroes, {arena.LoadingPortraits} to go. This happens once.",
            _ => null,
        };
        if (status != null)
        {
            var plate = Panel(Wrapped(status, 16, Chalk), StatusWidth, arena.Unreadable ? Ember : Hairline);
            plate.Padding = new Thickness(14, 9, 14, 10);
            Place(canvas, plate, HeroCentre(frameWidth, 1) - StatusWidth / 2, 40);
        }
    }

    /// <summary>A class's best cards by win rate when drawn, as the game shows them, each with that win rate under it.</summary>
    private static Border Standouts(ArenaOption option)
    {
        var className = ClassName(option.ClassName);
        var stack = new StackPanel();
        var heading = new Grid();
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        heading.Children.Add(Title($"{className} cards to look out for", 25));
        var games = Small(option.RunShare is { } share ? $"{Percent(share)} of runs, {Compact(option.Games)} games" : $"{Compact(option.Games)} games");
        games.VerticalAlignment = VerticalAlignment.Center;
        games.Margin = new Thickness(12, 0, 0, 0);
        Grid.SetColumn(games, 1);
        heading.Children.Add(games);
        stack.Children.Add(heading);

        var count = Math.Max(1, option.Standouts?.Length ?? 0);
        var inner = count * StandoutWidth + (count - 1) * StandoutGap;
        var width = Math.Max(inner, 560) + 2 * PanelPaddingX + 2;
        if (option.Standouts is not { Length: > 0 } cards)
        {
            var wait = Wrapped(option.Standouts is null ? $"Getting {className} card stats…" : $"Too few {className} games yet to single out its best cards.", 16, Chalk);
            wait.Margin = new Thickness(0, 6, 0, 0);
            stack.Children.Add(wait);
            return Panel(stack, width);
        }

        var why = Wrapped("Its best cards by how often decks win once they draw them, Legendaries aside: the cards the draft badges will favour.", 14.5, ChalkDim);
        why.Margin = new Thickness(0, 2, 0, 8);
        stack.Children.Add(why);
        var row = new StackPanel { Orientation = Orientation.Horizontal };
        for (var i = 0; i < cards.Length; i++)
        {
            var card = cards[i];
            var column = new StackPanel { Width = StandoutWidth, Margin = new Thickness(i == 0 ? 0 : StandoutGap, 0, 0, 0) };
            column.Children.Add(ArtCache.Card(card.Id) is { } picture
                ? new Image { Source = picture, Width = StandoutWidth, Height = StandoutHeight, Stretch = Stretch.Uniform }
                : new Border
                {
                    Width = StandoutWidth, Height = StandoutHeight, CornerRadius = new CornerRadius(Radius), Background = Raised,
                    Child = new TextBlock { Text = card.Name, FontSize = 15, Foreground = Chalk, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(10) },
                });
            var rate = Text($"{Rate(card.DrawnWinrate)} when drawn", 15, Chalk, FontWeights.SemiBold);
            rate.HorizontalAlignment = HorizontalAlignment.Center;
            rate.Margin = new Thickness(0, 4, 0, 0);
            column.Children.Add(rate);
            var edge = Text($"{Points(card.Quality)} over average", 13.5, ChalkDim, FontWeights.Normal);
            edge.HorizontalAlignment = HorizontalAlignment.Center;
            column.Children.Add(edge);
            row.Children.Add(column);
        }
        stack.Children.Add(row);
        return Panel(stack, width);
    }

    private static double DraftCentre(double frameWidth, int slot) => frameWidth / 2 + DraftCardX + slot * DraftStep + 128 * RenderScale;

    private static void Draft(Canvas canvas, Layout layout, ArenaView arena, double frameWidth, string? hover)
    {
        var options = arena.Options ?? [];
        foreach (var option in options)
        {
            var centre = DraftCentre(frameWidth, option.Slot);
            Place(canvas, PickBadge(option), centre - BadgeWidth / 2, DraftBadgeTop);
            layout.Zones.Add((new Rect(centre - DraftCardHalfWidth, DraftBadgeTop, DraftCardHalfWidth * 2, DraftCardBottom - DraftBadgeTop), ArenaHover + option.Slot));
        }
        if (options.Length > 0)
        {
            // A card still unread is marked, so the gold plate is never mistaken for a pick among all three.
            foreach (var slot in arena.Missing ?? [])
            {
                var plate = Plate(BadgeWidth, BadgeHeight);
                var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(14, 0, 10, 0) };
                words.Children.Add(Text(arena.Unreadable ? "Can't read this card" : "Reading this card…", 17, ChalkDim, FontWeights.SemiBold));
                words.Children.Add(Small("The pick in gold is among the others only"));
                plate.Child = words;
                Place(canvas, plate, DraftCentre(frameWidth, slot) - BadgeWidth / 2, DraftBadgeTop);
            }
        }
        else if (Status(arena) is { } status)
        {
            var plate = Panel(Wrapped(status, 16, Chalk), StatusWidth, arena.Unreadable ? Ember : Hairline);
            plate.Padding = new Thickness(14, 9, 14, 10);
            Place(canvas, plate, DraftCentre(frameWidth, 1) - StatusWidth / 2, StatusTop);
        }

        if (hover?.StartsWith(ArenaHover) == true && int.TryParse(hover[ArenaHover.Length..], out var hovered)
            && options.FirstOrDefault(o => o.Slot == hovered) is { } shown)
        {
            var box = PickDetails(shown, arena);
            var left = Math.Clamp(DraftCentre(frameWidth, shown.Slot) - DetailsWidth / 2, EdgeGap, Math.Max(EdgeGap, frameWidth - DetailsWidth - EdgeGap));
            Place(canvas, box, left, DraftCardBottom + EdgeGap); // under the card, so it never hides the other cards
        }
    }

    private static string? Status(ArenaView arena) => arena switch
    {
        { Unreadable: true } => "Can't read the cards on screen. Keep the cursor off them for a moment. If this stays, run Hearthstone in windowed or borderless mode.",
        { StatsReady: false } => "Getting Arena stats for this class…",
        { LoadingPortraits: > 0 } => $"Getting card pictures to recognise the cards, {arena.LoadingPortraits} to go. Only the first draft of a class needs this.",
        _ => null,
    };

    private static void Place(Canvas canvas, FrameworkElement element, double left, double top)
    {
        Canvas.SetLeft(element, left);
        Canvas.SetTop(element, top);
        canvas.Children.Add(element);
    }

    private static string Points(double? value) => value is null ? "–" : value.Value.ToString("+0.0;−0.0;0.0", CultureInfo.InvariantCulture);
    private static string Rate(double? value) => value is null ? "–" : value.Value.ToString("0.0", CultureInfo.InvariantCulture) + "%";

    private static string ClassName(string? cls) => cls switch
    {
        null => "this class",
        "demonhunter" => "Demon Hunter",
        "deathknight" => "Death Knight",
        _ => char.ToUpperInvariant(cls[0]) + cls[1..],
    };

    private static string Gap(double? value) => (value ?? 0).ToString("0.0", CultureInfo.InvariantCulture);

    private static string PickVerdict(ArenaOption option) => option.Verdict switch
    {
        "best" => "Take this",
        "close" => $"Too close, {Gap(option.Gap)} off",
        "weaker" => $"{Gap(option.Gap)} pts worse",
        _ => "No stats yet",
    };

    /// <summary>The big number is the card's own win rate when drawn; the verdict also weighs what the curve needs.</summary>
    private static Border PickBadge(ArenaOption option)
    {
        var best = option.Verdict == "best";
        var close = option.Verdict == "close";
        var main = best ? Ink : Chalk;
        var soft = best ? InkSoft : ChalkDim;

        var number = Text(option.DrawnWinrate is { } rate ? rate.ToString("0.0", CultureInfo.InvariantCulture) : "–", 36, main, FontWeights.Bold);
        number.VerticalAlignment = VerticalAlignment.Center;
        number.Margin = new Thickness(0, 0, 10, 0);

        var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        words.Children.Add(Text(PickVerdict(option), 18.5, main, best ? FontWeights.Bold : FontWeights.SemiBold));
        words.Children.Add(Text(option.Note ?? "% won when drawn", 15, soft, best ? FontWeights.SemiBold : FontWeights.Normal));

        var row = new Grid { Margin = new Thickness(12, 0, 7, 0) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(words, 1);
        row.Children.Add(number);
        row.Children.Add(words);

        var plate = Plate(BadgeWidth, BadgeHeight, best || close ? Gold : Hairline, close ? 2 : 1, best ? Gold : null);
        plate.Child = row;
        return plate;
    }

    private static Border PickDetails(ArenaOption option, ArenaView arena)
    {
        var stack = new StackPanel();
        var heading = new Grid();
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        heading.Children.Add(Title(option.Name, 25));
        var pick = Small(arena.Redraft ? $"Redraft pick {arena.Pick} of {arena.Picks}" : $"Pick {arena.Pick} of {arena.Picks}");
        pick.VerticalAlignment = VerticalAlignment.Center;
        pick.Margin = new Thickness(10, 0, 0, 0);
        Grid.SetColumn(pick, 1);
        heading.Children.Add(pick);
        stack.Children.Add(heading);

        var who = option.Source == "global" ? "every class (too few games for this one)" : ClassName(arena.ClassName);
        stack.Children.Add(StatRow("Won when drawn", Rate(option.DrawnWinrate)));
        stack.Children.Add(StatRow("Won with it in the deck", Rate(option.DeckWinrate)));
        stack.Children.Add(StatRow("Against this class's average", Points(option.Quality)));
        stack.Children.Add(StatRow("For your curve", Points(option.Curve)));
        stack.Children.Add(Wrapped($"From {Compact(option.Games)} games where it was drawn, {who}.", 14.5, ChalkDim));

        if (option.Cost is { } cost && arena.Curve is { Target: { } target } curve)
        {
            var bucket = Math.Clamp(cost, 0, curve.Have.Length - 1);
            var label = bucket == curve.Have.Length - 1 ? "7+ drops" : $"{bucket}-drops";
            var due = target[bucket] * Math.Min(1, arena.Pick / (double)arena.Picks);
            var text = arena.Redraft
                ? $"You have {curve.Have[bucket]} {label}, counting the new cards. Winning {ClassName(arena.ClassName)} decks have about {target[bucket].ToString("0.#", CultureInfo.InvariantCulture)} in 30 cards."
                : $"You have {curve.Have[bucket]} {label}. Winning {ClassName(arena.ClassName)} decks have about {due.ToString("0.#", CultureInfo.InvariantCulture)} by this pick and {target[bucket].ToString("0.#", CultureInfo.InvariantCulture)} by the end.";
            var line = Wrapped(text, 15.5, Chalk);
            line.Margin = new Thickness(0, 9, 0, 0);
            stack.Children.Add(line);
        }
        var note = Wrapped("Drawn win rates favour cards good players pick, so treat small gaps as ties.", 14.5, ChalkDim);
        note.Margin = new Thickness(0, 8, 0, 0);
        stack.Children.Add(note);
        return Panel(stack, DetailsWidth);
    }

    private static void Mulligan(Canvas canvas, Layout layout, ArenaView arena, double frameWidth, string? hover)
    {
        var options = arena.Options ?? [];
        if (options.Length == 0) return;
        var step = MulliganSpan / options.Length;
        var width = Math.Min(BadgeWidth - 30, step - 14);
        foreach (var option in options)
        {
            var centre = frameWidth / 2 + MulliganOffset + (option.Slot - (options.Length - 1) / 2.0) * step;
            Place(canvas, KeepBadge(option, arena, width), centre - width / 2, MulliganBadgeTop);
            // Only the badge opens the details: resting on a card to read it in the game should not cover it.
            layout.Zones.Add((new Rect(centre - width / 2, MulliganBadgeTop, width, BadgeHeight), ArenaHover + option.Slot));
        }
        if (hover?.StartsWith(ArenaHover) == true && int.TryParse(hover[ArenaHover.Length..], out var hovered)
            && options.FirstOrDefault(o => o.Slot == hovered) is { } shown)
        {
            var centre = frameWidth / 2 + MulliganOffset + (shown.Slot - (options.Length - 1) / 2.0) * step;
            var box = KeepDetails(shown, arena);
            box.Measure(new Size(DetailsWidth, double.PositiveInfinity));
            var left = Math.Clamp(centre - DetailsWidth / 2, EdgeGap, Math.Max(EdgeGap, frameWidth - DetailsWidth - EdgeGap));
            Place(canvas, box, left, Math.Max(EdgeGap, MulliganBadgeTop - EdgeGap - box.DesiredSize.Height)); // above, clear of the cards
        }
    }

    private static Border KeepDetails(ArenaOption option, ArenaView arena)
    {
        var stack = new StackPanel();
        stack.Children.Add(Title(option.Name, 25));
        stack.Children.Add(StatRow("Won with it in the opening hand", Rate(option.HandWinrate)));
        stack.Children.Add(StatRow("Won with it anywhere in the deck", Rate(option.DeckWinrate)));
        stack.Children.Add(StatRow("Players who keep it", option.KeptBy is { } kept ? $"{kept.ToString("0", CultureInfo.InvariantCulture)}%" : "–"));
        var who = option.Source == "global" ? "every class (too few games for this one)" : ClassName(arena.ClassName);
        var against = option.Versus && arena.OpponentClass != null ? $", weighted toward games against {ClassName(arena.OpponentClass)}" : "";
        stack.Children.Add(Wrapped($"From {Compact(option.Games)} opening hands, {who}{against}.", 14.5, ChalkDim));
        return Panel(stack, DetailsWidth);
    }

    /// <summary>Gold to keep, ember to toss: the same colours as everywhere else, take this and not that.</summary>
    private static Border KeepBadge(ArenaOption option, ArenaView arena, double width)
    {
        var keep = option.Verdict == "keep";
        var toss = option.Verdict == "toss";
        var main = keep ? Ink : Chalk;
        var soft = keep ? InkSoft : ChalkDim;

        var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        var verdict = option.Verdict switch { "keep" => "Keep", "toss" => "Toss", "either" => "Either way", _ => "No stats" };
        if (option.Versus && arena.OpponentClass != null) verdict += $" vs {ClassName(arena.OpponentClass)}";
        words.Children.Add(Text(verdict, 18, toss ? Ember : main, FontWeights.Bold));
        // The name says which card the badge belongs to, in case the hand sits a little differently on your screen.
        words.Children.Add(Text(option.Name, 14.5, soft, FontWeights.Normal));

        var number = Text(Points(option.Impact), 30, main, FontWeights.Bold);
        number.VerticalAlignment = VerticalAlignment.Center;
        number.Margin = new Thickness(0, 0, 9, 0);

        var row = new Grid { Margin = new Thickness(11, 0, 7, 0) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(words, 1);
        row.Children.Add(number);
        row.Children.Add(words);

        var plate = Plate(width, BadgeHeight, keep ? Gold : toss ? Ember : Hairline, toss ? 2 : 1, keep ? Gold : null);
        plate.Child = row;
        return plate;
    }
}
