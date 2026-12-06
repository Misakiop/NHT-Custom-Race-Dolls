using System;
using System.Collections.Generic;
using UnityEngine;
using Verse;

namespace NHT_CustomDolls
{
    /// <summary>
    /// 贴图加载、灰度化、蒙版着色、旋转、Alpha 包围盒裁剪与方向回退的集中缓存服务。
    /// </summary>
    internal static class TextureEffects
    {
        private struct TintTexKey : IEquatable<TintTexKey>
        {
            public int srcId, maskId, r, g, b;
            public TintTexKey(int srcId, int maskId, Color c)
            {
                this.srcId = srcId;
                this.maskId = maskId;
                this.r = Mathf.RoundToInt(c.r * 1000f);
                this.g = Mathf.RoundToInt(c.g * 1000f);
                this.b = Mathf.RoundToInt(c.b * 1000f);
            }
            public bool Equals(TintTexKey o)
            {
                return srcId == o.srcId && maskId == o.maskId && r == o.r && g == o.g && b == o.b;
            }
            public override bool Equals(object obj)
            {
                return obj is TintTexKey && Equals((TintTexKey)obj);
            }
            public override int GetHashCode()
            {
                unchecked
                {
                    int h = (srcId * 397) ^ maskId;
                    h = (h * 397) ^ r;
                    h = (h * 397) ^ g;
                    h = (h * 397) ^ b;
                    return h;
                }
            }
        }

        private struct RotTexKey : IEquatable<RotTexKey>
        {
            public int srcId, deg10;
            public RotTexKey(int srcId, float deg)
            {
                this.srcId = srcId;
                this.deg10 = Mathf.RoundToInt(deg * 10f);
            }
            public bool Equals(RotTexKey o) { return srcId == o.srcId && deg10 == o.deg10; }
            public override bool Equals(object obj) { return obj is RotTexKey && Equals((RotTexKey)obj); }
            public override int GetHashCode() { return unchecked((srcId * 397) ^ deg10); }
        }

        private struct AlphaBoxEntry
        {
            public bool ok;
            public int x, y, w, h;
        }

        private static readonly Dictionary<TintTexKey, Texture2D> tintTexCache = new Dictionary<TintTexKey, Texture2D>();
        private static readonly Dictionary<Texture2D, Texture2D> grayHairCache = new Dictionary<Texture2D, Texture2D>();
        private static readonly Dictionary<RotTexKey, Texture2D> rotCache = new Dictionary<RotTexKey, Texture2D>();
        private static readonly Dictionary<int, AlphaBoxEntry> alphaBoxCache = new Dictionary<int, AlphaBoxEntry>();
        private static readonly Dictionary<int, Texture2D> addonCropCache = new Dictionary<int, Texture2D>();
        private static readonly Dictionary<int, Texture2D> addonMaskCache = new Dictionary<int, Texture2D>();
        private static readonly Dictionary<int, bool> addonMaskMiss = new Dictionary<int, bool>();
        private static readonly Dictionary<int, bool> addonPixelCache = new Dictionary<int, bool>();
        private static readonly Dictionary<string, Texture2D> addonDirCache = new Dictionary<string, Texture2D>();
        private static readonly Dictionary<string, Texture2D> texLookupCache = new Dictionary<string, Texture2D>(StringComparer.Ordinal);

        private static void ClearDestroyTextures<TKey>(Dictionary<TKey, Texture2D> dict)
        {
            foreach (KeyValuePair<TKey, Texture2D> kv in dict)
            {
                if (kv.Value != null) UnityEngine.Object.Destroy(kv.Value);
            }
            dict.Clear();
        }

        // 仅在 HairFix.Prefix 帧首（尚未向 IMGUI 提交当帧绘制前）调用，安全释放长档累积的运行时 Texture2D 显存
        internal static void TrimCachesIfNeeded()
        {
            if (tintTexCache.Count > 512) ClearDestroyTextures(tintTexCache);
            if (grayHairCache.Count > 256) ClearDestroyTextures(grayHairCache);
            if (rotCache.Count > 256) ClearDestroyTextures(rotCache);
            if (addonCropCache.Count > 256) ClearDestroyTextures(addonCropCache);
            if (alphaBoxCache.Count > 2048) alphaBoxCache.Clear();
            if (addonMaskCache.Count > 2048) addonMaskCache.Clear();
            if (addonMaskMiss.Count > 2048) addonMaskMiss.Clear();
            if (addonPixelCache.Count > 2048) addonPixelCache.Clear();
            if (addonDirCache.Count > 2048) addonDirCache.Clear();
        }

        internal static Texture2D CachedTex(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            Texture2D hit;
            if (texLookupCache.TryGetValue(path, out hit))
            {
                if (!ReferenceEquals(hit, null))
                    return hit ? hit : (texLookupCache[path] = ContentFinder<Texture2D>.Get(path, false));
                return null;
            }
            if (texLookupCache.Count > 2048) texLookupCache.Clear();
            Texture2D t = ContentFinder<Texture2D>.Get(path, false);
            texLookupCache[path] = t;
            return t;
        }

        internal static Color[] SafePixels(Texture2D t)
        {
            return MissingPartRuntime.SafePixels(t);
        }

        internal static Texture2D GrayHairTex(Texture2D src)
        {
            if (src == null) return src;
            Texture2D cached;
            if (grayHairCache.TryGetValue(src, out cached) && cached != null) return cached;
            try
            {
                Color32[] px = null;
                if (src.isReadable)
                {
                    px = src.GetPixels32();
                }
                else
                {
                    RenderTexture rt = RenderTexture.GetTemporary(src.width, src.height, 0, RenderTextureFormat.ARGB32);
                    RenderTexture prev = RenderTexture.active;
                    try
                    {
                        Graphics.Blit(src, rt);
                        RenderTexture.active = rt;
                        Texture2D readable = new Texture2D(src.width, src.height, TextureFormat.RGBA32, false);
                        readable.ReadPixels(new Rect(0, 0, src.width, src.height), 0, 0);
                        readable.Apply(false, false);
                        px = readable.GetPixels32();
                        UnityEngine.Object.Destroy(readable);
                    }
                    finally
                    {
                        RenderTexture.active = prev;
                        RenderTexture.ReleaseTemporary(rt);
                    }
                }
                if (px == null) return src;
                for (int i = 0; i < px.Length; i++)
                {
                    Color32 c = px[i];
                    byte lum = (byte)((c.r * 299 + c.g * 587 + c.b * 114) / 1000);
                    px[i] = new Color32(lum, lum, lum, c.a);
                }
                Texture2D g = new Texture2D(src.width, src.height, TextureFormat.RGBA32, false);
                g.SetPixels32(px);
                g.Apply(false, false);
                g.filterMode = src.filterMode;
                g.wrapMode = src.wrapMode;
                grayHairCache[src] = g;
                return g;
            }
            catch (Exception) { return src; }
        }

        internal static Texture2D GrayOrFlat(Texture2D src)
        {
            return GrayHairTex(src);
        }

        internal static Texture2D TintedTexture(Texture2D src, Color c)
        {
            return TintedTexture(src, c, null);
        }

        internal static Texture2D TintedTexture(Texture2D src, Color c, Texture2D mask)
        {
            if (src == null) return null;
            TintTexKey key = new TintTexKey(src.GetInstanceID(), mask == null ? 0 : mask.GetInstanceID(), c);
            Texture2D hit;
            if (tintTexCache.TryGetValue(key, out hit) && hit != null) return hit;
            try
            {
                Color[] px = SafePixels(src);
                if (px == null) return null;
                Color[] mp = mask == null ? null : SafePixels(mask);
                for (int i = 0; i < px.Length; i++)
                {
                    float w = 1f;
                    if (mp != null && mp.Length > 0)
                    {
                        int mw = mask.width, mh = mask.height;
                        int x = i % src.width, y = i / src.width;
                        int mx = mw == src.width ? x : (int)((long)x * mw / src.width);
                        int my = mh == src.height ? y : (int)((long)y * mh / src.height);
                        int mi = my * mw + mx;
                        if (mi >= 0 && mi < mp.Length) w = Mathf.Clamp01(mp[mi].r);
                    }
                    px[i].r *= Mathf.Lerp(1f, c.r, w);
                    px[i].g *= Mathf.Lerp(1f, c.g, w);
                    px[i].b *= Mathf.Lerp(1f, c.b, w);
                }
                Texture2D t = new Texture2D(src.width, src.height, TextureFormat.RGBA32, false);
                t.SetPixels(px);
                t.Apply(false, false);
                t.wrapMode = src.wrapMode;
                t.filterMode = src.filterMode;
                tintTexCache[key] = t;
                return t;
            }
            catch (Exception) { return null; }
        }

        internal static Texture2D RotateTexture(Texture2D src, float deg)
        {
            if (src == null) return null;
            if (Mathf.Abs(deg) < 0.05f) return src;
            RotTexKey key = new RotTexKey(src.GetInstanceID(), deg);
            Texture2D hit;
            if (rotCache.TryGetValue(key, out hit) && hit != null) return hit;
            try
            {
                int w = src.width, h = src.height;
                Color[] sp = SafePixels(src);
                if (sp == null) return null;
                Color[] dp = new Color[w * h];
                float rad = deg * Mathf.Deg2Rad;
                float co = Mathf.Cos(rad), si = Mathf.Sin(rad);
                float cx = w / 2f, cy = h / 2f;
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++)
                    {
                        float dx = x - cx, dy = y - cy;
                        float sx = co * dx + si * dy + cx;
                        float sy = -si * dx + co * dy + cy;
                        int ix = (int)(sx + 0.5f), iy = (int)(sy + 0.5f);
                        if (ix >= 0 && ix < w && iy >= 0 && iy < h) dp[y * w + x] = sp[iy * w + ix];
                    }
                Texture2D t = new Texture2D(w, h, TextureFormat.RGBA32, false);
                t.SetPixels(dp);
                t.Apply(false, false);
                t.wrapMode = src.wrapMode;
                t.filterMode = src.filterMode;
                rotCache[key] = t;
                return t;
            }
            catch (Exception) { return null; }
        }

        internal static bool AlphaBBox(Texture2D t, out int bx, out int by, out int bw, out int bh)
        {
            bx = by = bw = bh = 0;
            if (t == null) return false;
            int id = t.GetInstanceID();
            AlphaBoxEntry entry;
            if (alphaBoxCache.TryGetValue(id, out entry))
            {
                bx = entry.x; by = entry.y; bw = entry.w; bh = entry.h;
                return entry.ok;
            }
            Color[] px = SafePixels(t);
            if (px == null)
            {
                alphaBoxCache[id] = new AlphaBoxEntry();
                return false;
            }
            int x0 = t.width, y0 = t.height, x1 = -1, y1 = -1;
            for (int y = 0; y < t.height; y++)
            {
                int row = y * t.width;
                for (int x = 0; x < t.width; x++)
                {
                    if (px[row + x].a <= 0.02f) continue;
                    if (x < x0) x0 = x;
                    if (x > x1) x1 = x;
                    if (y < y0) y0 = y;
                    if (y > y1) y1 = y;
                }
            }
            if (x1 < 0 || y1 < 0)
            {
                alphaBoxCache[id] = new AlphaBoxEntry();
                return false;
            }
            bx = x0; by = y0; bw = x1 - x0 + 1; bh = y1 - y0 + 1;
            AlphaBoxEntry saved = new AlphaBoxEntry();
            saved.ok = true; saved.x = bx; saved.y = by; saved.w = bw; saved.h = bh;
            alphaBoxCache[id] = saved;
            return true;
        }

        /* t110：AddonFollow 换上去的是裸贴图，HAR 原本靠 CutoutComplex 的 _m 遮罩决定
           「哪些像素吃发色」（遮罩红=染色权重，黑=保留原图，比如 Nyaron 耳朵的内耳、
           Nivarian 头发的蝴蝶结）。这里自己把遮罩乘进染色。 */
        internal static Texture2D AddonMaskOf(Texture2D src, string path)
        {
            if (src == null) return null;
            int id = src.GetInstanceID();
            Texture2D hit;
            if (addonMaskCache.TryGetValue(id, out hit)) return hit;
            if (addonMaskMiss.ContainsKey(id)) return null;
            try
            {
                int sx, sy, sw, sh;
                bool hasBox = AlphaBBox(src, out sx, out sy, out sw, out sh);
                List<string> cands = new List<string>();
                string nm = src.name == null ? "" : src.name;
                if (!string.IsNullOrEmpty(path))
                {
                    if (!path.StartsWith("Custom/", StringComparison.OrdinalIgnoreCase))
                        cands.Add("Custom/NHTCD_Mask/" + path + "_m");
                    cands.Add(path + "_m");
                    cands.Add(path + "m");
                    cands.Add(path + "_southm");
                    cands.Add(path + "_northm");
                    cands.Add(path + "_eastm");
                    cands.Add(path + "_westm");
                }
                if (nm.Length > 0) cands.Add(nm + "m");
                Texture2D loose = null;
                for (int i = 0; i < cands.Count; i++)
                {
                    if (string.IsNullOrEmpty(cands[i])) continue;
                    Texture2D m = CachedTex(cands[i]);
                    if (m == null) continue;
                    if (loose == null) loose = m;
                    if (!hasBox) { addonMaskCache[id] = m; return m; }
                    int mx, my, mw, mh;
                    if (!AlphaBBox(m, out mx, out my, out mw, out mh)) continue;
                    // 方向对不对看「遮罩的 alpha 包围盒是否和贴图一致」——Nyaron 耳朵的 _m 与本体逐像素对齐
                    if (Math.Abs(mx - sx) <= 2 && Math.Abs(my - sy) <= 2 && Math.Abs(mw - sw) <= 2 && Math.Abs(mh - sh) <= 2)
                    {
                        addonMaskCache[id] = m;
                        return m;
                    }
                }
                if (loose != null) { addonMaskCache[id] = loose; return loose; }
            }
            catch (Exception) { }
            addonMaskMiss[id] = true;
            return null;
        }

        internal static bool HasVisiblePixels(Texture2D t)
        {
            if (t == null) return false;
            int id = t.GetInstanceID();
            bool hit;
            if (addonPixelCache.TryGetValue(id, out hit)) return hit;
            bool ok = false;
            try
            {
                Color[] px = SafePixels(t);
                if (px != null)
                {
                    for (int i = 0; i < px.Length; i++)
                    {
                        if (px[i].a > 0.02f) { ok = true; break; }
                    }
                }
            }
            catch (Exception) { }
            addonPixelCache[id] = ok;
            return ok;
        }

        internal static Texture2D AddonDirectionFallback(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            Texture2D hit;
            if (addonDirCache.TryGetValue(path, out hit)) return hit;
            Texture2D found = null;
            string[] dirs = new string[] { "_east", "_south", "_north", "_west" };
            for (int i = 0; i < dirs.Length && found == null; i++)
            {
                try
                {
                    Texture2D t = CachedTex(path + dirs[i]);
                    if (t != null && HasVisiblePixels(t)) found = t;
                }
                catch (Exception) { }
            }
            addonDirCache[path] = found;
            return found;
        }

        /* t113：把换上去的 addon 贴图裁到 alpha 包围盒——盒子尺寸随贴图尺寸走，
           裁完再按 width/height 折算，才能保住编辑时定的位置与命中框。 */
        internal static Texture2D CropToAlphaBBox(Texture2D t, int bx, int by, int bw, int bh)
        {
            if (t == null || bw <= 0 || bh <= 0) return null;
            if (bx == 0 && by == 0 && bw == t.width && bh == t.height) return t;
            int key = t.GetInstanceID();
            Texture2D hit;
            if (addonCropCache.TryGetValue(key, out hit) && hit != null) return hit;
            try
            {
                Color[] px = SafePixels(t);
                if (px == null) return null;
                Color[] dp = new Color[bw * bh];
                for (int y = 0; y < bh; y++)
                    Array.Copy(px, (by + y) * t.width + bx, dp, y * bw, bw);
                Texture2D nt = new Texture2D(bw, bh, TextureFormat.RGBA32, false);
                nt.SetPixels(dp);
                nt.Apply();
                addonCropCache[key] = nt;
                return nt;
            }
            catch (Exception) { return null; }
        }
    }
}
