using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using System.Text;
using HarmonyLib;
using NiceHealthTab;
using UnityEngine;
using Verse;

namespace NHT_CustomDolls
{
    /// <summary>
    /// 部位发色/肤色动态着色（HairTintDef / SkinTintDef）与 HAR bodyAddon 活体跟随（AddonFollowDef / Halo）运行时。
    /// </summary>
    internal static class PartTintAndFollowRuntime
    {
        private struct TintPartKey : IEquatable<TintPartKey>
        {
            public readonly string race;
            public readonly string xen;
            public readonly string doll;
            public readonly string part;

            public TintPartKey(string race, string xen, string doll, string part)
            {
                this.race = race ?? "";
                this.xen = xen ?? "";
                this.doll = doll ?? "";
                this.part = part ?? "";
            }

            public bool Equals(TintPartKey other)
            {
                return string.Equals(race, other.race, StringComparison.Ordinal)
                    && string.Equals(xen, other.xen, StringComparison.Ordinal)
                    && string.Equals(doll, other.doll, StringComparison.Ordinal)
                    && string.Equals(part, other.part, StringComparison.Ordinal);
            }

            public override bool Equals(object obj)
            {
                return obj is TintPartKey && Equals((TintPartKey)obj);
            }

            public override int GetHashCode()
            {
                unchecked
                {
                    int h = race.GetHashCode();
                    h = (h * 397) ^ xen.GetHashCode();
                    h = (h * 397) ^ doll.GetHashCode();
                    h = (h * 397) ^ part.GetHashCode();
                    return h;
                }
            }
        }

        private struct AddonFollowKey : IEquatable<AddonFollowKey>
        {
            public readonly string race;
            public readonly string doll;
            public readonly string part;

            public AddonFollowKey(string race, string doll, string part)
            {
                this.race = race ?? "";
                this.doll = doll ?? "";
                this.part = part ?? "";
            }

            public bool Equals(AddonFollowKey other)
            {
                return string.Equals(race, other.race, StringComparison.Ordinal)
                    && string.Equals(doll, other.doll, StringComparison.Ordinal)
                    && string.Equals(part, other.part, StringComparison.Ordinal);
            }

            public override bool Equals(object obj)
            {
                return obj is AddonFollowKey && Equals((AddonFollowKey)obj);
            }

            public override int GetHashCode()
            {
                unchecked
                {
                    int h = race.GetHashCode();
                    h = (h * 397) ^ doll.GetHashCode();
                    h = (h * 397) ^ part.GetHashCode();
                    return h;
                }
            }
        }

        private struct HaloMatchKey : IEquatable<HaloMatchKey>
        {
            public readonly int PawnId;
            public readonly string Part;

            public HaloMatchKey(int pawnId, string part)
            {
                PawnId = pawnId;
                Part = part ?? "";
            }

            public bool Equals(HaloMatchKey other)
            {
                return PawnId == other.PawnId && string.Equals(Part, other.Part, StringComparison.Ordinal);
            }

            public override bool Equals(object obj)
            {
                return obj is HaloMatchKey && Equals((HaloMatchKey)obj);
            }

            public override int GetHashCode()
            {
                return (PawnId * 397) ^ StringComparer.Ordinal.GetHashCode(Part);
            }
        }

        private struct HaloMatchCache
        {
            public object ListRef;
            public int ListCount;
            public object FirstRef;
            public int Index;
            public object GraphicRef;
            public string Path;
            public Color Color;
            public bool FromNodeProps;
            public bool PartMissing;
            public HairFix.PawnAddonStateSig StateSig;
        }

        private struct BaseAddonHintKey : IEquatable<BaseAddonHintKey>
        {
            public readonly ThingDef RaceDef;
            public readonly string WantAddon;
            public readonly string WantPath;

            public BaseAddonHintKey(ThingDef raceDef, string wantAddon, string wantPath)
            {
                RaceDef = raceDef;
                WantAddon = wantAddon ?? "";
                WantPath = wantPath ?? "";
            }

            public bool Equals(BaseAddonHintKey other)
            {
                return ReferenceEquals(RaceDef, other.RaceDef)
                    && string.Equals(WantAddon, other.WantAddon, StringComparison.OrdinalIgnoreCase)
                    && string.Equals(WantPath, other.WantPath, StringComparison.OrdinalIgnoreCase);
            }

            public override bool Equals(object obj)
            {
                return obj is BaseAddonHintKey && Equals((BaseAddonHintKey)obj);
            }

            public override int GetHashCode()
            {
                unchecked
                {
                    int h = RaceDef != null ? RaceDef.GetHashCode() : 0;
                    h = (h * 397) ^ StringComparer.OrdinalIgnoreCase.GetHashCode(WantAddon);
                    h = (h * 397) ^ StringComparer.OrdinalIgnoreCase.GetHashCode(WantPath);
                    return h;
                }
            }
        }

        private sealed class BaseAddonHint
        {
            public string BodyPartDefName;
            public string BodyPartLabel;
            public List<string> SkipFlags;
            public bool BaseIsHairLike;
        }

        // ---- 跟随发色 / 肤色 ----
        private static Color hairTintSaved;
        private static bool hairTintActive;
        private static object hairTintPart;
        private static FieldInfo hairTintField;
        private static Texture2D hairTintOldTex;
        private static readonly List<string> hairTintLogged = new List<string>();
        private static readonly Dictionary<TintPartKey, bool> hairTintPartCache = new Dictionary<TintPartKey, bool>();
        private static readonly Dictionary<TintPartKey, bool> skinTintPartCache = new Dictionary<TintPartKey, bool>();
        private static int skinTintDefCountCache = -1; // -1=未初始化, 0=无 SkinTintDef（热路径零分配）, >0=存在

        // ---- AddonFollow / Halo ----
        private static bool haloDiagLogged;
        private static bool haloActive;
        private static object haloPart;
        private static FieldInfo haloField;
        private static Texture2D haloOldTex;
        private static float haloOldW, haloOldH;
        private static bool haloSizeSaved;
        private static FieldInfo alienAddonGraphicsField;
        private static bool alienAddonGraphicsLooked;
        private static readonly Dictionary<HaloMatchKey, HaloMatchCache> haloMatchCache = new Dictionary<HaloMatchKey, HaloMatchCache>();
        private static readonly Dictionary<BaseAddonHintKey, BaseAddonHint> baseAddonHintCache = new Dictionary<BaseAddonHintKey, BaseAddonHint>();
        private static readonly Dictionary<AddonFollowKey, AddonFollowPart> addonFollowPartCache = new Dictionary<AddonFollowKey, AddonFollowPart>();
        private static int addonFollowDefCountCache = -1;

        // ---- 静态 AddonFollow 灰化 ----
        internal static bool AddonFollowWantGray;
        private static bool addonGrayActive;
        private static object addonGrayPart;
        private static FieldInfo addonGrayField;
        private static Texture2D addonGrayOld;

        internal static bool FallbackTintActive
        {
            get { return hairTintActive && hairTintPart == null; }
        }

        internal static void ResetDiag()
        {
            hairTintLogged.Clear();
        }

        internal static void ResetCache()
        {
            hairTintPartCache.Clear();
            skinTintPartCache.Clear();
            skinTintDefCountCache = -1;
            addonFollowPartCache.Clear();
            addonFollowDefCountCache = -1;
            haloMatchCache.Clear();
            baseAddonHintCache.Clear();
        }

        private static bool TintRaceMatches(string defRace, string race, string xenotype)
        {
            if (string.IsNullOrEmpty(defRace) || defRace == "*") return true;
            if (!string.IsNullOrEmpty(race))
            {
                if (string.Equals(defRace, race, StringComparison.OrdinalIgnoreCase)
                    || race.StartsWith(defRace + "_", StringComparison.OrdinalIgnoreCase)
                    || defRace.StartsWith(race + "_", StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            if (!string.IsNullOrEmpty(xenotype))
            {
                if (string.Equals(defRace, xenotype, StringComparison.OrdinalIgnoreCase)
                    || xenotype.StartsWith(defRace + "_", StringComparison.OrdinalIgnoreCase)
                    || defRace.StartsWith(xenotype + "_", StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            return false;
        }

        private static bool TintPartNameMatches(List<string> parts, string part)
        {
            if (parts == null) return false;
            for (int i = 0; i < parts.Count; i++)
            {
                string want = parts[i];
                if (string.IsNullOrEmpty(want)) continue;
                if (string.Equals(want, part, StringComparison.OrdinalIgnoreCase)
                    || part.StartsWith(want, StringComparison.OrdinalIgnoreCase)
                    || want.StartsWith(part, StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            return false;
        }

        internal static bool IsHairTintPart(string race, string xenotype, string doll, string part)
        {
            if (string.IsNullOrEmpty(part)) return false;
            TintPartKey key = new TintPartKey(race, xenotype, doll, part);
            bool hit;
            if (hairTintPartCache.TryGetValue(key, out hit)) return hit;
            bool found = false;
            race = Dolls.AliasRace(race);   // t70b：跟随发色的部位数据也随种籍映射
            try
            {
                List<HairTintDef> defs = DefDatabase<HairTintDef>.AllDefsListForReading;
                for (int i = 0; defs != null && i < defs.Count; i++)
                {
                    HairTintDef d = defs[i];
                    if (d == null) continue;
                    if (!TintRaceMatches(d.race, race, xenotype)) continue;
                    if (!string.IsNullOrEmpty(d.doll) && d.doll != "*" && !string.IsNullOrEmpty(doll) && !string.Equals(d.doll, doll, StringComparison.OrdinalIgnoreCase)) continue;
                    if (TintPartNameMatches(d.parts, part))
                    {
                        found = true;
                        break;
                    }
                }
            }
            catch (Exception) { }
            hairTintPartCache[key] = found;
            return found;
        }

        internal static bool IsSkinTintPart(string race, string xenotype, string doll, string part)
        {
            if (string.IsNullOrEmpty(part)) return false;
            if (skinTintDefCountCache < 0)
            {
                try { skinTintDefCountCache = DefDatabase<SkinTintDef>.DefCount; }
                catch (Exception) { skinTintDefCountCache = 0; }
            }
            if (skinTintDefCountCache == 0) return false;
            TintPartKey key = new TintPartKey(race, xenotype, doll, part);
            bool hit;
            if (skinTintPartCache.TryGetValue(key, out hit)) return hit;
            bool found = false;
            race = Dolls.AliasRace(race);
            try
            {
                List<SkinTintDef> defs = DefDatabase<SkinTintDef>.AllDefsListForReading;
                for (int i = 0; defs != null && i < defs.Count; i++)
                {
                    SkinTintDef d = defs[i];
                    if (d == null) continue;
                    if (!TintRaceMatches(d.race, race, xenotype)) continue;
                    if (!string.IsNullOrEmpty(d.doll) && d.doll != "*" && !string.IsNullOrEmpty(doll) && !string.Equals(d.doll, doll, StringComparison.OrdinalIgnoreCase)) continue;
                    if (TintPartNameMatches(d.parts, part))
                    {
                        found = true;
                        break;
                    }
                }
            }
            catch (Exception) { }
            skinTintPartCache[key] = found;
            return found;
        }

        internal static AddonFollowPart FindAddonFollow(string race, string doll, string part)
        {
            if (string.IsNullOrEmpty(part)) return null;
            if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.enableAddonFollow) return null;
            if (addonFollowDefCountCache < 0)
            {
                try { addonFollowDefCountCache = DefDatabase<AddonFollowDef>.DefCount; }
                catch (Exception) { addonFollowDefCountCache = 0; }
            }
            if (addonFollowDefCountCache == 0) return null;
            AddonFollowKey key = new AddonFollowKey(race, doll, part);
            AddonFollowPart cached;
            if (addonFollowPartCache.TryGetValue(key, out cached)) return cached;
            AddonFollowPart found = null;
            race = Dolls.AliasRace(race);   // t70b：附加层跟随也随种籍映射
            try
            {
                List<AddonFollowDef> defs = DefDatabase<AddonFollowDef>.AllDefsListForReading;
                for (int di = 0; defs != null && di < defs.Count; di++)
                {
                    AddonFollowDef d = defs[di];
                    if (d == null || d.parts == null) continue;
                    bool raceOk = string.IsNullOrEmpty(d.race) || d.race == "*" || string.Equals(d.race, race, StringComparison.OrdinalIgnoreCase);
                    if (!raceOk && !string.IsNullOrEmpty(race) && !string.IsNullOrEmpty(d.race))
                        raceOk = race.StartsWith(d.race + "_", StringComparison.OrdinalIgnoreCase) || d.race.StartsWith(race + "_", StringComparison.OrdinalIgnoreCase);
                    if (!raceOk) continue;
                    if (!string.IsNullOrEmpty(d.doll) && d.doll != "*" && !string.IsNullOrEmpty(doll) && !string.Equals(d.doll, doll, StringComparison.OrdinalIgnoreCase)) continue;
                    for (int i = 0; i < d.parts.Count; i++)
                    {
                        AddonFollowPart fp = d.parts[i];
                        if (fp != null && !string.IsNullOrEmpty(fp.part) && string.Equals(fp.part, part, StringComparison.OrdinalIgnoreCase))
                        {
                            found = fp;
                            break;
                        }
                    }
                    if (found != null) break;
                }
            }
            catch (Exception) { }
            addonFollowPartCache[key] = found;
            return found;
        }

        /* t10-P11：FindAddonFollow 的结果按 race|doll|part 缓存 —— SkipPart 每帧每部位都会调用，
           不能在里面遍历 DefDatabase。AddonFollow 的 Def 在启动后不再变化。 */
        internal static bool HasAddonFollow(string race, string doll, string part)
        {
            return FindAddonFollow(race, doll, part) != null;
        }

        private static void LogOnceHalo(string msg)
        {
            if (!Dolls.DebugOn || string.IsNullOrEmpty(msg)) return;
            // t43：按 part/消息前缀去重，确保每个部位都能在 Player.log 和 NHTCD_Debug.log 各自打印一条诊断
            string key = msg;
            int pi = msg.IndexOf("part=", StringComparison.Ordinal);
            if (pi >= 0)
            {
                int pe = msg.IndexOf(' ', pi);
                key = pe > pi ? msg.Substring(pi, pe - pi) : msg.Substring(pi);
                int pti = msg.IndexOf("path=", StringComparison.Ordinal);
                if (pti >= 0)
                {
                    int pte = msg.IndexOf(' ', pti);
                    string ptok = pte > pti ? msg.Substring(pti, pte - pti) : msg.Substring(pti);
                    key = key + "|" + ptok;
                }
            }
            else if (key.Length > 48)
            {
                key = key.Substring(0, 48);
            }
            Dolls.LogDebug("halo:" + key, "[NHTCD halo apply] " + msg);
        }

        private static bool IsGenericHeadPartName(string defName)
        {
            if (string.IsNullOrEmpty(defName)) return true;
            return string.Equals(defName, "Head", StringComparison.OrdinalIgnoreCase)
                || string.Equals(defName, "Skull", StringComparison.OrdinalIgnoreCase)
                || string.Equals(defName, "Torso", StringComparison.OrdinalIgnoreCase)
                || string.Equals(defName, "Body", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsHairOrFaceAddonText(string nm, string pt)
        {
            if (!string.IsNullOrEmpty(nm))
            {
                if (nm.IndexOf("hair", StringComparison.OrdinalIgnoreCase) >= 0
                    || nm.IndexOf("ahoge", StringComparison.OrdinalIgnoreCase) >= 0
                    || nm.IndexOf("brow", StringComparison.OrdinalIgnoreCase) >= 0
                    || nm.IndexOf("highlight", StringComparison.OrdinalIgnoreCase) >= 0)
                    return true;
            }
            if (!string.IsNullOrEmpty(pt))
            {
                if (pt.IndexOf("Hair", StringComparison.OrdinalIgnoreCase) >= 0
                    || pt.IndexOf("Ahoge", StringComparison.OrdinalIgnoreCase) >= 0
                    || pt.IndexOf("Eyebrow", StringComparison.OrdinalIgnoreCase) >= 0
                    || pt.IndexOf("Highlight", StringComparison.OrdinalIgnoreCase) >= 0)
                    return true;
            }
            return false;
        }

        private static bool IsHairSkipFlag(string flagName)
        {
            if (string.IsNullOrEmpty(flagName)) return false;
            return flagName.IndexOf("Hair", StringComparison.OrdinalIgnoreCase) >= 0
                || flagName.IndexOf("Ahoge", StringComparison.OrdinalIgnoreCase) >= 0
                || flagName.IndexOf("Beard", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static BaseAddonHint GetBaseAddonHint(ThingDef raceDef, string wantAddon, string wantPath)
        {
            if (raceDef == null) return null;
            BaseAddonHintKey key = new BaseAddonHintKey(raceDef, wantAddon, wantPath);
            BaseAddonHint cached;
            if (baseAddonHintCache.TryGetValue(key, out cached)) return cached;
            BaseAddonHint hint = new BaseAddonHint();
            hint.BaseIsHairLike = IsHairOrFaceAddonText(wantAddon, wantPath);
            try
            {
                IList addons = HairFix.BodyAddonsOf(raceDef);
                if (addons != null)
                {
                    object baseAd = null;
                    for (int i = 0; i < addons.Count; i++)
                    {
                        object ad = addons[i];
                        if (ad == null) continue;
                        string nm = HairFix.BodyAddonNameOf(ad);
                        string pt = HairFix.BodyAddonPathOf(ad);
                        if ((!string.IsNullOrEmpty(wantPath) && !string.IsNullOrEmpty(pt) && pt.IndexOf(wantPath, StringComparison.OrdinalIgnoreCase) >= 0)
                            || (!string.IsNullOrEmpty(wantAddon) && string.Equals(nm, wantAddon, StringComparison.OrdinalIgnoreCase)))
                        {
                            baseAd = ad;
                            break;
                        }
                    }
                    if (baseAd != null)
                    {
                        IList conds = HairFix.BodyAddonConditionsOf(baseAd);
                        for (int ci = 0; conds != null && ci < conds.Count; ci++)
                        {
                            string bpDef, bpLbl;
                            if (HairFix.TryReadConditionBodyPart(conds[ci], out bpDef, out bpLbl))
                            {
                                if (!string.IsNullOrEmpty(bpDef) && !IsGenericHeadPartName(bpDef))
                                    hint.BodyPartDefName = bpDef;
                                if (!string.IsNullOrEmpty(bpLbl))
                                    hint.BodyPartLabel = bpLbl;
                                break;
                            }
                        }
                        IList sflags = HairFix.BodyAddonSkipFlagsOf(baseAd);
                        if (sflags != null && sflags.Count > 0)
                        {
                            List<string> fl = new List<string>(sflags.Count);
                            for (int fi = 0; fi < sflags.Count; fi++)
                            {
                                Def d = sflags[fi] as Def;
                                if (d == null || string.IsNullOrEmpty(d.defName)) continue;
                                if (!hint.BaseIsHairLike && IsHairSkipFlag(d.defName)) continue;
                                fl.Add(d.defName);
                            }
                            if (fl.Count > 0) hint.SkipFlags = fl;
                        }
                    }
                }
            }
            catch (Exception) { }
            if (baseAddonHintCache.Count > 256) baseAddonHintCache.Clear();
            baseAddonHintCache[key] = hint;
            return hint;
        }

        private static int ScoreAddonFollowCandidate(object ad, string effPath, string wantPath, string wantAddon,
            string wantLeaf, string wantAddonCompact, BaseAddonHint baseHint)
        {
            string adName = HairFix.BodyAddonNameOf(ad);
            string adPath = HairFix.BodyAddonPathOf(ad);
            string p = !string.IsNullOrEmpty(effPath) ? effPath : adPath;

            // Tier 1 (100): 精确命中基础配置路径或完全一致的 addon 名称
            if (!string.IsNullOrEmpty(wantPath))
            {
                if ((!string.IsNullOrEmpty(p) && p.IndexOf(wantPath, StringComparison.OrdinalIgnoreCase) >= 0)
                    || (!string.IsNullOrEmpty(adPath) && adPath.IndexOf(wantPath, StringComparison.OrdinalIgnoreCase) >= 0))
                    return 100;
            }
            if (!string.IsNullOrEmpty(wantAddon) && !string.IsNullOrEmpty(adName)
                && string.Equals(adName, wantAddon, StringComparison.OrdinalIgnoreCase))
                return 100;

            // Tier 2 (80-85): 名称前缀/包含（如 "milira halo Amy" 含 "milira halo"）或叶子路径匹配（如 "MiliraHalo" 命中 "MiliraHaloAmy"）
            if (!string.IsNullOrEmpty(wantAddon) && wantAddon.Length >= 4)
            {
                if (!string.IsNullOrEmpty(adName) && adName.IndexOf(wantAddon, StringComparison.OrdinalIgnoreCase) >= 0)
                    return 85;
                if (!string.IsNullOrEmpty(p) && p.IndexOf(wantAddon, StringComparison.OrdinalIgnoreCase) >= 0)
                    return 82;
            }
            if (!string.IsNullOrEmpty(wantLeaf))
            {
                if ((!string.IsNullOrEmpty(p) && p.IndexOf(wantLeaf, StringComparison.OrdinalIgnoreCase) >= 0)
                    || (!string.IsNullOrEmpty(adPath) && adPath.IndexOf(wantLeaf, StringComparison.OrdinalIgnoreCase) >= 0))
                    return 80;
            }
            if (!string.IsNullOrEmpty(wantAddonCompact))
            {
                if ((!string.IsNullOrEmpty(p) && p.IndexOf(wantAddonCompact, StringComparison.OrdinalIgnoreCase) >= 0)
                    || (!string.IsNullOrEmpty(adName) && adName.IndexOf(wantAddonCompact, StringComparison.OrdinalIgnoreCase) >= 0))
                    return 78;
            }

            // Tier 3 (60-70): 附属模组即使起了完全不同的名称与路径，仍可通过共享非 Head 专属 BodyPart 或共享 SkipFlag 自动接管
            if (baseHint != null && ad != null)
            {
                if (!baseHint.BaseIsHairLike && IsHairOrFaceAddonText(adName, p)) return 0;
                bool bpHit = false;
                bool sfHit = false;
                if (!string.IsNullOrEmpty(baseHint.BodyPartDefName) || !string.IsNullOrEmpty(baseHint.BodyPartLabel))
                {
                    IList conds = HairFix.BodyAddonConditionsOf(ad);
                    for (int ci = 0; conds != null && ci < conds.Count; ci++)
                    {
                        string bpDef, bpLbl;
                        if (!HairFix.TryReadConditionBodyPart(conds[ci], out bpDef, out bpLbl)) continue;
                        if (!string.IsNullOrEmpty(baseHint.BodyPartDefName) && !string.IsNullOrEmpty(bpDef)
                            && string.Equals(baseHint.BodyPartDefName, bpDef, StringComparison.OrdinalIgnoreCase))
                        {
                            bpHit = true;
                            break;
                        }
                        if (!string.IsNullOrEmpty(baseHint.BodyPartLabel) && !string.IsNullOrEmpty(bpLbl)
                            && string.Equals(baseHint.BodyPartLabel, bpLbl, StringComparison.OrdinalIgnoreCase))
                        {
                            bpHit = true;
                            break;
                        }
                    }
                }
                if (baseHint.SkipFlags != null && baseHint.SkipFlags.Count > 0)
                {
                    IList sflags = HairFix.BodyAddonSkipFlagsOf(ad);
                    for (int fi = 0; sflags != null && fi < sflags.Count && !sfHit; fi++)
                    {
                        Def d = sflags[fi] as Def;
                        if (d == null || string.IsNullOrEmpty(d.defName)) continue;
                        for (int bi = 0; bi < baseHint.SkipFlags.Count; bi++)
                        {
                            if (string.Equals(baseHint.SkipFlags[bi], d.defName, StringComparison.OrdinalIgnoreCase))
                            {
                                sfHit = true;
                                break;
                            }
                        }
                    }
                }
                if (bpHit && sfHit) return 70;
                if (bpHit || sfHit) return 60;
            }
            return 0;
        }

        internal static void ApplyHalo(object[] args)
        {
            haloActive = false;
            Pawn curPawn = HairFix.CurPawn;
            if (curPawn == null) return;
            object def = DollPartReflection.PartDefOfArgs(args);
            DollBodyPartDef dp = def as DollBodyPartDef;
            if (dp == null) return;
            string pn = dp.defName ?? "";
            string race = curPawn.def == null ? null : curPawn.def.defName;
            string doll = HairFix.DollNameOf(HairFix.CurWidget);
            AddonFollowPart fp = FindAddonFollow(race, doll, pn);
            if (fp == null) return;
            string wantPath = fp.path;
            string wantAddon = fp.addon;
            float wantRot = fp.rot;
            // t72：HAR 的占位 addon（Blank）没有任何图案，套上去会把部位画成空白。
            if (string.Equals(wantAddon, "Blank", StringComparison.OrdinalIgnoreCase)
                || (!string.IsNullOrEmpty(wantPath) && wantPath.EndsWith("/Blank", StringComparison.OrdinalIgnoreCase)))
            {
                if (Dolls.DebugOn) LogOnceHalo("skip blank addon part=" + pn + " path=" + wantPath);
                return;
            }
            try
            {
                object comp = HairFix.FindAlienComp(curPawn);
                if (comp == null) return;
                IList nodeProps = HairFix.AlienNodePropsOf(comp);
                bool useNodeProps = nodeProps != null && nodeProps.Count > 0;
                IList list = null;
                if (!useNodeProps)
                {
                    if (!alienAddonGraphicsLooked)
                    {
                        alienAddonGraphicsLooked = true;
                        alienAddonGraphicsField = AccessTools.Field(comp.GetType(), "addonGraphics");
                    }
                    FieldInfo agf = alienAddonGraphicsField;
                    list = agf == null ? null : agf.GetValue(comp) as IList;
                    if (list == null || list.Count == 0) return;
                }
                IList srcList = useNodeProps ? nodeProps : list;
                bool ownParentMiss = false;
                bool partMissingNow = (dp.bodyPartId >= 0 && MissingPartRuntime.IsSlotMissing(curPawn, MissingPartRuntime.CurCtx, dp.bodyPartId, out ownParentMiss))
                    || (MissingPartRuntime.HeadMissing && MissingPartRuntime.PartFollowsHeadMissing(dp, DollPartReflection.DollOfArgs(args)));
                HairFix.PawnAddonStateSig stateSig = HairFix.CurrentOrComputeStateSig(curPawn);

                string path = null;
                Color col = Color.white;
                object graphic = null;
                Graphic directG = null;
                HaloMatchKey mkey = new HaloMatchKey(curPawn.thingIDNumber, pn);
                HaloMatchCache cached;
                bool cacheHit = false;
                if (haloMatchCache.TryGetValue(mkey, out cached)
                    && cached.FromNodeProps == useNodeProps
                    && ReferenceEquals(cached.ListRef, srcList) && cached.ListCount == srcList.Count
                    && cached.PartMissing == partMissingNow
                    && cached.StateSig.Equals(stateSig))
                {
                    if (cached.Index < 0)
                    {
                        if (ReferenceEquals(cached.FirstRef, srcList[0])) return;
                    }
                    else if (cached.Index < srcList.Count)
                    {
                        if (useNodeProps)
                        {
                            Graphic gHit = HairFix.ReadNodePropGraphic(srcList[cached.Index]);
                            if (gHit != null && ReferenceEquals(gHit, cached.GraphicRef))
                            {
                                graphic = gHit;
                                directG = gHit;
                                path = gHit.path;
                                col = gHit.color;
                                cacheHit = true;
                            }
                        }
                        else if (ReferenceEquals(srcList[cached.Index], cached.GraphicRef))
                        {
                            graphic = cached.GraphicRef;
                            directG = graphic as Graphic;
                            if (directG != null)
                            {
                                path = directG.path;
                                col = directG.color;
                            }
                            else
                            {
                                path = cached.Path;
                                col = cached.Color;
                            }
                            cacheHit = true;
                        }
                    }
                }
                if (!cacheHit)
                {
                    int matchedIdx = -1;
                    string wantLeaf = null;
                    if (!string.IsNullOrEmpty(wantPath))
                    {
                        int slash = wantPath.LastIndexOf('/');
                        if (slash >= 0 && slash + 1 < wantPath.Length)
                        {
                            string lf = wantPath.Substring(slash + 1);
                            if (lf.Length >= 4) wantLeaf = lf;
                        }
                    }
                    string wantAddonCompact = null;
                    if (!string.IsNullOrEmpty(wantAddon))
                    {
                        string cmp = wantAddon.Replace(" ", "");
                        if (cmp.Length >= 4 && !string.Equals(cmp, wantAddon, StringComparison.OrdinalIgnoreCase))
                            wantAddonCompact = cmp;
                    }
                    BaseAddonHint baseHint = GetBaseAddonHint(curPawn.def, wantAddon, wantPath);
                    List<int> activeVariants = HairFix.AddonVariantsOf(curPawn);

                    if (useNodeProps)
                    {
                        int bestScore = 0;
                        for (int i = 0; i < nodeProps.Count; i++)
                        {
                            object ad; Graphic g; int adIdx;
                            HairFix.ReadNodePropEntry(nodeProps[i], out ad, out g, out adIdx);
                            if (ad == null) continue;
                            if (activeVariants != null && adIdx >= 0 && adIdx < activeVariants.Count && activeVariants[adIdx] < 0)
                                continue;
                            if (!HairFix.AddonCanDrawForPawn(ad, curPawn, partMissingNow)) continue;
                            string gp = g != null ? g.path : null;
                            int sc = ScoreAddonFollowCandidate(ad, gp, wantPath, wantAddon, wantLeaf, wantAddonCompact, baseHint);
                            if (sc > bestScore)
                            {
                                bestScore = sc;
                                matchedIdx = i;
                                directG = g;
                                graphic = g;
                                path = !string.IsNullOrEmpty(gp) ? gp : HairFix.BodyAddonPathOf(ad);
                                col = g != null ? g.color : Color.white;
                                if (bestScore >= 100) break;
                            }
                        }
                    }
                    else
                    {
                        IList bodyAddons = HairFix.BodyAddonsOf(curPawn.def);
                        bool aligned = bodyAddons != null && bodyAddons.Count == list.Count;
                        if (aligned)
                        {
                            int bestScore = 0;
                            for (int i = 0; i < list.Count; i++)
                            {
                                object ad = bodyAddons[i];
                                if (ad == null) continue;
                                if (activeVariants != null && i < activeVariants.Count && activeVariants[i] < 0) continue;
                                if (!HairFix.AddonCanDrawForPawn(ad, curPawn, partMissingNow)) continue;
                                object e = list[i];
                                Graphic g = e as Graphic;
                                string gp = g != null ? g.path : null;
                                int sc = ScoreAddonFollowCandidate(ad, gp, wantPath, wantAddon, wantLeaf, wantAddonCompact, baseHint);
                                if (sc > bestScore)
                                {
                                    bestScore = sc;
                                    matchedIdx = i;
                                    directG = g;
                                    graphic = e;
                                    path = !string.IsNullOrEmpty(gp) ? gp : HairFix.BodyAddonPathOf(ad);
                                    col = g != null ? g.color : Color.white;
                                    if (bestScore >= 100) break;
                                }
                            }
                        }
                        if (graphic == null && !aligned)
                        {
                            // 优先直读 Graphic.path / Graphic.color，彻底避免每帧对 50+ 个 addon 调用 ToString() 和 float.Parse
                            if (!string.IsNullOrEmpty(wantPath))
                            {
                                for (int i = 0; i < list.Count; i++)
                                {
                                    object e = list[i];
                                    Graphic g = e as Graphic;
                                    if (g != null && !string.IsNullOrEmpty(g.path) && g.path.IndexOf(wantPath, StringComparison.OrdinalIgnoreCase) >= 0)
                                    {
                                        directG = g;
                                        graphic = e;
                                        path = g.path;
                                        col = g.color;
                                        matchedIdx = i;
                                        break;
                                    }
                                }
                            }
                            if (graphic == null)
                            {
                                for (int i = 0; i < list.Count; i++)
                                {
                                    object e = list[i];
                                    if (e == null) continue;
                                    Graphic g = e as Graphic;
                                    if (g != null)
                                    {
                                        if (!string.IsNullOrEmpty(g.path) && (
                                            (!string.IsNullOrEmpty(wantAddon) && g.path.IndexOf(wantAddon, StringComparison.OrdinalIgnoreCase) >= 0)
                                            || (!string.IsNullOrEmpty(wantLeaf) && g.path.IndexOf(wantLeaf, StringComparison.OrdinalIgnoreCase) >= 0)
                                            || (!string.IsNullOrEmpty(wantAddonCompact) && g.path.IndexOf(wantAddonCompact, StringComparison.OrdinalIgnoreCase) >= 0)))
                                        {
                                            directG = g;
                                            graphic = e;
                                            path = g.path;
                                            col = g.color;
                                            matchedIdx = i;
                                            break;
                                        }
                                        continue;
                                    }
                                    string txt = e.ToString() ?? "";
                                    bool hitTxt = false;
                                    if (!string.IsNullOrEmpty(wantPath) && txt.IndexOf(wantPath, StringComparison.OrdinalIgnoreCase) >= 0) hitTxt = true;
                                    if (!hitTxt && !string.IsNullOrEmpty(wantAddon) && txt.IndexOf(wantAddon, StringComparison.OrdinalIgnoreCase) >= 0) hitTxt = true;
                                    if (!hitTxt && !string.IsNullOrEmpty(wantLeaf) && txt.IndexOf(wantLeaf, StringComparison.OrdinalIgnoreCase) >= 0) hitTxt = true;
                                    if (!hitTxt && !string.IsNullOrEmpty(wantAddonCompact) && txt.IndexOf(wantAddonCompact, StringComparison.OrdinalIgnoreCase) >= 0) hitTxt = true;
                                    if (!hitTxt) continue;
                                    int ipos = txt.IndexOf("initPath=", StringComparison.OrdinalIgnoreCase);
                                    if (ipos >= 0)
                                    {
                                        int istart = ipos + 9;
                                        int iend = txt.IndexOf(',', istart);
                                        if (iend < 0) iend = txt.Length;
                                        path = txt.Substring(istart, iend - istart).Trim();
                                    }
                                    int cpos = txt.IndexOf("color=RGBA(", StringComparison.OrdinalIgnoreCase);
                                    if (cpos >= 0)
                                    {
                                        int cstart = cpos + 11;
                                        int cend = txt.IndexOf(')', cstart);
                                        if (cend > cstart)
                                        {
                                            string[] ps = txt.Substring(cstart, cend - cstart).Split(',');
                                            if (ps.Length >= 3)
                                            {
                                                float cr = float.Parse(ps[0].Trim(), System.Globalization.CultureInfo.InvariantCulture);
                                                float cg = float.Parse(ps[1].Trim(), System.Globalization.CultureInfo.InvariantCulture);
                                                float cb = float.Parse(ps[2].Trim(), System.Globalization.CultureInfo.InvariantCulture);
                                                float ca = ps.Length > 3 ? float.Parse(ps[3].Trim(), System.Globalization.CultureInfo.InvariantCulture) : 1f;
                                                col = new Color(cr, cg, cb, ca);
                                            }
                                        }
                                    }
                                    graphic = e;
                                    directG = null;
                                    matchedIdx = i;
                                    break;
                                }
                            }
                        }
                    }
                    if (haloMatchCache.Count > 256) haloMatchCache.Clear();
                    HaloMatchCache entry = new HaloMatchCache();
                    entry.ListRef = srcList;
                    entry.ListCount = srcList.Count;
                    entry.FirstRef = srcList[0];
                    entry.Index = matchedIdx;
                    entry.GraphicRef = graphic;
                    entry.Path = path;
                    entry.Color = col;
                    entry.FromNodeProps = useNodeProps;
                    entry.PartMissing = partMissingNow;
                    entry.StateSig = stateSig;
                    haloMatchCache[mkey] = entry;
                }
                if (graphic == null) { if (Dolls.DebugOn) LogOnceHalo("no active match part=" + pn + " src=" + (useNodeProps ? "nodeProps" : "addonGraphics") + " count=" + srcList.Count); return; }
                Texture2D src = null;
                bool fromGraphic = false;
                try
                {
                    if (directG != null)
                    {
                        string staticImg = DollPartReflection.ImagePathOf(def);
                        Material dirMat = null;
                        if (!string.IsNullOrEmpty(staticImg))
                        {
                            if (staticImg.EndsWith("_east", StringComparison.OrdinalIgnoreCase)) dirMat = directG.MatEast;
                            else if (staticImg.EndsWith("_north", StringComparison.OrdinalIgnoreCase)) dirMat = directG.MatNorth;
                            else if (staticImg.EndsWith("_west", StringComparison.OrdinalIgnoreCase)) dirMat = directG.MatWest;
                        }
                        if (dirMat != null)
                        {
                            Texture2D dt = dirMat.mainTexture as Texture2D;
                            if (dt != null && TextureEffects.HasVisiblePixels(dt)) { src = dt; fromGraphic = true; }
                        }
                        if (src == null)
                        {
                            Material m = directG.MatSingle;
                            if (m != null) { src = m.mainTexture as Texture2D; if (src != null) fromGraphic = true; }
                        }
                    }
                    if (src == null)
                    {
                        object mat = DollPartReflection.GetMember(graphic, "MatSingle");
                        if (mat == null) mat = DollPartReflection.GetMember(graphic, "mat");
                        Material m = mat as Material;
                        if (m != null) { src = m.mainTexture as Texture2D; if (src != null) fromGraphic = true; }
                        if (src == null)
                        {
                            object mats = DollPartReflection.GetMember(graphic, "mats");
                            IList ml = mats as IList;
                            if (ml != null && ml.Count > 0)
                            {
                                Material m0 = ml[0] as Material;
                                if (m0 != null) { src = m0.mainTexture as Texture2D; if (src != null) fromGraphic = true; }
                            }
                        }
                    }
                }
                catch (Exception) { }
                if (src == null && !string.IsNullOrEmpty(path)) src = TextureEffects.CachedTex(path);
                if (src == null) { if (Dolls.DebugOn) LogOnceHalo("texture null: " + path + " graphic=" + (graphic != null)); return; }
                bool dirFallback = false;
                if (!TextureEffects.HasVisiblePixels(src))
                {
                    Texture2D alt = TextureEffects.AddonDirectionFallback(path);
                    if (alt != null) { src = alt; dirFallback = true; }
                }
                bool skipTintForHeadSil = MissingPartRuntime.HeadMissing && MissingPartRuntime.ShowMissingOutline
                    && MissingPartRuntime.PartFollowsHeadMissing(dp, DollPartReflection.DollOfArgs(args));
                Texture2D maskTex = skipTintForHeadSil ? null : TextureEffects.AddonMaskOf(src, path);
                Texture2D tinted = skipTintForHeadSil ? src : TextureEffects.TintedTexture(src, col, maskTex);
                if (tinted == null) tinted = src;
                // t12-A2：光环跟随「色彩显示」—— 在 addon 染色之后、旋转之前把活体贴图灰度化。
                bool graySwap = !skipTintForHeadSil && AddonFollowWantGray;
                if (graySwap)
                {
                    Texture2D g = TextureEffects.GrayOrFlat(tinted);
                    if (g != null && g != tinted) tinted = g;
                    else graySwap = false;
                    if (Dolls.DebugOn)
                        Dolls.LogDebug("addongray:" + race + ":" + pn,
                            "[NHT desat] gray (addon follow) race=" + race + " part=" + pn);
                }
                Texture2D rot = TextureEffects.RotateTexture(tinted, wantRot);
                if (rot == null) { if (Dolls.DebugOn) LogOnceHalo("rotate null: " + path + " src=" + src.width + "x" + src.height); return; }
                FieldInfo tf = DollPartReflection.TexFieldOf(def);
                if (tf == null) { if (Dolls.DebugOn) LogOnceHalo("tex field null"); return; }
                int abx, aby, abw, abh;
                if (!TextureEffects.AlphaBBox(rot, out abx, out aby, out abw, out abh))
                {
                    // 否则部位被画成空白，而且盒子按空图尺寸算，命中框也不对。
                    if (Dolls.DebugOn) LogOnceHalo("skip blank swap part=" + pn + " path=" + path + " " + rot.width + "x" + rot.height);
                    return;
                }
                Texture2D swapTex = rot;
                float wScale = 1f, hScale = 1f;
                bool flipFix = false;
                Texture2D defTex = tf.GetValue(def) as Texture2D;
                if (defTex != null && (defTex.width != rot.width || defTex.height != rot.height))
                {
                    Texture2D cropped = TextureEffects.CropToAlphaBBox(rot, abx, aby, abw, abh);
                    if (cropped != null && cropped.width > 0 && cropped.height > 0)
                    {
                        swapTex = cropped;
                        wScale = (float)defTex.width / cropped.width;
                        hScale = (float)defTex.height / cropped.height;
                    }
                }
                else if (swapTex == rot && defTex != null && defTex.width > 0 && rot.width > 0)
                {
                    // 静态占位图（如 EarL + flip）与活体 addon 贴图（如 EarR）非对称且左右反向时，自动纠正水平翻转避免左右重叠
                    int dbx, dby, dbw, dbh;
                    if (TextureEffects.AlphaBBox(defTex, out dbx, out dby, out dbw, out dbh))
                    {
                        float defCx = (dbx + dbw * 0.5f) / defTex.width;
                        float rotCx = (abx + abw * 0.5f) / rot.width;
                        if (Math.Abs(defCx - 0.5f) > 0.08f && Math.Abs(rotCx - 0.5f) > 0.08f)
                        {
                            DollPartReflection.EnsureDpFields();
                            float origW = DollPartReflection.WF != null ? (float)DollPartReflection.WF.GetValue(def) : 1f;
                            float wantCx = origW < 0f ? (1f - defCx) : defCx;
                            float gotCx = origW < 0f ? (1f - rotCx) : rotCx;
                            if ((wantCx - 0.5f) * (gotCx - 0.5f) < 0f)
                            {
                                wScale = -wScale;
                                flipFix = true;
                            }
                        }
                    }
                }
                if (Dolls.DebugOn)
                    LogOnceHalo("ok part=" + pn + " graySwapped=" + graySwap + " path=" + path + " fromGraphic=" + fromGraphic + " color=" + col.r.ToString("F2") + "," + col.g.ToString("F2") + "," + col.b.ToString("F2") + " rot=" + wantRot.ToString("F1") + " tinted=" + (tinted != src) + " mask=" + (maskTex != null) + " dirFallback=" + dirFallback + " flipFix=" + flipFix + " " + rot.width + "x" + rot.height + " swap=" + swapTex.width + "x" + swapTex.height + " crop=" + (swapTex != rot) + " scale=" + wScale.ToString("F2") + "," + hScale.ToString("F2"));
                haloOldTex = defTex;
                haloPart = def; haloField = tf;
                tf.SetValue(def, swapTex);
                if (wScale != 1f || hScale != 1f)
                {
                    DollPartReflection.EnsureDpFields();
                    FieldInfo wF = DollPartReflection.WF;
                    FieldInfo hF = DollPartReflection.HF;
                    if (wF != null && hF != null)
                    {
                        haloOldW = (float)wF.GetValue(def);
                        haloOldH = (float)hF.GetValue(def);
                        haloSizeSaved = true;
                        wF.SetValue(def, haloOldW * wScale);
                        hF.SetValue(def, haloOldH * hScale);
                    }
                }
                haloActive = true;
            }
            catch (Exception) { }
        }

        private static void HaloDiag(string race, string doll, string part)
        {
            try
            {
                Pawn curPawn = HairFix.CurPawn;
                StringBuilder sb = new StringBuilder();
                sb.Append("[NHTCD halo] race=" + race + " doll=" + doll + " part=" + part);
                object comp = null;
                if (curPawn != null && curPawn.AllComps != null)
                {
                    for (int i = 0; i < curPawn.AllComps.Count; i++)
                    {
                        ThingComp c = curPawn.AllComps[i];
                        if (c != null && c.GetType().Name == "AlienComp") { comp = c; break; }
                    }
                }
                if (comp != null)
                {
                    sb.Append("\n  comp=" + comp.GetType().FullName);
                    foreach (FieldInfo f in comp.GetType().GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic))
                    {
                        object v = null;
                        try { v = f.GetValue(comp); } catch (Exception) { continue; }
                        if (v is Color) sb.Append("\n  " + f.Name + "=" + ((Color)v).r.ToString("F2") + "," + ((Color)v).g.ToString("F2") + "," + ((Color)v).b.ToString("F2") + "," + ((Color)v).a.ToString("F2"));
                        else if (v is Color32) { Color32 c32 = (Color32)v; sb.Append("\n  " + f.Name + "=" + c32.r + "," + c32.g + "," + c32.b + "," + c32.a); }
                        else if (v is string) sb.Append("\n  " + f.Name + "=" + (string)v);
                        else if (v is IList) { IList l = (IList)v; sb.Append("\n  " + f.Name + "[" + l.Count + "]="); for (int k = 0; k < l.Count && k < 40; k++) sb.Append(l[k] + " "); }
                    }
                }
                object ar = HairFix.AlienSettings(curPawn == null ? null : curPawn.def);
                object gs = ar == null ? null : AccessTools.Field(ar.GetType(), "generalSettings") == null ? null : AccessTools.Field(ar.GetType(), "generalSettings").GetValue(ar);
                object apg = gs == null ? null : AccessTools.Field(gs.GetType(), "alienPartGenerator") == null ? null : AccessTools.Field(gs.GetType(), "alienPartGenerator").GetValue(gs);
                IList addons = apg == null || AccessTools.Field(apg.GetType(), "bodyAddons") == null ? null : AccessTools.Field(apg.GetType(), "bodyAddons").GetValue(apg) as IList;
                if (addons != null)
                {
                    sb.Append("\n  bodyAddons[" + addons.Count + "]");
                    for (int i = 0; i < addons.Count; i++)
                    {
                        object ad = addons[i];
                        if (ad == null) continue;
                        FieldInfo nf = AccessTools.Field(ad.GetType(), "name");
                        FieldInfo pf = AccessTools.Field(ad.GetType(), "path");
                        string nm = nf == null ? "" : (nf.GetValue(ad) as string ?? "");
                        string pt = pf == null ? "" : (pf.GetValue(ad) as string ?? "");
                        sb.Append("\n  #" + i + " name=" + nm + " path=" + pt);
                    }
                }
                Log.Message(sb.ToString());
            }
            catch (Exception e) { Log.Message("[NHTCD halo] diag failed: " + e.Message); }
        }

        internal static void ApplyHairTint(object[] args)
        {
            hairTintActive = false;
            Pawn curPawn = HairFix.CurPawn;
            if (curPawn == null || curPawn.story == null) return;
            try
            {
                DollBodyPartDef dp = DollPartReflection.PartDefOfArgs(args) as DollBodyPartDef;
                if (dp == null) return;
                string race = curPawn.def == null ? null : curPawn.def.defName;
                string xen = Dolls.XenotypeOf(curPawn);
                string doll = HairFix.DollNameOf(HairFix.CurWidget);
                string part = dp.defName;
                bool matchHair = IsHairTintPart(race, xen, doll, part);
                bool matchSkin = !matchHair && IsSkinTintPart(race, xen, doll, part);
                bool match = matchHair || matchSkin;
                bool gray = HairFix.WantGrayNow(curPawn, race, doll, part, 0);
                if (Dolls.DebugOn && !haloDiagLogged && part.IndexOf("u5149u73af", StringComparison.Ordinal) >= 0)
                {
                    haloDiagLogged = true;
                    HaloDiag(race, doll, part);
                }
                // t10-P13：每帧每部位都会走到这里 —— 统一限流（同 race+部件只打一次 + 全局上限）
                if (Dolls.DebugOn)
                {
                    Color hc = curPawn.story.HairColor;
                    Color sc = curPawn.story.SkinColor;
                    Dolls.LogDebug("tint:" + race + "|" + xen + "|" + doll + "|" + part, "[NHTCD tint] race=" + race + " xen=" + xen + " doll=" + doll + " part=" + part
                        + " hairMatch=" + matchHair + " skinMatch=" + matchSkin + " gray=" + gray
                        + " hair=" + hc.r.ToString("F2") + "," + hc.g.ToString("F2") + "," + hc.b.ToString("F2")
                        + " skin=" + sc.r.ToString("F2") + "," + sc.g.ToString("F2") + "," + sc.b.ToString("F2"));
                }
                if (!match || gray) return;
                if (MissingPartRuntime.HeadMissing && MissingPartRuntime.ShowMissingOutline
                    && MissingPartRuntime.PartFollowsHeadMissing(dp, DollPartReflection.DollOfArgs(args)))
                    return;
                hairTintSaved = GUI.color;
                Color tintNow = matchHair ? curPawn.story.HairColor : curPawn.story.SkinColor;
                GUI.color = tintNow;
                object partObj = DollPartReflection.PartDefOfArgs(args);
                if (partObj != null)
                {
                    FieldInfo tf = DollPartReflection.TexFieldOf(partObj);
                    Texture2D oldTex = tf == null ? null : (tf.GetValue(partObj) as Texture2D);
                    if (oldTex != null)
                    {
                        // t114：部位蒙版 —— 同目录 <贴图名>_m.png 决定哪些像素参与染色（黑=不染）
                        Texture2D partMask = TextureEffects.AddonMaskOf(oldTex, DollPartReflection.ImagePathOf(partObj));
                        Texture2D tinted = TextureEffects.TintedTexture(oldTex, tintNow, partMask);
                        if (tinted != null)
                        {
                            hairTintPart = partObj;
                            hairTintField = tf;
                            hairTintOldTex = oldTex;
                            try
                            {
                                tf.SetValue(partObj, tinted);
                                // 贴图已按蒙版烘焙过发色，GUI.color 必须归白，否则会整张图再乘一次发色滤镜
                                GUI.color = Color.white;
                            }
                            catch (Exception) { hairTintPart = null; hairTintField = null; hairTintOldTex = null; }
                        }
                    }
                }
                hairTintActive = true;
            }
            catch (Exception) { }
        }

        /// <summary>
        /// t12-A3：不走 ApplyHalo 的 AddonFollow 部位（呆毛/尾巴等直接用 def.tex 绘制的部件）。
        /// 本帧若「应为灰」，就把 def.tex 临时换成运行时灰度化的活体贴图 —— 像素尺寸与 def 几何都不变。
        /// </summary>
        internal static void TryGrayAddonFollowStatic(object[] args)
        {
            addonGrayActive = false;
            Pawn curPawn = HairFix.CurPawn;
            if (haloActive || !AddonFollowWantGray || curPawn == null) return;
            try
            {
                object partObj = DollPartReflection.PartDefOfArgs(args);
                if (partObj == null) return;
                DollBodyPartDef dpGray = partObj as DollBodyPartDef;
                if (dpGray != null && MissingPartRuntime.HeadMissing && MissingPartRuntime.ShowMissingOutline
                    && MissingPartRuntime.PartFollowsHeadMissing(dpGray, DollPartReflection.DollOfArgs(args)))
                    return;
                FieldInfo tf = DollPartReflection.TexFieldOf(partObj);
                if (tf == null) return;
                Texture2D oldTex = tf.GetValue(partObj) as Texture2D;
                if (oldTex == null) return;
                Texture2D gray = TextureEffects.GrayOrFlat(oldTex);
                if (gray == null || gray == oldTex) return;
                tf.SetValue(partObj, gray);
                addonGrayPart = partObj;
                addonGrayField = tf;
                addonGrayOld = oldTex;
                addonGrayActive = true;
                string rn = curPawn.def == null ? "?" : curPawn.def.defName;
                if (Dolls.DebugOn)
                    Dolls.LogDebug("addongray-static:" + rn + ":" + DollPartReflection.DefNameOf(partObj),
                        "[NHT desat] gray (addon follow) race=" + rn + " part=" + DollPartReflection.DefNameOf(partObj) + " static");
            }
            catch (Exception) { addonGrayActive = false; }
        }

        internal static void RestorePart()
        {
            if (hairTintActive)
            {
                if (hairTintPart != null && hairTintField != null)
                {
                    try { hairTintField.SetValue(hairTintPart, hairTintOldTex); } catch (Exception) { }
                }
                hairTintPart = null; hairTintField = null; hairTintOldTex = null;
                GUI.color = hairTintSaved;
                hairTintActive = false;
            }
            if (haloActive)
            {
                if (haloPart != null && haloField != null) { try { haloField.SetValue(haloPart, haloOldTex); } catch (Exception) { } }
                // t113：换图时按静态贴图折算过 width/height，这里必须一起还原（Def 是共享对象）
                if (haloSizeSaved && haloPart != null)
                {
                    try
                    {
                        DollPartReflection.EnsureDpFields();
                        FieldInfo wF = DollPartReflection.WF;
                        FieldInfo hF = DollPartReflection.HF;
                        if (wF != null) wF.SetValue(haloPart, haloOldW);
                        if (hF != null) hF.SetValue(haloPart, haloOldH);
                    }
                    catch (Exception) { }
                    haloSizeSaved = false;
                }
                haloPart = null; haloField = null; haloOldTex = null;
                haloActive = false;
            }
            // t12-A3：还原被临时灰度化的 AddonFollow 部位 def.tex（Def 是全局共享的，必须每帧还原）
            if (addonGrayActive)
            {
                if (addonGrayPart != null && addonGrayField != null) { try { addonGrayField.SetValue(addonGrayPart, addonGrayOld); } catch (Exception) { } }
                addonGrayPart = null; addonGrayField = null; addonGrayOld = null;
                addonGrayActive = false;
            }
        }
    }
}
