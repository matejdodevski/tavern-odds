using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Shapes;
using static TavernOdds.Overlay.Theme;

namespace TavernOdds.Overlay;

/// <summary>Where everything landed on the last draw, so the cursor can be matched against it.</summary>
internal sealed class Layout
{
    public List<(Rect Area, string Key)> Zones { get; } = [];
    public List<(Rect Area, string Key)> Grips { get; } = [];
    public Dictionary<string, Point> Anchors { get; } = [];

    /// <summary>Areas that take clicks instead of letting them through to the game.</summary>
    public List<Rect> Solid { get; } = [];

    /// <summary>Where the open tier list landed, so nothing important gets drawn underneath it.</summary>
    public Rect? ListArea { get; set; }

    public bool IsSolid(Point point) => Solid.Any(area => area.Contains(point));

    /// <summary>Later zones are drawn on top, so they win.</summary>
    public string? HoverAt(Point point)
    {
        for (var i = Zones.Count - 1; i >= 0; i--)
        {
            if (Zones[i].Area.Contains(point)) return Zones[i].Key;
        }
        return null;
    }

    public string? GripAt(Point point) => Grips.FirstOrDefault(g => g.Area.Contains(point)).Key;
}

/// <summary>What the player has clicked to keep open, and which example board they are looking at.</summary>
internal readonly record struct Pins(bool List, string? Comp, int Example);

/// <summary>How the comp tier list is ordered: grouped by tier, or ranked by top-4 or 1st-place rate.</summary>
internal enum CompSort { Tier, Top4, First }

/// <summary>F9: how long your shop has been open on the server while the fight still plays, whether F9 can act, and its last answer.</summary>
internal readonly record struct SkipView(int? OpenFor, bool Ready, string? Notice);

/// <summary>
/// Places everything over the game, on a frame 1080 units tall. Hearthstone scales its screens
/// with window height and centres them, so these positions hold at any resolution or aspect ratio.
/// </summary>
internal static class Stage
{
    public const double FrameHeight = 1080;

    public const string PanelKey = "panel";
    public const string TabKey = "tab";
    public const string GuideKey = "guide";
    public const string CloseKey = "close";
    public const string CollapseKey = "collapse";
    public const string CompHover = "comp:";
    public const string BoardHover = "board:";
    public const string HeroHover = "hero";
    private const string ListHover = "list";
    private const string OfferHover = "offer:";
    private const string TrinketsHover = "trinkets";
    public const string ShopHover = "shop:";

    /// <summary>Saved beside the panel positions; its presence means the game panel is folded away.</summary>
    public const string CollapsedKey = "panel-collapsed";

    private const double BadgeWidth = 262;
    private const double BadgeHeight = 66;
    // A tier tab overlaps the top of its badge, which keeps it clear of the "Choose One" banner above (its lower edge is at about 197).
    private const double TierTabOverlap = 6;
    private const int FewGames = 100;

    // Spacing of the choice cards, and how far the row sits right of the window's centre.
    private const double HeroStep = 340;
    private const double HeroRowOffset = 7;
    private const double TrinketStep = 277;
    private const double TrinketRowOffset = 10;
    // Sir Finley's three Hero Powers, measured on a 1920x1080 screenshot from 16 November 2026.
    private const double PowerStep = 388;
    private const double PowerRowOffset = 0;

    // Badges sit in the strip just above the cards, so the art and the card text stay readable.
    private const double HeroBadgeTop = 278.5;
    private const double TrinketBadgeTop = 226; // higher than heroes, because each trinket's gold cost sits above its card

    // The part of each choice card that counts as hovering it.
    private const double HeroHalfWidth = 133;
    private const double HeroBottom = 852;
    private const double TrinketHalfWidth = 126;
    private const double TrinketBottom = 672;
    private const double PowerHalfWidth = 150;
    private const double PowerBottom = 720;
    private const double PowerBadgeWidth = 320; // wider, to name the hero whose numbers it shows; the cards leave room

    // Your hero, hero power and trinket sockets during a game, relative to the window's centre.
    private static readonly Rect HeroPortrait = new(-75, 745, 150, 160);
    private static readonly Rect HeroPower = new(105, 753, 144, 144);
    private static readonly Rect TrinketSockets = new(-270, 748, 182, 180);
    private const double GameBoxBottom = 335;

    // Bob's row: his minions and his spell share it, evenly spaced about the window's centre.
    // Step and offset were estimated from Hearthstone's board layout, then confirmed on the Timewarped Tavern's cards, which
    // stand in the same row (1 December 2026: 138 to 139 apart, centred within a few pixels). ShopTagTop is still an estimate.
    private const double ShopStep = 138;
    private const double ShopRowOffset = 0;
    private const double ShopRowTop = 300; // the top of Bob's minions; a minion's hover box sits above it
    private const double ShopTagTop = 474; // just under Bob's minions, in the gap above your own
    private const double ShopTagHeight = 26;
    private const double ShopBoxWidth = 400;

    /// <summary>Under this, the reminder about unspent gold appears. The clock errs early, so a few seconds more are usually left.</summary>
    private const int GoldNudgeSeconds = 12;
    private const int MinionCost = 3;

    private const double HoverBoxWidth = 700;
    private const double TrinketsBoxWidth = 450;
    // The Timewarped Tavern sells its cards from Bob's row, spaced as his minions are. Measured on a 1920x1080 picture of a
    // live visit on 1 December 2026: the cards' tier shields start at 302 and the price coins at 330, under the keeper's
    // portrait and its clock, which end at about 285. A badge fits in that strip, over the top of the shield.
    private const double TimewarpBadgeTop = 284;
    private const double TimewarpBadgeHeight = 46;
    private const double TimewarpBadgeWidth = 130;
    private const double TimewarpChip = 26;
    private const double TimewarpBoxWidth = 380;
    private const string TimewarpHover = "warp:";
    private const int HoverTipLength = 260;
    private const double EdgeGap = 8;

    // The playfield leaves a free column about 240 wide on each side of a 16:9 window; the panel lives in it.
    private const double PanelWidth = 236;
    private const double PanelBottomGap = 120; // clears the game's menu button in the corner
    private const double GripHeight = 42;
    private const double PanelHeaderRow = 28;
    private const double CollapseColumn = 30;
    private const double GripColumn = 14;
    private const double AlertGap = 6;

    private const double TabWidth = 136;
    private const double TabHeight = 36;
    private const double TabDefaultTop = 8; // the corner leaves the tier list the most room above the panel
    private const double TabGripWidth = 26;

    private const double ListWidth = 404;
    private const double ListRateWidth = 44;
    private const double ListChartGap = 8;
    private const double ListRowEnd = 5;
    private const double ListHeadGap = 6;
    private const double ListColumnsHeight = 21;
    private const double RowBorder = 1.5;
    private const double WashInset = 2;
    private const double ListPadding = 9;
    private const double ListRow = 28;
    private const double ListGroupGap = 8;
    private const double ListTierColumn = 30;
    private const double ListTierChip = 22;

    private const double GuideWidth = 588;
    private const double GuideGap = 7;
    private const double GuideTitleHeight = 46;
    private const double GuideCloseSize = 38;
    private const double ExampleSlotWidth = 79;
    private const double BoardsHeaderGap = 10;
    private const double BoardPillSize = 26;
    private const double BoardPillGap = 5;

    private static readonly string[] TierOrder = ["S", "A", "B", "C", "D"];

    private readonly record struct Row(Option[] Options, double Centre, double Step, double Top, double HalfWidth, double Bottom, Func<Option, string> Detail, bool Tiers = false, double Width = BadgeWidth);

    public static bool HasContent(LiveState? state, CompGuide[] guides) => state?.Status switch
    {
        "arena-draft" or "arena-mulligan" or "arena-game" => ArenaStage.HasContent(state),
        "hero-select" or "trinket-offer" or "power-offer" or "playing" or "starting" or "idle" or "finished" => guides.Length > 0 || RowOf(state, 1920) != null || state.HeroInfo != null,
        "timewarp-offer" => state.Timewarp is { Options.Length: > 0 },
        _ => false,
    };

    private static Row? RowOf(LiveState state, double frameWidth) => state.Status switch
    {
        "hero-select" when state.Heroes is { Length: > 0 } => new Row(
            state.Heroes, frameWidth / 2 + HeroRowOffset, HeroStep, HeroBadgeTop, HeroHalfWidth, HeroBottom,
            o => $"Top 4 {Percent(o.Top4)}   Wins {Percent(o.Win)}"),
        "trinket-offer" when state.Trinket is { Options.Length: > 0 } => new Row(
            state.Trinket.Options, frameWidth / 2 + TrinketRowOffset, TrinketStep, TrinketBadgeTop, TrinketHalfWidth, TrinketBottom,
            TrinketDetail, Tiers: true),
        // Sir Finley's offer of other heroes' powers: each stands for its own hero, so it shows that hero's numbers and tier.
        "power-offer" when state.Powers is { Length: > 0 } => new Row(
            state.Powers, frameWidth / 2 + PowerRowOffset, PowerStep, TrinketBadgeTop, PowerHalfWidth, PowerBottom,
            o => o.Hero ?? "Not a hero's own power", Tiers: true, Width: PowerBadgeWidth),
        _ => null,
    };

    /// <summary>The game count only earns its space when it is low enough to make you doubt the number.</summary>
    private static string TrinketDetail(Option option)
    {
        var picked = $"Picked {(option.Pick is null ? "–" : Percent(option.Pick * 100))}";
        return option.Games < FewGames ? $"{picked}   {Compact(option.Games)} {(option.Games == 1 ? "game" : "games")}" : picked;
    }

    private static double CardCentre(Row row, Option option)
    {
        var slot = option.Slot ?? Array.IndexOf(row.Options, option);
        return row.Centre + (slot - (row.Options.Length - 1) / 2.0) * row.Step;
    }

    /// <summary>Test aid: the hover key for an offered card by its position on screen.</summary>
    public static string? OfferAtSlot(LiveState state, int slot)
    {
        if (state.Status == "timewarp-offer") return state.Timewarp?.Options.Any(o => o.Slot == slot) == true ? TimewarpHover + slot : null;
        var id = (state.Heroes ?? state.Trinket?.Options ?? state.Powers)?.FirstOrDefault(o => o.Slot == slot)?.Id;
        return id == null ? null : OfferHover + id;
    }

    public static string CompKey(string id) => CompHover + id;

    /// <summary>The tier list's order is kept with the saved panel positions, as a point whose X is the <see cref="CompSort"/>.</summary>
    public const string SortKey = "comp-sort";
    private const string SortHover = "sort:";

    private static string SortZone(CompSort sort) => SortHover + sort.ToString().ToLowerInvariant();

    /// <summary>The order a clicked column name asks for, or null when the click was elsewhere.</summary>
    public static CompSort? SortOf(string? key) =>
        key?.StartsWith(SortHover) == true && Enum.TryParse<CompSort>(key[SortHover.Length..], ignoreCase: true, out var sort) ? sort : null;

    public static CompSort SavedSort(IReadOnlyDictionary<string, Point> positions) =>
        positions.TryGetValue(SortKey, out var saved) && Enum.IsDefined(typeof(CompSort), (int)saved.X) ? (CompSort)(int)saved.X : CompSort.Tier;

    /// <summary>True while the cursor is somewhere that keeps the tier list open.</summary>
    public static bool KeepsListOpen(string? hover) =>
        hover is TabKey or ListHover or GuideKey or CloseKey || hover?.StartsWith(CompHover) == true || hover?.StartsWith(BoardHover) == true
        || hover?.StartsWith(SortHover) == true;

    private static Rect Shifted(Rect area, double centre) => new(centre + area.X, area.Y, area.Width, area.Height);

    private static Point Clamped(Point point, double width, double height, double frameWidth) => new(
        Math.Clamp(point.X, EdgeGap, Math.Max(EdgeGap, frameWidth - width - EdgeGap)),
        Math.Clamp(point.Y, EdgeGap, Math.Max(EdgeGap, FrameHeight - height - EdgeGap)));

    public static (Canvas Canvas, Layout Layout) Build(LiveState state, CompGuide[] guides, double frameWidth, string? hover, IReadOnlyDictionary<string, Point> positions, Pins pins, SkipView skip = default)
    {
        var canvas = new Canvas { Width = frameWidth, Height = FrameHeight };
        var layout = new Layout();
        // Arena has its own advice; the Battlegrounds tier list has no place on its screens.
        if (state.Arena is { } arena)
        {
            ArenaStage.Build(canvas, layout, arena, frameWidth, hover, positions);
            return (canvas, layout);
        }
        var tribesKnown = state.Lobby is { Length: > 0 };
        Action? placeHanging = null;

        if (RowOf(state, frameWidth) is { } row)
        {
            foreach (var option in row.Options)
            {
                var centre = CardCentre(row, option);
                var badge = Badge(option, row.Detail(option), row.Width);
                Canvas.SetLeft(badge, centre - row.Width / 2);
                Canvas.SetTop(badge, row.Top);
                canvas.Children.Add(badge);
                // The badge has no room left for the tier, so it sits on a tab just above, lined up with the badge's left edge.
                if (row.Tiers)
                {
                    var tab = TierTab(option.Tier);
                    Canvas.SetLeft(tab, centre - row.Width / 2);
                    Canvas.SetTop(tab, row.Top - TierTabHeight + TierTabOverlap);
                    canvas.Children.Add(tab);
                }
                layout.Zones.Add((new Rect(centre - row.HalfWidth, row.Top, row.HalfWidth * 2, row.Bottom - row.Top), OfferHover + option.Id));
            }
            if (hover?.StartsWith(OfferHover) == true && row.Options.FirstOrDefault(o => OfferHover + o.Id == hover) is { } hovered)
            {
                var title = hovered.Hero is { } hero ? $"{hovered.Name}, {hero}'s power" : hovered.Name;
                // The box sits above the tier tabs when the screen leaves room. A tall one still covers them, so it repeats the tier in its heading.
                var above = row.Tiers ? row.Top - TierTabHeight + TierTabOverlap - 2 : row.Top - EdgeGap;
                PlaceAbove(canvas, HoverBox(title, hovered.Tips, hovered.Comps, tribesKnown, hovered.Mine, row.Tiers, hovered.Tier), HoverBoxWidth, CardCentre(row, hovered), FrameHeight - above, frameWidth);
            }
        }
        else if (state.Status == "timewarp-offer" && state.Timewarp is { Options.Length: > 0 } timewarp)
        {
            PlaceTimewarp(canvas, layout, timewarp, frameWidth / 2, hover);
        }
        else if (state.Status == "playing" && state.HeroInfo is { } info)
        {
            var centre = frameWidth / 2;
            layout.Zones.Add((Shifted(HeroPortrait, centre), HeroHover));
            layout.Zones.Add((Shifted(HeroPower, centre), HeroHover));
            if (info.Trinkets is { Length: > 0 }) layout.Zones.Add((Shifted(TrinketSockets, centre), TrinketsHover));

            var collapsed = positions.ContainsKey(CollapsedKey);
            var panel = GamePanel(state, collapsed, hover == CollapseKey);
            panel.Measure(new Size(PanelWidth, double.PositiveInfinity));
            var height = panel.DesiredSize.Height;
            var fallback = new Point(frameWidth - PanelWidth - EdgeGap, FrameHeight - PanelBottomGap - height);
            var where = Clamped(positions.TryGetValue(PanelKey, out var saved) ? saved : fallback, PanelWidth, height, frameWidth);
            Canvas.SetLeft(panel, where.X);
            Canvas.SetTop(panel, where.Y);
            canvas.Children.Add(panel);
            layout.Anchors[PanelKey] = where;
            layout.Grips.Add((new Rect(where.X, where.Y, PanelWidth, GripHeight), PanelKey));
            layout.Zones.Add((new Rect(where.X + PanelWidth - 1 - PanelPaddingX - GripColumn - CollapseColumn, where.Y, CollapseColumn, GripHeight), CollapseKey));

            // These hang off the panel instead of sitting in it, so something appearing never shifts what you were reading.
            placeHanging = () => PlaceHanging(canvas, state, info.ShopPicks, skip, collapsed, where, height, layout.ListArea);

            if (state.Tavern is { Minions.Length: > 0 } tavern) PlaceTavern(canvas, layout, tavern, centre, hover, state.Bracket);
            if (hover == HeroHover) PlaceAbove(canvas, HoverBox(info.Name, info.Tips, info.Comps, tribesKnown, info.Mine), HoverBoxWidth, centre + 50, GameBoxBottom, frameWidth);
            if (hover == TrinketsHover && info.Trinkets is { Length: > 0 } trinkets) PlaceAbove(canvas, TrinketsBox(trinkets, tribesKnown), TrinketsBoxWidth, centre - 180, GameBoxBottom, frameWidth);
        }

        if (guides.Length > 0) PlaceTierList(canvas, layout, guides, frameWidth, hover, positions, pins, state);
        placeHanging?.Invoke(); // last, so the tier list can never cover them
        return (canvas, layout);
    }

    private static string TavernLabel(TavernMinion minion) => minion switch
    {
        { Key: not null } => "Key card",
        { Core: 1 } => "Core card",
        { Core: > 1 } => $"Core in {minion.Core}",
        { Fits: 1 } => "1 build",
        _ => $"{minion.Fits} builds",
    };

    /// <summary>
    /// A tag under each of Bob's minions that belongs to a comp in this lobby: gold for a key card of yours, plain for the rest.
    /// Tags take no clicks, so buying is untouched; resting the cursor on one names the builds it fits.
    /// </summary>
    private static void PlaceTavern(Canvas canvas, Layout layout, Tavern tavern, double centre, string? hover, int? bracket)
    {
        double SlotCentre(int slot) => centre + ShopRowOffset + (slot - (tavern.Size - 1) / 2.0) * ShopStep;
        foreach (var minion in tavern.Minions.Where(m => m.Fits > 0 || m.Key != null))
        {
            var key = minion.Key != null;
            var label = Text(TavernLabel(minion), 15, key ? Ink : minion.Core > 0 ? Chalk : ChalkDim, key || minion.Core > 0 ? FontWeights.SemiBold : FontWeights.Normal);
            label.VerticalAlignment = VerticalAlignment.Center;
            label.HorizontalAlignment = HorizontalAlignment.Center;
            var tag = new Border
            {
                Height = ShopTagHeight,
                Padding = new Thickness(10, 0, 10, 1),
                CornerRadius = new CornerRadius(ShopTagHeight / 2),
                Background = key ? Gold : Surface,
                BorderBrush = key ? Gold : minion.Core > 0 ? Chalk : Hairline,
                BorderThickness = new Thickness(key ? 0 : 1),
                Child = label,
            };
            tag.Measure(new Size(double.PositiveInfinity, ShopTagHeight));
            var width = Math.Min(tag.DesiredSize.Width, ShopStep - 6);
            var x = SlotCentre(minion.Slot);
            Canvas.SetLeft(tag, x - width / 2);
            Canvas.SetTop(tag, ShopTagTop);
            canvas.Children.Add(tag);
            layout.Zones.Add((new Rect(x - width / 2 - 4, ShopTagTop - 4, width + 8, ShopTagHeight + 8), ShopHover + minion.Slot));
        }

        if (hover?.StartsWith(ShopHover) != true || !int.TryParse(hover[ShopHover.Length..], out var hovered)) return;
        if (tavern.Minions.FirstOrDefault(m => m.Slot == hovered) is not { } shown) return;
        PlaceAbove(canvas, TavernBox(shown, bracket), ShopBoxWidth, SlotCentre(shown.Slot), FrameHeight - ShopRowTop + EdgeGap, canvas.Width);
    }

    /// <summary>
    /// A badge over each Timewarped card you can buy: its tier against the other Timewarped cards of its tavern tier, and
    /// the average finish of players who bought it. A card you can no longer afford keeps its place in the row but gets none.
    /// Badges take no clicks; resting the cursor on one spells out the verdict and how many plays it rests on.
    /// </summary>
    private static void PlaceTimewarp(Canvas canvas, Layout layout, TimewarpOffer offer, double centre, string? hover)
    {
        var size = Math.Max(offer.Size ?? 0, offer.Options.Length);
        double SlotCentre(int slot) => centre + ShopRowOffset + (slot - (size - 1) / 2.0) * ShopStep;
        foreach (var option in offer.Options)
        {
            var slot = option.Slot ?? Array.IndexOf(offer.Options, option);
            if (slot < 0) continue;
            var x = SlotCentre(slot) - TimewarpBadgeWidth / 2;
            var badge = TimewarpBadge(option);
            Canvas.SetLeft(badge, x);
            Canvas.SetTop(badge, TimewarpBadgeTop);
            canvas.Children.Add(badge);
            layout.Zones.Add((new Rect(x, TimewarpBadgeTop, TimewarpBadgeWidth, TimewarpBadgeHeight), TimewarpHover + slot));
        }

        if (hover?.StartsWith(TimewarpHover) != true || !int.TryParse(hover[TimewarpHover.Length..], out var hovered)) return;
        if (offer.Options.FirstOrDefault(o => o.Slot == hovered) is not { } shown) return;
        PlaceAbove(canvas, TimewarpBox(shown), TimewarpBoxWidth, SlotCentre(hovered), FrameHeight - TimewarpBadgeTop + EdgeGap, canvas.Width);
    }

    private static string TimewarpVerdict(Option option) => option.Verdict switch
    {
        "best" => "Best pick",
        "close" => "Too close", // the gap would not fit; the hover box gives it
        "weaker" => $"{Place(option.Gap)} worse",
        _ => "No stats yet",
    };

    /// <summary>Gold for the best pick and an outline for one too close to call, as on the hero and trinket badges.</summary>
    private static Border TimewarpBadge(Option option)
    {
        var best = option.Verdict == "best";
        var close = option.Verdict == "close";
        var main = best ? Ink : Chalk;

        var chip = TierChip(option.Tier, TimewarpChip);
        chip.VerticalAlignment = VerticalAlignment.Center;
        chip.Margin = new Thickness(0, 0, 7, 0);

        var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        var number = Text(Place(option.Est), 21, main, FontWeights.Bold);
        number.LineHeight = 22;
        words.Children.Add(number);
        words.Children.Add(Text(TimewarpVerdict(option), 13, best ? InkSoft : ChalkDim, best ? FontWeights.SemiBold : FontWeights.Normal));

        var row = new Grid { Margin = new Thickness(8, 0, 6, 0) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(words, 1);
        row.Children.Add(chip);
        row.Children.Add(words);

        var plate = Plate(TimewarpBadgeWidth, TimewarpBadgeHeight, best || close ? Gold : Hairline, close ? 2 : 1, best ? Gold : null);
        plate.Child = row;
        return plate;
    }

    private static Border TimewarpBox(Option option)
    {
        var stack = new StackPanel();
        stack.Children.Add(Title(option.Name ?? option.Id, 22));
        var tier = option.Tier != null ? $"Tier {option.Tier}" : option.Games > 0 ? "Too few plays to rank" : "Not played yet";
        stack.Children.Add(Text(tier, 16, Chalk, FontWeights.SemiBold));
        if (option.Est != null)
        {
            var finish = $"Buyers finished {Place(option.Est)} on average";
            stack.Children.Add(Wrapped(option.Verdict switch
            {
                "best" => $"{finish}, the best on offer.",
                "close" => $"{finish}, {Place(option.Gap)} behind the best: too close to call.",
                _ => $"{finish}, {Place(option.Gap)} places worse than the best.",
            }, 15, Chalk));
        }
        var plays = option.Games > 0 ? $"{Compact(option.Games)} {(option.Games == 1 ? "play" : "plays")} at your rating" : "No plays at your rating yet";
        var foot = Small($"{plays}. Ranked against the other Timewarped cards of its tavern tier.");
        foot.TextTrimming = TextTrimming.None;
        foot.TextWrapping = TextWrapping.Wrap;
        foot.Margin = new Thickness(0, 6, 0, 0);
        stack.Children.Add(foot);
        return Panel(stack, TimewarpBoxWidth, Gold);
    }

    private static Border TavernBox(TavernMinion minion, int? bracket)
    {
        var stack = new StackPanel();
        var heading = new Grid();
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        heading.Children.Add(Title(minion.Name, 25));
        if (minion.Tier != null)
        {
            var tier = Small($"Tier {minion.Tier}");
            tier.VerticalAlignment = VerticalAlignment.Center;
            tier.Margin = new Thickness(10, 0, 0, 0);
            Grid.SetColumn(tier, 1);
            heading.Children.Add(tier);
        }
        stack.Children.Add(heading);

        if (minion.Key != null) stack.Children.Add(Text($"Key card for {minion.Key}", 16.5, Gold, FontWeights.SemiBold));
        if (minion.Owned) stack.Children.Add(Small("You already have one on your board"));

        stack.Children.Add(Section("Builds in this lobby", 8));
        foreach (var build in minion.Builds ?? [])
        {
            var row = new Grid { Margin = new Thickness(0, 3, 0, 0) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var chip = TierChip(build.Tier, 22);
            chip.Margin = new Thickness(0, 0, 9, 0);
            row.Children.Add(chip);
            var name = Text(build.Yours ? $"{build.Name}, yours" : build.Name, 16, Chalk, build.Yours ? FontWeights.SemiBold : FontWeights.Normal);
            name.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(name, 1);
            row.Children.Add(name);
            var role = Text(build.Core ? "Core" : "Addon", 15, build.Core ? Chalk : ChalkDim, build.Core ? FontWeights.SemiBold : FontWeights.Normal);
            role.VerticalAlignment = VerticalAlignment.Center;
            role.Margin = new Thickness(10, 0, 0, 0);
            Grid.SetColumn(role, 2);
            row.Children.Add(role);
            stack.Children.Add(row);
        }

        // Played-in-games is not caused-by, so this stays a footnote, never a pick.
        if (minion.Impact is { } impact && Math.Abs(impact) >= 0.05)
        {
            var who = bracket is null or 100 ? "all players" : $"the top {bracket}%";
            var note = Wrapped($"Games where it was played finished {Math.Abs(impact).ToString("0.00", CultureInfo.InvariantCulture)} places {(impact < 0 ? "better" : "worse")} on average, for {who}.", 15, ChalkDim);
            note.Margin = new Thickness(0, 9, 0, 0);
            stack.Children.Add(note);
        }
        return Panel(stack, ShopBoxWidth);
    }

    private static void PlaceAbove(Canvas canvas, Border box, double width, double centre, double bottom, double frameWidth)
    {
        box.Measure(new Size(width, double.PositiveInfinity));
        Canvas.SetLeft(box, Math.Clamp(centre - width / 2, EdgeGap, Math.Max(EdgeGap, frameWidth - width - EdgeGap)));
        Canvas.SetBottom(box, Math.Min(bottom, Math.Max(EdgeGap, FrameHeight - box.DesiredSize.Height - EdgeGap))); // never off the top of the screen
        canvas.Children.Add(box);
    }

    private static string VerdictText(Option option) => option.Verdict switch
    {
        "best" => "Best pick",
        "close" => $"Too close, {Place(option.Gap)} off",
        "weaker" => $"{Place(option.Gap)} places worse",
        "locked" => "Locked",
        _ => "No stats yet",
    };

    /// <summary>The favourite is a solid gold plate. Anything too close to call keeps a gold outline, because it is also a fine pick.</summary>
    private static Border Badge(Option option, string detail, double width = BadgeWidth)
    {
        var best = option.Verdict == "best";
        var close = option.Verdict == "close";
        var locked = option.Verdict == "locked";
        var main = best ? Ink : locked ? ChalkDim : Chalk;
        var soft = best ? InkSoft : ChalkDim;

        var number = Text(Place(option.Est), 40, main, FontWeights.Bold);
        number.LineHeight = 44;
        number.VerticalAlignment = VerticalAlignment.Center;
        number.Margin = new Thickness(0, 0, 10, 0);

        var verdict = new StackPanel { Orientation = Orientation.Horizontal };
        if (locked)
        {
            var icon = LockIcon(ChalkDim);
            icon.Margin = new Thickness(0, 0, 6, 0);
            verdict.Children.Add(icon);
        }
        verdict.Children.Add(Text(VerdictText(option), 18.5, main, best ? FontWeights.Bold : FontWeights.SemiBold));

        var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        words.Children.Add(verdict);
        words.Children.Add(Text(detail, 15, soft, best ? FontWeights.SemiBold : FontWeights.Normal));

        var row = new Grid { Margin = new Thickness(12, 0, 7, 0) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(number, 0);
        Grid.SetColumn(words, 1);
        row.Children.Add(number);
        row.Children.Add(words);

        var plate = Plate(width, BadgeHeight, best || close ? Gold : Hairline, close ? 2 : 1, best ? Gold : null);
        plate.Child = row;
        if (locked) plate.Opacity = 0.8;
        return plate;
    }

    /// <summary>Shortens a tip at a sentence or word boundary so the box always fits above the cards.</summary>
    private static string Clip(string text)
    {
        if (text.Length <= HoverTipLength) return text;
        var cut = text[..HoverTipLength];
        var sentence = cut.LastIndexOfAny(['.', '!', '?']);
        if (sentence > HoverTipLength / 2) return cut[..(sentence + 1)];
        return $"{cut[..cut.LastIndexOf(' ')]}…";
    }

    private static string GuideAge(string prefix, string? date) =>
        DateTime.TryParse(date, CultureInfo.InvariantCulture, DateTimeStyles.None, out var when)
            ? $"{prefix} {when.ToString("MMM yyyy", CultureInfo.InvariantCulture)}"
            : "";

    private static void AddComps(StackPanel stack, CompInfo[] comps, bool withCards)
    {
        foreach (var comp in comps)
        {
            stack.Children.Add(CompRow($"{Place(comp.Est)}   {comp.Name}", comp.Rating));
            if (withCards && comp.Core is { Length: > 0 })
            {
                var cards = Small(string.Join(", ", comp.Core));
                cards.Margin = new Thickness(0, 0, 0, 4);
                stack.Children.Add(cards);
            }
        }
    }

    private static Border HoverBox(string? name, Tip[]? tips, CompInfo[]? comps, bool tribesKnown, OwnRecord? mine, bool withTier = false, string? tier = null)
    {
        var howTo = new StackPanel();
        howTo.Children.Add(Section("How to play", 4));
        if (tips is { Length: > 0 })
        {
            howTo.Children.Add(Wrapped(Clip(tips[0].Text), 17, Chalk));
            var age = Small(GuideAge("Tip from", tips[0].Date));
            age.Margin = new Thickness(0, 4, 0, 0);
            howTo.Children.Add(age);
        }
        else
        {
            howTo.Children.Add(Small("No community tip for this one yet"));
        }

        var best = new StackPanel();
        if (comps is { Length: > 0 })
        {
            // Bob's shop is what reveals the tribes, so before the first shop every comp is still possible.
            best.Children.Add(Section(tribesKnown ? "Best comps in this lobby" : "Best comps, if their tribe is in", 4));
            AddComps(best, comps.Take(3).ToArray(), withCards: true);
        }

        // Two columns, because the strip above the choice cards is wide but not tall.
        var columns = new Grid();
        columns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        columns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(24) });
        columns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetColumn(howTo, 0);
        Grid.SetColumn(best, 2);
        columns.Children.Add(howTo);
        columns.Children.Add(best);

        var heading = new Grid();
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        heading.Children.Add(Title(name ?? "", 28));
        if (withTier)
        {
            var tab = TierTab(tier);
            tab.VerticalAlignment = VerticalAlignment.Center;
            tab.Margin = new Thickness(12, 0, 0, 0);
            Grid.SetColumn(tab, 1);
            heading.Children.Add(tab);
        }
        if (mine != null)
        {
            var record = Text($"You: {Place(mine.Avg)} in {mine.Games} {(mine.Games == 1 ? "game" : "games")}", 16, Chalk, FontWeights.SemiBold);
            record.VerticalAlignment = VerticalAlignment.Center;
            record.Margin = new Thickness(12, 0, 0, 0);
            Grid.SetColumn(record, 2);
            heading.Children.Add(record);
        }

        var stack = new StackPanel();
        stack.Children.Add(heading);
        stack.Children.Add(columns);
        return Panel(stack, HoverBoxWidth);
    }

    private static Border TrinketsBox(PickedTrinket[] trinkets, bool tribesKnown)
    {
        var stack = new StackPanel();
        foreach (var (trinket, index) in trinkets.Select((t, i) => (t, i)))
        {
            if (index > 0) stack.Children.Add(Divider());
            var name = Title(trinket.Name, 24);
            if (index > 0) name.Margin = new Thickness(0, 8, 0, 0);
            stack.Children.Add(name);
            if (trinket.Tips is { Length: > 0 } tips)
            {
                stack.Children.Add(Wrapped(Clip(tips[0].Text), 17, Chalk));
                stack.Children.Add(Small(GuideAge("Tip from", tips[0].Date)));
            }
            else
            {
                stack.Children.Add(Small("No community tip for this one yet"));
            }
            if (trinket.Comps is { Length: > 0 } comps)
            {
                stack.Children.Add(Section(tribesKnown ? "Works with, in this lobby" : "Works with", 6));
                AddComps(stack, comps, withCards: false);
            }
        }
        return Panel(stack, TrinketsBoxWidth);
    }

    /// <summary>On pace is a neutral verdict, so it reads in chalk; only ahead and behind get a colour.</summary>
    private static Brush PaceBrush(string? pace) => pace is "On pace" or "Even" ? Chalk : VerdictBrush(pace);

    /// <summary>The header carries the two facts worth a glance, so it still answers when the panel is folded away.</summary>
    private static Grid PanelHeader(LiveState state, bool collapsed, bool collapseHovered)
    {
        var pace = state.HeroInfo!.Pace;
        var header = new Grid { Height = PanelHeaderRow };
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(CollapseColumn) });
        header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(GripColumn) });

        var turn = Text($"Turn {Math.Max(state.Turn, 1)}", 21, Chalk, FontWeights.Bold);
        turn.VerticalAlignment = VerticalAlignment.Center;
        header.Children.Add(turn);

        if (pace != null)
        {
            var word = Text(pace, 18, PaceBrush(pace), FontWeights.SemiBold);
            word.VerticalAlignment = VerticalAlignment.Center;
            word.Margin = new Thickness(10, 1, 0, 0);
            Grid.SetColumn(word, 1);
            header.Children.Add(word);
        }

        var chevron = ChevronIcon(collapsed, collapseHovered ? Chalk : ChalkDim);
        Grid.SetColumn(chevron, 2);
        header.Children.Add(chevron);

        var grip = GripIcon();
        grip.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetColumn(grip, 3);
        header.Children.Add(grip);
        return header;
    }

    private static void AddPace(StackPanel stack, HeroInfo info)
    {
        if (info.Pace == null || info.YourBoard is not > 0 || info.YourBoardAverage is not > 0) return;
        var gauge = Gauge(info.YourBoard.Value / info.YourBoardAverage.Value, PaceBrush(info.Pace), PanelWidth - PanelPaddingX * 2 - 2);
        gauge.Margin = new Thickness(0, 5, 0, 3);
        stack.Children.Add(gauge);
        stack.Children.Add(Small($"Last fight {Whole(info.YourBoard)}, average {Whole(info.YourBoardAverage)}"));
    }

    private static void AddBenchmarks(StackPanel stack, HeroInfo info)
    {
        if (info.BoardNow == null && info.CombatNow == null) return;
        stack.Children.Add(Divider());
        var columns = new UniformGrid { Rows = 1, Margin = new Thickness(0, 7, 0, 0) };
        void Add(string value, string label)
        {
            var cell = new StackPanel();
            cell.Children.Add(Text(value, 20, Chalk, FontWeights.Bold));
            cell.Children.Add(Small(label));
            columns.Children.Add(cell);
        }
        if (info.BoardNow != null) Add(Whole(info.BoardNow), "Avg board");
        if (info.BoardNext != null) Add(Whole(info.BoardNext), "Next turn");
        if (info.CombatNow != null) Add(Percent(info.CombatNow), "Fights won");
        stack.Children.Add(columns);
    }

    private static Brush OddsBrush(string odds) => odds switch { "favoured" => Blue, "underdog" => Ember, _ => ChalkDim };

    /// <summary>
    /// Bob's Buddy's chance of winning each of your fights from turn 2, one bar each, their average, and how often
    /// your own games with early fights like these made the top 4.
    /// </summary>
    private static void AddEarlyFights(StackPanel stack, EarlyFights early)
    {
        stack.Children.Add(Divider());
        var behind = early.Verdict == "behind";
        var verdictBrush = early.Verdict == null ? Chalk : behind ? Ember : Blue;
        var heading = Split("Early fights", 15, ChalkDim, FontWeights.SemiBold, $"{early.Score}% win chance", verdictBrush, FontWeights.SemiBold);
        heading.Margin = new Thickness(0, 7, 0, 0);
        stack.Children.Add(heading);

        var bars = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 6, 0, 4) };
        foreach (var fight in early.Fights)
        {
            bars.Children.Add(new Border
            {
                Width = 24,
                Height = 8,
                CornerRadius = new CornerRadius(4),
                Background = OddsBrush(fight.Odds),
                Margin = new Thickness(bars.Children.Count == 0 ? 0 : 5, 0, 0, 0),
            });
        }
        stack.Children.Add(bars);
        if (early.Top4 is { } top4) stack.Children.Add(Split("Top 4 chance", 15, ChalkDim, FontWeights.Normal, $"{top4}%", verdictBrush, FontWeights.SemiBold));
        switch (early.Verdict)
        {
            case "behind":
                stack.Children.Add(Text("Like your bottom-4 games", 15.5, Ember, FontWeights.SemiBold));
                break;
            case "fine":
                stack.Children.Add(Text("Like your top-4 games", 15.5, Chalk, FontWeights.Normal));
                break;
            default:
                // The top-4 chance already speaks from the first fight; the verdict joins it from the third.
                if (early.Top4 == null) stack.Children.Add(Small("A verdict after 3 fights"));
                break;
        }
    }

    private static string LossesLeft(int spare) => spare switch
    {
        0 => "A loss at the damage cap could knock you out.",
        1 => "Your health is sure to survive 1 more loss.",
        _ => $"Your health is sure to survive {spare} more losses.",
    };

    /// <summary>Ember like Hold the level: it asks you to stop greeding, which is the opposite of "take this".</summary>
    private static Border EarlyWarningPlate(EarlyFights early)
    {
        var stack = new StackPanel();
        stack.Children.Add(Text("Losing the early fights", 19, Ember, FontWeights.Bold));
        stack.Children.Add(Wrapped(early.Top4 is { } top4
            ? $"Bob's Buddy gave you a {early.Score}% win chance on average. Your games like this made top 4 {top4}% of the time."
            : $"Bob's Buddy gave you {early.Score}% on average. Half your games like this finished bottom 4.", 15.5, Chalk));
        var advice = Wrapped("Put this turn's gold into your board.", 15.5, Chalk);
        advice.FontWeight = FontWeights.SemiBold;
        advice.Margin = new Thickness(0, 4, 0, 0);
        stack.Children.Add(advice);
        if (early.Spare is { } spare)
        {
            var health = Wrapped(LossesLeft(spare), 15.5, ChalkDim);
            health.Margin = new Thickness(0, 2, 0, 0);
            stack.Children.Add(health);
        }
        var plate = Panel(stack, PanelWidth, Ember, 2);
        plate.Padding = new Thickness(13, 9, 13, 11);
        return plate;
    }

    /// <summary>The game counts the shop down on its own. What it can't say is how much gold is still in your pocket as it ends.</summary>
    private static Border GoldNudge(int gold)
    {
        var row = Split($"{gold} gold unspent", 18, Ember, FontWeights.Bold, "shop ending", ChalkDim, FontWeights.Normal);
        var plate = Panel(row, PanelWidth, Ember, 2);
        plate.Padding = new Thickness(13, 8, 13, 9);
        return plate;
    }

    private static void AddCurrentComp(StackPanel stack, LiveState state)
    {
        var current = state.HeroInfo!.Current;
        stack.Children.Add(Divider());
        stack.Children.Add(Section("Your comp", 7));
        if (current == null)
        {
            stack.Children.Add(Text("No clear comp yet", 16, Chalk, FontWeights.Normal));
            return;
        }
        stack.Children.Add(CompRow($"{Place(current.Avg)}   {current.Name}", current.Rating, 16.5));
        if (current.Total == 0) return;

        var progress = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 4, 0, 2) };
        progress.Children.Add(Pips(current.Have, current.Total));
        var count = Small($"{current.Have} of {current.Total} key cards");
        count.Margin = new Thickness(8, 0, 0, 0);
        count.VerticalAlignment = VerticalAlignment.Center;
        progress.Children.Add(count);
        stack.Children.Add(progress);

        foreach (var card in current.NeedCards ?? [])
        {
            var selling = state.ShopCards?.Contains(card.Id) == true;
            var row = new Grid { Margin = new Thickness(0, 3, 0, 0) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.Children.Add(Portrait(card.Id, 28, selling ? Gold : null, selling ? 2.5 : 1.5));
            var name = Text(card.Name, 16, selling ? Gold : Chalk, selling ? FontWeights.SemiBold : FontWeights.Normal);
            name.VerticalAlignment = VerticalAlignment.Center;
            name.Margin = new Thickness(8, 0, 0, 0);
            Grid.SetColumn(name, 1);
            row.Children.Add(name);
            stack.Children.Add(row);
        }
    }

    /// <summary>The tribes are what filters the tier list, so they are named at the top of it.</summary>
    private static string LobbyHeading(LiveState state)
    {
        var names = (state.Lobby ?? []).Select(id => state.Tribes?.FirstOrDefault(t => t.Id == id)?.Name).OfType<string>().Order().ToArray();
        if (names.Length == 0) return "All comps, tribes not known yet";
        var unseen = state.LobbySize - names.Length;
        return unseen > 0 ? $"Lobby so far: {string.Join(", ", names)}, {unseen} more to find" : $"Lobby: {string.Join(", ", names)}";
    }

    private static StackPanel HideHint()
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 9, 0, 0) };
        var cap = Keycap("F8");
        cap.Margin = new Thickness(0, 0, 5, 0);
        row.Children.Add(cap);
        var label = Small("Hide");
        label.VerticalAlignment = VerticalAlignment.Center;
        row.Children.Add(label);
        return row;
    }

    private static Border GamePanel(LiveState state, bool collapsed, bool collapseHovered)
    {
        var info = state.HeroInfo!;
        var stack = new StackPanel();
        stack.Children.Add(PanelHeader(state, collapsed, collapseHovered));
        if (collapsed) return Panel(stack, PanelWidth);

        AddPace(stack, info);
        AddBenchmarks(stack, info);
        if (state.Early is { } early) AddEarlyFights(stack, early);
        AddCurrentComp(stack, state);

        stack.Children.Add(Divider());
        stack.Children.Add(Section("Best for your hero", 7));
        if (info.Comps is { Length: > 0 } comps)
        {
            foreach (var comp in comps.Take(3)) stack.Children.Add(CompRow($"{Place(comp.Est)}   {comp.Name}", comp.Rating));
        }
        else
        {
            stack.Children.Add(Wrapped("Your shop hasn't shown enough tribes yet", 15, ChalkDim));
        }

        stack.Children.Add(HideHint());
        return Panel(stack, PanelWidth);
    }

    /// <summary>Nearest the panel first, so what comes and goes most often is furthest out and never moves the rest.</summary>
    private static List<Border> HangingPlates(LiveState state, ShopPick[]? picks, SkipView skip, bool compact)
    {
        var plates = new List<Border>();
        if (skip.Notice != null) plates.Add(SkipNotice(skip.Notice));
        else if (skip is { OpenFor: { } openFor, Ready: true }) plates.Add(SkipPlate(openFor, state.ShopClock?.Left));
        var warning = state.Early is { Verdict: "behind" } early ? early : null;
        if (state.NextFight is { } fight)
        {
            plates.Add(compact ? NextFightLine(fight) : NextFightPlate(fight));
            // Both say "your board first", so one plate carries both reasons.
            if (fight.Guard is { } guard) plates.Add(HoldLevelPlate(guard, warning));
            else if (warning != null && !compact) plates.Add(EarlyWarningPlate(warning));
        }
        if (picks is { Length: > 0 }) plates.Add(ShopAlert(picks));
        // Only while the shop is on screen: during a fight the gold can't be spent yet.
        if (skip.OpenFor == null && state.ShopClock is { Left: <= GoldNudgeSeconds, Gold: >= MinionCost } clock) plates.Add(GoldNudge(clock.Gold!.Value));
        foreach (var plate in plates) plate.Measure(new Size(PanelWidth, double.PositiveInfinity));
        return plates;
    }

    private static void PlaceHanging(Canvas canvas, LiveState state, ShopPick[]? picks, SkipView skip, bool collapsed, Point panelAt, double panelHeight, Rect? listArea)
    {
        static double Total(List<Border> stack) => stack.Sum(p => p.DesiredSize.Height + AlertGap);
        bool FitsAbove(double height)
        {
            var area = new Rect(panelAt.X, panelAt.Y - height, PanelWidth, height);
            return area.Y >= EdgeGap && listArea?.IntersectsWith(area) != true;
        }

        var plates = HangingPlates(state, picks, skip, collapsed);
        // The open tier list or the top of the screen can leave too little room, and the one-line version still answers.
        if (!collapsed && !FitsAbove(Total(plates))) plates = HangingPlates(state, picks, skip, compact: true);

        var total = Total(plates);
        var above = FitsAbove(total) || panelAt.Y + panelHeight + total > FrameHeight - EdgeGap;
        var y = above ? panelAt.Y : panelAt.Y + panelHeight + AlertGap;
        foreach (var plate in plates)
        {
            var height = plate.DesiredSize.Height;
            if (above) y -= height + AlertGap;
            Canvas.SetLeft(plate, panelAt.X);
            Canvas.SetTop(plate, Math.Max(EdgeGap, y));
            canvas.Children.Add(plate);
            if (!above) y += height + AlertGap;
        }
    }

    private static string Ordinal(int place) => place switch { 1 => "1st", 2 => "2nd", 3 => "3rd", _ => $"{place}th" };

    private static string Counted(int count, string noun) => count == 1 ? $"1 {noun}" : $"{count} {noun}s";

    private static string OpponentLine(NextFight fight)
    {
        var parts = new List<string> { fight.Ghost ? "Ghost" : $"{fight.Health} health" };
        if (fight.Tier != null) parts.Add($"Tier {fight.Tier}");
        if (fight.Place != null && !fight.Ghost) parts.Add(Ordinal(fight.Place.Value));
        return string.Join(", ", parts);
    }

    private static Grid LossRow(NextFight fight)
    {
        var (text, brush, weight) = fight.Loss switch
        {
            "out" => ("you're out", Ember, FontWeights.Bold),
            "risky" => ("could knock you out", Ember, FontWeights.SemiBold),
            "capped" => ($"up to {fight.Cap} of your {fight.MyHealth}", Chalk, FontWeights.SemiBold),
            _ => ($"no cap, {fight.MyHealth} left", Chalk, FontWeights.SemiBold),
        };
        var row = Split("If you lose", 15.5, ChalkDim, FontWeights.Normal, text, brush, weight);
        row.Margin = new Thickness(0, 7, 0, 0);
        return row;
    }

    /// <summary>Through turn 7 an average is the best guide there is. After that it can only show what they played when you last met.</summary>
    private static void AddWhatToExpect(StackPanel stack, NextFight fight)
    {
        if (fight.Expected is { } expected)
        {
            var gauge = Gauge(fight.You / (double)expected, PaceBrush(fight.Verdict), PanelWidth - PanelPaddingX * 2 - 2, fight.WithGold / (double?)expected);
            gauge.Margin = new Thickness(0, 9, 0, 3);
            stack.Children.Add(gauge);
            stack.Children.Add(Text(fight.WithGold is { } reach ? $"You {Whole(fight.You)}, {Whole(reach)} with your gold" : $"You {Whole(fight.You)}", 15.5, Chalk, FontWeights.Normal));
            stack.Children.Add(Small($"Expect about {Whole(expected)} from this hero"));
            return;
        }
        if (fight.LastMet is { } met)
        {
            stack.Children.Add(Section($"Last met on turn {met.Turn}", 9));
            var cards = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 2, 0, 3) };
            foreach (var card in met.Cards)
            {
                var portrait = Portrait(card, 28);
                portrait.Margin = new Thickness(0, 0, 1, 0);
                cards.Children.Add(portrait);
            }
            stack.Children.Add(cards);
            stack.Children.Add(Small($"{Counted(met.Age, "turn")} old, expect {(met.Age >= 3 ? "far " : "")}more now"));
            return;
        }
        var none = Small(fight.Ghost ? "Plays the last board they had" : "Nothing seen of them yet");
        none.Margin = new Thickness(0, 8, 0, 0);
        stack.Children.Add(none);
    }

    private static Border NextFightPlate(NextFight fight)
    {
        var stack = new StackPanel();

        var heading = new Grid { MinHeight = 22 };
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var label = Text("Next fight", 15.5, ChalkDim, FontWeights.SemiBold);
        label.VerticalAlignment = VerticalAlignment.Center;
        heading.Children.Add(label);
        if (fight.Verdict != null)
        {
            var verdict = Text(fight.Verdict, 18, PaceBrush(fight.Verdict), FontWeights.SemiBold);
            verdict.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(verdict, 1);
            heading.Children.Add(verdict);
        }
        stack.Children.Add(heading);

        var who = new Grid { Margin = new Thickness(0, 6, 0, 0) };
        who.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        who.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        who.Children.Add(Portrait(fight.Id, 42));
        var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(10, 0, 0, 0) };
        words.Children.Add(Text(fight.Name, 17.5, Chalk, FontWeights.Bold));
        words.Children.Add(Small(OpponentLine(fight)));
        Grid.SetColumn(words, 1);
        who.Children.Add(words);
        stack.Children.Add(who);

        AddWhatToExpect(stack, fight);
        stack.Children.Add(Divider());
        stack.Children.Add(LossRow(fight));
        return Panel(stack, PanelWidth);
    }

    /// <summary>What's left when the panel is folded, or when something else needs the room.</summary>
    private static Border NextFightLine(NextFight fight)
    {
        var row = new Grid();
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(Portrait(fight.Id, 28));
        var name = Text(fight.Name, 17, Chalk, FontWeights.Bold);
        name.VerticalAlignment = VerticalAlignment.Center;
        name.Margin = new Thickness(8, 0, 8, 0);
        Grid.SetColumn(name, 1);
        row.Children.Add(name);
        if (fight.Verdict != null)
        {
            var verdict = Text(fight.Verdict, 18, PaceBrush(fight.Verdict), FontWeights.SemiBold);
            verdict.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(verdict, 2);
            row.Children.Add(verdict);
        }
        var plate = Panel(row, PanelWidth);
        plate.Padding = new Thickness(PanelPaddingX, 8, PanelPaddingX, 8);
        return plate;
    }

    /// <summary>Ember, not gold: gold means "take this", and this one means "not that".</summary>
    private static Border HoldLevelPlate(LevelGuard guard, EarlyFights? losing = null)
    {
        var stack = new StackPanel();
        stack.Children.Add(Text("Hold the level", 19, Ember, FontWeights.Bold));
        stack.Children.Add(Wrapped($"{Counted(guard.Minions, "minion")}, {Whole(guard.Stats)} stats. Expect about {Whole(guard.Expected)} next fight.", 15.5, Chalk));
        var instead = Wrapped($"Your {guard.Gold} gold buys {Counted(guard.Buys, "minion")} instead.", 15.5, ChalkDim);
        instead.Margin = new Thickness(0, 2, 0, 0);
        stack.Children.Add(instead);
        if (losing != null)
        {
            var early = Wrapped($"Your early fights averaged a {losing.Score}% win chance, like your bottom-4 games.", 15.5, ChalkDim);
            early.Margin = new Thickness(0, 2, 0, 0);
            stack.Children.Add(early);
        }
        var plate = Panel(stack, PanelWidth, Ember, 2);
        plate.Padding = new Thickness(13, 9, 13, 11);
        return plate;
    }

    /// <summary>Blue, not gold: it is a clock running, not a pick. Skipping only pays while plenty of the fight is left.</summary>
    private static Border SkipPlate(int openFor, int? left)
    {
        var stack = new StackPanel();
        stack.Children.Add(Text($"Your shop opened {openFor}s ago", 17, Chalk, FontWeights.SemiBold));
        // The game can't count this down for you: on your screen the shop hasn't started yet.
        if (left is > 0) stack.Children.Add(Small($"About {left}s of it left"));
        var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 7, 0, 0) };
        var cap = Keycap("F9");
        cap.Margin = new Thickness(0, 0, 6, 0);
        row.Children.Add(cap);
        var label = Small("Skip the rest of the fight");
        label.VerticalAlignment = VerticalAlignment.Center;
        row.Children.Add(label);
        stack.Children.Add(row);
        var plate = Panel(stack, PanelWidth, Blue);
        plate.Padding = new Thickness(13, 9, 13, 10);
        return plate;
    }

    private static Border SkipNotice(string notice)
    {
        var plate = Panel(Wrapped(notice, 15.5, Chalk), PanelWidth, Blue);
        plate.Padding = new Thickness(13, 9, 13, 10);
        return plate;
    }

    private static Border ShopAlert(ShopPick[] picks)
    {
        var rows = new StackPanel();
        foreach (var (pick, index) in picks.Select((p, i) => (p, i)))
        {
            var row = new Grid { Margin = new Thickness(0, index == 0 ? 0 : 7, 0, 0) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.Children.Add(Portrait(pick.Id, 42, Ink));
            var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(10, 0, 0, 0) };
            words.Children.Add(Text(pick.ForCurrent ? "In the shop now" : $"In the shop, for {pick.Comp}", 15, InkSoft, FontWeights.SemiBold));
            words.Children.Add(Text(pick.Name, 18.5, Ink, FontWeights.Bold));
            Grid.SetColumn(words, 1);
            row.Children.Add(words);
            rows.Children.Add(row);
        }

        var plate = Panel(rows, PanelWidth, Gold);
        plate.Background = Gold;
        plate.Padding = new Thickness(10, 8, 10, 8);
        return plate;
    }

    private static void PlaceTierList(Canvas canvas, Layout layout, CompGuide[] guides, double frameWidth, string? hover, IReadOnlyDictionary<string, Point> positions, Pins pins, LiveState state)
    {
        var fallback = new Point(frameWidth - TabWidth - EdgeGap, TabDefaultTop);
        var tabAt = Clamped(positions.TryGetValue(TabKey, out var saved) ? saved : fallback, TabWidth, TabHeight, frameWidth);
        layout.Anchors[TabKey] = tabAt;
        layout.Grips.Add((new Rect(tabAt.X, tabAt.Y, TabGripWidth, TabHeight), TabKey));
        layout.Zones.Add((new Rect(tabAt.X + TabGripWidth, tabAt.Y, TabWidth - TabGripWidth, TabHeight), TabKey));
        layout.Solid.Add(new Rect(tabAt.X, tabAt.Y, TabWidth, TabHeight));

        var open = pins.List || KeepsListOpen(hover);
        if (open) PlaceList(canvas, layout, guides, frameWidth, tabAt, hover, positions, pins, state);

        var row = new Grid();
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(TabGripWidth) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var dots = GripIcon();
        Grid.SetColumn(dots, 0);
        row.Children.Add(dots);
        var label = Text(pins.List ? "Close tiers" : "Comp tiers", 18, Chalk, FontWeights.SemiBold);
        label.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(label, 1);
        row.Children.Add(label);

        var tab = Plate(TabWidth, TabHeight, open ? Chalk : Hairline);
        tab.Child = row;
        Canvas.SetLeft(tab, tabAt.X);
        Canvas.SetTop(tab, tabAt.Y);
        canvas.Children.Add(tab);
    }

    private static void PlaceList(Canvas canvas, Layout layout, CompGuide[] guides, double frameWidth, Point tabAt, string? hover, IReadOnlyDictionary<string, Point> positions, Pins pins, LiveState state)
    {
        var yours = state.HeroInfo?.Current?.Id;
        var sort = SavedSort(positions);
        var byTier = sort == CompSort.Tier;
        CompGuide[][] groups = byTier ? TierGroups(guides) : [RankedBy(guides, sort)];

        var heading = Wrapped(LobbyHeading(state), 15, ChalkDim);
        heading.Width = ListWidth - ListPadding * 2 - 4;
        heading.Measure(new Size(heading.Width, double.PositiveInfinity));
        var headingHeight = heading.DesiredSize.Height + ListHeadGap + ListColumnsHeight + 3;

        var height = ListPadding * 2 + headingHeight + guides.Length * ListRow + (groups.Length - 1) * ListGroupGap;
        var x = Math.Clamp(tabAt.X + TabWidth - ListWidth, EdgeGap, Math.Max(EdgeGap, frameWidth - ListWidth - EdgeGap));
        var y = tabAt.Y + TabHeight + 3;
        if (y + height > FrameHeight - EdgeGap) y = Math.Max(EdgeGap, tabAt.Y - height - 3);

        var plate = Plate(ListWidth, height);
        Canvas.SetLeft(plate, x);
        Canvas.SetTop(plate, y);
        canvas.Children.Add(plate);
        layout.ListArea = new Rect(x, y, ListWidth, height);
        // Reaches back to the tab so the gap between them doesn't close the list on the way down.
        var reach = new Rect(x, Math.Min(y, tabAt.Y + TabHeight), ListWidth, height + 3);
        layout.Zones.Add((reach, ListHover));
        layout.Solid.Add(reach);

        Canvas.SetLeft(heading, x + ListPadding + 2);
        Canvas.SetTop(heading, y + ListPadding);
        canvas.Children.Add(heading);

        var bandLeft = x + ListPadding + ListTierColumn;
        var bandWidth = ListWidth - ListPadding * 2 - ListTierColumn;
        var chartWidth = bandWidth - RowBorder * 2 - ListRateWidth * 2 - ListChartGap - ListRowEnd;
        var figuresLeft = bandLeft + RowBorder + chartWidth + ListChartGap;
        var headsTop = y + ListPadding + heading.DesiredSize.Height + ListHeadGap;
        SortHead(canvas, layout, hover, sort, CompSort.Tier, "Tier", x + ListPadding, ListTierColumn, headsTop, alignRight: false);
        SortHead(canvas, layout, hover, sort, CompSort.Top4, "Top 4", figuresLeft, ListRateWidth, headsTop, alignRight: true);
        SortHead(canvas, layout, hover, sort, CompSort.First, "1st", figuresLeft + ListRateWidth, ListRateWidth, headsTop, alignRight: true);

        var rowY = y + ListPadding + headingHeight;
        foreach (var group in groups)
        {
            for (var i = 0; i < group.Length; i++)
            {
                var guide = group[i];
                // Grouped by tier, one chip heads each group. Ranked by a rate, the tiers mix, so every row carries its own.
                if (i == 0 || !byTier)
                {
                    var chip = TierChip(guide.Tier, ListTierChip);
                    Canvas.SetLeft(chip, x + ListPadding);
                    Canvas.SetTop(chip, rowY + (ListRow - ListTierChip) / 2);
                    canvas.Children.Add(chip);
                }

                var key = CompHover + guide.Id;
                layout.Zones.Add((new Rect(x, rowY, ListWidth, ListRow), key));
                var row = CompListRow(guide, hover == key || pins.Comp == guide.Id, guide.Id == yours, sort, bandWidth, chartWidth);
                Canvas.SetLeft(row, bandLeft);
                Canvas.SetTop(row, rowY);
                canvas.Children.Add(row);
                rowY += ListRow;
            }
            rowY += ListGroupGap;
        }

        // Hovering another comp previews it; the pinned guide comes back when the cursor moves away.
        var hoveredId = hover?.StartsWith(CompHover) == true ? hover[CompHover.Length..] : null;
        var shown = guides.FirstOrDefault(g => g.Id == (hoveredId ?? pins.Comp));
        if (shown == null) return;
        var pinned = shown.Id == pins.Comp;

        var (panel, boardsTop) = GuidePanel(shown, pinned, pins.Example, state);
        panel.Measure(new Size(GuideWidth, double.PositiveInfinity));
        var guideHeight = panel.DesiredSize.Height;
        var besideList = new Point(x - GuideWidth - GuideGap >= EdgeGap ? x - GuideWidth - GuideGap : x + ListWidth + GuideGap, y);
        var where = Clamped(positions.TryGetValue(GuideKey, out var saved) ? saved : besideList, GuideWidth, guideHeight, frameWidth);
        Canvas.SetLeft(panel, where.X);
        Canvas.SetTop(panel, where.Y);
        canvas.Children.Add(panel);
        layout.Anchors[GuideKey] = where;
        if (!pinned) return;

        var whole = new Rect(where.X, where.Y, GuideWidth, guideHeight);
        layout.Zones.Add((whole, GuideKey));
        layout.Solid.Add(whole);
        layout.Zones.Add((new Rect(where.X + GuideWidth - GuideCloseSize - 2, where.Y + 2, GuideCloseSize, GuideCloseSize), CloseKey));
        layout.Grips.Add((new Rect(where.X, where.Y, GuideWidth - GuideCloseSize - 4, GuideTitleHeight), GuideKey));

        var count = shown.Examples?.Length ?? 0;
        var pillsRight = where.X + GuideWidth - PanelPaddingX - 1;
        for (var i = 0; i < count && count > 1; i++)
        {
            var pillLeft = pillsRight - (count - i) * (BoardPillSize + BoardPillGap) + BoardPillGap;
            layout.Zones.Add((new Rect(pillLeft - 2, where.Y + boardsTop + BoardsHeaderGap - 2, BoardPillSize + 4, BoardPillSize + 4), BoardHover + i));
        }
    }

    private static CompGuide[][] TierGroups(CompGuide[] guides) => TierOrder.Select(t => guides.Where(g => g.Tier == t).ToArray())
        .Append(guides.Where(g => g.Tier == null || !TierOrder.Contains(g.Tier)).ToArray())
        .Where(g => g.Length > 0).ToArray();

    /// <summary>Highest rate first. Ties, and comps with no rate at the bottom, keep the tier order the list came in.</summary>
    private static CompGuide[] RankedBy(CompGuide[] guides, CompSort sort) => guides
        .Select((guide, order) => (guide, order, rate: sort == CompSort.Top4 ? guide.Top4 : guide.First))
        .OrderBy(g => g.rate == null)
        .ThenByDescending(g => g.rate ?? 0)
        .ThenBy(g => g.order)
        .Select(g => g.guide)
        .ToArray();

    /// <summary>A column name that sorts the list when clicked. The one in use is underlined in chalk; a hovered one, in hairline.</summary>
    private static void SortHead(Canvas canvas, Layout layout, string? hover, CompSort current, CompSort sort, string label, double left, double width, double top, bool alignRight)
    {
        var key = SortZone(sort);
        var chosen = sort == current;
        var hovered = hover == key;
        var name = Text(label, 15, chosen || hovered ? Chalk : ChalkDim, FontWeights.SemiBold);
        name.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        var align = alignRight ? HorizontalAlignment.Right : HorizontalAlignment.Left;
        name.HorizontalAlignment = align;
        var head = new StackPanel { Width = width };
        head.Children.Add(name);
        head.Children.Add(new Rectangle
        {
            Width = name.DesiredSize.Width,
            Height = 2,
            RadiusX = 1,
            RadiusY = 1,
            Margin = new Thickness(0, 1, 0, 0),
            HorizontalAlignment = align,
            Fill = chosen ? Chalk : hovered ? Hairline : Brushes.Transparent,
        });
        Canvas.SetLeft(head, left);
        Canvas.SetTop(head, top);
        canvas.Children.Add(head);
        layout.Zones.Add((new Rect(left - 3, top - 2, width + 6, ListColumnsHeight + 4), key));
    }

    /// <summary>
    /// One comp in the tier list, drawn as its own bar: the wash behind the name runs as far as its top-4 rate and is
    /// brighter for the part it wins outright. Every row shares the same 0 to 100%, so the list reads as one chart.
    /// </summary>
    private static Border CompListRow(CompGuide guide, bool active, bool mine, CompSort sort, double width, double chartWidth)
    {
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(chartWidth) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(ListChartGap) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(ListRateWidth) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(ListRateWidth) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(ListRowEnd) }); // keeps figures off the outline

        var chart = new Grid();
        var washHeight = ListRow - RowBorder * 2 - WashInset * 2;
        foreach (var (rate, brush) in new[] { ((double?)100, WashTrack), (guide.Top4, Wash), (guide.First, WashFirst) })
        {
            if (rate is not > 0) continue;
            chart.Children.Add(new Rectangle
            {
                Width = Math.Max(washHeight, chartWidth * Math.Min(rate.Value, 100) / 100),
                Height = washHeight,
                RadiusX = 4,
                RadiusY = 4,
                Fill = brush,
                HorizontalAlignment = HorizontalAlignment.Left,
                VerticalAlignment = VerticalAlignment.Center,
            });
        }
        // Names fit the chart with room to spare (the longest is about 165 of its ~255 units), so nothing needs trimming.
        var label = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(8, 0, 6, 0), VerticalAlignment = VerticalAlignment.Center };
        label.Children.Add(Text(guide.Name, 16, Chalk, active || mine ? FontWeights.SemiBold : FontWeights.Normal));
        if (mine)
        {
            var tag = Text("Yours", 14.5, Chalk, FontWeights.SemiBold);
            tag.Margin = new Thickness(8, 0, 0, 0);
            tag.VerticalAlignment = VerticalAlignment.Center;
            label.Children.Add(tag);
        }
        chart.Children.Add(label);
        grid.Children.Add(chart);

        foreach (var (rate, column, kind) in new[] { (guide.Top4, 2, CompSort.Top4), (guide.First, 3, CompSort.First) })
        {
            // The column the list is sorted by reads brightest. Grouped by tier, top 4 leads, as the bar's length.
            var keyed = sort == kind;
            var bright = keyed || active || mine || (sort == CompSort.Tier && kind == CompSort.Top4);
            var figure = Text(Percent(rate), 16, bright ? Chalk : ChalkDim, keyed ? FontWeights.SemiBold : FontWeights.Normal);
            figure.HorizontalAlignment = HorizontalAlignment.Right;
            figure.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(figure, column);
            grid.Children.Add(figure);
        }

        return new Border
        {
            Width = width,
            Height = ListRow,
            CornerRadius = new CornerRadius(6),
            BorderThickness = new Thickness(RowBorder),
            BorderBrush = active ? Chalk : Brushes.Transparent,
            Child = grid,
        };
    }

    /// <summary>
    /// The guide's finish bar, each figure written over the end of its own stretch: 1st place over the bright part,
    /// top 4 over the whole fill. If the two would collide, the top-4 label steps right of the other.
    /// </summary>
    private static Canvas FinishRates(CompGuide guide, double width)
    {
        const double labelHeight = 22;
        const double tick = 5;
        const double barHeight = 10;
        var canvas = new Canvas { Width = width, Height = labelHeight + tick + barHeight, Margin = new Thickness(0, 10, 0, 2) };
        var bar = FinishBar(guide.Top4, guide.First, width, barHeight);
        Canvas.SetTop(bar, labelHeight + tick);
        canvas.Children.Add(bar);

        var free = 0.0;
        foreach (var (label, rate) in new[] { ("1st place", guide.First), ("Top 4", guide.Top4) })
        {
            if (rate is not { } share) continue;
            var end = width * Math.Clamp(share / 100, 0, 1);
            var text = new StackPanel { Orientation = Orientation.Horizontal };
            var name = Text(label, 16, ChalkDim, FontWeights.Normal);
            name.VerticalAlignment = VerticalAlignment.Bottom;
            text.Children.Add(name);
            var figure = Text(Percent(share), 17, Chalk, FontWeights.SemiBold);
            figure.Margin = new Thickness(5, 0, 0, 0);
            figure.VerticalAlignment = VerticalAlignment.Bottom;
            text.Children.Add(figure);
            text.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
            var textWidth = text.DesiredSize.Width;
            var left = Math.Clamp(end - textWidth, free, Math.Max(free, width - textWidth));
            Canvas.SetLeft(text, left);
            Canvas.SetTop(text, labelHeight - text.DesiredSize.Height);
            canvas.Children.Add(text);

            var mark = new Rectangle { Width = 1.5, Height = tick - 1, Fill = label == "Top 4" ? TopFour : Blue };
            Canvas.SetLeft(mark, Math.Clamp(end - 1.5, 0, width - 1.5));
            Canvas.SetTop(mark, labelHeight);
            canvas.Children.Add(mark);
            free = left + textWidth + 18;
        }
        return canvas;
    }

    private static CardMark MarkOf(string id, LiveState state)
    {
        if (state.OwnedCards?.Contains(id) == true) return CardMark.Owned;
        return state.ShopCards?.Contains(id) == true ? CardMark.InShop : CardMark.None;
    }

    private static WrapPanel Cards(IEnumerable<CardRef> cards, double portraitWidth, double portraitHeight, double slotWidth, LiveState state)
    {
        var wrap = new WrapPanel();
        foreach (var card in cards)
        {
            var minion = Minion(card.Id, card.Name, portraitWidth, portraitHeight, slotWidth, mark: MarkOf(card.Id, state));
            minion.Margin = new Thickness(0, 2, 2, 6);
            wrap.Children.Add(minion);
        }
        return wrap;
    }

    private static string ExampleCaption(ExampleBoard example)
    {
        var parts = new List<string>();
        if (example.Hero != null) parts.Add(example.Hero);
        if (example.Turn != null) parts.Add($"turn {example.Turn}");
        if (example.Mmr != null) parts.Add($"{Whole(example.Mmr)} MMR");
        return string.Join(", ", parts);
    }

    private static StackPanel ExampleBoards(ExampleBoard[] examples, bool pinned, int selected)
    {
        var index = pinned ? Math.Clamp(selected, 0, examples.Length - 1) : 0;
        var boards = new StackPanel();

        var header = new Grid { Height = BoardPillSize, Margin = new Thickness(0, BoardsHeaderGap, 0, 2) };
        var title = Section("Example boards", 0);
        title.VerticalAlignment = VerticalAlignment.Center;
        header.Children.Add(title);
        if (pinned && examples.Length > 1)
        {
            var pills = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            for (var i = 0; i < examples.Length; i++)
            {
                var number = Text((i + 1).ToString(CultureInfo.InvariantCulture), 15, i == index ? Ink : Chalk, FontWeights.Bold);
                number.TextAlignment = TextAlignment.Center;
                number.LineHeight = BoardPillSize;
                pills.Children.Add(new Border
                {
                    Width = BoardPillSize,
                    Height = BoardPillSize,
                    CornerRadius = new CornerRadius(BoardPillSize / 2),
                    Background = i == index ? Chalk : Raised,
                    Margin = new Thickness(i == 0 ? 0 : BoardPillGap, 0, 0, 0),
                    Child = number,
                });
            }
            header.Children.Add(pills);
        }
        boards.Children.Add(header);

        boards.Children.Add(Small(ExampleCaption(examples[index])));
        var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 6, 0, 0) };
        foreach (var minion in examples[index].Board) row.Children.Add(Minion(minion.Id, minion.Name, 66, 80, ExampleSlotWidth, minion.Golden, minion.Atk, minion.Health));
        boards.Children.Add(row);
        return boards;
    }

    private static (Border Panel, double BoardsTop) GuidePanel(CompGuide guide, bool pinned, int example, LiveState state)
    {
        var inner = GuideWidth - PanelPaddingX * 2 - 2;
        var top = new StackPanel { Width = inner };

        var heading = new Grid();
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        heading.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var tier = TierChip(guide.Tier, 34);
        tier.Margin = new Thickness(0, 0, 11, 0);
        var name = Title(guide.Name, 31);
        name.VerticalAlignment = VerticalAlignment.Center;
        var difficulty = Text(guide.Difficulty ?? "", 16, VerdictBrush(guide.Difficulty), FontWeights.SemiBold);
        difficulty.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(tier, 0);
        Grid.SetColumn(name, 1);
        Grid.SetColumn(difficulty, 2);
        heading.Children.Add(tier);
        heading.Children.Add(name);
        heading.Children.Add(difficulty);
        if (pinned)
        {
            var close = CloseIcon(Chalk);
            close.Margin = new Thickness(14, 0, 7, 0);
            Grid.SetColumn(close, 3);
            heading.Children.Add(close);
        }
        top.Children.Add(heading);

        var summary = Small($"{guide.TribeName}. Averages {Place(guide.Avg)} over {Whole(guide.Games)} games in your bracket");
        summary.Margin = new Thickness(0, 4, 0, 0);
        top.Children.Add(summary);
        if (guide.Top4 != null || guide.First != null) top.Children.Add(FinishRates(guide, inner));

        if (guide.HowTo != null)
        {
            top.Children.Add(Section("How to play"));
            top.Children.Add(Wrapped(guide.HowTo, 17, Chalk));
            if (guide.When != null)
            {
                top.Children.Add(new Border
                {
                    Background = Raised,
                    CornerRadius = new CornerRadius(6),
                    Padding = new Thickness(11, 6, 10, 7),
                    Margin = new Thickness(0, 8, 0, 0),
                    Child = Wrapped($"Commit when you have {guide.When}", 16.5, Chalk),
                });
            }
            var age = Small(GuideAge("Guide from", guide.Date));
            age.Margin = new Thickness(0, 4, 0, 0);
            top.Children.Add(age);
        }
        if (guide.Core.Length > 0)
        {
            var have = guide.Core.Count(c => state.OwnedCards?.Contains(c.Id) == true);
            top.Children.Add(Section(have > 0 ? $"Core cards, {have} of {guide.Core.Length} on your board" : "Core cards"));
            top.Children.Add(Cards(guide.Core, 62, 74, ExampleSlotWidth, state));
        }
        if (guide.Addon.Length > 0)
        {
            top.Children.Add(Section("Addon cards", 2));
            top.Children.Add(Cards(guide.Addon, 48, 58, ExampleSlotWidth, state));
        }

        top.Measure(new Size(inner, double.PositiveInfinity));
        var content = new StackPanel();
        content.Children.Add(top);
        if (guide.Examples is { Length: > 0 } examples) content.Children.Add(ExampleBoards(examples, pinned, example));
        return (Panel(content, GuideWidth), PanelPaddingTop + 1 + top.DesiredSize.Height);
    }
}
