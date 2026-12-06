using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using NiceHealthTab;
using RimWorld;
using UnityEngine;
using Verse;

namespace NHT_CustomDolls
{
    /// <summary>
    /// 颜色变体 / 异种 / 基因 / 头型条件匹配（ColorVariantDef & VariantOnlyExtension）与 HAR 尾巴左右镜像运行时。
    /// </summary>
    internal static class ColorVariantRuntime
    {
        private static readonly Dictionary<object, Tuple<string, Texture2D, Vector2, float, float>> colorVariantSaved =
            new Dictionary<object, Tuple<string, Texture2D, Vector2, float, float>>();
        private static readonly Dictionary<string, int> tailAddonIndexCache = new Dictionary<string, int>();
        private static Dictionary<string, List<ColorVariantDef>> cvByRace;
        private static List<ColorVariantDef> cvWildcard;
        private static readonly Dictionary<string, HediffDef> cvHediffCache = new Dictionary<string, HediffDef>(StringComparer.Ordinal);

        private static bool HasGene(Pawn pawn, string defName)
        {
            if (pawn == null || pawn.genes == null || string.IsNullOrEmpty(defName)) return false;
            List<Gene> list = pawn.genes.GenesListForReading;
            if (list == null) return false;
            for (int i = 0; i < list.Count; i++)
            {
                Gene g = list[i];
                // 互斥基因（例如 MoyoGlowOverride 的 Blue/Purple/Violet）会同时留在 GenesListForReading 里，
                // 但只有一个是 Active；必须只看 Active，否则 NHT 会永远命中优先级最高的 Blue。
                if (g != null && g.def != null && g.def.defName == defName && g.Active) return true;
            }
            return false;
        }

        private static bool ListContainsIgnoreCase(List<string> list, string val)
        {
            if (list == null || string.IsNullOrEmpty(val)) return false;
            for (int i = 0; i < list.Count; i++)
            {
                if (string.Equals(list[i], val, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        /* 通用条件：race（兼容 RaceAliasDef）/ races（子型号列表）/ headType（头型）/ bodyType / hediff / 异种 / 基因（全部满足）/ 排除基因 */
        private static bool VariantConditionMatches(string condRace, string condBodyType, string condHediff,
            string condXenotype, string condHeadType, List<string> condRaces, List<string> condGenes,
            List<string> condNotGenes, Pawn pawn, string race, string body)
        {
            if (pawn == null) return false;
            if (!string.IsNullOrEmpty(condRace) && condRace != "*")
            {
                string ar = Dolls.AliasRace(race);
                if (!string.Equals(condRace, race, StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(condRace, ar, StringComparison.OrdinalIgnoreCase)) return false;
            }
            bool hasRaces = condRaces != null && condRaces.Count > 0;
            bool hasHead = !string.IsNullOrEmpty(condHeadType);
            if (hasRaces || hasHead)
            {
                string curHead = (pawn.story != null && pawn.story.headType != null) ? pawn.story.headType.defName : null;
                bool headPresent = !string.IsNullOrEmpty(curHead);
                if (hasRaces && hasHead)
                {
                    // 同时指定了 races（无头型的机械体/子型号）与 headType（类人头型）：
                    // 有头型的类人按 headType 匹配，无头型的机械体按 races 列表匹配，一条规则可同时覆盖两端
                    if (headPresent)
                    {
                        if (!string.Equals(curHead, condHeadType, StringComparison.OrdinalIgnoreCase)) return false;
                    }
                    else
                    {
                        if (!ListContainsIgnoreCase(condRaces, race)) return false;
                    }
                }
                else if (hasRaces)
                {
                    if (!ListContainsIgnoreCase(condRaces, race)) return false;
                }
                else
                {
                    if (!headPresent || !string.Equals(curHead, condHeadType, StringComparison.OrdinalIgnoreCase)) return false;
                }
            }
            if (!string.IsNullOrEmpty(condBodyType) && condBodyType != "*" && condBodyType != body) return false;
            if (!string.IsNullOrEmpty(condHediff))
            {
                HediffDef hd = ResolveHediffCached(condHediff);
                if (hd == null || pawn.health == null || !pawn.health.hediffSet.HasHediff(hd)) return false;
            }
            if (!string.IsNullOrEmpty(condXenotype))
            {
                if (pawn.genes == null || pawn.genes.Xenotype == null || pawn.genes.Xenotype.defName != condXenotype) return false;
            }
            if (condGenes != null && condGenes.Count > 0)
            {
                for (int i = 0; i < condGenes.Count; i++)
                    if (!HasGene(pawn, condGenes[i])) return false;
            }
            if (condNotGenes != null && condNotGenes.Count > 0)
            {
                for (int i = 0; i < condNotGenes.Count; i++)
                    if (HasGene(pawn, condNotGenes[i])) return false;
            }
            return true;
        }

        private static bool ColorVariantMatches(ColorVariantDef v, Pawn pawn, string race, string body)
        {
            if (v == null) return false;
            return VariantConditionMatches(v.race, v.bodyType, v.hediff, v.xenotype, v.headType,
                v.races, v.genes, v.notGenes, pawn, race, body);
        }

        internal static bool VariantOnlyMatches(DollBodyPartDef dp, Pawn pawn)
        {
            if (dp == null) return true;
            VariantOnlyExtension ext = dp.GetModExtension<VariantOnlyExtension>();
            if (ext == null) return true;
            if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.enableColorVariants) return false;
            if (pawn == null) return false;
            string race = pawn.def != null ? pawn.def.defName : "";
            string body = (pawn.story != null && pawn.story.bodyType != null) ? pawn.story.bodyType.defName : "";
            return VariantConditionMatches(ext.race, ext.bodyType, ext.hediff, ext.xenotype, ext.headType,
                ext.races, ext.genes, ext.notGenes, pawn, race, body);
        }

        internal static bool IsColorVariantHidden(object partObj, Pawn pawn)
        {
            if (partObj == null || pawn == null) return false;
            if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.enableColorVariants) return false;
            string name = DollPartReflection.DefNameOf(partObj);
            if (string.IsNullOrEmpty(name)) return false;
            bool isGray = name.EndsWith(DollPartReflection.GraySuffix, StringComparison.OrdinalIgnoreCase);
            string baseName = isGray ? name.Substring(0, name.Length - DollPartReflection.GraySuffix.Length) : name;
            string race = pawn.def != null ? pawn.def.defName : "";
            string body = (pawn.story != null && pawn.story.bodyType != null) ? pawn.story.bodyType.defName : "";
            string usePath, hitDef;
            ColorVariantPart hit = FindColorVariant(pawn, baseName, race, body, false, out usePath, out hitDef);
            return hit != null && hit.hide;
        }

        private static int TailAddonIndex(Pawn pawn)
        {
            if (pawn == null || pawn.def == null) return -1;
            string key = pawn.def.defName;
            int cached;
            if (tailAddonIndexCache.TryGetValue(key, out cached)) return cached;
            int idx = -1;
            try
            {
                object ar = DollPartReflection.GetMember(pawn.def, "alienRace");
                object gs = DollPartReflection.GetMember(ar, "generalSettings");
                object apg = DollPartReflection.GetMember(gs, "alienPartGenerator");
                IList list = DollPartReflection.GetMember(apg, "bodyAddons") as IList;
                if (list != null)
                {
                    for (int i = 0; i < list.Count; i++)
                    {
                        object ba = list[i];
                        if (ba == null) continue;
                        string nm = DollPartReflection.GetMember(ba, "name") as string;
                        string pth = DollPartReflection.GetMember(ba, "path") as string;
                        string all = ((nm == null ? "" : nm) + " " + (pth == null ? "" : pth)).ToLowerInvariant();
                        if (all.Contains("tail") && !all.Contains("glow"))
                        {
                            idx = i;
                            break;
                        }
                    }
                }
            }
            catch (Exception) { }
            tailAddonIndexCache[key] = idx;
            return idx;
        }

        internal static bool HarTailRight(Pawn pawn)
        {
            try
            {
                int idx = TailAddonIndex(pawn);
                if (idx < 0) return false;
                object comp = null;
                List<ThingComp> comps = pawn.AllComps;
                for (int i = 0; i < comps.Count; i++)
                {
                    ThingComp c = comps[i];
                    if (c != null && c.GetType().Name == "AlienComp" && c.GetType().Namespace == "AlienRace") { comp = c; break; }
                }
                if (comp == null) return false;
                IList variants = DollPartReflection.GetMember(comp, "addonVariants") as IList;
                if (variants == null || idx >= variants.Count) return false;
                int v = Convert.ToInt32(variants[idx]);
                return v % 2 == 1;   // Moyo: 0 = 左（MoyoTail），1 = 右（MoyoTail1）
            }
            catch (Exception) { return false; }
        }

        internal static bool IsTailPart(string name)
        {
            return !string.IsNullOrEmpty(name) && name.IndexOf("tail", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static HediffDef ResolveHediffCached(string defName)
        {
            if (string.IsNullOrEmpty(defName)) return null;
            HediffDef hd;
            if (cvHediffCache.TryGetValue(defName, out hd)) return hd;
            hd = DefDatabase<HediffDef>.GetNamedSilentFail(defName);
            cvHediffCache[defName] = hd;
            return hd;
        }

        private static void EnsureColorVariantIndex()
        {
            if (cvByRace != null) return;
            cvByRace = new Dictionary<string, List<ColorVariantDef>>(StringComparer.OrdinalIgnoreCase);
            cvWildcard = new List<ColorVariantDef>();
            try
            {
                List<ColorVariantDef> all = DefDatabase<ColorVariantDef>.AllDefsListForReading;
                for (int i = 0; i < all.Count; i++)
                {
                    ColorVariantDef v = all[i];
                    if (v == null) continue;
                    bool indexed = false;
                    if (!string.IsNullOrEmpty(v.race) && v.race != "*")
                    {
                        AddCvIndex(v.race, v);
                        indexed = true;
                    }
                    if (v.races != null && v.races.Count > 0)
                    {
                        for (int j = 0; j < v.races.Count; j++)
                        {
                            string rr = v.races[j];
                            if (!string.IsNullOrEmpty(rr))
                            {
                                AddCvIndex(rr, v);
                                indexed = true;
                            }
                        }
                    }
                    if (!indexed) cvWildcard.Add(v);
                }
            }
            catch (Exception) { }
        }

        private static void AddCvIndex(string raceKey, ColorVariantDef v)
        {
            List<ColorVariantDef> list;
            if (!cvByRace.TryGetValue(raceKey, out list))
            {
                list = new List<ColorVariantDef>();
                cvByRace[raceKey] = list;
            }
            if (!list.Contains(v)) list.Add(v);
        }

        private static void ScanCvList(Pawn pawn, List<ColorVariantDef> list, string baseName, string race, string body, bool wantGray,
            ref ColorVariantPart hit, ref string usePath, ref string hitDef, ref int bestPriority)
        {
            if (list == null) return;
            for (int k = 0; k < list.Count; k++)
            {
                ColorVariantDef v = list[k];
                if (v == null || v.priority <= bestPriority) continue;
                if (!ColorVariantMatches(v, pawn, race, body)) continue;
                for (int i = 0; i < (v.parts == null ? 0 : v.parts.Count); i++)
                {
                    ColorVariantPart cp = v.parts[i];
                    if (cp == null || cp.part != baseName) continue;
                    string pth = wantGray ? cp.grayPath : cp.imagePath;
                    if (!cp.hide && string.IsNullOrEmpty(pth)) continue;
                    hit = cp;
                    usePath = pth;
                    hitDef = v.defName;
                    bestPriority = v.priority;
                    break;   // 一个 Def 里同一部位只取第一条
                }
            }
        }

        /* t10-P10：按 wantGray 取颜色变体。灰路径缺失时调用方会用 false 再查一次，回退彩色 */
        internal static ColorVariantPart FindColorVariant(Pawn pawn, string baseName, string race, string body, bool wantGray,
            out string usePath, out string hitDef)
        {
            EnsureColorVariantIndex();
            ColorVariantPart hit = null;
            usePath = null; hitDef = null;
            int bestPriority = int.MinValue;
            List<ColorVariantDef> raceList;
            if (!string.IsNullOrEmpty(race) && cvByRace.TryGetValue(race, out raceList))
                ScanCvList(pawn, raceList, baseName, race, body, wantGray, ref hit, ref usePath, ref hitDef, ref bestPriority);
            string alias = string.IsNullOrEmpty(race) ? race : Dolls.AliasRace(race);
            if (!string.IsNullOrEmpty(alias) && !string.Equals(alias, race, StringComparison.OrdinalIgnoreCase)
                && cvByRace.TryGetValue(alias, out raceList))
                ScanCvList(pawn, raceList, baseName, race, body, wantGray, ref hit, ref usePath, ref hitDef, ref bestPriority);
            if (cvWildcard != null && cvWildcard.Count > 0)
                ScanCvList(pawn, cvWildcard, baseName, race, body, wantGray, ref hit, ref usePath, ref hitDef, ref bestPriority);
            return hit;
        }

        internal static void Apply(object[] args)
        {
            if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.enableColorVariants) return;
            try
            {
                Pawn curPawn = HairFix.CurPawn;
                if (curPawn == null || curPawn.health == null) return;
                object part = DollPartReflection.PartDefOfArgs(args);
                if (part == null) return;
                string name = DollPartReflection.DefNameOf(part);
                if (string.IsNullOrEmpty(name)) return;
                bool isGray = name.EndsWith(DollPartReflection.GraySuffix, StringComparison.OrdinalIgnoreCase);
                string baseName = isGray ? name.Substring(0, name.Length - DollPartReflection.GraySuffix.Length) : name;
                if (colorVariantSaved.ContainsKey(part)) return;   // 已经换过，等 postfix 恢复

                string race = curPawn.def != null ? curPawn.def.defName : "";
                string body = (curPawn.story != null && curPawn.story.bodyType != null) ? curPawn.story.bodyType.defName : "";
                string usePath = null;
                string hitDef = null;
                ColorVariantPart hit = FindColorVariant(curPawn, baseName, race, body, isGray, out usePath, out hitDef);
                bool grayFallback = false;
                if (isGray && hit == null)
                {
                    hit = FindColorVariant(curPawn, baseName, race, body, false, out usePath, out hitDef);
                    grayFallback = hit != null;
                    if (grayFallback && Dolls.DebugOn)
                        Dolls.LogDebug("gray-fallback:" + race + ":" + baseName,
                            "[NHT desat] fallback color variant (no gray path) race=" + race
                            + " part=" + baseName + " hit=" + hitDef);
                }
                bool tailRight = IsTailPart(baseName) && HarTailRight(curPawn);
                if (hit == null && !tailRight)
                {
                    NHTCD_Diag.LogDraw(part as DollBodyPartDef, curPawn, baseName, isGray, hitDef, usePath, null, "", 0f, 0f, 0f, 0f, "no-hit");
                    return;
                }

                Texture2D tex = null;
                if (hit != null && hit.hide) return;
                if (hit != null)
                {
                    tex = TextureEffects.CachedTex(usePath);
                    if (tex == null && isGray && !grayFallback)
                    {
                        // 灰贴图没加载出来：退回彩色变体，别让部位消失
                        hit = FindColorVariant(curPawn, baseName, race, body, false, out usePath, out hitDef);
                        if (hit != null)
                        {
                            tex = TextureEffects.CachedTex(usePath);
                            grayFallback = tex != null;
                        }
                        if (grayFallback && Dolls.DebugOn)
                            Dolls.LogDebug("gray-tex-fallback:" + race + ":" + baseName,
                                "[NHT desat] fallback color variant (gray tex null) race=" + race
                                + " part=" + baseName + " hit=" + hitDef);
                    }
                    if (tex == null)
                    {
                        NHTCD_Diag.LogDraw(part as DollBodyPartDef, curPawn, baseName, isGray, hitDef, usePath, null, "", 0f, 0f, hit.width, hit.height, "tex-null");
                        return;
                    }
                }
                DollPartReflection.EnsureDpFields();
                FieldInfo imgF = DollPartReflection.ImgF;
                FieldInfo texF = DollPartReflection.TexF;
                FieldInfo posF = DollPartReflection.PosF;
                FieldInfo wF = DollPartReflection.WF;
                FieldInfo hF = DollPartReflection.HF;
                if (hit != null && (imgF == null || texF == null)) return;
                if (posF == null || wF == null) return;
                string oldPath = imgF != null ? (string)imgF.GetValue(part) : "";
                Texture2D oldTex = texF != null ? (Texture2D)texF.GetValue(part) : null;
                Vector2 oldPos = (Vector2)posF.GetValue(part);
                float oldW = (float)wF.GetValue(part);
                float oldH = hF != null ? (float)hF.GetValue(part) : 0f;
                NHTCD_Diag.LogDraw(part as DollBodyPartDef, curPawn, baseName, isGray, hitDef, usePath, tex, oldPath, oldW, oldH,
                    hit != null && !float.IsNaN(hit.width) ? hit.width : oldW,
                    hit != null && !float.IsNaN(hit.height) ? hit.height : oldH,
                    tailRight ? "applied-tailRight" : "applied");
                colorVariantSaved[part] = Tuple.Create(oldPath, oldTex, oldPos, oldW, oldH);
                if (hit != null)
                {
                    imgF.SetValue(part, usePath);
                    texF.SetValue(part, tex);
                    if (!float.IsNaN(hit.x) || !float.IsNaN(hit.y))
                    {
                        posF.SetValue(part, new Vector2(float.IsNaN(hit.x) ? oldPos.x : hit.x,
                                                       float.IsNaN(hit.y) ? oldPos.y : hit.y));
                    }
                    if (!float.IsNaN(hit.width)) wF.SetValue(part, hit.width);
                    if (hF != null && !float.IsNaN(hit.height)) hF.SetValue(part, hit.height);
                }
                if (tailRight)
                {
                    // 尾巴南向的 variant 1 是 variant 0 的镜像：X 取反、Y 不变、width 取负
                    Vector2 cp = (Vector2)posF.GetValue(part);
                    posF.SetValue(part, new Vector2(-cp.x, cp.y));
                    float cw = (float)wF.GetValue(part);
                    wF.SetValue(part, -Math.Abs(cw));
                    // t52：把「这个部位本帧被镜像」记给护甲图标补丁（同一 bodyPartId 的彩件与灰件都要翻）
                    try
                    {
                        FieldInfo bpF = DollPartReflection.BidF;
                        if (bpF != null) Dolls.ArmorMirrorBodyPart = Convert.ToInt32(bpF.GetValue(part));
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception) { }
        }

        internal static void Restore(object[] args)
        {
            try
            {
                object part = DollPartReflection.PartDefOfArgs(args);
                if (part == null || !colorVariantSaved.ContainsKey(part)) return;
                Tuple<string, Texture2D, Vector2, float, float> old = colorVariantSaved[part];
                colorVariantSaved.Remove(part);
                DollPartReflection.EnsureDpFields();
                FieldInfo imgF = DollPartReflection.ImgF;
                FieldInfo texF = DollPartReflection.TexF;
                FieldInfo posF = DollPartReflection.PosF;
                FieldInfo wF = DollPartReflection.WF;
                FieldInfo hF = DollPartReflection.HF;
                if (imgF != null) imgF.SetValue(part, old.Item1);
                if (texF != null) texF.SetValue(part, old.Item2);
                if (posF != null) posF.SetValue(part, old.Item3);
                if (wF != null) wF.SetValue(part, old.Item4);
                if (hF != null) hF.SetValue(part, old.Item5);
            }
            catch (Exception) { }
        }
    }
}
