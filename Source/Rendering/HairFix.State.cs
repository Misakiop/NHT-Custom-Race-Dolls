using System;
using System.Collections.Generic;
using System.Reflection;
using NiceHealthTab;
using RimWorld;
using UnityEngine;
using Verse;

namespace NHT_CustomDolls
{
    /* ---------- HAR hair (body addons) ----------
       Milira ships a single, empty HairDef and draws its hair as an AlienRace body addon.
       NiceHealthTab only knows vanilla HairDefs, so the doll shows no hair at all. While NHT
       draws the doll we point the pawn's HairDef at the addon texture that matches the pawn's
       chosen variant, then restore it — the map rendering is untouched. */
    internal static partial class HairFix
    {
        private static Type alienCompType;
        private static FieldInfo addonVariantsField, pawnField;
        private static bool looked, failed;
        private static Pawn curPawn;
        private static object curWidget;
        private static Rect curRect;

        internal static Pawn CurPawn { get { return curPawn; } }
        internal static object CurWidget { get { return curWidget; } }

        /* 每个种族（HAR addon 列表）各存一份索引：原来全局只初始化一次，
           先画过别的种族就会串号，导致“后背层”被当成额外层画到最上面 */
        private class AddonMeta
        {
            public bool alignHead;
            public bool inFrontOfBody = true;
            // t152：是否显式写了 inFrontOfBody —— 显式 true 的 addon（Dragonian 发）即使 layerOffset 为负也必须当正面主发
            public bool hasInFrontOfBody;
            public float layerOffset;
            // t161：HAR BodyAddon 实例本身。贴图路径必须问 HAR（性别/基因/变体数/幼体），
            // 不能再拿「基础 path + 变体号」硬拼，否则男性 DR_Male 会被画成女性 DR7。
            public object addon;
        }

        private class AddonSet
        {
            public int main = -1, bg = -1;
            public string mainPath, bgPath;
            public readonly List<int> extra = new List<int>();
            public readonly List<int> over = new List<int>();
            public readonly List<string> overPath = new List<string>();
            public readonly List<string> overNames = new List<string>();
            public readonly Dictionary<int, AddonMeta> meta = new Dictionary<int, AddonMeta>();
            public readonly List<string> extraPath = new List<string>();
            public readonly List<int> backExtra = new List<int>();
            public readonly List<string> backExtraPath = new List<string>();
            // t118：侧层（Yuran SideHair / hairB）——画在后脑层之上、前层之下
            public readonly List<int> side = new List<int>();
            public readonly List<string> sidePath = new List<string>();
            public readonly List<string> skipped = new List<string>();
        }

        private static readonly Dictionary<string, AddonSet> addonSets = new Dictionary<string, AddonSet>();
        private static readonly AddonSet EmptyAddonSet = new AddonSet();
        private static AddonSet cur = EmptyAddonSet;
        private static Pawn lastInitPawn;
        private static HairDef lastInitHairDef;
        private static int lastInitVarHash;
        private static AddonSet lastInitSet;
        private static object curAlienComp;
        private static readonly List<string> missLogged = new List<string>();

        // ---- 部位去色与主娃娃查询 ----
        private static int colorHairLogged;
        private static FieldInfo dollNameField;
        private static bool dollFieldLooked;
        private static readonly List<string> drawnLogged = new List<string>();

        // 编辑器开关导出的「发型不乘发色」种族（HairColorModeDef.tintOff），只建一次
        private static Dictionary<string, bool> hairTintOffDefRaces;
        // t148：编辑器「发型组合」覆盖（按种族 + 当前 HairDef 匹配）
        private static HairLayerDef hairLayerDef;
        private static string lastLayerRace, lastLayerDoll, lastLayerHd, lastLayerMain, lastLayerBg;
        private static bool lastLayerValid;

        // ---- HAR 反射缓存与后发贴图缓存 ----
        private static readonly Dictionary<string, Texture2D> vanillaHairBackCache = new Dictionary<string, Texture2D>(StringComparer.Ordinal);
        private static readonly Dictionary<ThingDef, object> alienSettingsCache = new Dictionary<ThingDef, object>();
        private static readonly Dictionary<ThingDef, bool> raceHasHairAddonCache = new Dictionary<ThingDef, bool>();
        private static FieldInfo thingDefCompsField;
        private static bool thingDefCompsLooked;
        private static readonly Dictionary<Type, FieldInfo> arFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> gsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> apgFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> baFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adNameFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adPathFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adAlignFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adInFrontFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adOffsetsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adSouthFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adLayerOffFieldByType = new Dictionary<Type, FieldInfo>();

        // Monolyn / Epona Unicorn 的发型贴图本身已带颜色，再乘一次发色会变脏
        internal static bool HairTintOffRace(string race)
        {
            if (string.IsNullOrEmpty(race)) return false;
            if (string.Equals(race, "Alien_Unicorn", StringComparison.OrdinalIgnoreCase)
                || string.Equals(race, "MNRace", StringComparison.OrdinalIgnoreCase)
                || string.Equals(race, "Monolyn", StringComparison.OrdinalIgnoreCase)) return true;
            if (hairTintOffDefRaces == null)
            {
                Dictionary<string, bool> set = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
                try
                {
                    List<HairColorModeDef> defs = DefDatabase<HairColorModeDef>.AllDefsListForReading;
                    for (int i = 0; defs != null && i < defs.Count; i++)
                    {
                        HairColorModeDef def = defs[i];
                        if (def == null || !def.tintOff || string.IsNullOrEmpty(def.race)) continue;
                        set[def.race.Trim()] = true;
                    }
                }
                catch (Exception) { }
                hairTintOffDefRaces = set;
            }
            return hairTintOffDefRaces.ContainsKey(race);
        }

        internal static bool HairTintOffPawn(Pawn pawn)
        {
            if (pawn == null) return false;
            if (pawn.def != null && HairTintOffRace(pawn.def.defName)) return true;
            try
            {
                HumanlikeDoll d = Dolls.Pick(pawn);
                if (d != null && !string.IsNullOrEmpty(d.defName) && HairTintOffRace(d.defName)) return true;
            }
            catch (Exception) { }
            return false;
        }

        private static bool WantGrayHair(Pawn pawn)
        {
            if (pawn == null || pawn.def == null) return false;
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return false;
            bool raceOff = HairTuning.ColorOff(pawn, pawn.def.defName);
            bool colorOn = st.desatColorsOn && !raceOff;
            int pid = pawn.thingIDNumber;
            if (pid >= 0 && !HairTuning.SyncPawn(pid))
                colorOn = HairTuning.GetPawnFlag(st.pawnColor, pid, colorOn);
            return !colorOn;
        }

        public static void ResetDiag()
        {
            addonSets.Clear();
            fitLogged.Clear();
            insertLogged.Clear();
            PartTintAndFollowRuntime.ResetDiag();
            hairMapWritten.Clear();
        }
    }
}
