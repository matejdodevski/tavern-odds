using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace TavernOdds.Overlay;

/// <summary>
/// A see-through window kept exactly over Hearthstone. It can never take focus, and clicks pass through
/// to the game everywhere except on a drag grip, and only while the cursor is on that grip.
/// </summary>
internal sealed class OverlayWindow : Window
{
    private static readonly TimeSpan FindGameEvery = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan HoverEvery = TimeSpan.FromMilliseconds(60);
    private static readonly TimeSpan OverPanelEvery = TimeSpan.FromMilliseconds(16);
    private static readonly TimeSpan HeroHoverDelay = TimeSpan.FromSeconds(1);
    private static readonly TimeSpan TabHoverDelay = TimeSpan.FromMilliseconds(180);
    private static readonly TimeSpan ShopHoverDelay = TimeSpan.FromMilliseconds(300); // the cursor crosses the tags on its way to buy
    private static readonly TimeSpan HelperCheckEvery = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan NoticeFor = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan AfterSkip = TimeSpan.FromSeconds(10); // a second press would only cut the reconnect short
    private static readonly TimeSpan CaptureEvery = TimeSpan.FromMilliseconds(450);
    private const string NeedsAdmin = "Skipping needs admin rights. Restart Tavern Odds with start.cmd and allow the prompt.";
    private static readonly string LayoutFile = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "data", "overlay-layout.json"));

    private readonly bool _alwaysShow;
    private readonly int _port;
    private readonly LiveClient _client;
    private readonly CancellationTokenSource _cancel = new();
    private readonly Canvas _root = new() { IsHitTestVisible = false };
    private readonly DispatcherTimer _timer = new(DispatcherPriority.Background) { Interval = TimeSpan.FromMilliseconds(200) };
    private readonly DispatcherTimer _hoverTimer = new(DispatcherPriority.Normal) { Interval = HoverEvery };
    private readonly Dictionary<string, Point> _positions = LoadPositions();

    private IntPtr _self;
    private IntPtr _game;
    private DateTime _nextGameSearch = DateTime.MinValue;
    private LiveState? _state;
    private CompGuide[] _guides = [];
    private string? _guidesKey;
    private Layout? _layout;
    private Native.POINT _origin;
    private Native.RECT _gameArea;
    private bool _placed;
    private double _frameWidth = 1920;
    private string? _hover;
    private bool _clickThrough = true;
    private bool _buttonWasDown;
    private (string Key, Vector Grab)? _drag;
    private bool _listPinned;
    private string? _pinnedComp;
    private int _exampleBoard;
    private string? _delayedTarget;
    private DateTime _delayStart;
    private string? _gameStarted;
    private bool _hidden;
    private bool _hideKeyWasDown;
    private bool _skipKeyWasDown;
    private bool _skipping;
    private DateTime _skipQuietUntil;
    private bool _helperReady;
    private DateTime _nextHelperCheck;
    private int? _shownOpenFor;
    private string? _notice;
    private DateTime _noticeUntil;
    private volatile bool _capturing;
    private DateTime _nextCapture;

    public OverlayWindow(int port, bool alwaysShow)
    {
        _alwaysShow = alwaysShow;
        _port = port;
        _client = new LiveClient(port);
        ArtCache.ServerUrl = $"http://127.0.0.1:{port}";

        Title = "Tavern Odds overlay";
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        ShowActivated = false;
        Topmost = true;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Left = 0;
        Top = 0;
        Width = 1;
        Height = 1;
        Content = _root;
        TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);

        SourceInitialized += (_, _) => PrepareWindow();
        Loaded += (_, _) => Begin();
        Closed += (_, _) => _cancel.Cancel();
    }

    private void PrepareWindow()
    {
        _self = new WindowInteropHelper(this).Handle;
        var style = (long)Native.GetWindowLongPtr(_self, Native.GWL_EXSTYLE);
        style |= Native.WS_EX_TRANSPARENT | Native.WS_EX_NOACTIVATE | Native.WS_EX_TOOLWINDOW;
        Native.SetWindowLongPtr(_self, Native.GWL_EXSTYLE, (nint)style);
    }

    private void SetClickThrough(bool enabled)
    {
        if (enabled == _clickThrough || _self == IntPtr.Zero) return;
        _clickThrough = enabled;
        var style = (long)Native.GetWindowLongPtr(_self, Native.GWL_EXSTYLE);
        style = enabled ? style | Native.WS_EX_TRANSPARENT : style & ~Native.WS_EX_TRANSPARENT;
        Native.SetWindowLongPtr(_self, Native.GWL_EXSTYLE, (nint)style);
    }

    private void Begin()
    {
        _client.Changed += state =>
        {
            _state = state;
            // Hiding is for this game only, so nobody starts the next one wondering where the overlay went.
            // A reconnect, which F9 causes, briefly shows the game under a new start time; only a hero choice is a new game.
            if (state.StartedAt != null && state.StartedAt != _gameStarted && (state.Status == "hero-select" || _gameStarted == null))
            {
                _gameStarted = state.StartedAt;
                _hidden = false;
            }
            Rebuild();
            Tick();
            RefreshGuides();
        };
        _client.ServerLost += Close;
        _ = _client.RunAsync(_cancel.Token);
        ArtCache.Arrived += Rebuild;
        _timer.Tick += (_, _) => Tick();
        _timer.Start();
        _hoverTimer.Tick += (_, _) => CheckCursor();
        _hoverTimer.Start();
    }

    private async void RefreshGuides()
    {
        var key = _state?.CompsKey;
        if (key == null || key == _guidesKey) return;
        _guidesKey = key;
        try
        {
            _guides = await _client.FetchGuidesAsync();
            Rebuild();
            Tick();
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        {
            _guidesKey = null; // try again on the next update
        }
    }

    private static bool IsHeld(int key) => (Native.GetAsyncKeyState(key) & 0x8000) != 0;

    /// <summary>
    /// The keyboard hand is free in a mouse-only game. Keys are read, never captured, and only while
    /// the game is in front, so the game and other programs still get every press.
    /// </summary>
    private void CheckKeys()
    {
        var gameInFront = _alwaysShow || (_game != IntPtr.Zero && Native.GetForegroundWindow() == _game);

        var hideDown = gameInFront && IsHeld(Native.VK_F8);
        if (hideDown && !_hideKeyWasDown)
        {
            _hidden = !_hidden;
            Tick();
        }
        _hideKeyWasDown = hideDown;

        var skipDown = gameInFront && IsHeld(Native.VK_F9);
        if (skipDown && !_skipKeyWasDown) Skip();
        _skipKeyWasDown = skipDown;
    }

    /// <summary>Seconds your shop has been open on the server while the fight before it still plays on screen.</summary>
    private int? OpenFor() => _state is { Status: "playing", ShopOpenSince: { } since }
        ? Math.Max(0, (int)(DateTime.UtcNow - since.ToUniversalTime()).TotalSeconds)
        : null;

    /// <summary>
    /// Closes Hearthstone's connection to the game server, through the elevated helper start.cmd launched.
    /// The game reconnects straight into the shop, skipping what is left of the fight.
    /// </summary>
    private async void Skip()
    {
        if (_skipping || DateTime.UtcNow < _skipQuietUntil) return;
        if (OpenFor() == null)
        {
            Notify("Nothing to skip. F9 works while a fight plays and your shop is already open.");
            return;
        }
        if (!NetDrop.HelperRunning(_port))
        {
            Notify(NeedsAdmin);
            return;
        }
        _skipping = true;
        try
        {
            var address = await _client.FetchGameServerAsync();
            var reply = address == null ? "no-address" : await NetDrop.RequestAsync(_port, address);
            if (reply.StartsWith("dropped")) _skipQuietUntil = DateTime.UtcNow + AfterSkip;
            Notify(reply switch
            {
                _ when reply.StartsWith("dropped") => "Skipping the fight. Hearthstone is reconnecting.",
                "no-address" => "Couldn't find the game server in Hearthstone's log.",
                "none" => "Hearthstone isn't connected to that game server any more.",
                _ when reply == "no-helper" || NetDrop.NeedsElevation(reply) => NeedsAdmin,
                _ => $"Couldn't skip ({reply}).",
            });
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        {
            Notify("Couldn't reach Tavern Odds to find the game server.");
        }
        finally
        {
            _skipping = false;
        }
    }

    private void Notify(string notice)
    {
        _notice = notice;
        _noticeUntil = DateTime.UtcNow + NoticeFor;
        Rebuild();
    }

    /// <summary>Counts the seconds on the hint, drops an old notice, and notices the helper starting or stopping.</summary>
    private void RefreshSkip()
    {
        var now = DateTime.UtcNow;
        var changed = false;
        if (now >= _nextHelperCheck)
        {
            _nextHelperCheck = now + HelperCheckEvery;
            var ready = NetDrop.HelperRunning(_port);
            changed |= ready != _helperReady;
            _helperReady = ready;
        }
        if (_notice != null && now >= _noticeUntil)
        {
            _notice = null;
            changed = true;
        }
        if (changed || OpenFor() != _shownOpenFor) Rebuild();
    }

    private void CheckCursor()
    {
        CheckKeys();
        if (!IsVisible || !_placed || !Native.GetCursorPos(out var cursor))
        {
            EndDrag();
            SetHover(null);
            return;
        }
        var unitsPerPixel = Stage.FrameHeight / _gameArea.Bottom;
        var point = new Point((cursor.X - _origin.X) * unitsPerPixel, (cursor.Y - _origin.Y) * unitsPerPixel);
        var button = Native.GetAsyncKeyState(Native.VK_LBUTTON);
        var buttonDown = (button & 0x8000) != 0;
        // The low bit catches a click so quick that it started and ended between two checks.
        var pressed = !_buttonWasDown && (buttonDown || (button & 1) != 0);

        if (_drag is { } drag)
        {
            if (buttonDown)
            {
                _positions[drag.Key] = point - drag.Grab;
                Rebuild();
            }
            else
            {
                EndDrag();
                SavePositions();
            }
            _buttonWasDown = buttonDown;
            return;
        }

        var grip = _layout?.GripAt(point);
        var overPanel = grip != null || _layout?.IsSolid(point) == true;
        SetClickThrough(!overPanel);
        _hoverTimer.Interval = overPanel ? OverPanelEvery : HoverEvery;

        var target = _layout?.HoverAt(point);
        if (target?.StartsWith(Stage.BoardHover) == true && int.TryParse(target[Stage.BoardHover.Length..], out var board) && board != _exampleBoard)
        {
            _exampleBoard = board;
            Rebuild();
        }
        // A press that began elsewhere, like dragging a minion in the game, must not grab a panel it passes over.
        if (pressed)
        {
            if (grip != null && target is not (Stage.CloseKey or Stage.CollapseKey) && !ArenaStage.Folds.ContainsKey(target ?? "") && buttonDown && _layout!.Anchors.TryGetValue(grip, out var anchor)) _drag = (grip, point - anchor);
            else if (overPanel && target != null) Click(target);
        }
        _buttonWasDown = buttonDown;
        // Dragging a minion you just bought passes over the shop tags, and must not open their boxes.
        if (buttonDown && target?.StartsWith(Stage.ShopHover) == true) target = null;
        SetHover(grip != null && _drag != null ? null : AfterDelay(target));
    }

    private void Click(string target)
    {
        if (target == Stage.TabKey)
        {
            _listPinned = !_listPinned;
            if (!_listPinned) _pinnedComp = null;
        }
        else if (target == Stage.CloseKey)
        {
            _pinnedComp = null;
        }
        else if (target == Stage.CollapseKey)
        {
            // Keep the panel's top where it is on screen right now, so the arrow stays under the cursor.
            if (_layout?.Anchors.TryGetValue(Stage.PanelKey, out var panelAt) == true) _positions[Stage.PanelKey] = panelAt;
            if (!_positions.Remove(Stage.CollapsedKey)) _positions[Stage.CollapsedKey] = new Point(1, 0);
            SavePositions();
        }
        else if (ArenaStage.Folds.TryGetValue(target, out var list))
        {
            if (_layout?.Anchors.TryGetValue(list.Panel, out var listAt) == true) _positions[list.Panel] = listAt;
            if (!_positions.Remove(list.Collapsed)) _positions[list.Collapsed] = new Point(1, 0);
            SavePositions();
        }
        else if (Stage.SortOf(target) is { } sort)
        {
            _positions[Stage.SortKey] = new Point((int)sort, 0);
            SavePositions();
        }
        else if (target.StartsWith(Stage.CompHover))
        {
            var id = target[Stage.CompHover.Length..];
            _pinnedComp = _pinnedComp == id ? null : id;
            _exampleBoard = 0;
            _listPinned = true;
        }
        else
        {
            return;
        }
        Rebuild();
    }

    /// <summary>Your hero's box and the tier list wait a moment, so they don't pop up every time the cursor passes over them.</summary>
    private string? AfterDelay(string? target)
    {
        var wait = target == Stage.HeroHover ? HeroHoverDelay
            : target?.StartsWith(Stage.ShopHover) == true && _hover?.StartsWith(Stage.ShopHover) != true ? ShopHoverDelay
            : target == Stage.TabKey && !_listPinned && !Stage.KeepsListOpen(_hover) ? TabHoverDelay
            : TimeSpan.Zero;
        if (wait == TimeSpan.Zero)
        {
            _delayedTarget = null;
            return target;
        }
        if (target != _delayedTarget)
        {
            _delayedTarget = target;
            _delayStart = DateTime.UtcNow;
        }
        return DateTime.UtcNow - _delayStart >= wait ? target : null;
    }

    private void EndDrag()
    {
        if (_drag == null) return;
        _drag = null;
        _hoverTimer.Interval = HoverEvery;
    }

    private void SetHover(string? hover)
    {
        if (hover == _hover) return;
        _hover = hover;
        Rebuild();
    }

    private static Dictionary<string, Point> LoadPositions()
    {
        try
        {
            var saved = JsonSerializer.Deserialize<Dictionary<string, double[]>>(File.ReadAllText(LayoutFile)) ?? [];
            return saved.Where(p => p.Value.Length == 2).ToDictionary(p => p.Key, p => new Point(p.Value[0], p.Value[1]));
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    private void SavePositions()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(LayoutFile)!);
            File.WriteAllText(LayoutFile, JsonSerializer.Serialize(_positions.ToDictionary(p => p.Key, p => new[] { p.Value.X, p.Value.Y })));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Panels still move for this session; they just won't be remembered.
        }
    }

    private void FindGame()
    {
        if (_game != IntPtr.Zero && Native.IsWindow(_game)) return;
        _game = IntPtr.Zero;
        _placed = false;
        if (DateTime.UtcNow < _nextGameSearch) return;
        _nextGameSearch = DateTime.UtcNow + FindGameEvery;
        foreach (var process in Process.GetProcessesByName("Hearthstone"))
        {
            using (process)
            {
                if (process.MainWindowHandle != IntPtr.Zero)
                {
                    _game = process.MainWindowHandle;
                    return;
                }
            }
        }
    }

    private void Tick()
    {
        RefreshSkip();
        FindGame();
        var gameOnScreen = _game != IntPtr.Zero && !Native.IsIconic(_game);
        var gameInFront = _alwaysShow || Native.GetForegroundWindow() == _game;
        if (gameOnScreen && gameInFront) ReadDraftCards();
        if (_hidden || !gameOnScreen || !gameInFront || !Stage.HasContent(_state, _guides))
        {
            if (IsVisible)
            {
                EndDrag();
                SetClickThrough(true);
                Hide();
            }
            return;
        }
        FollowGameWindow();
        if (!IsVisible)
        {
            Show();
            // Other always-on-top windows may have appeared while this one was hidden.
            Native.SetWindowPos(_self, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
        }
    }

    /// <summary>
    /// While the server is still working out which three cards the Arena draft offers, it asks for the screen where
    /// they sit. Only while Hearthstone is in front, so nothing else on screen is ever sent.
    /// </summary>
    private void ReadDraftCards()
    {
        if (_state?.Arena?.Capture is not { Boxes.Length: > 0 } capture || _capturing || DateTime.UtcNow < _nextCapture) return;
        _nextCapture = DateTime.UtcNow + CaptureEvery;
        _capturing = true;
        var game = _game;
        _ = Task.Run(async () =>
        {
            try
            {
                if (ScreenGrab.Capture(game, capture) is { } payload) await _client.PostCaptureAsync(payload);
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException)
            {
                // The next round tries again.
            }
            finally
            {
                _capturing = false;
            }
        });
    }

    private void FollowGameWindow()
    {
        if (!Native.GetClientRect(_game, out var area) || area.Right <= 0 || area.Bottom <= 0) return;
        var origin = new Native.POINT();
        if (!Native.ClientToScreen(_game, ref origin)) return;

        var unchanged = _placed
            && origin.X == _origin.X && origin.Y == _origin.Y
            && area.Right == _gameArea.Right && area.Bottom == _gameArea.Bottom;
        if (unchanged) return;

        _origin = origin;
        _gameArea = area;
        _placed = true;
        Native.SetWindowPos(_self, Native.HWND_TOPMOST, origin.X, origin.Y, area.Right, area.Bottom, Native.SWP_NOACTIVATE);

        var pixelScale = VisualTreeHelper.GetDpi(this).DpiScaleY;
        var scale = area.Bottom / pixelScale / Stage.FrameHeight;
        _root.RenderTransform = new ScaleTransform(scale, scale);
        _frameWidth = (double)area.Right / area.Bottom * Stage.FrameHeight;
        Rebuild();
    }

    private void Rebuild()
    {
        _root.Children.Clear();
        _layout = null;
        _shownOpenFor = OpenFor();
        if (_state == null || !Stage.HasContent(_state, _guides)) return;
        var (canvas, layout) = Stage.Build(_state, _guides, _frameWidth, _hover, _positions, new Pins(_listPinned, _pinnedComp, _exampleBoard), new SkipView(_shownOpenFor, _helperReady, _notice));
        _root.Children.Add(canvas);
        _layout = layout;
    }
}
