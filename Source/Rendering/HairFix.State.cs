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

        /* 小人身份/外观状态签名（零堆分配），用于 InitAddons 与 AddonFollow 缓存失效 */
        internal struct PawnAddonStateSig : IEquatable<PawnAddonStateSig>
        {
            public readonly int ChildhoodHash;
            public readonly int AdulthoodHash;
            public readonly int HeadTypeHash;
            public readonly int BodyTypeHash;
            public readonly Gender Gender;
            public readonly int LifeStageIndex;
            public readonly int HediffSig;
            public readonly int GeneSig;

            public PawnAddonStateSig(int childhoodHash, int adulthoodHash, int headTypeHash, int bodyTypeHash,
                Gender gender, int lifeStageIndex, int hediffSig, int geneSig)
            {
                ChildhoodHash = childhoodHash;
                AdulthoodHash = adulthoodHash;
                HeadTypeHash = headTypeHash;
                BodyTypeHash = bodyTypeHash;
                Gender = gender;
                LifeStageIndex = lifeStageIndex;
                HediffSig = hediffSig;
                GeneSig = geneSig;
            }

            public bool Equals(PawnAddonStateSig other)
            {
                return ChildhoodHash == other.ChildhoodHash
                    && AdulthoodHash == other.AdulthoodHash
                    && HeadTypeHash == other.HeadTypeHash
                    && BodyTypeHash == other.BodyTypeHash
                    && Gender == other.Gender
                    && LifeStageIndex == other.LifeStageIndex
                    && HediffSig == other.HediffSig
                    && GeneSig == other.GeneSig;
            }

            public override bool Equals(object obj)
            {
                return obj is PawnAddonStateSig && Equals((PawnAddonStateSig)obj);
            }

            public override int GetHashCode()
            {
                unchecked
                {
                    int h = ChildhoodHash;
                    h = (h * 397) ^ AdulthoodHash;
                    h = (h * 397) ^ HeadTypeHash;
                    h = (h * 397) ^ BodyTypeHash;
                    h = (h * 397) ^ (int)Gender;
                    h = (h * 397) ^ LifeStageIndex;
                    h = (h * 397) ^ HediffSig;
                    h = (h * 397) ^ GeneSig;
                    return h;
                }
            }
        }

        private struct AddonSetCacheKey : IEquatable<AddonSetCacheKey>
        {
            public readonly int PawnId;
            public readonly ThingDef RaceDef;
            public readonly HairDef HairDef;
            public readonly int VarHash;
            public readonly PawnAddonStateSig StateSig;
            public readonly bool HeadMissing;

            public AddonSetCacheKey(int pawnId, ThingDef raceDef, HairDef hairDef, int varHash, PawnAddonStateSig stateSig, bool headMissing)
            {
                PawnId = pawnId;
                RaceDef = raceDef;
                HairDef = hairDef;
                VarHash = varHash;
                StateSig = stateSig;
                HeadMissing = headMissing;
            }

            public bool Equals(AddonSetCacheKey other)
            {
                return PawnId == other.PawnId
                    && ReferenceEquals(RaceDef, other.RaceDef)
                    && ReferenceEquals(HairDef, other.HairDef)
                    && VarHash == other.VarHash
                    && HeadMissing == other.HeadMissing
                    && StateSig.Equals(other.StateSig);
            }

            public override bool Equals(object obj)
            {
                return obj is AddonSetCacheKey && Equals((AddonSetCacheKey)obj);
            }

            public override int GetHashCode()
            {
                unchecked
                {
                    int h = PawnId;
                    h = (h * 397) ^ (RaceDef != null ? RaceDef.GetHashCode() : 0);
                    h = (h * 397) ^ (HairDef != null ? HairDef.GetHashCode() : 0);
                    h = (h * 397) ^ VarHash;
                    h = (h * 397) ^ StateSig.GetHashCode();
                    h = (h * 397) ^ (HeadMissing ? 1 : 0);
                    return h;
                }
            }
        }

        /* 种族基准发型 addon（编辑器校准 HairFitDef 对应的基础节点），用于附属模组异尺寸发型的相对缩放/偏移换算 */
        private sealed class RaceHairRefInfo
        {
            public int refMainIdx = -1;
            public object refMainAddon;
            public int refBgIdx = -1;
            public object refBgAddon;
            public int refAhogeIdx = -1;
            public object refAhogeAddon;
            public Vector2 customHeadDrawSize = Vector2.one;
        }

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
            // 相对种族基准发型的缩放倍率与南向偏移比例（基础种族节点恒为 1,1,0,0）
            public float relScaleX = 1f;
            public float relScaleY = 1f;
            public float relOffFracX;
            public float relOffFracY;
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

        /* HairDef.modExtensions 动态元数据缓存（如 Nivarian.HairOffsetExtension 的 hairOffset/frontHairPath/backHairPath） */
        private sealed class VanillaHairExtInfo
        {
            public bool hasOffset;
            public float offsetX;
            public float offsetZ;
            public float scaleX = 1f;
            public float scaleY = 1f;
            public string frontHairPath;
            public string backHairPath;
        }

        private static readonly Dictionary<AddonSetCacheKey, AddonSet> addonSets = new Dictionary<AddonSetCacheKey, AddonSet>();
        private static readonly Dictionary<ThingDef, RaceHairRefInfo> raceHairRefCache = new Dictionary<ThingDef, RaceHairRefInfo>();
        private static readonly Dictionary<ThingDef, Vector2> raceHeadDrawSizeCache = new Dictionary<ThingDef, Vector2>();
        private static readonly Dictionary<HairDef, VanillaHairExtInfo> vanillaHairExtCache = new Dictionary<HairDef, VanillaHairExtInfo>();
        private static readonly AddonSet EmptyAddonSet = new AddonSet();
        private static AddonSet cur = EmptyAddonSet;
        private static Pawn lastInitPawn;
        private static HairDef lastInitHairDef;
        private static int lastInitVarHash;
        private static PawnAddonStateSig lastInitStateSig;
        private static bool lastInitHeadMissing;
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
        private static FieldInfo alienNodePropsField;
        private static bool alienNodePropsLooked;
        private static FieldInfo nodePropAddonField, nodePropGraphicField, nodePropIndexField;
        private static bool nodePropFieldsLooked;
        private static readonly Dictionary<Type, FieldInfo> arFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> gsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> apgFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> baFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> apgHeadDrawSizeFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adNameFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, PropertyInfo> adNamePropByType = new Dictionary<Type, PropertyInfo>();
        private static readonly Dictionary<Type, FieldInfo> adPathFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adAlignFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adInFrontFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adOffsetsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adFemaleOffsetsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adDefaultOffsetsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adDrawSizeFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adScaleWithPawnFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adConditionsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adSkipFlagsFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adSouthFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> adLayerOffFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, MethodInfo> rotOffGetOffsetMethodByType = new Dictionary<Type, MethodInfo>();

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
            return !HairTuning.EffectiveColorOn(pawn, pawn.def.defName);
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
