using System.Collections.Concurrent;
using System.IO;
using System.Net.Http;
using System.Windows.Media.Imaging;

namespace TavernOdds.Overlay;

/// <summary>Card art from the local server. Drawing must never wait on it, so a missing image just appears a moment later.</summary>
internal static class ArtCache
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };
    private static readonly ConcurrentDictionary<string, BitmapSource?> Images = new();
    private static readonly ConcurrentDictionary<string, Task> Loading = new();

    public static string ServerUrl { get; set; } = "";

    public static event Action? Arrived;

    /// <summary>The middle of a card's art, for the round portraits.</summary>
    public static BitmapSource? Get(string id) => Fetch(id, $"/art/{id}.jpg", 180);

    /// <summary>The whole card as the game shows it, text and all, 320 pixels wide.</summary>
    public static BitmapSource? Card(string id) => Fetch("card:" + id, $"/render/{id}.png", 320);

    private static BitmapSource? Fetch(string key, string path, int width)
    {
        if (Images.TryGetValue(key, out var image)) return image;
        Images[key] = null;
        Loading[key] = LoadAsync(key, path, width);
        return null;
    }

    /// <summary>Test aid: lets a snapshot draw with every portrait it asked for.</summary>
    public static Task AllLoaded() => Task.WhenAll(Loading.Values);

    private static async Task LoadAsync(string key, string path, int width)
    {
        try
        {
            var bytes = await Http.GetByteArrayAsync(ServerUrl + path);
            var bitmap = new BitmapImage();
            bitmap.BeginInit();
            bitmap.CacheOption = BitmapCacheOption.OnLoad;
            bitmap.DecodePixelWidth = width;
            bitmap.StreamSource = new MemoryStream(bytes);
            bitmap.EndInit();
            bitmap.Freeze();
            Images[key] = bitmap;
            Arrived?.Invoke();
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or NotSupportedException)
        {
            // No art for this card: its circle simply stays blank.
        }
    }
}
