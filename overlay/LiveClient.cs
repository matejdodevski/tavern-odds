using System.Net.Http;
using System.Text.Json;

namespace TavernOdds.Overlay;

public sealed record Tip(string Text, string? Date);
public sealed record CompInfo(string Name, double? Est, int N, string? Rating, string[]? Core);
public sealed record OwnRecord(double Avg, int Games);
public sealed record Option(string Id, string? Name, double? Est, double? Gap, string? Verdict, double? Top4, double? Win, double? Pick, int Games, int? Slot, Tip[]? Tips, CompInfo[]? Comps, OwnRecord? Mine, string? Tier = null, string? Hero = null);
public sealed record TrinketOffer(string Kind, Option[] Options);
/// <summary>
/// The Timewarped Tavern's cards on offer, best first. Turn is the game turn of the visit: 6 or 9 for most heroes.
/// Size is how many cards stand in Bob's row, counting ones you can no longer afford, which are not on offer.
/// </summary>
public sealed record TimewarpOffer(int Turn, Option[] Options, int? Size = null);
public sealed record CardRef(string Id, string Name);
public sealed record CurrentComp(string Id, string Name, string Rating, double? Avg, CardRef[]? NeedCards, int Have, int Total);
public sealed record ShopPick(string Id, string Name, string Comp, bool ForCurrent);
public sealed record PickedTrinket(string Name, Tip[]? Tips, CompInfo[]? Comps);
public sealed record HeroInfo(string Name, double? BoardNow, double? BoardNext, double? CombatNow, CompInfo[]? Comps, CurrentComp? Current, ShopPick[]? ShopPicks, double? YourBoard, double? YourBoardAverage, string? Pace, int TribesSeen, Tip[]? Tips, PickedTrinket[]? Trinkets, OwnRecord? Mine);
public sealed record TribeName(int Id, string Name);
public sealed record LastMet(int Turn, int Age, string[] Cards);
public sealed record LevelGuard(int Minions, int Stats, int Expected, int Gold, int Buys);
public sealed record NextFight(string Id, string Name, int Health, int? Tier, int? Place, bool Ghost, string? Verdict, int You, int? WithGold, int? Expected, int MyHealth, string Loss, int? Cap, LastMet? LastMet, LevelGuard? Guard);
public sealed record ShopBuild(string Name, string? Tier, bool Core, bool Yours);
public sealed record TavernMinion(string Id, string Name, int Slot, int? Tier, string? Key, int Core, int Fits, ShopBuild[]? Builds, bool Owned, double? Impact);
public sealed record Tavern(int Size, TavernMinion[] Minions);
public sealed record ShopClock(int Left, int? Gold);
public sealed record EarlyFight(int Turn, int Chance, string Odds, string? Result);
public sealed record EarlyFights(EarlyFight[] Fights, int Score, string? Verdict, int Favoured, int? Spare, int? Top4 = null);
public sealed record ArenaOption(string Id, string Name, int Slot, int? Cost, double? DrawnWinrate, double? DeckWinrate, double? Quality, double? Curve, double? Score, string? Verdict, double? Gap, int Games, string? Source, string? Note, double? Impact, double? KeptBy, bool Versus, double? HandWinrate = null, string? ClassName = null,
    double? RunShare = null, ArenaStandout[]? Standouts = null);
/// <summary>One of a class's best cards, shown when the cursor rests on a hero before the draft.</summary>
public sealed record ArenaStandout(string Id, string Name, int? Cost, double? DrawnWinrate, double? Quality, int Games);
public sealed record CaptureBox(int Slot, double X, double Y, double Width, double Height);
public sealed record ArenaCapture(string Key, double Scale, CaptureBox[] Boxes);
public sealed record ArenaCurve(int[] Have, double[]? Target);
/// <summary>One card in the redraft advice; Count copies of it.</summary>
public sealed record ArenaCut(string Id, string Name, int? Cost, double? DrawnWinrate, double? Quality, double? Value, string? Note, int Games, string? Source, int Count);
public sealed record ArenaClose(string Out, string In);
/// <summary>A card of your deck in an Arena game: Count copies brought, Left still in the deck.</summary>
public sealed record DeckCard(string Id, string Name, int? Cost, string? Rarity, int Count, int Left);
public sealed record ArenaDeck(DeckCard[] Cards, int InDeck, int Size);
/// <summary>A card the opponent likely brought: Share percent of their class's decks hold it; Seen copies they have played.</summary>
public sealed record ArenaLikely(string Id, string Name, int? Cost, string? Rarity, double Share, int Seen);
/// <summary>The opponent's likely cards, and the mana they have this turn (TheirTurn) or will have next.</summary>
public sealed record ArenaOpponent(string ClassName, bool StatsReady, int Mana, bool TheirTurn, ArenaLikely[] Cards);
public sealed record ArenaView(string Phase, string? Mode, string? ClassName, string? OpponentClass, int Pick, int Picks, ArenaOption[]? Options, int[]? Missing, bool StatsReady, int LoadingPortraits, bool Unreadable, ArenaCurve? Curve, ArenaCapture? Capture,
    bool Redraft = false, double? ClassWinrate = null, ArenaCut[]? TakeOut = null, ArenaCut[]? PutIn = null, ArenaCut[]? LeaveOut = null, ArenaClose? Close = null, bool Exact = true, ArenaDeck? Deck = null, ArenaOpponent? Opponent = null);
public sealed record LiveState(string? Status, string? StartedAt, int Turn, Option[]? Heroes, TrinketOffer? Trinket, HeroInfo? HeroInfo, int[]? Lobby, int LobbySize, string? CompsKey, TribeName[]? Tribes, string[]? OwnedCards, string[]? ShopCards, NextFight? NextFight, DateTime? ShopOpenSince, Tavern? Tavern = null, ShopClock? ShopClock = null, EarlyFights? Early = null, int? Bracket = null, ArenaView? Arena = null, Option[]? Powers = null, TimewarpOffer? Timewarp = null);
public sealed record CapturedCard(int Slot, int Width, int Height, string Rgba);
public sealed record CapturePayload(string Key, CapturedCard[] Boxes);
public sealed record GameServer(string? Address);
public sealed record ExampleMinion(string Id, string Name, int Atk, int Health, bool Golden);
public sealed record ExampleBoard(string? Hero, int? Mmr, int? Turn, ExampleMinion[] Board);
public sealed record CompGuide(string Id, string Name, string? TribeName, string? Tier, double? Avg, int Games, string? Difficulty, string? HowTo, string? When, string? Date, CardRef[] Core, CardRef[] Addon, ExampleBoard[]? Examples, double? Top4 = null, double? First = null);

/// <summary>Follows the local Tavern Odds server. Everything the overlay shows comes from here.</summary>
internal sealed class LiveClient
{
    private static readonly TimeSpan PollEvery = TimeSpan.FromMilliseconds(300);
    private static readonly TimeSpan GiveUpAfter = TimeSpan.FromSeconds(20);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(3) };
    private readonly string _url;

    public LiveClient(int port) => _url = $"http://127.0.0.1:{port}/api/live";

    public event Action<LiveState>? Changed;

    /// <summary>Raised when the server has been gone a while, so closing the app closes the overlay too.</summary>
    public event Action? ServerLost;

    public async Task<CompGuide[]> FetchGuidesAsync()
    {
        var text = await _http.GetStringAsync(_url.Replace("/api/live", "/api/overlay/comps"));
        return JsonSerializer.Deserialize<CompGuide[]>(text, Json) ?? [];
    }

    /// <summary>The game server Hearthstone last connected to, as "ip:port".</summary>
    public async Task<string?> FetchGameServerAsync()
    {
        var text = await _http.GetStringAsync(_url.Replace("/api/live", "/api/game-server"));
        return JsonSerializer.Deserialize<GameServer>(text, Json)?.Address;
    }

    /// <summary>Sends what is on screen where the Arena draft cards sit. The server reads it and forgets it.</summary>
    public async Task PostCaptureAsync(CapturePayload payload)
    {
        using var body = new StringContent(JsonSerializer.Serialize(payload, Json), System.Text.Encoding.UTF8, "application/json");
        using var response = await _http.PostAsync(_url.Replace("/api/live", "/api/arena/capture"), body);
    }

    public async Task<LiveState?> FetchAsync()
    {
        var text = await _http.GetStringAsync(_url);
        return JsonSerializer.Deserialize<LiveState>(text, Json);
    }

    public async Task RunAsync(CancellationToken cancel)
    {
        string? last = null;
        var lastSuccess = DateTime.UtcNow;
        while (!cancel.IsCancellationRequested)
        {
            try
            {
                var text = await _http.GetStringAsync(_url, cancel);
                lastSuccess = DateTime.UtcNow;
                if (text != last)
                {
                    last = text;
                    var state = JsonSerializer.Deserialize<LiveState>(text, Json);
                    if (state != null) Changed?.Invoke(state);
                }
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
            {
                if (DateTime.UtcNow - lastSuccess > GiveUpAfter)
                {
                    ServerLost?.Invoke();
                    return;
                }
            }
            try { await Task.Delay(PollEvery, cancel); }
            catch (TaskCanceledException) { return; }
        }
    }
}
