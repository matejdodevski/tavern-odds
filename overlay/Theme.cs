using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Shapes;

namespace TavernOdds.Overlay;

/// <summary>
/// The overlay's look in one place. The rule that holds it together: a gold fill means "take this" and
/// nothing else, so the eye finds the answer in a glance. Everything else stays cool slate and chalk,
/// which also separates cleanly from the game's warm art. Blackletter is the pub sign: large titles only.
/// </summary>
internal static class Theme
{
    public const double PanelPaddingX = 14;
    public const double PanelPaddingTop = 11;
    private const double PanelPaddingBottom = 12;
    public const double Radius = 9;

    /// <summary>Nothing that has to be read mid-game goes smaller than this, on a frame 1080 tall.</summary>
    private const double SmallSize = 15;

    private static readonly FontFamily Body = Family("Sofia Sans Semi Condensed");
    private static readonly FontFamily Display = Family("Grenze Gotisch");

    public static readonly Brush Surface = Flat(0xF6, 0x15, 0x26, 0x2D);
    public static readonly Brush Raised = Flat(0xFF, 0x25, 0x3D, 0x46);
    public static readonly Brush Hairline = Flat(0xFF, 0x41, 0x5C, 0x66);
    public static readonly Brush Chalk = Flat(0xFF, 0xF6, 0xF1, 0xE4);
    public static readonly Brush ChalkDim = Flat(0xFF, 0xC2, 0xCF, 0xCB);
    public static readonly Brush Gold = Flat(0xFF, 0xF7, 0xC5, 0x48);
    public static readonly Brush Blue = Flat(0xFF, 0x8C, 0xCD, 0xF0);
    public static readonly Brush Ember = Flat(0xFF, 0xFF, 0x93, 0x78);
    // Finish bars: slate for the top-4 stretch, blue (good news) for the part a comp wins outright.
    public static readonly Brush TopFour = Flat(0xFF, 0x56, 0x78, 0x83);
    // The same stretches as washes behind a tier list row's name, over a faint 0-100% track.
    // All dark enough that chalk text keeps at least 5:1 on any of them.
    public static readonly Brush WashTrack = Flat(0xFF, 0x1C, 0x32, 0x3A);
    public static readonly Brush Wash = Flat(0xFF, 0x2B, 0x4B, 0x56);
    public static readonly Brush WashFirst = Flat(0xFF, 0x2F, 0x6A, 0x85);
    public static readonly Brush Ink = Flat(0xFF, 0x1A, 0x14, 0x08);
    public static readonly Brush InkSoft = Flat(0xFF, 0x4F, 0x3C, 0x12);
    private static readonly Brush AttackFill = Flat(0xFF, 0xF0, 0xC0, 0x4C);
    private static readonly Brush HealthFill = Flat(0xFF, 0xC9, 0x3A, 0x34);
    private static readonly Brush White = Flat(0xFF, 0xFF, 0xFF, 0xFF);

    private static readonly Effect Lift = Shadow();

    private const string GripDotsPath = "M2,2 m-1.5,0 a1.5,1.5 0 1,0 3,0 a1.5,1.5 0 1,0 -3,0 M8,2 m-1.5,0 a1.5,1.5 0 1,0 3,0 a1.5,1.5 0 1,0 -3,0 M2,8 m-1.5,0 a1.5,1.5 0 1,0 3,0 a1.5,1.5 0 1,0 -3,0 M8,8 m-1.5,0 a1.5,1.5 0 1,0 3,0 a1.5,1.5 0 1,0 -3,0 M2,14 m-1.5,0 a1.5,1.5 0 1,0 3,0 a1.5,1.5 0 1,0 -3,0 M8,14 m-1.5,0 a1.5,1.5 0 1,0 3,0 a1.5,1.5 0 1,0 -3,0";
    private const string LockPath = "M3,7 L11,7 A1.5,1.5 0 0 1 12.5,8.5 L12.5,14 A1.5,1.5 0 0 1 11,15.5 L3,15.5 A1.5,1.5 0 0 1 1.5,14 L1.5,8.5 A1.5,1.5 0 0 1 3,7 Z M3.75,7 L3.75,4.75 A3.25,3.25 0 0 1 10.25,4.75 L10.25,7 L8.5,7 L8.5,4.75 A1.5,1.5 0 0 0 5.5,4.75 L5.5,7 Z";

    private static FontFamily Family(string name) => new(new Uri($"{AppContext.BaseDirectory}fonts/"), $"./#{name}, Segoe UI");

    private static Brush Flat(byte a, byte r, byte g, byte b)
    {
        var brush = new SolidColorBrush(Color.FromArgb(a, r, g, b));
        brush.Freeze();
        return brush;
    }

    private static Effect Shadow()
    {
        var shadow = new DropShadowEffect { BlurRadius = 18, ShadowDepth = 4, Direction = 270, Opacity = 0.62, Color = Colors.Black };
        shadow.Freeze();
        return shadow;
    }

    public static string Place(double? value) => value?.ToString("0.00", CultureInfo.InvariantCulture) ?? "–";
    public static string Percent(double? value) => value is null ? "–" : $"{value.Value.ToString("0", CultureInfo.InvariantCulture)}%";
    public static string Whole(double? value) => value?.ToString("#,0", CultureInfo.InvariantCulture) ?? "–";

    /// <summary>Late-game stats run to five digits, which only fit on a minion when shortened.</summary>
    public static string Compact(int value) => value switch
    {
        < 1_000 => value.ToString(CultureInfo.InvariantCulture),
        < 10_000 => string.Create(CultureInfo.InvariantCulture, $"{value / 1_000.0:0.#}k"),
        < 1_000_000 => string.Create(CultureInfo.InvariantCulture, $"{value / 1_000.0:0}k"),
        _ => string.Create(CultureInfo.InvariantCulture, $"{value / 1_000_000.0:0.#}M"),
    };

    public static TextBlock Text(string text, double size, Brush brush, FontWeight weight)
    {
        var block = new TextBlock
        {
            Text = text,
            FontFamily = Body,
            FontSize = size,
            Foreground = brush,
            FontWeight = weight,
            TextTrimming = TextTrimming.CharacterEllipsis,
            LineHeight = size * 1.22,
            LineStackingStrategy = LineStackingStrategy.BlockLineHeight,
        };
        System.Windows.Documents.Typography.SetNumeralAlignment(block, FontNumeralAlignment.Tabular);
        return block;
    }

    public static TextBlock Small(string text) => Text(text, SmallSize, ChalkDim, FontWeights.Normal);

    public static TextBlock Wrapped(string text, double size, Brush brush)
    {
        var block = Text(text, size, brush, FontWeights.Normal);
        block.TextTrimming = TextTrimming.None;
        block.TextWrapping = TextWrapping.Wrap;
        return block;
    }

    public static TextBlock Title(string text, double size, Brush? brush = null)
    {
        var block = Text(text, size, brush ?? Chalk, FontWeights.Bold);
        block.FontFamily = Display;
        block.LineHeight = size * 1.1;
        return block;
    }

    public static TextBlock Section(string text, double above = 10)
    {
        var block = Text(text, SmallSize, ChalkDim, FontWeights.SemiBold);
        block.Margin = new Thickness(0, above, 0, 2);
        return block;
    }

    public static Rectangle Divider(double above = 9) => new() { Height = 1, Fill = Hairline, Margin = new Thickness(0, above, 0, 0) };

    public static Brush VerdictBrush(string? word) => word switch
    {
        "Strong" or "Ahead" or "Easy" => Blue, // good news, but gold is kept for "take this"
        "Weak" or "Behind" or "Hard" => Ember,
        _ => ChalkDim,
    };

    public static Brush TierBrush(string? tier) => tier switch
    {
        "S" => Gold,
        "A" => Blue,
        "B" => ChalkDim,
        "C" or "D" => Ember,
        _ => Hairline,
    };

    public static Border TierChip(string? tier, double size)
    {
        var letter = Text(tier ?? "–", size * 0.7, Ink, FontWeights.Bold);
        letter.TextAlignment = TextAlignment.Center;
        letter.VerticalAlignment = VerticalAlignment.Center;
        letter.LineHeight = size;
        return new Border { Width = size, Height = size, CornerRadius = new CornerRadius(size * 0.22), Background = TierBrush(tier), Child = letter };
    }

    public const double TierTabHeight = 27;

    /// <summary>"Tier A" in the tier's colour, as on the comp chips. Unranked options (too few games) get a quiet outlined tab instead.</summary>
    public static Border TierTab(string? tier)
    {
        var ranked = tier != null;
        var label = Text(ranked ? $"Tier {tier}" : "Too few games to rank", 16.5, ranked ? Ink : ChalkDim, FontWeights.Bold);
        label.VerticalAlignment = VerticalAlignment.Center;
        return new Border
        {
            Height = TierTabHeight,
            Padding = new Thickness(11, 0, 11, 0),
            CornerRadius = new CornerRadius(Radius),
            Background = ranked ? TierBrush(tier) : Surface,
            BorderBrush = Hairline,
            BorderThickness = new Thickness(ranked ? 0 : 1),
            Effect = Lift,
            Child = label,
        };
    }

    /// <summary>A line with a label on the left and a value or verdict held at the right edge.</summary>
    public static Grid Split(string left, double size, Brush leftBrush, FontWeight leftWeight, string right, Brush rightBrush, FontWeight rightWeight)
    {
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var label = Text(left, size, leftBrush, leftWeight);
        var value = Text(right, size, rightBrush, rightWeight);
        value.Margin = new Thickness(8, 0, 0, 0);
        Grid.SetColumn(label, 0);
        Grid.SetColumn(value, 1);
        grid.Children.Add(label);
        grid.Children.Add(value);
        return grid;
    }

    public static Grid StatRow(string label, string value, Brush? valueBrush = null) =>
        Split(label, 15.5, ChalkDim, FontWeights.Normal, value, valueBrush ?? Chalk, FontWeights.SemiBold);

    public static Grid CompRow(string name, string? verdict, double size = 16) =>
        Split(name, size, Chalk, FontWeights.SemiBold, verdict ?? "", VerdictBrush(verdict), FontWeights.SemiBold);

    private static System.Windows.Shapes.Path Icon(string data, double width, double height, Brush? fill, Brush? stroke = null)
    {
        var path = new System.Windows.Shapes.Path
        {
            Data = Geometry.Parse(data),
            Width = width,
            Height = height,
            Fill = fill,
            Stroke = stroke,
            StrokeThickness = stroke != null ? 2 : 0,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeLineJoin = PenLineJoin.Round,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        return path;
    }

    public static FrameworkElement GripIcon() => Icon(GripDotsPath, 10, 16, ChalkDim);

    public static FrameworkElement ChevronIcon(bool pointsUp, Brush brush) =>
        Icon(pointsUp ? "M1.5,7 L7,1.5 L12.5,7" : "M1.5,1.5 L7,7 L12.5,1.5", 14, 9, null, brush);

    public static FrameworkElement CloseIcon(Brush brush) => Icon("M2,2 L14,14 M14,2 L2,14", 16, 16, null, brush);

    public static FrameworkElement LockIcon(Brush brush) => Icon(LockPath, 14, 16, brush);

    private static FrameworkElement TickIcon(Brush brush) => Icon("M1.5,5.5 L4.5,8.5 L10.5,1.5", 12, 10, null, brush);

    /// <summary>Shows which key does something, in the same place the player will look for it.</summary>
    public static Border Keycap(string key)
    {
        var label = Text(key, 14, Chalk, FontWeights.SemiBold);
        label.TextAlignment = TextAlignment.Center;
        label.LineHeight = 19;
        return new Border
        {
            Height = 21,
            MinWidth = 23,
            Padding = new Thickness(6, 0, 6, 0),
            CornerRadius = new CornerRadius(4),
            Background = Raised,
            BorderBrush = Hairline,
            BorderThickness = new Thickness(1),
            VerticalAlignment = VerticalAlignment.Center,
            Child = label,
        };
    }

    /// <summary>
    /// A board against a target: the mark at the middle is the target, and a full bar is double it.
    /// <paramref name="reach"/> draws a fainter stretch for what could still be added this turn.
    /// </summary>
    public static FrameworkElement Gauge(double ratio, Brush fill, double width, double? reach = null)
    {
        const double track = 6;
        const double overhang = 3;
        var canvas = new Canvas { Width = width, Height = track + overhang * 2 };
        Rectangle Bar(double share, Brush brush)
        {
            var part = new Rectangle { Width = Math.Max(track, width * Math.Clamp(share / 2, 0, 1)), Height = track, RadiusX = track / 2, RadiusY = track / 2, Fill = brush };
            Canvas.SetTop(part, overhang);
            canvas.Children.Add(part);
            return part;
        }
        Bar(2, Raised);
        if (reach is { } further) Bar(further, Hairline);
        Bar(ratio, fill);
        var mark = new Rectangle { Width = 2, Height = track + overhang * 2, Fill = Chalk };
        Canvas.SetLeft(mark, width / 2 - 1);
        canvas.Children.Add(mark);
        return canvas;
    }

    /// <summary>How many of a comp's key cards are on your board, one dot each.</summary>
    public static StackPanel Pips(int have, int total)
    {
        const double size = 10;
        var row = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
        for (var i = 0; i < total; i++)
        {
            row.Children.Add(new Ellipse
            {
                Width = size,
                Height = size,
                Fill = i < have ? Chalk : Brushes.Transparent,
                Stroke = i < have ? Chalk : Hairline,
                StrokeThickness = 1.5,
                Margin = new Thickness(i == 0 ? 0 : 4, 0, 0, 0),
            });
        }
        return row;
    }

    /// <summary>
    /// How a comp finishes, as one bar from 0 to 100%: filled as far as its top-4 rate, with the part it wins
    /// outright (1st place) drawn in blue at the start. Both are shares of all its games, so 1st always sits inside top 4.
    /// </summary>
    public static Canvas FinishBar(double? top4, double? first, double width, double height = 8)
    {
        var canvas = new Canvas { Width = width, Height = height, VerticalAlignment = VerticalAlignment.Center };
        void Part(double percent, Brush brush) => canvas.Children.Add(new Rectangle
        {
            Width = Math.Max(height, width * Math.Clamp(percent / 100, 0, 1)),
            Height = height,
            RadiusX = height / 2,
            RadiusY = height / 2,
            Fill = brush,
        });
        Part(100, Raised);
        if (top4 is { } inTop) Part(inTop, TopFour);
        if (first is { } won) Part(won, Blue);
        return canvas;
    }

    public static Border Panel(UIElement content, double width, Brush? border = null, double borderThickness = 1) => new()
    {
        Width = width,
        CornerRadius = new CornerRadius(Radius),
        Background = Surface,
        BorderBrush = border ?? Hairline,
        BorderThickness = new Thickness(borderThickness),
        Padding = new Thickness(PanelPaddingX, PanelPaddingTop, PanelPaddingX, PanelPaddingBottom),
        Effect = Lift,
        Child = content,
    };

    /// <summary>A plate with no inner padding, for elements that lay out their own contents.</summary>
    public static Border Plate(double width, double height, Brush? border = null, double borderThickness = 1, Brush? fill = null) => new()
    {
        Width = width,
        Height = height,
        CornerRadius = new CornerRadius(Radius),
        Background = fill ?? Surface,
        BorderBrush = border ?? Hairline,
        BorderThickness = new Thickness(borderThickness),
        Effect = Lift,
    };

    private static Brush ArtBrush(string id)
    {
        var art = ArtCache.Get(id);
        // Card art has pale corners, so it is cropped to sit cleanly inside the oval.
        return art != null ? new ImageBrush(art) { Stretch = Stretch.UniformToFill, Viewbox = new Rect(0.13, 0.06, 0.74, 0.88) } : Raised;
    }

    /// <summary>A small round card portrait: people spot art in the shop faster than they read names.</summary>
    public static Ellipse Portrait(string id, double size, Brush? ring = null, double ringThickness = 1.5) => new()
    {
        Width = size,
        Height = size,
        Fill = ArtBrush(id),
        Stroke = ring ?? Hairline,
        StrokeThickness = ringThickness,
    };

    private static Border StatPip(string value, Brush fill, Brush text, HorizontalAlignment side)
    {
        var label = Text(value, 13.5, text, FontWeights.Bold);
        label.TextAlignment = TextAlignment.Center;
        label.LineHeight = 19;
        return new Border
        {
            Height = 21,
            MinWidth = 26,
            Padding = new Thickness(5, 0, 5, 0),
            CornerRadius = new CornerRadius(10.5),
            Background = fill,
            BorderBrush = Ink,
            BorderThickness = new Thickness(1),
            HorizontalAlignment = side,
            VerticalAlignment = VerticalAlignment.Bottom,
            Child = label,
        };
    }

    /// <summary>How a card in a comp guide relates to your game right now.</summary>
    public enum CardMark { None, Owned, InShop }

    /// <summary>A minion as it reads in the game: a tall portrait, gold-ringed if golden, with attack and health at its feet.</summary>
    public static FrameworkElement Minion(string id, string name, double portraitWidth, double portraitHeight, double slotWidth, bool golden = false, int? attack = null, int? health = null, CardMark mark = CardMark.None)
    {
        var ring = golden || mark == CardMark.InShop ? Gold : mark == CardMark.Owned ? Chalk : Hairline;
        var portrait = new Ellipse
        {
            Width = portraitWidth,
            Height = portraitHeight,
            Fill = ArtBrush(id),
            Stroke = ring,
            StrokeThickness = ring == Hairline ? 1.5 : 3,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Top,
        };
        var hasStats = attack != null && health != null;
        var face = new Grid { Width = slotWidth, Height = portraitHeight + (hasStats ? 9 : 0) };
        face.Children.Add(portrait);
        if (hasStats)
        {
            face.Children.Add(StatPip(Compact(attack!.Value), AttackFill, Ink, HorizontalAlignment.Left));
            face.Children.Add(StatPip(Compact(health!.Value), HealthFill, White, HorizontalAlignment.Right));
        }
        if (mark == CardMark.Owned)
        {
            face.Children.Add(new Border
            {
                Width = 20,
                Height = 20,
                CornerRadius = new CornerRadius(10),
                Background = Chalk,
                HorizontalAlignment = HorizontalAlignment.Right,
                VerticalAlignment = VerticalAlignment.Top,
                Margin = new Thickness(0, 0, (slotWidth - portraitWidth) / 2 - 3, 0),
                Child = TickIcon(Ink),
            });
        }

        var slot = new StackPanel { Width = slotWidth };
        slot.Children.Add(face);
        if (mark == CardMark.InShop)
        {
            var tag = Text("In the shop", 13.5, Ink, FontWeights.Bold);
            tag.TextAlignment = TextAlignment.Center;
            slot.Children.Add(new Border { Background = Gold, CornerRadius = new CornerRadius(4), Margin = new Thickness(2, 3, 2, 0), Padding = new Thickness(2, 0, 2, 1), Child = tag });
        }

        var label = Wrapped(name, 13.5, mark == CardMark.None ? ChalkDim : Chalk);
        label.TextAlignment = TextAlignment.Center;
        label.MaxHeight = 34;
        label.Margin = new Thickness(0, 3, 0, 0);
        slot.Children.Add(label);
        return slot;
    }
}
