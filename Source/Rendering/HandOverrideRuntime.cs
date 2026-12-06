using System;
using System.Collections.Generic;
using System.Reflection;
using NiceHealthTab;
using UnityEngine;
using Verse;

namespace NHT_CustomDolls
{
    /// <summary>
    /// 手部/脚部局部细节娃娃（HandDoll / FeetDoll）部件覆盖运行时（NhtHandPartOverride）。
    /// </summary>
    internal static class HandOverrideRuntime
    {
        private struct HandOvBackup
        {
            public string imagePath;
            public Texture2D tex;
            public string atlasPath;
            public Texture2D atlasTex;
            public Vector2 pos;
            public float width;
            public float height;
            public int bodyPartId;
        }

        private static readonly Dictionary<object, HandOvBackup> handOvSaved = new Dictionary<object, HandOvBackup>();
        private static readonly List<string> handLogged = new List<string>();

        private static void HandLog(string kind, string msg)
        {
            // t123：手部绘制诊断只在 debug 开启时输出
            if (!Dolls.DebugOn) return;
            try
            {
                if (handLogged.Count >= 12) return;
                if (handLogged.Contains(kind + "|" + msg)) return;
                handLogged.Add(kind + "|" + msg);
                Log.Message("[NHT hand] " + kind + " " + msg);
            }
            catch (Exception) { }
        }

        internal static Pawn ResolvePawnFromArgs(object[] args)
        {
            if (HairFix.CurPawn != null) return HairFix.CurPawn;
            if (args == null) return null;
            for (int i = 0; i < args.Length; i++)
            {
                object a = args[i];
                if (a == null) continue;
                DollRenderContext ctx = a as DollRenderContext;
                if (ctx != null && ctx.Pawn != null) return ctx.Pawn;
                Pawn p = a as Pawn;
                if (p != null) return p;
            }
            return null;
        }

        private static string ResolveDollNameFromArgs(object[] args, object part)
        {
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    Doll d = args[i] as Doll;
                    if (d != null && !string.IsNullOrEmpty(d.defName)) return d.defName;
                }
            }
            DollBodyPart bp = part as DollBodyPart;
            if (bp != null && !string.IsNullOrEmpty(bp.dollName)) return bp.dollName;
            return HairFix.DollNameOf(HairFix.CurWidget);
        }

        internal static void Apply(object[] args)
        {
            try
            {
                if (!Dolls.HasHandOverrides()) return;
                Pawn pawn = ResolvePawnFromArgs(args);
                if (pawn == null || pawn.def == null) return;
                object part = DollPartReflection.PartDefOfArgs(args);
                if (part == null || handOvSaved.ContainsKey(part)) return;
                string doll = ResolveDollNameFromArgs(args, part);
                // 娃娃名在不同 NHT 版本里有 HandDoll / FeetDoll / HandsDoll 等写法，按关键字匹配更稳
                if (string.IsNullOrEmpty(doll)) return;
                if (doll.IndexOf("Hand", StringComparison.OrdinalIgnoreCase) < 0 &&
                    doll.IndexOf("Feet", StringComparison.OrdinalIgnoreCase) < 0 &&
                    doll.IndexOf("Foot", StringComparison.OrdinalIgnoreCase) < 0) return;
                string name = DollPartReflection.DefNameOf(part);
                if (string.IsNullOrEmpty(name)) return;
                NhtHandPartOverride ov = Dolls.HandOverrideFor(pawn.def.defName, doll, name);
                if (ov == null)
                {
                    if (Dolls.DebugOn && Dolls.HasHandOverrideForRacePart(pawn.def.defName, name))
                        HandLog("miss", pawn.def.defName + " doll=" + doll + " part=" + name);
                    return;
                }
                if (Dolls.DebugOn)
                    HandLog("apply", pawn.def.defName + " doll=" + doll + " part=" + name +
                        " img=" + (ov.imagePath ?? "") +
                        " x=" + ov.x + " y=" + ov.y + " w=" + ov.width + " h=" + ov.height);
                DollBodyPartDef dpPart = part as DollBodyPartDef;
                if (dpPart != null)
                {
                    HandOvBackup bk;
                    bk.imagePath = dpPart.imagePath;
                    bk.tex = dpPart.tex;
                    bk.atlasPath = dpPart.atlasPath;
                    bk.atlasTex = dpPart.atlasTex;
                    bk.pos = dpPart.position;
                    bk.width = dpPart.width;
                    bk.height = dpPart.height;
                    bk.bodyPartId = dpPart.bodyPartId;
                    handOvSaved[part] = bk;
                    if (!string.IsNullOrEmpty(ov.imagePath))
                    {
                        Texture2D t = TextureEffects.CachedTex(ov.imagePath);
                        if (t != null)
                        {
                            dpPart.imagePath = ov.imagePath;
                            dpPart.tex = t;
                            dpPart.atlasPath = null;
                            dpPart.atlasTex = null;
                        }
                    }
                    dpPart.position = new Vector2(float.IsNaN(ov.x) ? bk.pos.x : ov.x,
                                                  float.IsNaN(ov.y) ? bk.pos.y : ov.y);
                    if (!float.IsNaN(ov.width)) dpPart.width = ov.width;
                    if (!float.IsNaN(ov.height)) dpPart.height = ov.height;
                    if (ov.isDecor)
                    {
                        if (ov.followDamage && ov.followPartId >= 0) dpPart.bodyPartId = ov.followPartId;
                        else if (bk.bodyPartId < 0) dpPart.bodyPartId = 0;
                    }
                    else if (ov.bodyPartId >= 0)
                    {
                        dpPart.bodyPartId = ov.bodyPartId;
                    }
                    MissingPartRuntime.ActiveHandOverridePart = part;
                    MissingPartRuntime.ActiveHandOverride = ov;
                    return;
                }
                DollPartReflection.EnsureDpFields();
                FieldInfo imgF = DollPartReflection.ImgF;
                FieldInfo texF = DollPartReflection.TexF;
                FieldInfo atlasPathF = DollPartReflection.AtlasPathF;
                FieldInfo atlasTexF = DollPartReflection.AtlasTexF;
                FieldInfo posF = DollPartReflection.PosF;
                FieldInfo wF = DollPartReflection.WF;
                FieldInfo hF = DollPartReflection.HF;
                FieldInfo bidF = DollPartReflection.BidF;
                if (posF == null || wF == null) return;
                HandOvBackup bkR = new HandOvBackup();
                bkR.imagePath = imgF == null ? null : (string)imgF.GetValue(part);
                bkR.tex = texF == null ? null : (Texture2D)texF.GetValue(part);
                bkR.atlasPath = atlasPathF == null ? null : (string)atlasPathF.GetValue(part);
                bkR.atlasTex = atlasTexF == null ? null : (Texture2D)atlasTexF.GetValue(part);
                bkR.pos = (Vector2)posF.GetValue(part);
                bkR.width = (float)wF.GetValue(part);
                bkR.height = hF == null ? 1f : (float)hF.GetValue(part);
                bkR.bodyPartId = bidF == null ? -1 : (int)bidF.GetValue(part);
                handOvSaved[part] = bkR;
                if (!string.IsNullOrEmpty(ov.imagePath) && imgF != null)
                {
                    Texture2D t = TextureEffects.CachedTex(ov.imagePath);
                    if (t != null)
                    {
                        imgF.SetValue(part, ov.imagePath);
                        if (texF != null) texF.SetValue(part, t);
                        if (atlasPathF != null) atlasPathF.SetValue(part, null);
                        if (atlasTexF != null) atlasTexF.SetValue(part, null);
                    }
                }
                posF.SetValue(part, new Vector2(float.IsNaN(ov.x) ? bkR.pos.x : ov.x,
                                               float.IsNaN(ov.y) ? bkR.pos.y : ov.y));
                if (!float.IsNaN(ov.width)) wF.SetValue(part, ov.width);
                if (hF != null && !float.IsNaN(ov.height)) hF.SetValue(part, ov.height);
                if (bidF != null)
                {
                    if (ov.isDecor)
                    {
                        if (ov.followDamage && ov.followPartId >= 0) bidF.SetValue(part, ov.followPartId);
                        else if (bkR.bodyPartId < 0) bidF.SetValue(part, 0);
                    }
                    else if (ov.bodyPartId >= 0)
                    {
                        bidF.SetValue(part, ov.bodyPartId);
                    }
                }
                MissingPartRuntime.ActiveHandOverridePart = part;
                MissingPartRuntime.ActiveHandOverride = ov;
            }
            catch (Exception) { }
        }

        internal static void Restore(object[] args)
        {
            try
            {
                if (handOvSaved.Count == 0 && MissingPartRuntime.ActiveHandOverridePart == null) return;
                object part = DollPartReflection.PartDefOfArgs(args);
                if (ReferenceEquals(part, MissingPartRuntime.ActiveHandOverridePart))
                {
                    MissingPartRuntime.ActiveHandOverridePart = null;
                    MissingPartRuntime.ActiveHandOverride = null;
                }
                HandOvBackup old;
                if (part == null || !handOvSaved.TryGetValue(part, out old)) return;
                handOvSaved.Remove(part);
                DollBodyPartDef dpPart = part as DollBodyPartDef;
                if (dpPart != null)
                {
                    if (old.imagePath != null) dpPart.imagePath = old.imagePath;
                    dpPart.tex = old.tex;
                    dpPart.atlasPath = old.atlasPath;
                    dpPart.atlasTex = old.atlasTex;
                    dpPart.position = old.pos;
                    dpPart.width = old.width;
                    dpPart.height = old.height;
                    dpPart.bodyPartId = old.bodyPartId;
                    return;
                }
                DollPartReflection.EnsureDpFields();
                FieldInfo imgF = DollPartReflection.ImgF;
                FieldInfo texF = DollPartReflection.TexF;
                FieldInfo atlasPathF = DollPartReflection.AtlasPathF;
                FieldInfo atlasTexF = DollPartReflection.AtlasTexF;
                FieldInfo posF = DollPartReflection.PosF;
                FieldInfo wF = DollPartReflection.WF;
                FieldInfo hF = DollPartReflection.HF;
                FieldInfo bidF = DollPartReflection.BidF;
                if (imgF != null && old.imagePath != null) imgF.SetValue(part, old.imagePath);
                if (texF != null) texF.SetValue(part, old.tex);
                if (atlasPathF != null) atlasPathF.SetValue(part, old.atlasPath);
                if (atlasTexF != null) atlasTexF.SetValue(part, old.atlasTex);
                if (posF != null) posF.SetValue(part, old.pos);
                if (wF != null) wF.SetValue(part, old.width);
                if (hF != null) hF.SetValue(part, old.height);
                if (bidF != null) bidF.SetValue(part, old.bodyPartId);
            }
            catch (Exception) { }
        }

        // DrawDoll 在调用 DrawPart 前会检查 ctx.Remap.Get(part.bodyPartId) >= 0；
        // 共享 HandDoll/FeetDoll 中该种族缺失的手指/脚趾若不先改写 bodyPartId，会被直接跳过，进不到 DrawPart/Apply。
        internal static void DrawDollPrefix(object[] __args, out List<KeyValuePair<DollBodyPartDef, int>> __state)
        {
            __state = null;
            try
            {
                if (!Dolls.HasHandOverrides()) return;
                Pawn pawn = ResolvePawnFromArgs(__args);
                if (pawn == null || pawn.def == null) return;
                Doll doll = null;
                if (__args != null)
                {
                    for (int i = 0; i < __args.Length; i++)
                    {
                        Doll d = __args[i] as Doll;
                        if (d != null) { doll = d; break; }
                    }
                }
                if (doll == null || string.IsNullOrEmpty(doll.defName) || doll.Parts == null) return;
                if (doll.defName.IndexOf("Hand", StringComparison.OrdinalIgnoreCase) < 0 &&
                    doll.defName.IndexOf("Feet", StringComparison.OrdinalIgnoreCase) < 0 &&
                    doll.defName.IndexOf("Foot", StringComparison.OrdinalIgnoreCase) < 0) return;

                for (int i = 0; i < doll.Parts.Count; i++)
                {
                    DollBodyPartDef p = doll.Parts[i];
                    if (p == null || string.IsNullOrEmpty(p.defName)) continue;
                    NhtHandPartOverride ov = Dolls.HandOverrideFor(pawn.def.defName, doll.defName, p.defName);
                    if (ov == null) continue;
                    int wantBid = p.bodyPartId;
                    if (ov.isDecor)
                    {
                        if (ov.followDamage && ov.followPartId >= 0) wantBid = ov.followPartId;
                        else wantBid = 0;
                    }
                    else if (ov.bodyPartId >= 0)
                    {
                        wantBid = ov.bodyPartId;
                    }
                    if (wantBid != p.bodyPartId)
                    {
                        if (__state == null) __state = new List<KeyValuePair<DollBodyPartDef, int>>();
                        __state.Add(new KeyValuePair<DollBodyPartDef, int>(p, p.bodyPartId));
                        p.bodyPartId = wantBid;
                    }
                }
            }
            catch (Exception) { }
        }

        internal static void DrawDollPostfix(List<KeyValuePair<DollBodyPartDef, int>> __state)
        {
            if (__state == null) return;
            for (int i = __state.Count - 1; i >= 0; i--)
            {
                KeyValuePair<DollBodyPartDef, int> kv = __state[i];
                if (kv.Key != null) kv.Key.bodyPartId = kv.Value;
            }
        }
    }
}
