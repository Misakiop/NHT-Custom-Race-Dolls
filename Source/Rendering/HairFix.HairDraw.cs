using System;
using System.Text;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using HarmonyLib;
using RimWorld;
using UnityEngine;
using Verse;
using NiceHealthTab;

namespace NHT_CustomDolls
{
    internal static partial class HairFix
    {
            /* HAR 变体 0 = 没有附加件。这时小人若用的是原版/其它模组的发型，
               就按发型贴图自己在头部位置画一层，NHT 里也能看到。 */
            private static void DrawVanillaHair(Pawn pawn, Rect dollRect)
            {
                if (cur.main >= 0) return;   // 这个种族已经有 HAR 头发 addon，别再叠一层原版发型
                try
                {
                    if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return;
                    HairDef hd = pawn.story == null ? null : pawn.story.hairDef;
                    if (hd == null) return;
                    if (hd.defName != null && hd.defName.IndexOf("Null", StringComparison.OrdinalIgnoreCase) >= 0) return;
                    VanillaHairExtInfo vExt = GetVanillaHairExtInfo(hd);
                    string frontPath = (vExt != null && !string.IsNullOrEmpty(vExt.frontHairPath)) ? vExt.frontHairPath : hd.texPath;
                    if (string.IsNullOrEmpty(frontPath)) return;
                    Texture2D tex = TextureEffects.CachedTex(frontPath + "_south");
                    if (tex == null) tex = TextureEffects.CachedTex(frontPath + "_north");
                    if (tex == null) tex = TextureEffects.CachedTex(frontPath);
                    if (tex == null)
                    {
                        if (!vanillaLogged)
                        {
                            vanillaLogged = true;
                            if (Dolls.DebugOn) Log.Warning("[NHT Custom Dolls] vanilla hair missing for " + (pawn.LabelShort ?? "?") + ": " + frontPath
                                + " (def=" + hd.defName + ")");
                        }
                        return;
                    }

                    float k = HairK(dollRect);
                    string effRace = Dolls.EffectiveRaceKey(pawn);
                    UseFit(effRace);
                    float sc = (HairScale(0.78f));
                    // 原版发型贴图是"头部大小"（约 128~256px），按头部区域换算
                    float size = tex.width * 2f * sc * k;   // 128 贴图 ≈ 256 娃娃单位
                    float cx = dollRect.x + dollRect.width / 2f + (HairOffX(0)) * 1024f * k;
                    float oyV = HairOffY(-0.36f);
                    float cy = dollRect.y + dollRect.height / 2f + oyV * 1024f * k;
                    float vw = size, vh = size;
                    ApplyVanillaHairExtOffset(pawn, vExt, size, ref cx, ref cy, ref vw, ref vh);
                    Rect r = new Rect(cx - vw / 2f, cy - vh / 2f, vw, vh);
                    bool colorOn = HairTuning.EffectiveColorOn(pawn, effRace);
                    bool tint = colorOn && CustomDollsMod.Settings != null && CustomDollsMod.Settings.tintVanillaHair
                        && !HairTintOffRace(effRace);
                    Color old = GUI.color;
                    Texture2D vtex;
                    if (MissingPartRuntime.HeadMissing)
                    {
                        GUI.color = Color.white;
                        vtex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                    }
                    else
                    {
                        GUI.color = (tint && pawn.story != null) ? pawn.story.HairColor : Color.white;
                        vtex = WantGrayHair(pawn) ? TextureEffects.GrayOrFlat(tex) : tex;
                    }
                    GUI.DrawTexture(r, vtex, ScaleMode.StretchToFill, true);
                    GUI.color = old;
                    if (!vanillaLogged)
                    {
                        vanillaLogged = true;
                        if (Dolls.DebugOn) Log.Message("[NHT Custom Dolls] hair: vanilla style " + hd.defName + " tex=" + hd.texPath);
                    }
                }
                catch (Exception) { }
            }

            private static bool vanillaLogged;

            /* t152：自动匹配「显式 inFrontOfBody=true 的正面发 addon」——
               Dragonian 的发是 bodyAddon（AddonHairs/DR_Male），但 layerOffset 为负，
               旧逻辑把它判成后层，导致原生 HairDef（dr2hair_twin1）顶上来。
               只有显式声明正面、且贴图真实存在的 addon 才跳过宿主原生发，避免再出现
               t148 那种「抑制了原生发但 addon 没画出来」的大面积无发。 */
            private static bool AutoFrontHairAddon(Pawn pawn, AddonSet set)
            {
                if (pawn == null || set == null || set.main < 0 || string.IsNullOrEmpty(set.mainPath)) return false;
                AddonMeta m;
                if (!set.meta.TryGetValue(set.main, out m) || m == null || !m.hasInFrontOfBody || !m.inFrontOfBody) return false;
                try
                {
                    Texture2D t = TextureEffects.CachedTex(set.mainPath + "_south");
                    if (t == null) t = TextureEffects.CachedTex(set.mainPath + "_north");
                    if (t != null) return true;
                    List<int> vars = AddonVariantsOf(pawn);
                    int v = (vars != null && set.main < vars.Count) ? vars[set.main] : 0;
                    if (v < 0) return false;
                    string rp = ResolveAddonPath(pawn, set.main, v);
                    if (string.IsNullOrEmpty(rp) && v > 0) rp = set.mainPath + v;
                    if (!string.IsNullOrEmpty(rp) && !string.Equals(rp, set.mainPath, StringComparison.Ordinal))
                    {
                        t = TextureEffects.CachedTex(rp + "_south");
                        if (t == null) t = TextureEffects.CachedTex(rp + "_north");
                        if (t != null) return true;
                    }
                    return false;
                }
                catch (Exception) { return false; }
            }

            private static readonly List<string> diagLogged = new List<string>();

            private static void Draw(object widget, Pawn pawn, Rect dollRect, int index, string path)
            {
                if (index < 0 || path == null || pawn == null) return;
                if (Dolls.DebugOn && diagLogged.Count < 60)
                {
                    string key = pawn.LabelShort + "|" + index;
                    if (!diagLogged.Contains(key))
                    {
                        diagLogged.Add(key);
                        object c1 = ReferenceEquals(pawn, curPawn) && curAlienComp != null ? curAlienComp : FindAlienComp(pawn);
                        List<int> v1 = c1 == null ? null : addonVariantsField.GetValue(c1) as List<int>;
                        Log.Message("[NHT hair diag] " + pawn.LabelShort + " race=" + pawn.def.defName
                            + " idx=" + index + " comp=" + (c1 != null) + " variants=" + (v1 == null ? -1 : v1.Count)
                            + (v1 != null && index >= 0 && index < v1.Count ? " v=" + v1[index] : "")
                            + " all=[" + (v1 == null ? "" : string.Join(",", v1.ConvertAll(x => x.ToString()).ToArray())) + "]"
                            + " path=" + (path ?? "null") + " hairDef=" + (pawn.story == null || pawn.story.hairDef == null ? "null" : pawn.story.hairDef.defName));
                    }
                }
                if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return;
                object comp = (ReferenceEquals(pawn, curPawn) && curAlienComp != null) ? curAlienComp : FindAlienComp(pawn);
                if (comp == null) return;
                List<int> variants = addonVariantsField.GetValue(comp) as List<int>;
                if (variants == null) return;
                int variant = index < variants.Count ? variants[index] : 0;
                if (variant < 0) return;              // 负数才是“没有”

                string drawPath = ResolveAddonPath(pawn, index, variant);
                if (string.IsNullOrEmpty(drawPath)) drawPath = variant > 0 ? path + variant : path;
                string full = drawPath + "_south";
                Texture2D tex = TextureEffects.CachedTex(full);
                // 后层没有方向差异，直接回退到 _north。
                if (tex != null && (tex.width <= 1 || tex.height <= 1))
                {
                    Texture2D nt = TextureEffects.CachedTex(drawPath + "_north");
                    if (nt != null && nt.width > 1 && nt.height > 1) tex = nt;
                }
                if (tex == null)
                {
                    if (Dolls.DebugOn) Log.Warning("[NHT Custom Dolls] hair texture missing: " + full);
                    DrawVanillaHair(pawn, dollRect);
                    return;
                }

                float k = HairK(dollRect);
                // the addon textures are full-body squares: 512 tex px covers the 1024 tall doll.
                // HAIR_SCALE / HAIR_SHIFT_* compensate for HAR drawing these at 1.5 cells
                UseFit(pawn.def.defName);
                float HAIR_SCALE = HairScale(0.78f);
                float HAIR_SHIFT_Y = HairOffY(-0.21f);
                float HAIR_SHIFT_X = HairOffX(0f);
                float scale = 1024f / Math.Max(1, tex.width) * HAIR_SCALE;
                float w = tex.width * scale * k, h = tex.height * scale * k;
                float cx = dollRect.x + dollRect.width / 2f + HAIR_SHIFT_X * 1024f * k;
                float cy = dollRect.y + dollRect.height / 2f + HAIR_SHIFT_Y * 1024f * k;
                AddonMeta am;
                if (cur.meta != null && cur.meta.TryGetValue(index, out am) && am != null)
                {
                    if (am.alignHead)
                    {
                        float hx0 = 0f, hy0 = 0f, rx0 = 0f, ry0 = 0f;
                        bool okHead = HeadCenterDelta(out hx0, out hy0);
                        bool okRef = okHead && RefHead(pawn.def.defName, out rx0, out ry0);
                        if (okRef)
                        {
                            // 相对默认娃娃的头部偏移：默认体型不变，其它体型/版本跟随真实头部
                            cx += (hx0 - rx0) * k;
                            cy += (hy0 - ry0) * k;
                        }
                    }
                    if (Math.Abs(am.relOffFracX) > 0.0005f) cx += am.relOffFracX * w;
                    if (Math.Abs(am.relOffFracY) > 0.0005f) cy += am.relOffFracY * h;
                    if (Math.Abs(am.relScaleX - 1f) > 0.001f) w *= am.relScaleX;
                    if (Math.Abs(am.relScaleY - 1f) > 0.001f) h *= am.relScaleY;
                }
                Rect r = new Rect(cx - w / 2f, cy - h / 2f, w, h);
                if (Dolls.DebugOn)
                    Dolls.LogDebug("hairgeom:" + pawn.def.defName + ":har:" + Math.Round(dollRect.width).ToString(),
                        "[NHT hair geom] race=" + pawn.def.defName + " src=har k=" + k.ToString("F4")
                        + " c=" + cx.ToString("F1") + "," + cy.ToString("F1")
                        + " size=" + w.ToString("F1") + "x" + h.ToString("F1")
                        + " outer=" + dollRect.width.ToString("F1") + "x" + dollRect.height.ToString("F1")
                        + " fit=" + curFitK.ToString("F4"));
                if ((cur == null || cur.main >= 0) && CustomDollsMod.Settings != null && CustomDollsMod.Settings.autoFixHair)
                {
                    try
                    {
                        singleRectBuf[0] = r;
                        float smul;
                        float fix = AutoFixShift(pawn.def.defName, tex, singleRectBuf, dollRect, k, pawn, out smul);
                        if (fix != 0f) r.y += fix;
                    }
                    catch (Exception) { }
                }
                Color old = GUI.color;
                bool colorOn = HairTuning.EffectiveColorOn(pawn, pawn.def.defName);
                bool harColor = colorOn && (CustomDollsMod.Settings == null || CustomDollsMod.Settings.harHairTint)
                    && !HairTintOffRace(pawn.def.defName);
                GUI.color = (harColor && pawn.story != null) ? pawn.story.HairColor : Color.white;
                Texture2D htex;
                if (MissingPartRuntime.HeadMissing)
                {
                    GUI.color = Color.white;
                    htex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                }
                else
                {
                    htex = WantGrayHair(pawn) ? TextureEffects.GrayOrFlat(tex) : tex;
                }
                GUI.DrawTexture(r, htex, ScaleMode.StretchToFill, true);
                // t38：这条每帧每个发件都会走（t37 日志里 4926 条/档，约占全文 4 成），改走统一限流：
                if (Dolls.DebugOn)
                {
                    // t43：统一入口 —— 文件通道不受 Player.log 200 条上限影响
                    Dolls.LogDebug("draw:" + pawn.def.defName + "|" + full,
                        "[NHT Custom Dolls] hair draw " + (pawn.LabelShort ?? "?") + " " + full
                        + " rect=" + Mathf.RoundToInt(w) + "x" + Mathf.RoundToInt(h));
                }
                GUI.color = old;
            }

            internal static bool drawnThisFrame;
            private static bool mainDrawn, extrasDrawn;   // 这一帧头发/前发层是否已画
            private static int lastLayer = int.MinValue;
            private static readonly List<string> insertLogged = new List<string>();
            private static readonly List<string> fitLogged = new List<string>();

            /* called from the DrawPart hook: draw the hair just before the first part that sits
               above the hair layer, so the authored layer actually orders hair against parts */

            private static readonly Rect[] singleRectBuf = new Rect[1];

            private struct TopPartEntry
            {
                public int level;
                public bool vanillaOnly;
            }

            private sealed class TopPartLookup
            {
                public Dictionary<string, TopPartEntry> byPart;
                public bool hasAny;
            }

            private static readonly Dictionary<HairFitDef, TopPartLookup> topPartLookupCache =
                new Dictionary<HairFitDef, TopPartLookup>();
            private static readonly List<KeyValuePair<int, DollBodyPartDef>> aboveQueue =
                new List<KeyValuePair<int, DollBodyPartDef>>();
            private static readonly Comparison<KeyValuePair<int, DollBodyPartDef>> aboveQueueCmp =
                delegate (KeyValuePair<int, DollBodyPartDef> a, KeyValuePair<int, DollBodyPartDef> b)
                {
                    return a.Key.CompareTo(b.Key);
                };

            private static TopPartLookup GetTopPartLookup(HairFitDef fit)
            {
                if (fit == null) return null;
                TopPartLookup lk;
                if (topPartLookupCache.TryGetValue(fit, out lk)) return lk;
                lk = new TopPartLookup();
                bool hasTop = fit.topParts != null && fit.topParts.Count > 0;
                bool hasAbove = fit.aboveParts != null && fit.aboveParts.Count > 0;
                if (hasTop || hasAbove)
                {
                    Dictionary<string, TopPartEntry> map = new Dictionary<string, TopPartEntry>(StringComparer.OrdinalIgnoreCase);
                    if (hasTop)
                    {
                        for (int q = 0; q < fit.topParts.Count; q++)
                        {
                            TopPartRef tp = fit.topParts[q];
                            if (tp == null || string.IsNullOrEmpty(tp.part)) continue;
                            TopPartEntry e;
                            e.level = tp.level;
                            e.vanillaOnly = tp.vanilla;
                            map[tp.part] = e;
                        }
                    }
                    if (hasAbove)
                    {
                        for (int q = 0; q < fit.aboveParts.Count; q++)
                        {
                            string ap = fit.aboveParts[q];
                            if (string.IsNullOrEmpty(ap) || map.ContainsKey(ap)) continue;
                            TopPartEntry e;
                            e.level = 29;
                            e.vanillaOnly = false;
                            map[ap] = e;
                        }
                    }
                    if (map.Count > 0)
                    {
                        lk.byPart = map;
                        lk.hasAny = true;
                    }
                }
                topPartLookupCache[fit] = lk;
                return lk;
            }

            /* 头发画完后，把层级高于头发的部位（光环等）补画一遍，保证它们在最上面 */
            private static void RedrawAboveHair(object widget, Pawn pawn, Rect dollRect)
            {
                try
                {
                    if (hairFit == null || widget == null) return;
                    TopPartLookup lookup = GetTopPartLookup(hairFit);
                    if (lookup == null || !lookup.hasAny) return;
                    if (IsXray(widget)) return;
                    HumanlikeDoll mainDoll = MainDollOf(widget);
                    if (mainDoll == null || mainDoll.Parts == null || mainDoll.Parts.Count == 0) return;

                    List<DollBodyPart> parts = mainDoll.Parts;
                    float k = HairK(dollRect);
                    float cx0 = dollRect.x + dollRect.width / 2f, cy0 = dollRect.y + dollRect.height / 2f;
                    int hairLayer = (int)hairFit.layer;
                    int drawn = 0;
                    bool tintOn = CustomDollsMod.Settings != null && CustomDollsMod.Settings.tintVanillaHair;
                    bool raceHasHarHair = pawn != null && pawn.def != null && RaceHasHairAddon(pawn.def);

                    aboveQueue.Clear();
                    Dictionary<string, TopPartEntry> byPart = lookup.byPart;
                    for (int pi = 0; pi < parts.Count; pi++)
                    {
                        DollBodyPart pt = parts[pi];
                        if (pt == null || string.IsNullOrEmpty(pt.imagePath) || string.IsNullOrEmpty(pt.defName)) continue;
                        TopPartEntry te;
                        if (!byPart.TryGetValue(pt.defName, out te)) continue;
                        if (te.vanillaOnly && (!tintOn || raceHasHarHair)) continue;   // 联动置顶只在非 HAR 上色开启时生效
                        // t63b：**不做去重** —— 用户的置顶重画/联动是给非 HAR 上色用的：重画后头发会压住
                        aboveQueue.Add(new KeyValuePair<int, DollBodyPartDef>(te.level, pt));
                    }
                    if (aboveQueue.Count == 0) return;
                    if (aboveQueue.Count > 1) aboveQueue.Sort(aboveQueueCmp);

                    string raceNow = pawn != null && pawn.def != null ? pawn.def.defName : null;
                    string dollNameNow = mainDoll.defName;
                    string bodyV = pawn != null && pawn.story != null && pawn.story.bodyType != null ? pawn.story.bodyType.defName : "";
                    string xenT = null;
                    bool xenResolved = false;

                    for (int qi = 0; qi < aboveQueue.Count; qi++)
                    {
                        DollBodyPartDef ptDp = aboveQueue[qi].Value;
                        if (ptDp == null) continue;
                        if (!ColorVariantRuntime.VariantOnlyMatches(ptDp, pawn) || ColorVariantRuntime.IsColorVariantHidden(ptDp, pawn))
                            continue;
                        if (MissingPartRuntime.ShouldHidePartForMissing(pawn, MissingPartRuntime.CurCtx, mainDoll, ptDp))
                            continue;
                        bool ownParentMiss = false;
                        bool ownMiss = ptDp.bodyPartId >= 0
                            && MissingPartRuntime.IsSlotMissing(pawn, MissingPartRuntime.CurCtx, ptDp.bodyPartId, out ownParentMiss);
                        if ((ptDp is DollOrgan || ptDp is DollBone) && ownParentMiss) continue;
                        bool drawSil = ownMiss || (MissingPartRuntime.HeadMissing
                            && MissingPartRuntime.PartFollowsHeadMissing(ptDp, mainDoll));
                        if (drawSil && !MissingPartRuntime.ShowMissingOutline) continue;

                        string img = ptDp.imagePath;
                        if (string.IsNullOrEmpty(img)) continue;
                        string defName = ptDp.defName;

                        // 去色：这一格如果该画灰色，就改用 _NHTCD_Gray 那件的贴图/位置（O(1) 查 grayTwinByDoll）
                        DollBodyPartDef srcPt = ptDp;
                        bool wantGrayAbove = false;
                        try
                        {
                            wantGrayAbove = WantGrayNow(pawn, raceNow, dollNameNow, defName, -1);
                            if (wantGrayAbove)
                            {
                                DollBodyPartDef grayPt = GetGrayTwin(mainDoll, defName) as DollBodyPartDef;
                                // t10-P10：想要灰件却没有灰件时回退彩色（宁可颜色不对，也不能整块消失）
                                if (grayPt == null)
                                {
                                    // t47-F1：每帧每部位路径，debug 关闭时不拼串
                                    if (Dolls.DebugOn)
                                        Dolls.LogDebug("above-nogray:" + raceNow + ":" + defName,
                                            "[NHT desat] fallback color (no gray part) race=" + raceNow + " part=" + defName);
                                }
                                else srcPt = grayPt;
                            }
                        }
                        catch (Exception) { }

                        Vector2 pos = srcPt.position;
                        float w = srcPt.width;
                        float h = srcPt.height;
                        string img2 = string.IsNullOrEmpty(srcPt.imagePath) ? img : srcPt.imagePath;
                        if (string.IsNullOrEmpty(img2)) continue;
                        Texture2D t = TextureEffects.CachedTex(img2 + "_south") ?? TextureEffects.CachedTex(img2);
                        if (t == null) continue;
                        // 否则异种形态下会画出「基础外形 + 基础配色」的重影（变体只改运行时字段，def 仍是基础值）。
                        try
                        {
                            bool wantGrayHere = wantGrayAbove || !ReferenceEquals(srcPt, ptDp);
                            string vPath = null;
                            string vDef = null;
                            ColorVariantPart vHit = null;
                            if (!string.IsNullOrEmpty(defName))
                            {
                                vHit = ColorVariantRuntime.FindColorVariant(pawn, defName, raceNow, bodyV, wantGrayHere, out vPath, out vDef);
                                if (vHit == null && wantGrayHere) vHit = ColorVariantRuntime.FindColorVariant(pawn, defName, raceNow, bodyV, false, out vPath, out vDef);
                            }
                            if (vHit != null && !string.IsNullOrEmpty(vPath))
                            {
                                Texture2D vt = TextureEffects.CachedTex(vPath + "_south") ?? TextureEffects.CachedTex(vPath);
                                if (vt != null)
                                {
                                    t = vt;
                                    if (!float.IsNaN(vHit.x)) pos.x = vHit.x;
                                    if (!float.IsNaN(vHit.y)) pos.y = vHit.y;
                                    if (!float.IsNaN(vHit.width)) w = vHit.width;
                                    if (!float.IsNaN(vHit.height)) h = vHit.height;
                                    // 与 ApplyColorVariant 的尾巴右侧镜像保持一致；只在实际套用变体时做，避免改变旧行为
                                    if (ColorVariantRuntime.IsTailPart(defName) && ColorVariantRuntime.HarTailRight(pawn)) { pos.x = -pos.x; w = -Math.Abs(w); }
                                    if (Dolls.DebugOn && Dolls.LogOnce("above-variant:" + defName + ":" + vDef))
                                        Dolls.LogDebug("above-variant:" + defName + ":" + vDef,
                                            "[NHT hair] redraw above uses color variant race=" + raceNow + " part=" + defName + " hit=" + vDef);
                                }
                            }
                        }
                        catch (Exception) { }
                        Color tintAbove = Color.white;
                        if (!drawSil && !wantGrayAbove && ReferenceEquals(srcPt, ptDp) && pawn != null && pawn.story != null && !string.IsNullOrEmpty(defName))
                        {
                            try
                            {
                                if (!xenResolved) { xenT = Dolls.XenotypeOf(pawn); xenResolved = true; }
                                bool mh = PartTintAndFollowRuntime.IsHairTintPart(raceNow, xenT, dollNameNow, defName);
                                bool ms = !mh && PartTintAndFollowRuntime.IsSkinTintPart(raceNow, xenT, dollNameNow, defName);
                                if (mh || ms)
                                {
                                    Color tc = mh ? pawn.story.HairColor : pawn.story.SkinColor;
                                    Texture2D pm = TextureEffects.AddonMaskOf(t, img2);
                                    Texture2D tt = TextureEffects.TintedTexture(t, tc, pm);
                                    if (tt != null) t = tt;
                                    else tintAbove = tc;
                                }
                            }
                            catch (Exception) { }
                        }
                        float sw = Math.Abs(w) * t.width * k, sh = Math.Abs(h) * t.height * k;
                        Rect r = new Rect(cx0 + pos.x * k - sw / 2f, cy0 + pos.y * k - sh / 2f, sw, sh);
                        bool flipX = w < 0f, flipY = h < 0f;
                        Matrix4x4 oldM = GUI.matrix;
                        if (flipX || flipY)
                        {
                            GUIUtility.ScaleAroundPivot(new Vector2(flipX ? -1f : 1f, flipY ? -1f : 1f),
                                                        new Vector2(r.center.x, r.center.y));
                        }
                        Color oldAboveC = GUI.color;
                        if (drawSil) GUI.color = Color.white;
                        else if (tintAbove != Color.white) GUI.color = tintAbove;
                        GUI.DrawTexture(r, drawSil ? MissingPartRuntime.SilhouettePixOutlineTex(t) : t, ScaleMode.StretchToFill, true);
                        GUI.color = oldAboveC;
                        GUI.matrix = oldM;
                        drawn++;
                    }
                    aboveQueue.Clear();
                    if (!aboveLogged && drawn > 0)
                    {
                        aboveLogged = true;
                        if (Dolls.DebugOn) Log.Message("[NHT hair] redrew " + drawn + " part(s) above hair (layer > " + hairLayer + ")");
                    }
                }
                catch (Exception e)
                {
                    aboveQueue.Clear();
                    if (!aboveLogged) { aboveLogged = true; Log.Warning("[NHT hair] redraw failed: " + e.Message); }
                }
            }

            // t65：置顶部位只画一次。
            // RedrawAboveHair 的用途是把「会被我们的非 HAR 头发盖住」的部位在头发之后补画一遍；
            // 但宿主在常规阶段已经把同一件画过一次，两份像素重叠 —— 对带 alpha 的件（腮/提灯）会叠出「两层」。
            private static bool DeferTopPart(object[] args)
            {
                try
                {
                    if (hairFit == null) return false;
                    TopPartLookup lookup = GetTopPartLookup(hairFit);
                    if (lookup == null || !lookup.hasAny) return false;
                    if (IsXray(curWidget)) return false;
                    object part = DollPartReflection.PartDefOfArgs(args);
                    if (part == null) return false;
                    DollBodyPartDef dp = part as DollBodyPartDef;
                    string name = dp != null ? dp.defName : DollPartReflection.DefNameOf(part);
                    if (string.IsNullOrEmpty(name)) return false;
                    TopPartEntry te;
                    if (!lookup.byPart.TryGetValue(name, out te)) return false;
                    string img0 = dp != null ? dp.imagePath : DollPartReflection.ImagePathOf(part);
                    if (string.IsNullOrEmpty(img0)) return false;
                    // 与 RedrawAboveHair 一致：联动置顶只在「非 HAR + 上色开启」时才会被重画，
                    // 其余情况重画阶段会跳过它，这里也就不能摘（否则部位直接消失）
                    bool tintOn = CustomDollsMod.Settings != null && CustomDollsMod.Settings.tintVanillaHair;
                    bool raceHasHarHair = curPawn != null && curPawn.def != null && RaceHasHairAddon(curPawn.def);
                    if (te.vanillaOnly && (!tintOn || raceHasHarHair)) return false;
                    if (Dolls.DebugOn && Dolls.LogOnce("defer:" + name))
                    {
                        string rn = curPawn != null && curPawn.def != null ? curPawn.def.defName : "?";
                        Dolls.LogDebug("defer:" + name, "[NHT hair] deferred top part race=" + rn + " part=" + name);
                    }
                    return true;
                }
                catch (Exception) { return false; }
            }

            private static bool aboveLogged;

            /* A 方案：要不要跳过 NHT 自己画的白发（由彩色层代替） */
            private static bool hairSkipLogged;
            private static Rect hairLastRect;
            private static Texture2D hairLastTex;
            private static bool hairPending;
            private static bool vanillaMidDrawn;
            private static bool hairLayerFrontDrawn;
            private static readonly List<string> partsDumped = new List<string>();
            private static void DumpDollParts(string race)
            {
                if (!Dolls.DebugOn || string.IsNullOrEmpty(race) || partsDumped.Contains(race)) return;
                partsDumped.Add(race);
                try
                {
                    StringBuilder sb = new StringBuilder("[NHT parts] race=" + race);
                    int n = 0;
                    List<DollBodyPartDef> allParts = DefDatabase<DollBodyPartDef>.AllDefsListForReading;
                    for (int di = 0; allParts != null && di < allParts.Count; di++)
                    {
                        DollBodyPartDef d = allParts[di];
                        if (d == null || d.defName == null) continue;
                        if (d.defName.IndexOf(race, StringComparison.OrdinalIgnoreCase) < 0) continue;
                        n++;
                        sb.Append("\n  ").Append(d.defName).Append(" id=").Append(d.bodyPartId).Append(" vis=").Append(d.visibleByDefault)
                          .Append(" img=").Append(d.imagePath);
                    }
                    sb.Append("\n  total=").Append(n);
                    Log.Message(sb.ToString());
                }
                catch (Exception) { }
            }

            private static readonly List<string> nullHairLogged = new List<string>();
            private static readonly List<string> hairBackLogged = new List<string>();
            private static readonly List<string> hairGateLogged = new List<string>();
            private static readonly List<string> hairRectLogged = new List<string>();
            private static readonly List<string> grayFailLogged = new List<string>();
            /* DummyHarVanillaFit 的种族级缓存（hairFits 重载时清空） */
            private static Dictionary<string, bool> dummyFitCache;

            private static bool VanillaTransform(string race, out float scale, out float ox, out float oy)
            {
                scale = 1f; ox = 0f; oy = 0f;
                CustomDollsSettings st = CustomDollsMod.Settings;
                if (st == null) return false;
                int pid = curPawn != null ? curPawn.thingIDNumber : -1;
                // 和 UseFit 用同一套权限与同步隔离：同步小人只读种族同步组，未同步小人只读个人覆盖
                bool synced = pid >= 0 && HairTuning.SyncPawn(pid);
                bool allowed = HairTuning.EffectiveCustomOn(curPawn, race, false);
                if (!allowed) return false;
                if (synced)
                {
                    if (HairTuning.TryGet(race, out scale, out ox, out oy)) return true;
                }
                else if (pid >= 0 && HairTuning.TryGetPawn(pid, out scale, out ox, out oy))
                {
                    return true;
                }
                if (hairFits == null) LoadHairFits();
                HairFitDef f;
                if (hairFits == null || !hairFits.TryGetValue(race ?? "", out f) || f == null) return false;
                scale = f.vanillaScale; ox = f.vanillaOffsetX; oy = f.vanillaOffsetY;
                return true;
            }

            private static void ApplyVanillaRect(object[] args, Pawn pawn)
            {
                if (args == null || pawn == null || pawn.def == null) return;
                string effRace = Dolls.EffectiveRaceKey(pawn);
                // 无 FitDef 的非 HAR 种族保留原来的 px 通道（R6），那是它们唯一的坐标入口。
                if (RaceHasHairAddon(pawn.def) || HasRaceFit(effRace)) return;
                float sc, ox, oy;
                if (!VanillaTransform(effRace, out sc, out ox, out oy)) return;
                if (Mathf.Approximately(sc, 1f) && Mathf.Approximately(ox, 0f) && Mathf.Approximately(oy, 0f)) return;
                for (int i = 0; i < args.Length; i++)
                {
                    if (!(args[i] is Rect)) continue;
                    Rect r = (Rect)args[i];
                    float cx = r.center.x, cy = r.center.y;
                    Rect nr = new Rect(cx - r.width * sc / 2f, cy - r.height * sc / 2f, r.width * sc, r.height * sc);
                    nr.x += ox;
                    nr.y += oy;
                    args[i] = nr;
                    return;
                }
            }

            private static bool SkipVanillaHairNow(Pawn pawn)
            {
                try
                {
                    if (pawn == null || pawn.story == null || pawn.story.hairDef == null) return false;
                    CustomDollsSettings st = CustomDollsMod.Settings;
                    if (st == null) return false;
                    if (hairFits == null) LoadHairFits();
                    if (hairFits == null) return false;
                    HairFitDef raceFit;
                    string effRace = Dolls.EffectiveRaceKey(pawn);
                    // t75：种族映射（RaceAliasDef）先折算，后面的判定全部按目标种族取数据
                    bool hasRaceFit = hairFits.TryGetValue(Dolls.AliasRace(effRace ?? ""), out raceFit)
                        && raceFit != null && !string.IsNullOrEmpty(raceFit.race) && raceFit.race != "*";
                    if (hairLayerDef != null && !hairLayerDef.nativeFront) return true; // 编辑器组合层接管正面
                    // t149：回退全局抑制（t148 导致大量 HAR 种族原生发消失）；只在明确的组合层接管时抑制
                    if (!st.tintVanillaHair || !HairTuning.EffectiveColorOn(pawn, effRace)) return false;
                    return hasRaceFit;
                }
                catch (Exception) { return false; }
            }

            private static bool hairRecolored;
            private static bool hairColorLogged;

            private static bool HairDrawPrefix(object[] __args)
            {
                try
                {
                    Pawn pawn = null;
                    if (__args != null)
                    {
                        for (int i = 0; i < __args.Length; i++)
                        {
                            if (__args[i] is Pawn) { pawn = (Pawn)__args[i]; break; }
                        }
                    }
                    if (pawn == null) pawn = curPawn;
                    if (pawn == null) return true;
                    if (xrayHideHair && curPawn == pawn) return false;

                    // t152：卡片是「手动覆盖」；命中卡片时不再让自动匹配/宿主原生发参与
                    if (hairLayerDef != null && curPawn == pawn && !hairLayerDef.nativeFront)
                    {
                        if (Dolls.DebugOn) Dolls.LogDebug("hair:card:" + pawn.def.defName + ":" + hairLayerDef.defName, "[NHT hair] card override race=" + pawn.def.defName + " def=" + hairLayerDef.defName);
                        return false;
                    }
                    // t152：没有卡片时，显式正面发 addon（Dragonian）接管，跳过原生 HairDef
                    if (hairLayerDef == null && curPawn == pawn && AutoFrontHairAddon(pawn, cur))
                    {
                        if (Dolls.DebugOn) Dolls.LogDebug("hair:autofront:" + pawn.def.defName + ":" + cur.mainPath, "[NHT hair] auto front addon race=" + pawn.def.defName + " path=" + cur.mainPath);
                        return false;
                    }

                    // HAR 但 bodyAddon 全是 Dummy：NHT 的固定 headOverlay 会忽略编辑器坐标，
                    if (DummyHarHairWithFit(pawn) || DummyHarVanillaFit(pawn)) return false;

                    // 非 HAR + 色彩显示：不让 NHT 用平色画头发，改由我们自己用“贴图 × 发色”画（保留贴图自带的阴影/高光）
                    try
                    {
                        string effRace = Dolls.EffectiveRaceKey(pawn);
                        bool tintNow = CustomDollsMod.Settings != null && CustomDollsMod.Settings.tintVanillaHair
                            && HairTuning.EffectiveColorOn(pawn, effRace);
                        if (!RaceHasHairAddon(pawn.def))
                        {
                            UseFit(effRace);
                        }
                        bool vanillaDraw = !RaceHasHairAddon(pawn.def)
                            && hairFit != null && !string.IsNullOrEmpty(hairFit.race) && hairFit.race != "*";
                        if (vanillaDraw)
                        {
                            // t53：关闭「非HAR发型阴影」时，关色彩下完全不插手 —— 交回 NHT 原生 DrawHairClipped，
                            if (WantGrayHair(pawn) && CustomDollsMod.Settings != null
                                && !CustomDollsMod.Settings.nonHarHairShadow)
                                return true;
                            // 画布种族现在由 ApplyVanillaRect 提前 return，同帧只剩下面 2649 那次调用（对它们也是 no-op），
                            // 删除这次重复调用，避免「同帧两次 px 变换」的历史隐患。
                            for (int ci = 0; ci < __args.Length; ci++)
                            {
                                if (__args[ci] is Rect) hairLastRect = (Rect)__args[ci];
                                else if (__args[ci] is Texture2D) hairLastTex = (Texture2D)__args[ci];
                            }
                            if (hairLastTex != null)
                            {
                                if (IsXray(curWidget)) { return false; }
                                if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return false;
                                // 就地重画：层级与 NHT 原本调用位置一致，置顶重画/联动置顶仍然在后
                                if (CustomDollsMod.Settings != null && CustomDollsMod.Settings.autoFixHair)
                                {
                                    try
                                    {
                                        float kk = HairK(curRect);
                                        singleRectBuf[0] = hairLastRect;
                                        float smul2;
                                        float fix2 = AutoFixShift(effRace, hairLastTex, singleRectBuf, curRect, kk, pawn, out smul2);
                                        if (fix2 != 0f) hairLastRect.y += fix2;
                                        if (smul2 != 1f && smul2 > 0f)
                                        {
                                            Rect rr = hairLastRect;
                                            float ccx = rr.center.x, ccy = rr.center.y;
                                            rr.width *= smul2; rr.height *= smul2;
                                            rr.x = ccx - rr.width / 2f; rr.y = ccy - rr.height / 2f;
                                            hairLastRect = rr;
                                        }
                                    }
                                    catch (Exception) { }
                                }
                                Color oldC = GUI.color;
                                Texture2D ptex;
                                if (MissingPartRuntime.HeadMissing)
                                {
                                    GUI.color = Color.white;
                                    ptex = MissingPartRuntime.SilhouettePixOutlineTex(hairLastTex);
                                }
                                else
                                {
                                    GUI.color = (tintNow && pawn.story != null) ? pawn.story.HairColor : Color.white;
                                    ptex = WantGrayHair(pawn) ? TextureEffects.GrayOrFlat(hairLastTex) : hairLastTex;
                                }
                                GUI.DrawTexture(hairLastRect, ptex, ScaleMode.StretchToFill, true);
                                GUI.color = oldC;
                                drawnThisFrame = true;
                                hairPending = true;
                                return false;
                            }
                        }
                    }
                    catch (Exception) { }

                    ApplyVanillaRect(__args, pawn);

                    // 变换与色彩开关无关：关色彩时也要能调整原版白
                    if (!SkipVanillaHairNow(pawn)) return true;

                    if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return false;

                    // NHT 的 DrawHairClipped(..., Color color)：优先直接把颜色改成发色（形状/裁切完全交给 NHT）
                    if (__args != null && pawn.story != null)
                    {
                        for (int i = 0; i < __args.Length; i++)
                        {
                            if (!(__args[i] is Color)) continue;
                            Color old = (Color)__args[i];
                            Color hc = pawn.story.HairColor;
                            __args[i] = MissingPartRuntime.HeadMissing
                                ? Color.white
                                : new Color(old.r * hc.r, old.g * hc.g, old.b * hc.b, old.a * hc.a);
                            hairRecolored = true;
                            if (!hairColorLogged)
                            {
                                hairColorLogged = true;
                                if (Dolls.DebugOn) Log.Message("[NHT hair] recolor white hair race=" + pawn.def.defName
                                    + " old=" + old.r.ToString("F2") + "," + old.g.ToString("F2") + "," + old.b.ToString("F2")
                                    + " new=" + hc.r.ToString("F2") + "," + hc.g.ToString("F2") + "," + hc.b.ToString("F2"));
                            }
                            return true;
                        }
                    }

                    
                    if (!hairSkipLogged)
                    {
                        hairSkipLogged = true;
                        if (Dolls.DebugOn) Log.Message("[NHT hair] skip vanilla white hair race=" + pawn.def.defName);
                    }
                    return false;
                }
                catch (Exception) { return true; }
            }

            /* 右下角齿轮：打开实时调整窗口 */
            private static void DrawHairGear(Pawn pawn, Rect dollRect)
            {
                if (pawn == null || pawn.def == null || FitW(dollRect) < 60f || FitH(dollRect) < 60f)
                {
                    // t69：齿轮消失排查（每种原因只打一次）
                    if (Dolls.DebugOn && Dolls.LogOnce("gear:skip-fit:" + (pawn == null || pawn.def == null ? "null" : pawn.def.defName)))
                        Log.Message("[NHT gear] skip fit race=" + (pawn == null || pawn.def == null ? "null" : pawn.def.defName) + " fitW=" + FitW(dollRect).ToString("F1") + " fitH=" + FitH(dollRect).ToString("F1") + " rect=" + dollRect);
                    return;
                }
                if (Dolls.DebugOn && Dolls.LogOnce("gear:enter:" + pawn.def.defName))
                    Log.Message("[NHT gear] enter race=" + pawn.def.defName + " harness=" + IsHarHairRace(pawn.def));
                if (IsXray(curWidget))
                {
                    if (Dolls.DebugOn && Dolls.LogOnce("gear:skip-xray:" + pawn.def.defName))
                        Log.Message("[NHT gear] skip xray race=" + pawn.def.defName);
                    return;
                }
                try
                {
                    string effRace = Dolls.EffectiveRaceKey(pawn);
                    // t10-P8：Dummy-HAR、Biotech 异种（配了 HairFitDef）与真 HAR 同口径（滑块单位/量程/默认值都按画布）
                    bool mechHair = HasMechHair(pawn);
                    bool hasFixedHair = hairLayerDef != null && hairLayerDef.fixedForDoll;
                    bool har = IsHarHairRace(pawn.def) || XenoVanillaFit(pawn) || mechHair || hasFixedHair;
                    if (!har && !Dolls.HasDollForPawn(pawn))
                    {
                        if (pawn.story == null)
                        {
                            return;
                        }
                        else
                        {
                            if (hairFits == null) LoadHairFits();
                            HairFitDef f0;
                            if (hairFits == null || !hairFits.TryGetValue(Dolls.AliasRace(effRace ?? ""), out f0) || f0 == null)
                            {
                                if (Dolls.DebugOn && Dolls.LogOnce("gear:skip-nofit:" + effRace))
                                    Log.Message("[NHT gear] skip no hairFit race=" + effRace);
                                return;
                            }
                            if (pawn.story.hairDef == null)
                            {
                                if (Dolls.DebugOn && Dolls.LogOnce("gear:skip-nohair:" + effRace))
                                    Log.Message("[NHT gear] skip no hairDef race=" + effRace);
                                return;
                            }
                        }
                    }
                    float gsz = 20f;
                    float innerH = dollRect.height / 0.9f;
                    float bandH = innerH * 0.1f;
                    float bandY = dollRect.yMax;
                    // t87：镜像宿主自己的手/脚按钮行 —— 齿轮到右边距 == 图标行到左边距，纵向与图标行居中
                    float gy = bandY + 10f;   // t98：栏底 +10
                    float gx = dollRect.xMax - 6f - gsz;
                    Rect btn = new Rect(gx, gy, gsz, gsz);
                    // t88：记录镜像前的齿轮位置，作为小窗口的锚点
                    Rect legacyBtn = new Rect(dollRect.xMax - 6f - gsz, dollRect.yMax + 4f, gsz, gsz);
                    Bootstrap.HairGearLegacyLocal = legacyBtn;
                    try
                    {
                        Vector2 lsp = UI.GUIToScreenPoint(new Vector2(legacyBtn.x, legacyBtn.y));
                        Bootstrap.HairGearLegacyScreen = new Rect(lsp.x, lsp.y, legacyBtn.width, legacyBtn.height);
                    }
                    catch (Exception) { }
                    if (Dolls.DebugOn && Dolls.LogOnce("gear:rects:" + pawn.def.defName))
                    {
                        Rect hostHands = Rect.zero;
                        Rect hostFeet = Rect.zero;
                        try
                        {
                            if (curWidget != null)
                            {
                                Rect band = new Rect(dollRect.x, bandY, dollRect.width, bandH);
                                object ctxObj = GetCtxCached(curWidget);
                                object handD = null, feetD = null;
                                DollRenderContext drc = ctxObj as DollRenderContext;
                                if (drc != null)
                                {
                                    handD = drc.HandDoll;
                                    feetD = drc.FeetDoll;
                                }
                                MethodInfo mBR = curWidget.GetType().GetMethod("GetButtonRects",
                                    BindingFlags.Static | BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                                if (mBR != null)
                                {
                                    object[] aBR = new object[] { band, handD, feetD, null, null };
                                    mBR.Invoke(mBR.IsStatic ? null : curWidget, aBR);
                                    hostHands = (Rect)aBR[3];
                                    hostFeet = (Rect)aBR[4];
                                }
                            }
                        }
                        catch (Exception) { }
                        Log.Message("[NHT gear] host buttons hands=" + hostHands + " feet=" + hostFeet + " gear=" + btn + " dollRect=" + dollRect);
                    }
                    Bootstrap.HairGearRect = btn;
                    // t82：动态换算到屏幕 UI 坐标（不依赖任何面板 windowRect
                    try
                    {
                        Vector2 gsp = UI.GUIToScreenPoint(new Vector2(btn.x, btn.y));
                        Bootstrap.HairGearScreenUI = new Rect(gsp.x, gsp.y, btn.width, btn.height);
                        if (Dolls.DebugOn && Dolls.LogOnce("gear:anchor:" + pawn.def.defName))
                        {
                            Vector2 off = Event.current.mousePosition - new Vector2(btn.x, btn.y);
                            Vector2 mpUI = UI.MousePositionOnUI;
                            Vector2 alt = new Vector2(mpUI.x - off.x, mpUI.y - off.y);
                            Log.Message("[NHT gear] anchor guiPoint=" + gsp + " mouseUI=" + mpUI + " altFromMouse=" + alt
                                + " local=" + btn + " uiScale=" + (UI.screenWidth > 0 ? (float)Screen.width / (float)UI.screenWidth : 0f));
                        }
                    }
                    catch (Exception) { }
                    if (Dolls.DebugOn && Dolls.LogOnce("gear:draw:" + pawn.def.defName))
                        Log.Message("[NHT gear] draw race=" + pawn.def.defName + " rect=" + btn + " dollRect=" + dollRect);
                    if (Event.current == null) return;
                    Texture2D icon = TextureEffects.CachedTex("HediffTab/Common/Settings")
                        ?? TextureEffects.CachedTex("Custom/Icons/Settings")
                        ?? TextureEffects.CachedTex("UI/Buttons/Options")
                        ?? TexButton.Info;
                    if (icon == null)
                    {
                        if (Dolls.DebugOn && Dolls.LogOnce("gear:skip-noicon:" + pawn.def.defName))
                            Log.Message("[NHT gear] skip no icon race=" + pawn.def.defName);
                        return;
                    }
                    bool hover = btn.Contains(Event.current.mousePosition);
                    // t84：打开态用强调橙（悬停更亮），常态淡白，尺寸/热区不变
                    bool gearOpen = false;
                    try
                    {
                        IList<Window> wins = Find.WindowStack != null ? Find.WindowStack.Windows : null;
                        for (int wi = 0; wins != null && wi < wins.Count; wi++)
                        {
                            HairAdjustWindow hw0 = wins[wi] as HairAdjustWindow;
                            if (hw0 != null && hw0.Race == effRace) { gearOpen = true; break; }
                        }
                    }
                    catch (Exception) { }
                    Color oldC = GUI.color;
                    GUI.color = gearOpen
                        ? (hover ? new Color(1f, 0.74f, 0.30f, 1f) : new Color(1f, 0.62f, 0.14f, 0.95f))
                        : new Color(1f, 1f, 1f, hover ? 0.38f : 0.22f);
                    GUI.DrawTexture(btn, icon, ScaleMode.ScaleToFit, true);
                    GUI.color = oldC;
                    bool clicked = Event.current.type == EventType.MouseDown && Event.current.button == 0 && hover;
                    if (clicked && Bootstrap.gearCloseInGear && Bootstrap.gearCloseFrame == Time.frameCount)
                    {
                        // 这一下刚刚把窗口关掉（见 HairAdjustWindow.PostClose），本帧不能再开回来
                        Bootstrap.gearCloseInGear = false;
                        try { Event.current.Use(); } catch (Exception) { }
                        return;
                    }
                    if (clicked)
                    {
                        try { Event.current.Use(); } catch (Exception) { }
                        HairAdjustWindow open = null;
                        IList<Window> wins2 = Find.WindowStack != null ? Find.WindowStack.Windows : null;
                        for (int wi = 0; wins2 != null && wi < wins2.Count; wi++)
                        {
                            HairAdjustWindow hw = wins2[wi] as HairAdjustWindow;
                            if (hw != null && hw.Race == effRace) { open = hw; break; }
                        }
                        if (open != null)
                        {
                            Bootstrap.gearCloseFrame = Time.frameCount;   // 主动关闭也标记本帧，避免同帧二次触发
                            Bootstrap.gearCloseInGear = false;
                            open.Close();
                            if (Dolls.DebugOn && Dolls.LogOnce("gear:toggle:" + effRace)) Log.Message("[NHT hair] gear toggle close race=" + effRace);
                        }
                        else
                        {
                            // t86：同一帧里若刚从齿轮关掉窗口，本次绘制不得再开（面板可能被画两次）
                            if (Bootstrap.gearCloseFrame == Time.frameCount) { return; }
                            for (int wi = 0; wins2 != null && wi < wins2.Count; wi++)
                            {
                                if (wins2[wi] is HairAdjustWindow) { wins2[wi].Close(); break; }
                            }
                            Bootstrap.gearCloseFrame = Time.frameCount;
                            Bootstrap.gearCloseInGear = false;
                            Find.WindowStack.Add(new HairAdjustWindow(effRace, har, pawn.thingIDNumber));
                            if (Dolls.DebugOn && Dolls.LogOnce("gear:toggle:" + effRace)) Log.Message("[NHT hair] gear toggle open race=" + effRace + " har=" + har);
                        }
                    }
                }
                catch (Exception) { }
            }

            private static bool DummyHarHair()
            {
                return cur != null && cur.main < 0;
            }

            private static bool DummyHarHairWithFit(Pawn pawn)
            {
                if (pawn == null || pawn.def == null || !DummyHarHair()) return false;
                if (!RaceHasHairAddon(pawn.def)) return false;
                if (hairFits == null) LoadHairFits();
                HairFitDef f;
                return hairFits != null && hairFits.TryGetValue(pawn.def.defName ?? "", out f)
                    && f != null && !string.IsNullOrEmpty(f.race) && f.race != "*";
            }

            /* t10-P8：def 级判定（不依赖 cur 的 addon 状态，UseFit / 齿轮窗可以直接用）。
               条件 = 是 HAR 种族（有 AlienSettings）+ 没有真发 addon（全 Dummy）+ 配了种族级 HairFit。
               非 HAR 的原版发型种族 AlienSettings==null，仍然走原来的原版路径。 */
            private static bool DummyHarVanillaFit(ThingDef def)
            {
                if (def == null || string.IsNullOrEmpty(def.defName)) return false;
                // t76：映射过来的种族按目标种族判定（否则会掉回非 HAR 的原版路径）
                string alias = Dolls.AliasRace(def.defName);
                if (!string.IsNullOrEmpty(alias) && alias != def.defName)
                {
                    ThingDef at = DefDatabase<ThingDef>.GetNamedSilentFail(alias);
                    if (at != null && at != def) return DummyHarVanillaFit(at);
                }
                string race = def.defName;
                // 这个判定会被 UseFit/齿轮窗/PartPrefix 反复调用，种族级结果必须缓存
                // （AlienSettings 要反射 ThingDef.comps）。LoadHairFits() 里会清空缓存。
                if (dummyFitCache == null) dummyFitCache = new Dictionary<string, bool>();
                bool ok;
                if (dummyFitCache.TryGetValue(race, out ok)) return ok;

                ok = false;
                HairFitDef f = null;
                // 真 HAR（有非 Dummy 发 addon）不能走这条分支，否则会把现有发层画成两层
                if (!RaceHasHairAddon(def) && AlienSettings(def) != null)
                {
                    if (hairFits == null) LoadHairFits();
                    if (hairFits != null) hairFits.TryGetValue(race, out f);
                    ok = f != null && !string.IsNullOrEmpty(f.race) && f.race != "*";
                }
                dummyFitCache[race] = ok;
                if (ok && Dolls.LogOnce("dummyfit:" + race))
                {
                    Log.Message("[NHT hair] dummy-har fit race=" + race
                        + " layer=" + HairLayerNowFor(f) + " -> draw in part stack");
                }
                return ok;
            }

            /* Biotech 异种（pawn.def == Human）且配了专属 HairFitDef 时，走与 Dummy-HAR 相同的画布发层路径，
               使编辑器导出的 scale/offsetX/offsetY/layer 与控制面板滑块完整生效（不再被原版 NHT 固定头套位置覆盖）。 */
            private static bool XenoVanillaFit(Pawn pawn)
            {
                if (pawn == null || pawn.def == null || !DummyHarHair()) return false;
                if (!string.Equals(pawn.def.defName, "Human", StringComparison.OrdinalIgnoreCase)) return false;
                string effRace = Dolls.EffectiveRaceKey(pawn);
                if (string.IsNullOrEmpty(effRace) || string.Equals(effRace, "Human", StringComparison.OrdinalIgnoreCase))
                    return false;
                if (HasRaceFit(effRace)) return true;
                HumanlikeDoll pd = Dolls.Pick(pawn);
                return pd != null && !string.IsNullOrEmpty(pd.defName) && HasRaceFit(pd.defName);
            }

            private static bool DummyHarVanillaFit(Pawn pawn)
            {
                return pawn != null && pawn.def != null && DummyHarHair()
                    && (DummyHarVanillaFit(pawn.def) || XenoVanillaFit(pawn));
            }

            /* t10-P8：凡是按 HAR 画布语义绘制的种族都算（真 HAR + Dummy-HAR），
               用于 UseFit 权限、ValidHarValues 校验、齿轮窗口单位这三处保持同口径。 */
            private static bool IsHarHairRace(ThingDef def)
            {
                if (def == null) return false;
                return RaceHasHairAddon(def) || DummyHarVanillaFit(def);
            }

            internal static bool HasRaceFit(string race)
            {
                // t76：种族映射后按目标种族取 FitDef（否则 Destrier 永远被判成「没有种族级发型数据」）
                race = Dolls.AliasRace(race);
                if (string.IsNullOrEmpty(race)) return false;
                if (hairFits == null) LoadHairFits();
                HairFitDef f;
                return hairFits != null && hairFits.TryGetValue(race, out f)
                    && f != null && !string.IsNullOrEmpty(f.race) && f.race != "*";
            }

            /* t23-C1：所有「按画布单位绘制」的种族（真 HAR + Dummy-HAR + 有 FitDef 的非 HAR）。
               与 IsHarHairRace 的差别只有最后这一类；IsHarHairRace 仍用于颜色口径（harHairTint vs tintVanillaHair），
               CanvasRace 专管坐标单位（UseFit 权限、ValidHarValues 校验、齿轮窗口滑块/默认值/文案）。 */
            internal static bool CanvasRace(ThingDef def)
            {
                if (def == null) return false;
                // t76：映射过来的种族，坐标单位与权限按目标种族算
                string ar = Dolls.AliasRace(def.defName ?? "");
                if (!string.IsNullOrEmpty(ar) && ar != def.defName)
                {
                    ThingDef at = DefDatabase<ThingDef>.GetNamedSilentFail(ar);
                    if (at != null && at != def) return CanvasRace(at);
                }
                return RaceHasHairAddon(def) || HasRaceFit(def.defName);
            }

            internal static bool CanvasRace(string raceKey, Pawn pawn)
            {
                if (!string.IsNullOrEmpty(raceKey))
                {
                    ThingDef td = DefDatabase<ThingDef>.GetNamedSilentFail(raceKey);
                    if (td != null && CanvasRace(td)) return true;
                    if (HasRaceFit(raceKey)) return true;
                }
                if (pawn != null)
                {
                    if (pawn.def != null && CanvasRace(pawn.def)) return true;
                    string eff = Dolls.EffectiveRaceKey(pawn);
                    if (!string.IsNullOrEmpty(eff) && HasRaceFit(eff)) return true;
                    HumanlikeDoll pd = Dolls.Pick(pawn);
                    if (pd != null && !string.IsNullOrEmpty(pd.defName) && HasRaceFit(pd.defName)) return true;
                }
                return false;
            }

            /* 只用于上面的日志：不依赖全局 hairFit 缓存 */
            private static int HairLayerNowFor(HairFitDef f)
            {
                return f == null ? 15 : Mathf.RoundToInt(f.layer);
            }

            /* NHT 自己画的原版发型不带发色（整头白发），这里按发色补画一遍盖上去 */
            private static void DrawVanillaHairColored(Pawn pawn, Rect dollRect)
            {
                bool dummyHar = RaceHasHairAddon(pawn.def) && DummyHarHair();
                // Dummy-HAR 种族（如 Mincho）的头发只有这一条绘制入口，不能受「原版发型补画层」开关影响，
                // 否则关掉开关（或「色彩显示」把它写坏）就会整层消失
                bool dummyHarFit = DummyHarVanillaFit(pawn);
                if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.enableHairTintOverlay
                    && !dummyHar && !dummyHarFit) return;
                try
                {
                    if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return;
                    HairDef hd = pawn.story == null ? null : pawn.story.hairDef;
                    if (hd == null) { LogNullHair(pawn, "no-hairDef-or-texPath"); return; }
                    if (hd.defName != null && hd.defName.IndexOf("Null", StringComparison.OrdinalIgnoreCase) >= 0) { LogNullHair(pawn, "defName~Null:" + hd.defName); return; }
                    VanillaHairExtInfo vExt = GetVanillaHairExtInfo(hd);
                    string frontPath = (vExt != null && !string.IsNullOrEmpty(vExt.frontHairPath)) ? vExt.frontHairPath : hd.texPath;
                    if (string.IsNullOrEmpty(frontPath)) { LogNullHair(pawn, "no-hairDef-or-texPath"); return; }
                    Texture2D tex = TextureEffects.CachedTex(frontPath + "_south");
                    if (tex == null) tex = TextureEffects.CachedTex(frontPath);
                    if (tex == null) { LogNullHair(pawn, "texture-missing:" + frontPath); return; }

                    float k = HairK(dollRect);


                    // 用编辑器「HAR 头发」里导出的参数：缩放 = 头宽的倍数（1.0 = 和头一样宽），
                    // 偏移 = 以娃娃高度为单位（负数向上）；位置以头部部位为中
                    string effRace = Dolls.EffectiveRaceKey(pawn);
                    UseFit(effRace);
                    float sc = HairScale(1.15f);
                    float ox = HairOffX(0f);
                    float oy = HairOffY(0f);

                    // 和 HAR 发型一样的公式：大小 = 1024 × 缩放，中心 = 娃娃中心 + 偏移
                    float cx = dollRect.x + dollRect.width / 2f + ox * 1024f * k;
                    float cy = dollRect.y + dollRect.height / 2f + oy * 1024f * k;
                    float size = 1024f * sc * k;
                    float vw = size, vh = size;
                    ApplyVanillaHairExtOffset(pawn, vExt, size, ref cx, ref cy, ref vw, ref vh);
                    Rect r = new Rect(cx - vw / 2f, cy - vh / 2f, vw, vh);
                    if (Dolls.DebugOn)
                        Dolls.LogDebug("hairgeom:" + effRace + ":dummy:" + Math.Round(dollRect.width).ToString(),
                            "[NHT hair geom] race=" + effRace + " src=dummy k=" + k.ToString("F4")
                            + " c=" + cx.ToString("F1") + "," + cy.ToString("F1")
                            + " size=" + size.ToString("F1")
                            + " outer=" + dollRect.width.ToString("F1") + "x" + dollRect.height.ToString("F1")
                            + " fit=" + curFitK.ToString("F4"));
                    CustomDollsSettings stv = CustomDollsMod.Settings;
                    bool colorOn = HairTuning.EffectiveColorOn(pawn, effRace);
                    bool tv = colorOn && stv != null && stv.tintVanillaHair && !HairTintOffRace(effRace);
                    bool gray = !colorOn;
                    Color old = GUI.color;
                    Texture2D ctex;
                    if (MissingPartRuntime.HeadMissing)
                    {
                        GUI.color = Color.white;
                        ctex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                    }
                    else
                    {
                        // 灰度分支用灰贴图（自带去色），保持白色；否则沿用原来的「是否乘发色」逻辑
                        GUI.color = gray ? Color.white : (tv && pawn.story != null ? pawn.story.HairColor : Color.white);
                        ctex = gray ? TextureEffects.GrayOrFlat(tex) : tex;
                    }
                    if (!MissingPartRuntime.HeadMissing && gray && ReferenceEquals(ctex, tex) && Dolls.DebugOn)
                    {
                        // 灰贴图生成失败（读像素异常）时会退回原图，看起来仍是白色：每个 race 记一次
                        string gk = pawn.def.defName ?? "?";
                        if (!grayFailLogged.Contains(gk))
                        {
                            grayFailLogged.Add(gk);
                            Log.Warning("[NHT hair] gray texture failed race=" + gk + " tex=" + hd.texPath);
                        }
                    }
                    GUI.DrawTexture(r, ctex, ScaleMode.StretchToFill, true);
                    GUI.color = old;
                }
                catch (Exception) { }
            }

            /* t141：原版 HairDef 的后脑层。部分模组（Nivarian 等）给发型额外画了 *_back_south
               （与 *_south 同画布的后发层），RimWorld 和 NHT 都只读 _south，所以后发一直缺失。
               位置/缩放与正面发完全相同；这里在 HairFix.Prefix 里画（部件栈之前），让后发压在所有部位后面。 */
            private static void LoadHairLayerDef(Pawn pawn)
            {
                // t160：缓存命中时必须保留上一帧的 hairLayerDef，否则卡片判定变成“没有卡片”，
                // HairDrawPrefix 也拦不到宿主发。只在真正重新扫描前才清空。
                if (pawn == null || pawn.def == null) { hairLayerDef = null; return; }
                List<HairLayerDef> allLayers = DefDatabase<HairLayerDef>.AllDefsListForReading;
                if (allLayers == null || allLayers.Count == 0) { hairLayerDef = null; return; }

                string race = pawn.def.defName ?? "";
                HumanlikeDoll pickDoll = MissingPartRuntime.CurMainDoll as HumanlikeDoll;
                if (pickDoll == null)
                {
                    try { pickDoll = Dolls.Pick(pawn); } catch (Exception) { }
                }
                string dollName = (pickDoll == null || string.IsNullOrEmpty(pickDoll.defName)) ? "" : pickDoll.defName;
                string hd = (pawn.story == null || pawn.story.hairDef == null) ? "" : (pawn.story.hairDef.defName ?? "");
                string curMain = cur == null ? "" : (cur.mainPath ?? "");
                string curBg = cur == null ? "" : (cur.bgPath ?? "");
                if (lastLayerValid
                    && string.Equals(lastLayerRace, race, StringComparison.Ordinal)
                    && string.Equals(lastLayerDoll, dollName, StringComparison.Ordinal)
                    && string.Equals(lastLayerHd, hd, StringComparison.Ordinal)
                    && string.Equals(lastLayerMain, curMain, StringComparison.Ordinal)
                    && string.Equals(lastLayerBg, curBg, StringComparison.Ordinal))
                {
                    return;
                }
                lastLayerValid = true;
                lastLayerRace = race;
                lastLayerDoll = dollName;
                lastLayerHd = hd;
                lastLayerMain = curMain;
                lastLayerBg = curBg;
                hairLayerDef = null;
                try
                {
                    List<string> active = ActiveAddonPathsOf(pawn);
                    HairLayerDef pick = null;
                    int best = -1;
                    for (int li = 0; li < allLayers.Count; li++)
                    {
                        HairLayerDef d = allLayers[li];
                        if (d == null) continue;
                        int score = -1;
                        if (d.fixedForDoll)
                        {
                            if (!string.IsNullOrEmpty(d.doll))
                            {
                                if (!string.Equals(d.doll, dollName, StringComparison.OrdinalIgnoreCase)) continue;
                            }
                            else if (!string.IsNullOrEmpty(d.race) && d.race != "*"
                                && !string.Equals(d.race, race, StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }
                            score = 10;
                        }
                        else
                        {
                            if (!string.IsNullOrEmpty(d.doll)
                                && !string.Equals(d.doll, dollName, StringComparison.OrdinalIgnoreCase)) continue;
                            if (!string.IsNullOrEmpty(d.race) && d.race != "*"
                                && !string.Equals(d.race, race, StringComparison.OrdinalIgnoreCase)) continue;
                            if (!string.IsNullOrEmpty(d.addon))
                            {
                                if (active == null || active.Count == 0) continue;
                                bool hit = false;
                                for (int i = 0; i < active.Count; i++)
                                {
                                    if (string.Equals(active[i], d.addon, StringComparison.OrdinalIgnoreCase)) { hit = true; break; }
                                }
                                if (!hit) continue;
                                score = 2;
                            }
                            else if (!string.IsNullOrEmpty(d.hairDef))
                            {
                                if (!string.Equals(d.hairDef, hd, StringComparison.OrdinalIgnoreCase)) continue;
                                score = 2;
                            }
                            else continue;
                        }
                        if (score > best) { best = score; pick = d; }
                    }
                    hairLayerDef = pick;
                    if (Dolls.DebugOn) Log.Message("[NHT hair] layer pick count=" + allLayers.Count + " race=" + race + " doll=" + dollName + " hd=" + hd + " act=" + curMain + "|" + curBg + " pick=" + (pick == null ? "null" : pick.defName));
                }
                catch (Exception) { }
            }

            private static void DrawHairPath(Pawn pawn, Rect dollRect, string path)
            {
                if (pawn == null || string.IsNullOrEmpty(path)) return;
                if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return;
                Texture2D tex = null;
                // t148：允许编辑器把方向写死（_north / _south / _east / _west
                bool hasDir = path.EndsWith("_north") || path.EndsWith("_south")
                    || path.EndsWith("_east") || path.EndsWith("_west");
                if (hasDir)
                {
                    tex = TextureEffects.CachedTex(path);
                    if (tex != null && (tex.width <= 1 || tex.height <= 1)) tex = null;
                }
                else
                {
                    tex = TextureEffects.CachedTex(path + "_south");
                    if (tex == null || tex.width <= 1 || tex.height <= 1)
                    {
                        Texture2D nt = TextureEffects.CachedTex(path + "_north");
                        if (nt != null && nt.width > 1) tex = nt;
                    }
                    if (tex == null || tex.width <= 1 || tex.height <= 1)
                    {
                        Texture2D raw = TextureEffects.CachedTex(path);
                        if (raw != null && raw.width > 1 && raw.height > 1) tex = raw;
                    }
                }
                if (tex == null) return;
                float k = HairK(dollRect);
                float sc = hairLayerDef == null ? 1f : Mathf.Max(0.05f, hairLayerDef.scale);
                string fitKey = (hairLayerDef != null && hairLayerDef.fixedForDoll && !string.IsNullOrEmpty(hairLayerDef.doll))
                    ? hairLayerDef.doll : pawn.def.defName;
                UseFit(fitKey);
                if (hairFit == null || hairFit.race == "*") UseFit(pawn.def.defName);
                float baseSc = HairScale(1.15f);
                float ox = HairOffX(0f) + (hairLayerDef == null ? 0f : hairLayerDef.offsetX);
                float oy = HairOffY(0f) + (hairLayerDef == null ? 0f : hairLayerDef.offsetY);
                float size = 1024f * baseSc * sc * k;
                float cx = dollRect.x + dollRect.width / 2f + ox * 1024f * k;
                float cy = dollRect.y + dollRect.height / 2f + oy * 1024f * k;
                Rect r = new Rect(cx - size / 2f, cy - size / 2f, size, size);
                CustomDollsSettings st = CustomDollsMod.Settings;
                bool tint = st != null && st.tintVanillaHair && st.desatColorsOn;
                bool gray = WantGrayHair(pawn);
                Color old = GUI.color;
                Texture2D dtex;
                if (MissingPartRuntime.HeadMissing)
                {
                    GUI.color = Color.white;
                    dtex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                }
                else
                {
                    GUI.color = gray ? Color.white : (tint && pawn.story != null && !HairTintOffPawn(pawn) ? pawn.story.HairColor : Color.white);
                    dtex = gray ? TextureEffects.GrayOrFlat(tex) : tex;
                }
                GUI.DrawTexture(r, dtex, ScaleMode.StretchToFill, true);
                GUI.color = old;
            }

            // ---- 机械体发型（如 Milira.CompMilianHairSwitch）----
            private static string mechHairFront, mechHairBehind;
            private static Color mechHairColor = Color.white;
            private static FieldInfo mhsDrawF, mhsFrontF, mhsBehindF, mhsColorF, mhsNumF;
            private static PropertyInfo mhsFrontListP, mhsBehindListP;
            private static Type mhsType;

            private static bool HasMechHair(Pawn pawn)
            {
                string f, b; Color c;
                return TryReadMechHair(pawn, out f, out b, out c);
            }

            private static bool TryReadMechHair(Pawn pawn, out string front, out string behind, out Color col)
            {
                front = null; behind = null; col = Color.white;
                try
                {
                    if (pawn == null || pawn.AllComps == null) return false;
                    ThingComp comp = null;
                    for (int i = 0; i < pawn.AllComps.Count; i++)
                    {
                        ThingComp tc = pawn.AllComps[i];
                        if (tc != null && tc.GetType().Name == "CompMilianHairSwitch") { comp = tc; break; }
                    }
                    if (comp == null) return false;
                    Type t = comp.GetType();
                    if (mhsType != t)
                    {
                        mhsType = t;
                        BindingFlags bf = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
                        mhsDrawF = t.GetField("drawHair", bf);
                        mhsFrontF = t.GetField("frontHairPath", bf);
                        mhsBehindF = t.GetField("behindHairPath", bf);
                        mhsColorF = t.GetField("colorOverride", bf);
                        mhsNumF = t.GetField("num", bf);
                        mhsFrontListP = t.GetProperty("frontHairPaths", bf);
                        mhsBehindListP = t.GetProperty("behindHairPaths", bf);
                    }
                    if (mhsDrawF != null && !Convert.ToBoolean(mhsDrawF.GetValue(comp))) return false;
                    if (mhsFrontF != null) front = mhsFrontF.GetValue(comp) as string;
                    if (mhsBehindF != null) behind = mhsBehindF.GetValue(comp) as string;
                    int num = mhsNumF != null ? Convert.ToInt32(mhsNumF.GetValue(comp)) : 0;
                    if (string.IsNullOrEmpty(front) && mhsFrontListP != null)
                    {
                        IList fl = mhsFrontListP.GetValue(comp, null) as IList;
                        if (fl != null && fl.Count > 0)
                        {
                            int idx = (num >= 0 && num < fl.Count) ? num : 0;
                            front = fl[idx] as string;
                        }
                    }
                    if (string.IsNullOrEmpty(behind) && mhsBehindListP != null)
                    {
                        IList bl = mhsBehindListP.GetValue(comp, null) as IList;
                        if (bl != null && bl.Count > 0)
                        {
                            int idx = (num >= 0 && num < bl.Count) ? num : 0;
                            behind = bl[idx] as string;
                        }
                    }
                    if (mhsColorF != null)
                    {
                        object cv = mhsColorF.GetValue(comp);
                        if (cv is Color)
                        {
                            Color cc = (Color)cv;
                            if (cc.a > 0.01f) col = cc;
                        }
                    }
                    return !string.IsNullOrEmpty(front) || !string.IsNullOrEmpty(behind);
                }
                catch (Exception) { return false; }
            }

            private static void DrawMechHair(Pawn pawn, Rect dollRect, string path, Color col)
            {
                try
                {
                    if (pawn == null || string.IsNullOrEmpty(path)) return;
                    if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return;
                    Texture2D tex = TextureEffects.CachedTex(path + "_south");
                    if (tex == null || tex.width <= 1 || tex.height <= 1)
                        tex = TextureEffects.CachedTex(path + "_north");
                    if (tex == null || tex.width <= 1 || tex.height <= 1)
                        tex = TextureEffects.CachedTex(path);
                    if (tex == null || tex.width <= 1 || tex.height <= 1) return;

                    float k = HairK(dollRect);
                    UseFit(pawn.def.defName);
                    float sc = HairScale(0.36f);
                    float ox = HairOffX(0f);
                    float oy = HairOffY(-0.36f);
                    float size = 1024f * sc * k;
                    float cx = dollRect.x + dollRect.width / 2f + ox * 1024f * k;
                    float cy = dollRect.y + dollRect.height / 2f + oy * 1024f * k;
                    Rect r = new Rect(cx - size / 2f, cy - size / 2f, size, size);

                    bool colorOn = HairTuning.EffectiveColorOn(pawn, pawn.def.defName);
                    bool useColor = colorOn && (CustomDollsMod.Settings == null || CustomDollsMod.Settings.harHairTint)
                        && !HairTintOffRace(pawn.def.defName);
                    bool gray = !colorOn;
                    Color old = GUI.color;
                    Texture2D mtex;
                    if (MissingPartRuntime.HeadMissing)
                    {
                        GUI.color = Color.white;
                        mtex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                    }
                    else
                    {
                        GUI.color = gray ? Color.white : (useColor ? col : Color.white);
                        mtex = gray ? TextureEffects.GrayOrFlat(tex) : tex;
                    }
                    GUI.DrawTexture(r, mtex, ScaleMode.StretchToFill, true);
                    GUI.color = old;
                }
                catch (Exception) { }
            }

            private static void DrawVanillaHairBack(Pawn pawn, Rect dollRect)
            {
                try
                {
                    if (pawn == null || pawn.story == null) return;
                    if (MissingPartRuntime.HeadMissing && !MissingPartRuntime.ShowMissingOutline) return;
                    HairDef hd = pawn.story.hairDef;
                    if (hd == null) return;
                    if (hd.defName != null && hd.defName.IndexOf("Null", StringComparison.OrdinalIgnoreCase) >= 0) return;
                    VanillaHairExtInfo vExt = GetVanillaHairExtInfo(hd);
                    string frontPath = (vExt != null && !string.IsNullOrEmpty(vExt.frontHairPath)) ? vExt.frontHairPath : hd.texPath;
                    string explicitBack = vExt != null ? vExt.backHairPath : null;
                    if (string.IsNullOrEmpty(frontPath) && string.IsNullOrEmpty(explicitBack)) return;
                    // 与正面发同一个开关语义：原版发型补画没开时整层都不画
                    bool dummyHar = RaceHasHairAddon(pawn.def) && DummyHarHair();
                    bool dummyHarFit = DummyHarVanillaFit(pawn);
                    if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.enableHairTintOverlay
                        && !dummyHar && !dummyHarFit) return;
                    string backCacheKey = !string.IsNullOrEmpty(explicitBack) ? explicitBack : frontPath;
                    Texture2D tex;
                    if (!vanillaHairBackCache.TryGetValue(backCacheKey, out tex) || (!ReferenceEquals(tex, null) && !tex))
                    {
                        tex = null;
                        if (!string.IsNullOrEmpty(explicitBack))
                        {
                            tex = TextureEffects.CachedTex(explicitBack)
                                ?? TextureEffects.CachedTex(explicitBack + "_south");
                        }
                        if (tex == null && !string.IsNullOrEmpty(frontPath))
                        {
                            tex = TextureEffects.CachedTex(frontPath + "_back_south")
                                ?? TextureEffects.CachedTex(frontPath + "_back");
                        }
                        if (vanillaHairBackCache.Count > 1024) vanillaHairBackCache.Clear();
                        vanillaHairBackCache[backCacheKey] = tex;
                    }
                    if (tex == null) return;

                    float k = HairK(dollRect);
                    string effRace = Dolls.EffectiveRaceKey(pawn);
                    UseFit(effRace);
                    float sc = HairScale(1.15f);
                    float ox = HairOffX(0f);
                    float oy = HairOffY(0f);
                    float cx = dollRect.x + dollRect.width / 2f + ox * 1024f * k;
                    float cy = dollRect.y + dollRect.height / 2f + oy * 1024f * k;
                    float size = 1024f * sc * k;
                    float vw = size, vh = size;
                    ApplyVanillaHairExtOffset(pawn, vExt, size, ref cx, ref cy, ref vw, ref vh);
                    Rect r = new Rect(cx - vw / 2f, cy - vh / 2f, vw, vh);

                    CustomDollsSettings stv = CustomDollsMod.Settings;
                    bool colorOn = HairTuning.EffectiveColorOn(pawn, effRace);
                    bool tv = colorOn && stv != null && stv.tintVanillaHair && !HairTintOffRace(effRace);
                    bool gray = !colorOn;
                    Color old = GUI.color;
                    Texture2D ctex;
                    if (MissingPartRuntime.HeadMissing)
                    {
                        GUI.color = Color.white;
                        ctex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                    }
                    else
                    {
                        GUI.color = gray ? Color.white : (tv ? pawn.story.HairColor : Color.white);
                        ctex = gray ? TextureEffects.GrayOrFlat(tex) : tex;
                    }
                    GUI.DrawTexture(r, ctex, ScaleMode.StretchToFill, true);
                    GUI.color = old;
                    if (Dolls.DebugOn)
                    {
                        string bk = "back:" + (pawn.def.defName ?? "?");
                        if (!hairBackLogged.Contains(bk))
                        {
                            hairBackLogged.Add(bk);
                            Dolls.LogDebug(bk, "[NHT hair back] race=" + pawn.def.defName + " tex=" + hd.texPath);
                        }
                    }
                }
                catch (Exception) { }
            }

            private static void LogNullHair(Pawn pawn, string reason)
            {
                try
                {
                    if (!Dolls.DebugOn) return;
                    string race = pawn == null || pawn.def == null ? "?" : pawn.def.defName;
                    string key = race + "|" + reason;
                    if (nullHairLogged.Contains(key)) return;
                    nullHairLogged.Add(key);
                    Log.Warning("[NHT hair] skip draw race=" + race + " reason=" + reason);
                }
                catch (Exception) { }
            }

            private static bool xrayLogged;

            private struct MemberLookupKey : IEquatable<MemberLookupKey>
            {
                public Type type;
                public string name;
                public MemberLookupKey(Type t, string n) { type = t; name = n; }
                public bool Equals(MemberLookupKey other)
                {
                    return type == other.type && string.Equals(name, other.name, StringComparison.Ordinal);
                }
                public override bool Equals(object obj) { return obj is MemberLookupKey && Equals((MemberLookupKey)obj); }
                public override int GetHashCode()
                {
                    unchecked { return ((type != null ? type.GetHashCode() : 0) * 397) ^ (name != null ? name.GetHashCode() : 0); }
                }
            }

            private struct CachedMemberPair
            {
                public PropertyInfo prop;
                public FieldInfo field;
            }

            private static readonly Dictionary<MemberLookupKey, CachedMemberPair> enumMemberCache =
                new Dictionary<MemberLookupKey, CachedMemberPair>();

            private static object ReadEnumLike(object host, string nm)
            {
                if (host == null || string.IsNullOrEmpty(nm)) return null;
                Type t = host.GetType();
                MemberLookupKey mk = new MemberLookupKey(t, nm);
                CachedMemberPair pair;
                if (!enumMemberCache.TryGetValue(mk, out pair))
                {
                    BindingFlags bf = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
                    pair.prop = t.GetProperty(nm, bf);
                    pair.field = pair.prop == null ? t.GetField(nm, bf) : null;
                    enumMemberCache[mk] = pair;
                }
                if (pair.prop != null) { try { return pair.prop.GetValue(host, null); } catch (Exception) { } }
                if (pair.field != null) { try { return pair.field.GetValue(host); } catch (Exception) { } }
                return null;
            }

            /* t36：头发在器官/骨骼视图（Xray）下是否可见 = 全局设置 || 种族 FitDef 的 showInXray。
               Prefix（最上层补画）与 PartPrefix（层内插入）必须用同一个判定，
               否则会出现「一条链隐藏、另一条链照画」的不一致。 */
            private static bool HairVisibleInXray()
            {
                if (CustomDollsMod.Settings != null && CustomDollsMod.Settings.showHairInXray) return true;
                if (hairFits == null) LoadHairFits();
                // t50：按当前小人重新查表。原来只在 hairFit==null 时才 UseFit，
                if (curPawn != null && curPawn.def != null) UseFit(curPawn.def.defName);
                return hairFit != null && hairFit.showInXray;
            }

            private static readonly Dictionary<Type, PropertyInfo> ctxPropByType = new Dictionary<Type, PropertyInfo>();
            private static readonly Dictionary<Type, FieldInfo> ctxFieldByType = new Dictionary<Type, FieldInfo>();
            private static readonly Dictionary<Type, PropertyInfo> filterModePropByType = new Dictionary<Type, PropertyInfo>();
            private static readonly Dictionary<Type, FieldInfo> filterModeFieldByType = new Dictionary<Type, FieldInfo>();
            private static readonly Dictionary<Type, FieldInfo> mainDollFieldByType = new Dictionary<Type, FieldInfo>();

            private static object GetCtxCached(object widget)
            {
                if (widget == null) return null;
                Type wt = widget.GetType();
                PropertyInfo cp = DollPartReflection.CachedProp(ctxPropByType, wt, "Ctx");
                if (cp != null) { try { return cp.GetValue(widget, null); } catch (Exception) { } }
                FieldInfo cf = DollPartReflection.CachedField(ctxFieldByType, wt, "ctx");
                if (cf != null) { try { return cf.GetValue(widget); } catch (Exception) { } }
                return null;
            }

            private static bool IsXray(object widget)
            {
                try
                {
                    if (widget == null) return false;
                    object mode = null;
                    PropertyInfo mp = DollPartReflection.CachedProp(filterModePropByType, widget.GetType(), "CurrentFilterMode");
                    if (mp != null) mode = mp.GetValue(widget, null);
                    if (mode == null)
                    {
                        object ctx = GetCtxCached(widget);
                        if (ctx != null)
                        {
                            PropertyInfo cmp = DollPartReflection.CachedProp(filterModePropByType, ctx.GetType(), "FilterMode");
                            if (cmp != null) mode = cmp.GetValue(ctx, null);
                            else
                            {
                                FieldInfo cmf = DollPartReflection.CachedField(filterModeFieldByType, ctx.GetType(), "FilterMode");
                                if (cmf != null) mode = cmf.GetValue(ctx);
                            }
                        }
                    }
                    if (mode == null) return false;
                    bool on;
                    if (mode is DollFilterMode)
                    {
                        on = ((DollFilterMode)mode) != DollFilterMode.None;
                    }
                    else
                    {
                        string name = mode.ToString();
                        on = !string.Equals(name, "None", StringComparison.OrdinalIgnoreCase);
                    }
                    if (on && !xrayLogged)
                    {
                        xrayLogged = true;
                        if (Dolls.DebugOn) Log.Message("[NHT hair] filter mode = " + mode.ToString() + " -> hair hidden");
                    }
                    return on;
                }
                catch (Exception) { }
                return false;
            }




            private static int HairLayerNow()
            {
                return hairFit == null ? 15 : Mathf.RoundToInt(hairFit.layer);
            }

            private static readonly List<string> skipLogged = new List<string>();
            private static readonly Dictionary<HumanlikeDoll, Dictionary<string, object>> grayTwinByDoll = new Dictionary<HumanlikeDoll, Dictionary<string, object>>();
            private static readonly List<string> hairMapWritten = new List<string>();
            private static string hairMapDir;

            private static HumanlikeDoll MainDollOf(object widget)
            {
                HumanlikeDoll cur = MissingPartRuntime.CurMainDoll as HumanlikeDoll;
                if (cur != null) return cur;
                if (widget == null) return null;
                try
                {
                    object ctx = GetCtxCached(widget);
                    if (ctx != null)
                    {
                        FieldInfo mf = DollPartReflection.CachedField(mainDollFieldByType, ctx.GetType(), "MainDoll");
                        HumanlikeDoll md = mf == null ? null : (mf.GetValue(ctx) as HumanlikeDoll);
                        if (md != null) return md;
                    }
                    if (!dollFieldLooked)
                    {
                        dollFieldLooked = true;
                        Type wt = widget.GetType();
                        while (wt != null && dollNameField == null)
                        {
                            foreach (FieldInfo f in wt.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
                            {
                                if (typeof(HumanlikeDoll).IsAssignableFrom(f.FieldType)) { dollNameField = f; break; }
                            }
                            wt = wt.BaseType;
                        }
                    }
                    if (dollNameField == null) return null;
                    return dollNameField.GetValue(widget) as HumanlikeDoll;
                }
                catch (Exception) { return null; }
            }

            /* t62：宿主 DollRenderer.DrawDoll 会先 Doll.Fit(outer) 把娃娃按 min(宽比,高比)
               缩放并居中。改版 UI（如 [LFS] UI Rethemed）给出的矩形宽高比与 BoundingBox
               不同时，娃娃实际只占矩形的一部分，而头发仍按矩形宽度换算（k = width/512）
               就会偏大、偏移也偏大。这里复刻 Fit 的缩放比，供头发换算使用。 */
            internal static float curFitK = -1f;
            internal static float curFitBbW = 0f, curFitBbH = 0f;
            private static readonly List<string> uiMismatchLogged = new List<string>();

            private static void ComputeFit(object widget, Rect outer)
            {
                try
                {
                    if (widget == null || outer.width <= 0f || outer.height <= 0f) return;
                    Doll doll = MissingPartRuntime.CurMainDoll ?? (Doll)MainDollOf(widget);
                    if (doll == null) return;
                    Rect bb = doll.BoundingBox;
                    float ds = doll.scale;
                    if (bb.width <= 0.01f || bb.height <= 0.01f || ds <= 0f) return;
                    float fit = Math.Min(outer.width / bb.width, outer.height / bb.height) * ds;
                    if (float.IsNaN(fit) || float.IsInfinity(fit) || fit <= 0f) return;
                    curFitK = fit;
                    curFitBbW = bb.width; curFitBbH = bb.height;
                    float fw = fit * bb.width;
                    float arRect = outer.height > 0.01f ? outer.width / outer.height : 0f;
                    float arBb = bb.height > 0.01f ? bb.width / bb.height : 0f;
                    if (Dolls.DebugOn && curPawn != null && arBb > 0.01f
                        && Math.Abs(arRect / arBb - 1f) > 0.05f && !uiMismatchLogged.Contains(curPawn.def.defName))
                    {
                        uiMismatchLogged.Add(curPawn.def.defName);
                        try
                        {
                            Dolls.LogDebug("uimismatch:" + curPawn.def.defName,
                                "[NHT ui] rect aspect mismatch race=" + curPawn.def.defName
                                + " rect=" + outer.width.ToString("F1") + "x" + outer.height.ToString("F1")
                                + " aspect=" + arRect.ToString("F3")
                                + " bbAspect=" + arBb.ToString("F3") + " fit=" + fit.ToString("F4"));
                        }
                        catch (Exception) { }
                    }
                    if (Dolls.DebugOn && curPawn != null && !hairRectLogged.Contains(curPawn.def.defName))
                    {
                        hairRectLogged.Add(curPawn.def.defName);
                        try
                        {
                            Dolls.LogDebug("hairrect:" + curPawn.def.defName,
                                "[NHT hair rect] race=" + curPawn.def.defName
                                + " outer=" + outer.width.ToString("F1") + "x" + outer.height.ToString("F1")
                                + " bb=" + bb.width.ToString("F1") + "x" + bb.height.ToString("F1")
                                + " dollScale=" + ds.ToString("F3") + " fittedW=" + fw.ToString("F1")
                                + " fit=" + fit.ToString("F4"));
                        }
                        catch (Exception) { }
                    }
                }
                catch (Exception) { }
            }

            /* 头发比例：只跟随娃娃实际绘制尺寸（Doll.Fit 的缩放比），与面板外框宽度无关。
               0.9766 是原版 UI 下的校准系数：旧公式 k = 外框宽/512 = 0.4168，
               而 fit = 0.4267 ⇒ 0.4267 × 0.9766 = 0.4167，两者等价，
               所以在原版 UI 下这行不会改变任何观感。 */
            private static bool SameRectW(Rect r)
            {
                return curRect.width > 0.5f && Math.Abs(r.width - curRect.width) < 0.5f;
            }

            private static float HairK(Rect dollRect)
            {
                if (curFitK > 0f && SameRectW(dollRect)) return curFitK * 0.9766f;
                return dollRect.width / 512f;
            }

            private static float FitH(Rect dollRect)
            {
                if (curFitK > 0f && curFitBbH > 0f && SameRectW(dollRect)) return curFitK * curFitBbH;
                return dollRect.height;
            }

            private static float FitW(Rect dollRect)
            {
                if (curFitK > 0f && curFitBbW > 0f && SameRectW(dollRect)) return curFitK * curFitBbW;
                return dollRect.width;
            }

            private static bool IsOtherDollArgs(object[] args)
            {
                try
                {
                    if (args == null) return false;
                    HumanlikeDoll main = (MissingPartRuntime.CurMainDoll as HumanlikeDoll) ?? MainDollOf(curWidget);
                    if (main == null) return false;
                    for (int i = 0; i < args.Length; i++)
                    {
                        Doll d = args[i] as Doll;
                        if (d == null) continue;
                        if (!object.ReferenceEquals(d, main)) return true;
                    }
                }
                catch (Exception) { }
                return false;
            }

            internal static string DollNameOf(object widget)
            {
                HumanlikeDoll d = MainDollOf(widget);
                return d == null ? null : d.defName;
            }

            private static object GetGrayTwin(HumanlikeDoll main, string baseName)
            {
                if (main == null || string.IsNullOrEmpty(baseName)) return null;
                Dictionary<string, object> map;
                if (!grayTwinByDoll.TryGetValue(main, out map))
                {
                    map = new Dictionary<string, object>(StringComparer.Ordinal);
                    try
                    {
                        List<DollBodyPart> parts = main.Parts;
                        if (parts != null)
                        {
                            for (int i = 0; i < parts.Count; i++)
                            {
                                DollBodyPart gp = parts[i];
                                if (gp == null || string.IsNullOrEmpty(gp.defName)) continue;
                                string gdn = gp.defName;
                                if (!gdn.EndsWith(DollPartReflection.GraySuffix, StringComparison.OrdinalIgnoreCase)) continue;
                                string bn = gdn.Substring(0, gdn.Length - DollPartReflection.GraySuffix.Length);
                                map[bn] = gp;
                            }
                        }
                    }
                    catch (Exception) { }
                    grayTwinByDoll[main] = map;
                }
                object grayPart;
                return map.TryGetValue(baseName, out grayPart) ? grayPart : null;
            }

            private static bool HasGrayTwin(object widget, string baseName)
            {
                if (widget == null || string.IsNullOrEmpty(baseName)) return false;
                HumanlikeDoll main = MainDollOf(widget);
                if (main == null) return false;
                object grayPart = GetGrayTwin(main, baseName);
                if (grayPart == null) return false;
                DollBodyPartDef gdp = grayPart as DollBodyPartDef;
                if (gdp != null) return gdp.tex != null;
                FieldInfo tf = DollPartReflection.TexFieldOf(grayPart);
                Texture2D gtex = tf == null ? null : (tf.GetValue(grayPart) as Texture2D);
                return gtex != null;
            }

            /* 按小人「色彩显示」决定这一格是否用灰色贴图 */
            internal static bool WantGrayNow(Pawn pawn, string race, string doll, string defName, int id)
            {
                try
                {
                    if (CustomDollsMod.Settings != null && !HairTuning.EffectiveColorOn(pawn, race))
                        return true;
                }
                catch (Exception) { }
                return Desat.GrayNeeded(race, doll, defName, id);
            }

            /* true = 这一格不要画；正常件/灰件按设置二选一 */
            private static bool SkipPart(object[] args)
            {
                // t14-D3：先重置，保证任何早退（part 为空/名字为空）都不会让上一格的 wantGray 残留到本帧后续绘
                PartTintAndFollowRuntime.AddonFollowWantGray = false;
                object part = DollPartReflection.PartDefOfArgs(args);
                if (part == null) return false;
                string name = DollPartReflection.DefNameOf(part);
                if (string.IsNullOrEmpty(name)) return false;
                bool isGray = name.EndsWith(DollPartReflection.GraySuffix, StringComparison.OrdinalIgnoreCase);
                string baseName = isGray ? name.Substring(0, name.Length - DollPartReflection.GraySuffix.Length) : name;
                int id = DollPartReflection.PartIdOfArgs(args);
                string race = curPawn != null && curPawn.def != null ? curPawn.def.defName : null;
                string doll = DollNameOf(curWidget);
                // t12-A1：附加层（光环/呆毛/尾巴）也要跟随「色彩显示」。灰件（168×175 静态图）仍然永远跳过 ——
                if (PartTintAndFollowRuntime.HasAddonFollow(race, doll, baseName))
                {
                    PartTintAndFollowRuntime.AddonFollowWantGray = WantGrayNow(curPawn, race, doll, baseName, id);
                    if (Dolls.DebugOn && Dolls.LogOnce("addonfollow:" + race + ":" + baseName))
                        Log.Message("[NHT desat] addon follow race=" + race + " part=" + baseName
                            + " gray=" + PartTintAndFollowRuntime.AddonFollowWantGray);
                    return isGray;
                }
                bool wantGray = WantGrayNow(curPawn, race, doll, baseName, id);
                // 这样「种族强制关色彩」和旧补丁（没有 DesatPartsDef）也能正常变灰。
                if (wantGray && !isGray && !HasGrayTwin(curWidget, baseName)) return false;
                if (CustomDollsMod.Settings != null && CustomDollsMod.Settings.debug && !skipLogged.Contains(name))
                {
                    skipLogged.Add(name);
                    bool ctl = Desat.Controlled(race, doll, baseName, id);
                    bool master = CustomDollsMod.Settings == null || CustomDollsMod.Settings.desatColorsOn;
                    bool hasTwin = HasGrayTwin(curWidget, baseName);
                    bool partOn = Desat.PartOn(race, doll, baseName, id);
                    // t43：走统一入口（文件通道 + Player.log
                    Dolls.LogDebug("desat:" + name, "[NHT desat skip] " + name + " race=" + race + " id=" + id + " gray=" + isGray
                        + " want=" + wantGray + " ctl=" + ctl + " masterOn=" + master + " hasTwin=" + hasTwin
                        + " partOn=" + partOn + " skip=" + (isGray != wantGray));
                }
                return isGray != wantGray;   // 需要灰却画正常件 / 不需要灰却画灰件 → 跳过
            }
    }
}
