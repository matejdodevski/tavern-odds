using System.IO;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace TavernOdds.Overlay;

internal static class Program
{
    private static string? Argument(string[] args, string name) =>
        args.FirstOrDefault(a => a.StartsWith($"--{name}="))?[(name.Length + 3)..];

    [STAThread]
    private static int Main(string[] args)
    {
        var port = int.TryParse(Argument(args, "port"), out var parsed) ? parsed : 4873;

        if (args.Contains("--net-helper")) return NetDrop.RunHelper(port, Argument(args, "client"));
        if (Argument(args, "net-selftest") is { } report)
        {
            using var output = new StreamWriter(report);
            return NetDrop.SelfTest(output);
        }

        var snapshot = Argument(args, "snapshot");
        if (snapshot != null) return Snapshot(port, snapshot, Argument(args, "wait") ?? "hero-select", Argument(args, "hover"), Argument(args, "backdrop"), Argument(args, "pin"), int.TryParse(Argument(args, "example"), out var example) ? example : 0, args);

        // A second launch would stack a second set of badges on the first.
        using var single = new Mutex(true, $"TavernOddsOverlay-{port}", out var isFirst);
        if (!isFirst) return 0;

        var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
        return app.Run(new OverlayWindow(port, args.Contains("--always-show")));
    }

    private static string? ResolveHover(string? hover, LiveState state, CompGuide[] guides)
    {
        if (hover == null) return null;
        if (int.TryParse(hover, out var slot)) return Stage.OfferAtSlot(state, slot);
        if (hover == "comp:first" && guides.Length > 0) return Stage.CompKey(guides[0].Id);
        return hover;
    }

    /// <summary>Test aid: waits for a game state, then saves what the overlay would draw at 1920x1080 to a PNG.</summary>
    private static int Snapshot(int port, string path, string status, string? hover, string? backdrop, string? pin, int example, string[] args)
    {
        var client = new LiveClient(port);
        ArtCache.ServerUrl = $"http://127.0.0.1:{port}";
        for (var attempt = 0; attempt < 600; attempt++)
        {
            LiveState? state = null;
            CompGuide[] guides = [];
            try
            {
                state = client.FetchAsync().GetAwaiter().GetResult();
                if (state?.Status == status) guides = client.FetchGuidesAsync().GetAwaiter().GetResult();
            }
            catch (Exception e) when (e is System.Net.Http.HttpRequestException or TaskCanceledException) { }

            // --turn=N waits for that turn, and --tavern for Bob's shop to be on screen, so a replay can be caught mid-game.
            var turnReached = !int.TryParse(Argument(args, "turn"), out var turn) || state?.Turn >= turn;
            var shopOpen = !args.Contains("--tavern") || state?.Tavern is { Minions.Length: > 0 };
            if (state?.Status == status && turnReached && shopOpen && Stage.HasContent(state, guides))
            {
                var key = ResolveHover(hover, state, guides);
                var pinnedComp = pin?.StartsWith(Stage.CompHover) == true ? (pin == "comp:first" && guides.Length > 0 ? guides[0].Id : pin[Stage.CompHover.Length..]) : null;
                var pins = new Pins(pin != null, pinnedComp, example);
                var positions = new Dictionary<string, Point>();
                if (args.Contains("--collapsed")) positions[Stage.CollapsedKey] = new Point(1, 0);
                if (Enum.TryParse<CompSort>(Argument(args, "sort"), ignoreCase: true, out var sort)) positions[Stage.SortKey] = new Point((int)sort, 0);

                // The first draw asks for the art; the second has it.
                var skip = new SkipView(int.TryParse(Argument(args, "skip"), out var openFor) ? openFor : null, true, Argument(args, "notice"));
                Stage.Build(state, guides, 1920, key, positions, pins, skip);
                ArtCache.AllLoaded().GetAwaiter().GetResult();
                var (canvas, layout) = Stage.Build(state, guides, 1920, key, positions, pins, skip);

                System.Windows.Media.TextOptions.SetTextFormattingMode(canvas, TextFormattingMode.Display);
                canvas.Background = backdrop != null
                    ? new ImageBrush(new BitmapImage(new Uri(backdrop)))
                    : new SolidColorBrush(Color.FromRgb(0x4A, 0x3B, 0x2C));
                if (args.Contains("--zones"))
                {
                    foreach (var (area, _) in layout.Zones.Concat(layout.Grips))
                    {
                        var box = new Rectangle { Width = area.Width, Height = area.Height, Stroke = Brushes.Lime, StrokeThickness = 1.5 };
                        System.Windows.Controls.Canvas.SetLeft(box, area.X);
                        System.Windows.Controls.Canvas.SetTop(box, area.Y);
                        canvas.Children.Add(box);
                    }
                }
                canvas.Measure(new Size(1920, 1080));
                canvas.Arrange(new Rect(0, 0, 1920, 1080));
                canvas.UpdateLayout();
                var bitmap = new RenderTargetBitmap(1920, 1080, 96, 96, PixelFormats.Pbgra32);
                bitmap.Render(canvas);
                var encoder = new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(bitmap));
                using var file = File.Create(path);
                encoder.Save(file);
                return 0;
            }
            Thread.Sleep(200);
        }
        return 2;
    }
}
