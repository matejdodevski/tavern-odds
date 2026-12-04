using System.Runtime.InteropServices;

namespace TavernOdds.Overlay;

/// <summary>
/// Copies the parts of the screen where the Arena draft cards sit, for the server to recognise them. Hearthstone's
/// logs name every card you pick but never the three on offer, and this app does not read the game's memory.
/// Only the pixels the server asks for are copied, shrunk to a few thousand, and nothing is ever saved.
/// </summary>
internal static class ScreenGrab
{
    [StructLayout(LayoutKind.Sequential)]
    private struct BitmapInfoHeader
    {
        public uint Size;
        public int Width;
        public int Height;
        public ushort Planes;
        public ushort BitCount;
        public uint Compression;
        public uint SizeImage;
        public int XPelsPerMeter;
        public int YPelsPerMeter;
        public uint ClrUsed;
        public uint ClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BitmapInfo
    {
        public BitmapInfoHeader Header;
        public uint Colors;
    }

    // Without CAPTUREBLT, layered windows such as this overlay stay out of the copy, so badges never get read as cards.
    private const uint SRCCOPY = 0x00CC0020;

    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hWnd, IntPtr hdc);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr hdc, IntPtr obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] private static extern bool BitBlt(IntPtr dest, int x, int y, int width, int height, IntPtr source, int sx, int sy, uint rop);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateDIBSection(IntPtr hdc, ref BitmapInfo info, uint usage, out IntPtr bits, IntPtr section, uint offset);

    /// <summary>
    /// The boxes are in the overlay's frame: 1080 units tall, x measured from the window's centre. Each comes back
    /// at <c>capture.Scale</c> pixels per unit, whatever the window's size.
    /// </summary>
    public static CapturePayload? Capture(IntPtr game, ArenaCapture capture)
    {
        if (!Native.GetClientRect(game, out var area) || area.Right <= 0 || area.Bottom <= 0) return null;
        var origin = new Native.POINT();
        if (!Native.ClientToScreen(game, ref origin)) return null;
        var unit = area.Bottom / Stage.FrameHeight;
        var centre = origin.X + area.Right / 2.0;

        var rects = capture.Boxes.Select(b => (Box: b, X: centre + b.X * unit, Y: origin.Y + b.Y * unit, W: b.Width * unit, H: b.Height * unit)).ToList();
        var left = (int)Math.Floor(rects.Min(r => r.X));
        var top = (int)Math.Floor(rects.Min(r => r.Y));
        var width = (int)Math.Ceiling(rects.Max(r => r.X + r.W)) - left;
        var height = (int)Math.Ceiling(rects.Max(r => r.Y + r.H)) - top;
        if (width <= 0 || height <= 0) return null;

        var pixels = Copy(left, top, width, height);
        if (pixels == null) return null;

        var cards = rects.Select(r =>
        {
            var w = Math.Max(1, (int)Math.Round(r.Box.Width * capture.Scale));
            var h = Math.Max(1, (int)Math.Round(r.Box.Height * capture.Scale));
            return new CapturedCard(r.Box.Slot, w, h, Convert.ToBase64String(Shrink(pixels, width, height, r.X - left, r.Y - top, r.W, r.H, w, h)));
        }).ToArray();
        return new CapturePayload(capture.Key, cards);
    }

    /// <summary>The screen's pixels in a rectangle, as BGRA rows from the top.</summary>
    private static byte[]? Copy(int left, int top, int width, int height)
    {
        var screen = GetDC(IntPtr.Zero);
        if (screen == IntPtr.Zero) return null;
        var memory = CreateCompatibleDC(screen);
        var info = new BitmapInfo
        {
            Header = new BitmapInfoHeader
            {
                Size = (uint)Marshal.SizeOf<BitmapInfoHeader>(),
                Width = width,
                Height = -height, // negative: rows run from the top
                Planes = 1,
                BitCount = 32,
            },
        };
        var bitmap = CreateDIBSection(screen, ref info, 0, out var bits, IntPtr.Zero, 0);
        try
        {
            if (memory == IntPtr.Zero || bitmap == IntPtr.Zero) return null;
            var previous = SelectObject(memory, bitmap);
            var copied = BitBlt(memory, 0, 0, width, height, screen, left, top, SRCCOPY);
            SelectObject(memory, previous);
            if (!copied) return null;
            var pixels = new byte[width * height * 4];
            Marshal.Copy(bits, pixels, 0, pixels.Length);
            return pixels;
        }
        finally
        {
            if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
            if (memory != IntPtr.Zero) DeleteDC(memory);
            ReleaseDC(IntPtr.Zero, screen);
        }
    }

    /// <summary>Averages a rectangle of BGRA pixels down to <paramref name="w"/> by <paramref name="h"/> RGBA pixels.</summary>
    private static byte[] Shrink(byte[] source, int sourceWidth, int sourceHeight, double x, double y, double width, double height, int w, int h)
    {
        var output = new byte[w * h * 4];
        var stepX = width / w;
        var stepY = height / h;
        for (var j = 0; j < h; j++)
        {
            var y0 = Math.Clamp((int)Math.Floor(y + j * stepY), 0, sourceHeight - 1);
            var y1 = Math.Clamp((int)Math.Floor(y + (j + 1) * stepY), y0 + 1, sourceHeight);
            for (var i = 0; i < w; i++)
            {
                var x0 = Math.Clamp((int)Math.Floor(x + i * stepX), 0, sourceWidth - 1);
                var x1 = Math.Clamp((int)Math.Floor(x + (i + 1) * stepX), x0 + 1, sourceWidth);
                long r = 0, g = 0, b = 0, n = 0;
                for (var sy = y0; sy < y1; sy++)
                {
                    var row = sy * sourceWidth * 4;
                    for (var sx = x0; sx < x1; sx++)
                    {
                        var o = row + sx * 4;
                        b += source[o];
                        g += source[o + 1];
                        r += source[o + 2];
                        n++;
                    }
                }
                var at = (j * w + i) * 4;
                output[at] = (byte)(r / n);
                output[at + 1] = (byte)(g / n);
                output[at + 2] = (byte)(b / n);
                output[at + 3] = 255;
            }
        }
        return output;
    }
}
