using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace SnipLexHdrCapture
{
    internal static class Program
    {
        // DXGI_FORMAT values
        private const uint DXGI_FORMAT_R16G16B16A16_FLOAT = 10;
        private const uint DXGI_FORMAT_R10G10B10A2_UNORM = 24;
        private const uint DXGI_FORMAT_B8G8R8A8_UNORM = 87;

        // D3D11 constants
        private const uint D3D_DRIVER_TYPE_UNKNOWN = 0;
        private const uint D3D11_SDK_VERSION = 7;
        private const uint D3D11_USAGE_STAGING = 3;
        private const uint D3D11_CPU_ACCESS_READ = 0x20000;
        private const uint D3D11_MAP_READ = 1;

        // HRESULTs
        private const int DXGI_ERROR_WAIT_TIMEOUT = unchecked((int)0x887A0027);
        private const int DXGI_ERROR_NOT_FOUND = unchecked((int)0x887A0002);

        private static readonly Guid IID_IDXGIFactory1 = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
        private static readonly Guid IID_IDXGIOutput1 = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
        private static readonly Guid IID_IDXGIOutput5 = new Guid("80a07424-ab52-42eb-833c-0c42fd282d98");
        private static readonly Guid IID_ID3D11Texture2D = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");

        // DisplayConfig constants for querying Windows SDR White Level
        private const uint QDC_ONLY_ACTIVE_PATHS = 0x00000002;
        private const int DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME = 1;
        private const int DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO = 9;
        private const int DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL = 11;

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left, Top, Right, Bottom;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DXGI_OUTPUT_DESC
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string DeviceName;
            public RECT DesktopCoordinates;
            public int AttachedToDesktop;
            public int Rotation;
            public IntPtr Monitor;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DXGI_SAMPLE_DESC
        {
            public uint Count;
            public uint Quality;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3D11_TEXTURE2D_DESC
        {
            public uint Width;
            public uint Height;
            public uint MipLevels;
            public uint ArraySize;
            public uint Format;
            public DXGI_SAMPLE_DESC SampleDesc;
            public uint Usage;
            public uint BindFlags;
            public uint CPUAccessFlags;
            public uint MiscFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3D11_MAPPED_SUBRESOURCE
        {
            public IntPtr pData;
            public uint RowPitch;
            public uint DepthPitch;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DXGI_OUTDUPL_POINTER_POSITION
        {
            public int X;
            public int Y;
            public int Visible;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DXGI_OUTDUPL_FRAME_INFO
        {
            public long LastPresentTime;
            public long LastMouseUpdateTime;
            public uint AccumulatedFrames;
            public int RectsCoalesced;
            public int ProtectedContentMaskedOut;
            public DXGI_OUTDUPL_POINTER_POSITION PointerPosition;
            public uint TotalMetadataBufferSize;
            public uint PointerShapeBufferSize;
        }

        // DisplayConfig structs
        [StructLayout(LayoutKind.Sequential)]
        private struct LUID
        {
            public uint LowPart;
            public int HighPart;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_PATH_SOURCE_INFO
        {
            public LUID adapterId;
            public uint id;
            public uint modeInfoIdx;
            public uint statusFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_RATIONAL
        {
            public uint Numerator;
            public uint Denominator;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_PATH_TARGET_INFO
        {
            public LUID adapterId;
            public uint id;
            public uint modeInfoIdx;
            public uint outputTechnology;
            public uint rotation;
            public uint scaling;
            public DISPLAYCONFIG_RATIONAL refreshRate;
            public uint scanLineOrdering;
            public int targetAvailable;
            public uint statusFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_PATH_INFO
        {
            public DISPLAYCONFIG_PATH_SOURCE_INFO sourceInfo;
            public DISPLAYCONFIG_PATH_TARGET_INFO targetInfo;
            public uint flags;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_MODE_INFO
        {
            public uint infoType;
            public uint id;
            public LUID adapterId;
            [MarshalAs(UnmanagedType.ByValArray, SizeConst = 48)]
            public byte[] data;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_DEVICE_INFO_HEADER
        {
            public int type;
            public uint size;
            public LUID adapterId;
            public uint id;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct DISPLAYCONFIG_SOURCE_DEVICE_NAME
        {
            public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string viewGdiDeviceName;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO
        {
            public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
            public uint value;
            public uint colorEncoding;
            public uint bitsPerColorChannel;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct DISPLAYCONFIG_SDR_WHITE_LEVEL
        {
            public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
            public uint SDRWhiteLevel;
        }

        [DllImport("dxgi.dll")]
        private static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr ppFactory);

        [DllImport("d3d11.dll")]
        private static extern int D3D11CreateDevice(
            IntPtr pAdapter,
            uint DriverType,
            IntPtr Software,
            uint Flags,
            IntPtr pFeatureLevels,
            uint FeatureLevels,
            uint SDKVersion,
            out IntPtr ppDevice,
            out uint pFeatureLevel,
            out IntPtr ppImmediateContext);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        private static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPathArrayElements, out uint numModeInfoArrayElements);

        [DllImport("user32.dll")]
        private static extern int QueryDisplayConfig(
            uint flags,
            ref uint numPathArrayElements,
            [Out] DISPLAYCONFIG_PATH_INFO[] pathArray,
            ref uint numModeInfoArrayElements,
            [Out] DISPLAYCONFIG_MODE_INFO[] modeInfoArray,
            IntPtr currentTopologyId);

        [DllImport("user32.dll")]
        private static extern int DisplayConfigGetDeviceInfo(ref DISPLAYCONFIG_SOURCE_DEVICE_NAME requestPacket);

        [DllImport("user32.dll")]
        private static extern int DisplayConfigGetDeviceInfo(ref DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO requestPacket);

        [DllImport("user32.dll")]
        private static extern int DisplayConfigGetDeviceInfo(ref DISPLAYCONFIG_SDR_WHITE_LEVEL requestPacket);

        // COM delegates
        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int QueryInterfaceDelegate(IntPtr self, ref Guid riid, out IntPtr ppvObject);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate uint ReleaseDelegate(IntPtr self);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int EnumAdapters1Delegate(IntPtr self, uint adapter, out IntPtr ppAdapter);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int EnumOutputsDelegate(IntPtr self, uint output, out IntPtr ppOutput);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int GetOutputDescDelegate(IntPtr self, out DXGI_OUTPUT_DESC pDesc);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int DuplicateOutputDelegate(IntPtr self, IntPtr pDevice, out IntPtr ppOutputDuplication);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int DuplicateOutput1Delegate(
            IntPtr self,
            IntPtr pDevice,
            uint flags,
            uint supportedFormatsCount,
            uint[] pSupportedFormats,
            out IntPtr ppOutputDuplication);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int AcquireNextFrameDelegate(
            IntPtr self,
            uint timeoutMs,
            out DXGI_OUTDUPL_FRAME_INFO pFrameInfo,
            out IntPtr ppDesktopResource);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int ReleaseFrameDelegate(IntPtr self);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int CreateTexture2DDelegate(
            IntPtr self,
            ref D3D11_TEXTURE2D_DESC pDesc,
            IntPtr pInitialData,
            out IntPtr ppTexture2D);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate void GetTexture2DDescDelegate(IntPtr self, out D3D11_TEXTURE2D_DESC pDesc);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int MapDelegate(
            IntPtr self,
            IntPtr pResource,
            uint subresource,
            uint mapType,
            uint mapFlags,
            out D3D11_MAPPED_SUBRESOURCE pMappedResource);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate void UnmapDelegate(IntPtr self, IntPtr pResource, uint subresource);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate void CopyResourceDelegate(IntPtr self, IntPtr pDstResource, IntPtr pSrcResource);

        private static T GetVTableDelegate<T>(IntPtr comPtr, int slot) where T : class
        {
            IntPtr vtable = Marshal.ReadIntPtr(comPtr);
            IntPtr fnPtr = Marshal.ReadIntPtr(vtable, slot * IntPtr.Size);
            return Marshal.GetDelegateForFunctionPointer(fnPtr, typeof(T)) as T;
        }

        private static void SafeRelease(ref IntPtr ptr)
        {
            if (ptr != IntPtr.Zero)
            {
                GetVTableDelegate<ReleaseDelegate>(ptr, 2)(ptr);
                ptr = IntPtr.Zero;
            }
        }

        private static int QueryInterface(IntPtr ptr, Guid iid, out IntPtr result)
        {
            Guid g = iid;
            return GetVTableDelegate<QueryInterfaceDelegate>(ptr, 0)(ptr, ref g, out result);
        }

        private static void GetDisplayHdrInfo(string gdiDeviceName, out bool hdrEnabled, out float sdrWhiteScale)
        {
            hdrEnabled = false;
            sdrWhiteScale = 1.0f;

            try
            {
                uint pathCount, modeCount;
                if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, out pathCount, out modeCount) != 0)
                    return;

                var paths = new DISPLAYCONFIG_PATH_INFO[pathCount];
                var modes = new DISPLAYCONFIG_MODE_INFO[modeCount];
                if (QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero) != 0)
                    return;

                for (int i = 0; i < pathCount; i++)
                {
                    var srcName = new DISPLAYCONFIG_SOURCE_DEVICE_NAME();
                    srcName.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
                    srcName.header.size = (uint)Marshal.SizeOf(typeof(DISPLAYCONFIG_SOURCE_DEVICE_NAME));
                    srcName.header.adapterId = paths[i].sourceInfo.adapterId;
                    srcName.header.id = paths[i].sourceInfo.id;

                    if (DisplayConfigGetDeviceInfo(ref srcName) != 0) continue;
                    if (!string.Equals(srcName.viewGdiDeviceName, gdiDeviceName, StringComparison.OrdinalIgnoreCase))
                        continue;

                    var colorInfo = new DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO();
                    colorInfo.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO;
                    colorInfo.header.size = (uint)Marshal.SizeOf(typeof(DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO));
                    colorInfo.header.adapterId = paths[i].targetInfo.adapterId;
                    colorInfo.header.id = paths[i].targetInfo.id;

                    if (DisplayConfigGetDeviceInfo(ref colorInfo) == 0)
                    {
                        // bit 1 (0x2) = advancedColorEnabled
                        hdrEnabled = (colorInfo.value & 0x2) != 0;
                    }

                    var whiteInfo = new DISPLAYCONFIG_SDR_WHITE_LEVEL();
                    whiteInfo.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL;
                    whiteInfo.header.size = (uint)Marshal.SizeOf(typeof(DISPLAYCONFIG_SDR_WHITE_LEVEL));
                    whiteInfo.header.adapterId = paths[i].targetInfo.adapterId;
                    whiteInfo.header.id = paths[i].targetInfo.id;

                    if (DisplayConfigGetDeviceInfo(ref whiteInfo) == 0 && whiteInfo.SDRWhiteLevel > 0)
                    {
                        // SDRWhiteLevel is in units of 1/1000 of 80 nits (e.g. 3000 -> 3.0x scRGB linear = 240 nits)
                        sdrWhiteScale = whiteInfo.SDRWhiteLevel / 1000.0f;
                    }
                    break;
                }
            }
            catch
            {
                // Fallback safely
            }
        }

        // Precomputed FP16 -> float lookup table for blazing fast 4K tone mapping
        private static float[] BuildHalfToFloatTable()
        {
            var table = new float[65536];
            for (int h = 0; h < 65536; h++)
            {
                int sign = (h >> 15) & 1;
                int exp = (h >> 10) & 0x1F;
                int mant = h & 0x3FF;
                float val;
                if (exp == 0)
                {
                    val = mant == 0 ? 0.0f : (float)(mant * Math.Pow(2.0, -24));
                }
                else if (exp == 31)
                {
                    val = mant == 0 ? float.PositiveInfinity : float.NaN;
                }
                else
                {
                    val = (float)((1.0 + mant / 1024.0) * Math.Pow(2.0, exp - 15));
                }
                table[h] = sign == 1 ? -val : val;
            }
            return table;
        }

        private static byte LinearToSrgbByte(float linear)
        {
            if (float.IsNaN(linear) || linear <= 0.0f) return 0;
            // Smooth C1 soft-knee HDR shoulder above 0.85 so SDR text/UI stays crisp
            // while HDR highlights (> 1.0) roll off gently without clipping to solid white
            float mapped = linear <= 0.85f
                ? linear
                : 0.85f + 0.15f * ((linear - 0.85f) / (0.15f + (linear - 0.85f)));

            if (mapped >= 1.0f) return 255;
            float srgb = mapped <= 0.0031308f
                ? 12.92f * mapped
                : 1.055f * (float)Math.Pow(mapped, 1.0 / 2.4) - 0.055f;

            int b = (int)(srgb * 255.0f + 0.5f);
            return (byte)(b < 0 ? 0 : (b > 255 ? 255 : b));
        }

        private static ImageCodecInfo GetJpegEncoder()
        {
            foreach (var codec in ImageCodecInfo.GetImageEncoders())
            {
                if (codec.MimeType == "image/jpeg") return codec;
            }
            return null;
        }

        private static unsafe int Main(string[] args)
        {
            // Per-Monitor V2 DPI awareness is REQUIRED by Windows for DXGI DuplicateOutput1 to return FP16 HDR surfaces!
            try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch { }

            string outPath = null;
            int targetX = int.MinValue;
            int targetY = int.MinValue;
            int quality = 90;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--out" && i + 1 < args.Length) outPath = args[++i];
                else if (args[i] == "--x" && i + 1 < args.Length) int.TryParse(args[++i], out targetX);
                else if (args[i] == "--y" && i + 1 < args.Length) int.TryParse(args[++i], out targetY);
                else if (args[i] == "--quality" && i + 1 < args.Length) int.TryParse(args[++i], out quality);
            }

            if (string.IsNullOrEmpty(outPath))
            {
                Console.Error.WriteLine("Usage: win-hdr-capture.exe --out <path.jpg> [--x <px> --y <px>] [--quality 90]");
                return 2;
            }

            IntPtr factory = IntPtr.Zero;
            IntPtr matchedAdapter = IntPtr.Zero;
            IntPtr matchedOutput = IntPtr.Zero;
            IntPtr device = IntPtr.Zero;
            IntPtr context = IntPtr.Zero;
            IntPtr output5 = IntPtr.Zero;
            IntPtr output1 = IntPtr.Zero;
            IntPtr duplication = IntPtr.Zero;
            IntPtr desktopResource = IntPtr.Zero;
            IntPtr desktopTex = IntPtr.Zero;
            IntPtr stagingTex = IntPtr.Zero;
            bool frameAcquired = false;

            try
            {
                Guid factoryIid = IID_IDXGIFactory1;
                int hr = CreateDXGIFactory1(ref factoryIid, out factory);
                if (hr < 0) throw new Exception("CreateDXGIFactory1 failed: 0x" + hr.ToString("X8"));

                var enumAdapters1 = GetVTableDelegate<EnumAdapters1Delegate>(factory, 12);
                DXGI_OUTPUT_DESC matchedDesc = default(DXGI_OUTPUT_DESC);

                for (uint a = 0; ; a++)
                {
                    IntPtr adapter;
                    hr = enumAdapters1(factory, a, out adapter);
                    if (hr == DXGI_ERROR_NOT_FOUND || hr < 0) break;

                    var enumOutputs = GetVTableDelegate<EnumOutputsDelegate>(adapter, 7);
                    bool foundOnAdapter = false;

                    for (uint o = 0; ; o++)
                    {
                        IntPtr output;
                        hr = enumOutputs(adapter, o, out output);
                        if (hr == DXGI_ERROR_NOT_FOUND || hr < 0) break;

                        DXGI_OUTPUT_DESC desc;
                        GetVTableDelegate<GetOutputDescDelegate>(output, 7)(output, out desc);

                        bool isMatch = false;
                        if (targetX == int.MinValue || targetY == int.MinValue)
                        {
                            isMatch = desc.AttachedToDesktop != 0;
                        }
                        else
                        {
                            isMatch = desc.AttachedToDesktop != 0 &&
                                      targetX >= desc.DesktopCoordinates.Left &&
                                      targetX < desc.DesktopCoordinates.Right &&
                                      targetY >= desc.DesktopCoordinates.Top &&
                                      targetY < desc.DesktopCoordinates.Bottom;
                        }

                        if (isMatch)
                        {
                            matchedAdapter = adapter;
                            matchedOutput = output;
                            matchedDesc = desc;
                            foundOnAdapter = true;
                            break;
                        }

                        SafeRelease(ref output);
                    }

                    if (foundOnAdapter) break;
                    SafeRelease(ref adapter);
                }

                if (matchedOutput == IntPtr.Zero)
                    throw new Exception("No matching active DXGI output found");

                bool hdrEnabled;
                float sdrWhiteScale;
                GetDisplayHdrInfo(matchedDesc.DeviceName, out hdrEnabled, out sdrWhiteScale);
                if (sdrWhiteScale < 0.5f) sdrWhiteScale = 1.0f;

                uint featureLevel;
                hr = D3D11CreateDevice(
                    matchedAdapter,
                    D3D_DRIVER_TYPE_UNKNOWN,
                    IntPtr.Zero,
                    0,
                    IntPtr.Zero,
                    0,
                    D3D11_SDK_VERSION,
                    out device,
                    out featureLevel,
                    out context);
                if (hr < 0) throw new Exception("D3D11CreateDevice failed: 0x" + hr.ToString("X8"));

                // Prefer IDXGIOutput5::DuplicateOutput1 requesting FP16 scRGB (HDR) + BGRA8 (SDR)
                if (QueryInterface(matchedOutput, IID_IDXGIOutput5, out output5) >= 0 && output5 != IntPtr.Zero)
                {
                    uint[] formats = hdrEnabled
                        ? new uint[] { DXGI_FORMAT_R16G16B16A16_FLOAT, DXGI_FORMAT_B8G8R8A8_UNORM }
                        : new uint[] { DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_R16G16B16A16_FLOAT };

                    hr = GetVTableDelegate<DuplicateOutput1Delegate>(output5, 26)(
                        output5,
                        device,
                        0,
                        (uint)formats.Length,
                        formats,
                        out duplication);
                }

                // Fallback to IDXGIOutput1::DuplicateOutput
                if (duplication == IntPtr.Zero)
                {
                    hr = QueryInterface(matchedOutput, IID_IDXGIOutput1, out output1);
                    if (hr < 0) throw new Exception("QI IDXGIOutput1 failed: 0x" + hr.ToString("X8"));
                    hr = GetVTableDelegate<DuplicateOutputDelegate>(output1, 22)(output1, device, out duplication);
                    if (hr < 0) throw new Exception("DuplicateOutput failed: 0x" + hr.ToString("X8"));
                }

                var acquireNextFrame = GetVTableDelegate<AcquireNextFrameDelegate>(duplication, 8);
                var releaseFrame = GetVTableDelegate<ReleaseFrameDelegate>(duplication, 14);

                // First frame from a fresh DXGI duplication can be empty/stale; retry briefly up to 3 times
                DXGI_OUTDUPL_FRAME_INFO frameInfo = default(DXGI_OUTDUPL_FRAME_INFO);
                for (int attempt = 0; attempt < 5; attempt++)
                {
                    hr = acquireNextFrame(duplication, 250, out frameInfo, out desktopResource);
                    if (hr >= 0 && desktopResource != IntPtr.Zero)
                    {
                        frameAcquired = true;
                        if (frameInfo.LastPresentTime != 0 || attempt >= 1)
                            break;
                        SafeRelease(ref desktopResource);
                        releaseFrame(duplication);
                        frameAcquired = false;
                        Thread.Sleep(25);
                    }
                    else if (hr == DXGI_ERROR_WAIT_TIMEOUT)
                    {
                        Thread.Sleep(20);
                    }
                    else
                    {
                        throw new Exception("AcquireNextFrame failed: 0x" + hr.ToString("X8"));
                    }
                }

                if (!frameAcquired || desktopResource == IntPtr.Zero)
                    throw new Exception("Timed out acquiring desktop frame");

                hr = QueryInterface(desktopResource, IID_ID3D11Texture2D, out desktopTex);
                if (hr < 0) throw new Exception("QI ID3D11Texture2D failed: 0x" + hr.ToString("X8"));

                D3D11_TEXTURE2D_DESC srcDesc;
                GetVTableDelegate<GetTexture2DDescDelegate>(desktopTex, 10)(desktopTex, out srcDesc);

                var stageDesc = srcDesc;
                stageDesc.Usage = D3D11_USAGE_STAGING;
                stageDesc.BindFlags = 0;
                stageDesc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
                stageDesc.MiscFlags = 0;

                hr = GetVTableDelegate<CreateTexture2DDelegate>(device, 5)(device, ref stageDesc, IntPtr.Zero, out stagingTex);
                if (hr < 0) throw new Exception("CreateTexture2D staging failed: 0x" + hr.ToString("X8"));

                GetVTableDelegate<CopyResourceDelegate>(context, 47)(context, stagingTex, desktopTex);

                D3D11_MAPPED_SUBRESOURCE mapped;
                hr = GetVTableDelegate<MapDelegate>(context, 14)(context, stagingTex, 0, D3D11_MAP_READ, 0, out mapped);
                if (hr < 0) throw new Exception("Map staging texture failed: 0x" + hr.ToString("X8"));

                int width = (int)srcDesc.Width;
                int height = (int)srcDesc.Height;

                try
                {
                    using (var bmp = new Bitmap(width, height, PixelFormat.Format32bppRgb))
                    {
                        var bmpData = bmp.LockBits(
                            new Rectangle(0, 0, width, height),
                            ImageLockMode.WriteOnly,
                            PixelFormat.Format32bppRgb);

                        try
                        {
                            byte* dstBase = (byte*)bmpData.Scan0;
                            int dstStride = bmpData.Stride;
                            byte* srcBase = (byte*)mapped.pData;
                            int srcStride = (int)mapped.RowPitch;

                            if (srcDesc.Format == DXGI_FORMAT_R16G16B16A16_FLOAT)
                            {
                                float[] halfTable = BuildHalfToFloatTable();
                                float invWhite = 1.0f / sdrWhiteScale;

                                // Parallel row tone-mapping for instant 4K conversion
                                System.Threading.Tasks.Parallel.For(0, height, y =>
                                {
                                    ushort* srcRow = (ushort*)(srcBase + y * srcStride);
                                    byte* dstRow = dstBase + y * dstStride;
                                    for (int x = 0; x < width; x++)
                                    {
                                        int si = x * 4;
                                        float r = halfTable[srcRow[si + 0]] * invWhite;
                                        float g = halfTable[srcRow[si + 1]] * invWhite;
                                        float b = halfTable[srcRow[si + 2]] * invWhite;

                                        int di = x * 4;
                                        dstRow[di + 0] = LinearToSrgbByte(b);
                                        dstRow[di + 1] = LinearToSrgbByte(g);
                                        dstRow[di + 2] = LinearToSrgbByte(r);
                                        dstRow[di + 3] = 255;
                                    }
                                });
                            }
                            else if (srcDesc.Format == DXGI_FORMAT_B8G8R8A8_UNORM)
                            {
                                int copyBytes = width * 4;
                                for (int y = 0; y < height; y++)
                                {
                                    Buffer.MemoryCopy(srcBase + y * srcStride, dstBase + y * dstStride, dstStride, copyBytes);
                                }
                            }
                            else
                            {
                                throw new Exception("Unsupported DXGI texture format: " + srcDesc.Format);
                            }
                        }
                        finally
                        {
                            bmp.UnlockBits(bmpData);
                        }

                        var encoder = GetJpegEncoder();
                        if (encoder != null)
                        {
                            using (var encParams = new EncoderParameters(1))
                            {
                                encParams.Param[0] = new EncoderParameter(Encoder.Quality, (long)quality);
                                bmp.Save(outPath, encoder, encParams);
                            }
                        }
                        else
                        {
                            bmp.Save(outPath, ImageFormat.Png);
                        }
                    }
                }
                finally
                {
                    GetVTableDelegate<UnmapDelegate>(context, 15)(context, stagingTex, 0);
                }

                Console.WriteLine(
                    "{\"ok\":true,\"width\":" + width +
                    ",\"height\":" + height +
                    ",\"format\":" + srcDesc.Format +
                    ",\"hdr\":" + (hdrEnabled ? "true" : "false") +
                    ",\"sdrWhiteScale\":" + sdrWhiteScale.ToString("F2", System.Globalization.CultureInfo.InvariantCulture) + "}");
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message);
                return 1;
            }
            finally
            {
                SafeRelease(ref stagingTex);
                SafeRelease(ref desktopTex);
                SafeRelease(ref desktopResource);
                if (frameAcquired && duplication != IntPtr.Zero)
                {
                    GetVTableDelegate<ReleaseFrameDelegate>(duplication, 14)(duplication);
                }
                SafeRelease(ref duplication);
                SafeRelease(ref output1);
                SafeRelease(ref output5);
                SafeRelease(ref context);
                SafeRelease(ref device);
                SafeRelease(ref matchedOutput);
                SafeRelease(ref matchedAdapter);
                SafeRelease(ref factory);
            }
        }
    }
}
