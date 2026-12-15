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


            private static Dictionary<string, HairFitDef> hairFits;
            private static HairFitDef hairFit;
            private static bool hairOverrideValid;

            /* t80：种族映射的「旧默认值」迁移每局每人只做一次，避免每帧判定 */
            private static readonly List<int> aliasCleanedPawns = new List<int>();

            private static bool LooksLikeLegacyTriple(float s, float x, float y, HairFitDef f)
            {
                // 画布兜底三元
                if (Mathf.Abs(s - 0.78f) < 0.02f && Mathf.Abs(x) < 0.02f && Mathf.Abs(y + 0.21f) < 0.02f) return true;
                // 原版（vanilla*）三元组
                if (f != null
                    && Mathf.Abs(s - f.vanillaScale) < 0.02f
                    && Mathf.Abs(x - f.vanillaOffsetX) < 0.02f
                    && Mathf.Abs(y - f.vanillaOffsetY) < 0.02f) return true;
                return false;
            }
            private static float hairOverrideScale = 1f, hairOverrideOX = 0f, hairOverrideOY = 0f;

            private static float HairScale(float dflt)
            {
                if (hairOverrideValid) return hairOverrideScale;
                return hairFit == null ? dflt : hairFit.scale;
            }
            private static float HairOffX(float dflt)
            {
                if (hairOverrideValid) return hairOverrideOX;
                return hairFit == null ? dflt : hairFit.offsetX;
            }
            private static float HairOffY(float dflt)
            {
                if (hairOverrideValid) return hairOverrideOY;
                return hairFit == null ? dflt : hairFit.offsetY;
            }

            private static bool IsPrimaryHairFit(HairFitDef d, string key)
            {
                return d != null && !string.IsNullOrEmpty(key)
                    && string.Equals(d.defName, "NHTCD_HairFit_" + key, StringComparison.OrdinalIgnoreCase);
            }

            private static void LoadHairFits()
            {
                hairFits = new Dictionary<string, HairFitDef>();
                List<HairFitDef> fitList = DefDatabase<HairFitDef>.AllDefsListForReading;
                for (int i = 0; fitList != null && i < fitList.Count; i++)
                {
                    HairFitDef d = fitList[i];
                    if (d == null) continue;
                    string k = d.race ?? "*";
                    HairFitDef prev;
                    if (!hairFits.TryGetValue(k, out prev) || (!IsPrimaryHairFit(prev, k) && IsPrimaryHairFit(d, k)))
                        hairFits[k] = d;
                }
                // t70c：种族映射（RaceAliasDef）的目标种族若已有 HairFitDef，映射过来的种族直接共用
                try
                {
                    List<RaceAliasDef> aliases = DefDatabase<RaceAliasDef>.AllDefsListForReading;
                    for (int i = 0; aliases != null && i < aliases.Count; i++)
                    {
                        RaceAliasDef a = aliases[i];
                        if (a == null || string.IsNullOrEmpty(a.from) || string.IsNullOrEmpty(a.to)) continue;
                        HairFitDef tf;
                        if (hairFits.TryGetValue(a.to, out tf) && tf != null && !hairFits.ContainsKey(a.from))
                            hairFits[a.from] = tf;
                    }
                }
                catch (Exception) { }
                dummyFitCache = null;   // DummyHarVanillaFit 的种族缓存跟着失效
                topPartLookupCache.Clear();
                refHeadCache.Clear();
                refHeadMiss.Clear();
            }

            private static int lastUseFitFrame = -1;
            private static Pawn lastUseFitPawn;
            private static string lastUseFitRace;
            private static int lastUseFitVer = -1;
            private static int lastUseFitDollEpoch = -1;
            private static bool lastUseFitHarEditor, lastUseFitVanEditor;

            public static void ResetFitCache()
            {
                hairFit = null;
                hairOverrideValid = false;
                lastUseFitFrame = -1;
                lastUseFitPawn = null;
                lastUseFitRace = null;
            }

            private static void UseFit(string race)
            {
                CustomDollsSettings st0 = CustomDollsMod.Settings;
                bool harEd0 = st0 == null || st0.harHairUseEditor;
                bool vanEd0 = st0 != null && st0.vanillaHairUseEditor;
                int nowFrame = Time.frameCount;
                int nowVer = HairTuning.Version;
                int nowEpoch = Dolls.CacheEpoch;
                if (hairFits != null
                    && lastUseFitFrame == nowFrame
                    && ReferenceEquals(lastUseFitPawn, curPawn)
                    && string.Equals(lastUseFitRace, race, StringComparison.Ordinal)
                    && lastUseFitVer == nowVer
                    && lastUseFitDollEpoch == nowEpoch
                    && lastUseFitHarEditor == harEd0
                    && lastUseFitVanEditor == vanEd0)
                {
                    return;
                }
                // t70b：种族映射（RaceAliasDef）后，发型缩放/偏移沿用目标种族的数据
                string rawRace = race;
                race = Dolls.AliasRace(race);
                bool aliasedRace = !string.IsNullOrEmpty(rawRace) && rawRace != race;
                if (hairFits == null) LoadHairFits();
                hairFit = null;
                string dollKey = null;
                if (curPawn != null)
                {
                    try
                    {
                        HumanlikeDoll pd = Dolls.Pick(curPawn);
                        if (pd != null && !string.IsNullOrEmpty(pd.defName)) dollKey = pd.defName;
                    }
                    catch (Exception) { }
                }
                if (!string.IsNullOrEmpty(dollKey) && hairFits.TryGetValue(dollKey, out hairFit) && hairFit != null)
                {
                    // 优先按当前选中的娃娃（如 Ratkin_New）取专属 HairFitDef
                }
                else if (!hairFits.TryGetValue(race ?? "*", out hairFit))
                {
                    hairFits.TryGetValue("*", out hairFit);
                }
                // 游戏内实时调整值覆盖 Def 里的参数（HAR 画布也生效）
                float os = 1f, oxx = 0f, oyy = 0f;
                hairOverrideValid = false;
                if (race != null)
                {
                    CustomDollsSettings st = st0;
                    bool canvasRace = false;
                    try
                    {
                        ThingDef rd = DefDatabase<ThingDef>.GetNamedSilentFail(race);
                        // t10-P8/t23-C2：Dummy-HAR（如 Mincho）与「有种族/异种 FitDef 的非 HAR」（如 Ratkin、冶龍）
                        // 否则齿轮窗会按原版像素单位写值（1.172 / -23.805 这类脏值直接生效）
                        canvasRace = (rd != null && CanvasRace(rd))
                            || HasRaceFit(race)
                            || (!string.IsNullOrEmpty(dollKey) && HasRaceFit(dollKey));
                    }
                    catch (Exception) { }
                    int pid = curPawn != null ? curPawn.thingIDNumber : -1;
                    bool allowed = HairTuning.EffectiveCustomOn(curPawn, rawRace ?? race, canvasRace);
                    if (allowed)
                    {
                        bool synced = pid >= 0 && HairTuning.SyncPawn(pid);
                        if (synced)
                        {
                            // 开启「与全族同步」的小人只读种族同步组覆盖（优先原种族 key，再查映射目标种族）
                            string syncKey = rawRace ?? race;
                            bool gotSync = !string.IsNullOrEmpty(syncKey) && HairTuning.TryGet(syncKey, out os, out oxx, out oyy);
                            if (!gotSync && aliasedRace)
                            {
                                syncKey = race;
                                gotSync = HairTuning.TryGet(race, out os, out oxx, out oyy);
                            }
                            if (gotSync && canvasRace && !HairTuning.ValidHarValues(os, oxx, oyy))
                            {
                                HairTuning.Clear(syncKey);
                                gotSync = false;
                                os = 1f; oxx = 0f; oyy = 0f;
                                if (Dolls.DebugOn) Log.Message("[NHT hair] dropped invalid race override " + syncKey);
                            }
                            hairOverrideValid = gotSync;
                        }
                        else
                        {
                            // 未开启「与全族同步」的小人只读个人覆盖，绝不读取种族同步组覆盖
                            bool byPawn = pid >= 0 && HairTuning.TryGetPawn(pid, out os, out oxx, out oyy);
                            if (byPawn && canvasRace && !HairTuning.ValidHarValues(os, oxx, oyy))
                            {
                                HairTuning.Clear("p" + pid);
                                byPawn = false;
                                os = 1f; oxx = 0f; oyy = 0f;
                                if (Dolls.DebugOn) Log.Message("[NHT hair] dropped invalid pawn override p" + pid);
                            }
                            // t80：映射族群历史上被冻结成「默认三元组」的残留，每人每局只迁移一次
                            if (aliasedRace && byPawn && pid >= 0 && !aliasCleanedPawns.Contains(pid))
                            {
                                aliasCleanedPawns.Add(pid);
                                if (LooksLikeLegacyTriple(os, oxx, oyy, hairFit))
                                {
                                    HairTuning.Clear("p" + pid);
                                    byPawn = false;
                                    os = 1f; oxx = 0f; oyy = 0f;
                                    if (Dolls.DebugOn) Log.Message("[NHT hair] migrated legacy override (alias) p" + pid + " race=" + rawRace);
                                }
                            }
                            hairOverrideValid = byPawn;
                        }
                    }
                }
                hairOverrideScale = os; hairOverrideOX = oxx; hairOverrideOY = oyy;
                lastUseFitFrame = nowFrame;
                lastUseFitPawn = curPawn;
                lastUseFitRace = rawRace;
                lastUseFitVer = HairTuning.Version;
                lastUseFitDollEpoch = nowEpoch;
                lastUseFitHarEditor = harEd0;
                lastUseFitVanEditor = vanEd0;
                if (Dolls.DebugOn && Dolls.LogOnce("fit:" + (rawRace ?? "-") + ":" + (hairOverrideValid ? "p" : "d")))
                {
                    Log.Message("[NHT fit] race=" + (rawRace ?? "-") + " alias=" + (race ?? "-")
                        + " fit=" + (hairFit == null ? "null" : (hairFit.scale + "/" + hairFit.offsetX + "/" + hairFit.offsetY))
                        + " override=" + hairOverrideValid + " os=" + os + "/" + oxx + "/" + oyy
                        + " canvas=" + CanvasRace(rawRace, curPawn));
                }
            }

            private static void Lookup()
            {
                if (looked) return;
                looked = true;
                foreach (System.Reflection.Assembly a in AppDomain.CurrentDomain.GetAssemblies())
                {
                    try
                    {
                        foreach (Type t in a.GetTypes())
                        {
                            if (t.Name != "AlienComp") continue;
                            FieldInfo f = t.GetField("addonVariants", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                            if (f != null) { alienCompType = t; addonVariantsField = f; return; }
                        }
                    }
                    catch (Exception) { }
                }
            }

            internal static object AlienSettings(ThingDef raceDef)
            {
                if (raceDef == null) return null;
                object cached;
                if (alienSettingsCache.TryGetValue(raceDef, out cached)) return cached;
                object found = null;
                try
                {
                    FieldInfo own = DollPartReflection.CachedField(arFieldByType, raceDef.GetType(), "alienRace");
                    if (own != null) found = own.GetValue(raceDef);
                    if (found == null)
                    {
                        if (!thingDefCompsLooked)
                        {
                            thingDefCompsLooked = true;
                            thingDefCompsField = AccessTools.Field(typeof(ThingDef), "comps");
                        }
                        System.Collections.IList comps = thingDefCompsField == null ? null
                            : thingDefCompsField.GetValue(raceDef) as System.Collections.IList;
                        if (comps != null)
                        {
                            for (int i = 0; i < comps.Count; i++)
                            {
                                object cp = comps[i];
                                if (cp == null) continue;
                                FieldInfo f = DollPartReflection.CachedField(arFieldByType, cp.GetType(), "alienRace");
                                if (f == null) continue;
                                object v = f.GetValue(cp);
                                if (v != null) { found = v; break; }
                            }
                        }
                    }
                }
                catch (Exception) { }
                alienSettingsCache[raceDef] = found;
                return found;
            }

            /* locate the hair addons (main + background) inside alienPartGenerator.bodyAddons */
            public static void ResetCache()
            {
                try
                {
                    addonSets.Clear();
                    raceHairRefCache.Clear();
                    raceHeadDrawSizeCache.Clear();
                    vanillaHairExtCache.Clear();
                    cur = EmptyAddonSet;
                    curPawn = null;
                    curWidget = null;
                    curAlienComp = null;
                    lastInitPawn = null;
                    lastInitHairDef = null;
                    lastInitVarHash = 0;
                    lastInitStateSig = default(PawnAddonStateSig);
                    lastInitHeadMissing = false;
                    lastInitSet = null;
                    skipLogged.Clear();
                    aboveLogged = false;
                    hairMapWritten.Clear();
                    // 必须置空（不能只 Clear）：UseFit 只在 null 时重新加载 Def
                    hairFits = null;
                    hairFit = null;
                    topPartLookupCache.Clear();
                    refHeadCache.Clear();
                    refHeadMiss.Clear();
                    lastUseFitFrame = -1;
                    lastUseFitPawn = null;
                    lastUseFitRace = null;
                    lastLayerValid = false;
                    lastLayerRace = null;
                    lastLayerDoll = null;
                    lastLayerHd = null;
                    lastLayerMain = null;
                    lastLayerBg = null;
                    hairLayerDef = null;
                    hairOverrideValid = false;
                    headDeltaChecked = false;
                    headDeltaValid = false;
                    autoFixRuntimeCache.Clear();
                    resolvedAddonPathCache.Clear();
                    Dolls.ClearPickCache();
                    Bootstrap.ClearRemapCache();
                    DecorPartRuntime.ResetFrame(null);
                    Bootstrap.ClearHoverDiag();
                    HitboxOffsetContext.ClearIfDangling();
                    PartTintAndFollowRuntime.ResetCache();
                    EyeDisplayRuntime.ResetCache();
                }
                catch (Exception) { }
            }

            private static Type bodyAddonBaseType;
            private static bool harCondInitDone;
            private static ConstructorInfo harWrapperCtor;
            private static Type harResolveDataType;
            private static ConstructorInfo harResolveDataCtor;
            private static FieldInfo harResolveDataBodyPartField;
            private static FieldInfo harResolveDataBodyPartLabelField;
            private static MethodInfo harCondSatisfiedMethod;
            private static Type harCondBodyPartType;
            private static FieldInfo harCondBpField;
            private static FieldInfo harCondBpLabelField;
            private static Type harCondLogicSingleType;
            private static FieldInfo harCondLogicSingleInnerField;
            private static Type harCondLogicNotType;
            private static Type harCondLogicColType;
            private static FieldInfo harCondLogicColListField;
            private static Type harCondLogicAndType;
            private static Type harCondLogicOrType;
            private static readonly Dictionary<Type, MethodInfo> adCanDrawMethodByType = new Dictionary<Type, MethodInfo>();
            private static readonly Dictionary<Type, FieldInfo> adHairDefNameFieldByType = new Dictionary<Type, FieldInfo>();

            internal static PawnAddonStateSig ComputePawnAddonStateSig(Pawn pawn)
            {
                if (pawn == null) return default(PawnAddonStateSig);
                Pawn_StoryTracker st = pawn.story;
                int childHash = (st != null && st.Childhood != null) ? (int)st.Childhood.shortHash : 0;
                int adultHash = (st != null && st.Adulthood != null) ? (int)st.Adulthood.shortHash : 0;
                int headHash = (st != null && st.headType != null) ? (int)st.headType.shortHash : 0;
                int bodyHash = (st != null && st.bodyType != null) ? (int)st.bodyType.shortHash : 0;
                Gender gender = pawn.gender;
                int lifeStage = (pawn.ageTracker != null) ? pawn.ageTracker.CurLifeStageIndex : 0;
                int hediffSig = 0;
                if (pawn.health != null && pawn.health.hediffSet != null)
                {
                    List<Hediff> hs = pawn.health.hediffSet.hediffs;
                    if (hs != null)
                    {
                        hediffSig = hs.Count;
                        for (int i = 0; i < hs.Count; i++)
                        {
                            Hediff h = hs[i];
                            if (h == null || h.def == null) continue;
                            int sev = Mathf.RoundToInt(h.Severity * 10f);
                            hediffSig = unchecked(hediffSig * 31 + h.def.shortHash * 17 + sev);
                        }
                    }
                }
                int geneSig = 0;
                if (pawn.genes != null)
                {
                    List<Gene> gl = pawn.genes.GenesListForReading;
                    if (gl != null)
                    {
                        geneSig = gl.Count;
                        for (int i = 0; i < gl.Count; i++)
                        {
                            Gene g = gl[i];
                            if (g == null || !g.Active || g.def == null) continue;
                            geneSig = unchecked(geneSig * 31 + g.def.shortHash);
                        }
                    }
                }
                return new PawnAddonStateSig(childHash, adultHash, headHash, bodyHash, gender, lifeStage, hediffSig, geneSig);
            }

            internal static string BodyAddonNameOf(object ad)
            {
                if (ad == null) return "";
                Type t = ad.GetType();
                FieldInfo nf = DollPartReflection.CachedField(adNameFieldByType, t, "name");
                if (nf != null)
                {
                    string v = nf.GetValue(ad) as string;
                    if (!string.IsNullOrEmpty(v)) return v;
                }
                PropertyInfo np = DollPartReflection.CachedProp(adNamePropByType, t, "Name");
                if (np != null)
                {
                    try
                    {
                        string pv = np.GetValue(ad, null) as string;
                        if (!string.IsNullOrEmpty(pv)) return pv;
                    }
                    catch (Exception) { }
                }
                return "";
            }

            internal static string BodyAddonPathOf(object ad)
            {
                if (ad == null) return "";
                FieldInfo pf = DollPartReflection.CachedField(adPathFieldByType, ad.GetType(), "path");
                return pf == null ? "" : (pf.GetValue(ad) as string ?? "");
            }

            internal static IList AlienNodePropsOf(object alienComp)
            {
                if (alienComp == null) return null;
                if (!alienNodePropsLooked)
                {
                    alienNodePropsLooked = true;
                    alienNodePropsField = AccessTools.Field(alienComp.GetType(), "nodeProps");
                }
                return alienNodePropsField == null ? null : alienNodePropsField.GetValue(alienComp) as IList;
            }

            internal static PawnAddonStateSig CurrentOrComputeStateSig(Pawn pawn)
            {
                if (pawn != null && ReferenceEquals(pawn, curPawn) && ReferenceEquals(pawn, lastInitPawn) && lastInitSet != null)
                    return lastInitStateSig;
                return ComputePawnAddonStateSig(pawn);
            }

            internal static Graphic ReadNodePropGraphic(object entry)
            {
                if (entry == null) return null;
                if (!nodePropFieldsLooked)
                {
                    nodePropFieldsLooked = true;
                    Type nt = entry.GetType();
                    nodePropAddonField = AccessTools.Field(nt, "addon");
                    nodePropGraphicField = AccessTools.Field(nt, "graphic");
                    nodePropIndexField = AccessTools.Field(nt, "addonIndex");
                }
                return nodePropGraphicField == null ? null : (nodePropGraphicField.GetValue(entry) as Graphic);
            }

            internal static void ReadNodePropEntry(object entry, out object addon, out Graphic graphic, out int addonIndex)
            {
                addon = null;
                graphic = null;
                addonIndex = -1;
                if (entry == null) return;
                if (!nodePropFieldsLooked)
                {
                    nodePropFieldsLooked = true;
                    Type nt = entry.GetType();
                    nodePropAddonField = AccessTools.Field(nt, "addon");
                    nodePropGraphicField = AccessTools.Field(nt, "graphic");
                    nodePropIndexField = AccessTools.Field(nt, "addonIndex");
                }
                if (nodePropAddonField != null) addon = nodePropAddonField.GetValue(entry);
                if (nodePropGraphicField != null) graphic = nodePropGraphicField.GetValue(entry) as Graphic;
                if (nodePropIndexField != null)
                {
                    object iv = nodePropIndexField.GetValue(entry);
                    if (iv is int) addonIndex = (int)iv;
                }
            }

            internal static IList BodyAddonsOf(ThingDef raceDef)
            {
                if (raceDef == null) return null;
                try
                {
                    object ar = AlienSettings(raceDef);
                    if (ar == null) return null;
                    FieldInfo gsF = DollPartReflection.CachedField(gsFieldByType, ar.GetType(), "generalSettings");
                    object gs = gsF == null ? null : gsF.GetValue(ar);
                    if (gs == null) return null;
                    FieldInfo apgF = DollPartReflection.CachedField(apgFieldByType, gs.GetType(), "alienPartGenerator");
                    object apg = apgF == null ? null : apgF.GetValue(gs);
                    if (apg == null) return null;
                    FieldInfo baF = DollPartReflection.CachedField(baFieldByType, apg.GetType(), "bodyAddons");
                    return baF == null ? null : baF.GetValue(apg) as IList;
                }
                catch (Exception) { return null; }
            }

            internal static IList BodyAddonConditionsOf(object ad)
            {
                if (ad == null) return null;
                FieldInfo cf = DollPartReflection.CachedField(adConditionsFieldByType, ad.GetType(), "conditions");
                return cf == null ? null : cf.GetValue(ad) as IList;
            }

            internal static IList BodyAddonSkipFlagsOf(object ad)
            {
                if (ad == null) return null;
                FieldInfo sf = DollPartReflection.CachedField(adSkipFlagsFieldByType, ad.GetType(), "useSkipFlags");
                return sf == null ? null : sf.GetValue(ad) as IList;
            }

            private static void EnsureHarConditionReflection()
            {
                if (harCondInitDone) return;
                harCondInitDone = true;
                try
                {
                    Type wrapT = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ExtendedGraphicsPawnWrapper");
                    if (wrapT != null)
                        harWrapperCtor = wrapT.GetConstructor(new Type[] { typeof(Pawn) });
                    harResolveDataType = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ResolveData");
                    if (harResolveDataType != null)
                    {
                        harResolveDataCtor = harResolveDataType.GetConstructor(Type.EmptyTypes);
                        harResolveDataBodyPartField = AccessTools.Field(harResolveDataType, "bodyPart");
                        harResolveDataBodyPartLabelField = AccessTools.Field(harResolveDataType, "bodyPartLabel");
                    }
                    Type condT = AccessTools.TypeByName("AlienRace.ExtendedGraphics.Condition");
                    if (condT != null)
                        harCondSatisfiedMethod = condT.GetMethod("Satisfied", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    harCondBodyPartType = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ConditionBodyPart");
                    if (harCondBodyPartType != null)
                    {
                        harCondBpField = AccessTools.Field(harCondBodyPartType, "bodyPart");
                        harCondBpLabelField = AccessTools.Field(harCondBodyPartType, "bodyPartLabel");
                    }
                    harCondLogicSingleType = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ConditionLogicSingle");
                    if (harCondLogicSingleType != null)
                        harCondLogicSingleInnerField = AccessTools.Field(harCondLogicSingleType, "condition");
                    harCondLogicNotType = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ConditionLogicNot");
                    harCondLogicColType = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ConditionLogicCollection");
                    if (harCondLogicColType != null)
                        harCondLogicColListField = AccessTools.Field(harCondLogicColType, "conditions");
                    harCondLogicAndType = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ConditionLogicCollectionAnd");
                    harCondLogicOrType = AccessTools.TypeByName("AlienRace.ExtendedGraphics.ConditionLogicCollectionOr");
                }
                catch (Exception) { }
            }

            internal static bool TryReadConditionBodyPart(object cond, out string bodyPartDefName, out string bodyPartLabel)
            {
                bodyPartDefName = null;
                bodyPartLabel = null;
                if (cond == null) return false;
                EnsureHarConditionReflection();
                if (harCondBodyPartType == null || !harCondBodyPartType.IsInstanceOfType(cond)) return false;
                try
                {
                    BodyPartDef bpd = harCondBpField == null ? null : (harCondBpField.GetValue(cond) as BodyPartDef);
                    if (bpd != null) bodyPartDefName = bpd.defName;
                    bodyPartLabel = harCondBpLabelField == null ? null : (harCondBpLabelField.GetValue(cond) as string);
                    return !string.IsNullOrEmpty(bodyPartDefName) || !string.IsNullOrEmpty(bodyPartLabel);
                }
                catch (Exception) { return false; }
            }

            private static bool IsTransientConditionName(string cn)
            {
                if (string.IsNullOrEmpty(cn)) return false;
                return cn.IndexOf("Apparel", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Posture", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Moving", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Drafted", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Job", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Damage", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("RotStage", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Mood", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Need", StringComparison.OrdinalIgnoreCase) >= 0;
            }

            private static bool IsTransientConditionTree(object cond, int depth)
            {
                if (cond == null || depth > 8) return false;
                string cn = cond.GetType().Name;
                if (IsTransientConditionName(cn)) return true;
                if (harCondLogicSingleType != null && harCondLogicSingleType.IsInstanceOfType(cond))
                {
                    object inner = harCondLogicSingleInnerField == null ? null : harCondLogicSingleInnerField.GetValue(cond);
                    return IsTransientConditionTree(inner, depth + 1);
                }
                if (harCondLogicColType != null && harCondLogicColType.IsInstanceOfType(cond))
                {
                    IList list = harCondLogicColListField == null ? null : harCondLogicColListField.GetValue(cond) as IList;
                    if (list == null || list.Count == 0) return false;
                    for (int i = 0; i < list.Count; i++)
                    {
                        if (!IsTransientConditionTree(list[i], depth + 1)) return false;
                    }
                    return true;
                }
                return false;
            }

            private static bool HasPositiveIdentityRestriction(object ad)
            {
                IList conds = BodyAddonConditionsOf(ad);
                if (conds == null || conds.Count == 0) return false;
                EnsureHarConditionReflection();
                for (int i = 0; i < conds.Count; i++)
                {
                    object c = conds[i];
                    if (c == null) continue;
                    if (harCondLogicNotType != null && harCondLogicNotType.IsInstanceOfType(c)) continue;
                    if (ContainsIdentityRestriction(c, 0)) return true;
                }
                return false;
            }

            private static bool ContainsIdentityRestriction(object cond, int depth)
            {
                if (cond == null || depth > 6) return false;
                if (harCondLogicNotType != null && harCondLogicNotType.IsInstanceOfType(cond)) return false;
                string cn = cond.GetType().Name;
                if (cn.IndexOf("Backstory", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Trait", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Hediff", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("Gene", StringComparison.OrdinalIgnoreCase) >= 0
                    || cn.IndexOf("CreepJoiner", StringComparison.OrdinalIgnoreCase) >= 0)
                    return true;
                if (harCondLogicColType != null && harCondLogicColType.IsInstanceOfType(cond))
                {
                    IList list = harCondLogicColListField == null ? null : harCondLogicColListField.GetValue(cond) as IList;
                    if (list != null)
                    {
                        for (int i = 0; i < list.Count; i++)
                            if (ContainsIdentityRestriction(list[i], depth + 1)) return true;
                    }
                }
                return false;
            }

            private static bool EvalHarCondition(object cond, object wrapper, ref object resolveData, bool ignoreBodyPartMissing, int depth)
            {
                if (cond == null || depth > 12) return true;
                string cn = cond.GetType().Name;
                if (IsTransientConditionName(cn)) return true;
                if (harCondBodyPartType != null && harCondBodyPartType.IsInstanceOfType(cond))
                {
                    if (ignoreBodyPartMissing)
                    {
                        try
                        {
                            if (resolveData != null)
                            {
                                if (harCondBpField != null && harResolveDataBodyPartField != null)
                                    harResolveDataBodyPartField.SetValue(resolveData, harCondBpField.GetValue(cond));
                                if (harCondBpLabelField != null && harResolveDataBodyPartLabelField != null)
                                    harResolveDataBodyPartLabelField.SetValue(resolveData, harCondBpLabelField.GetValue(cond));
                            }
                        }
                        catch (Exception) { }
                        return true;
                    }
                }
                else if (harCondLogicNotType != null && harCondLogicNotType.IsInstanceOfType(cond))
                {
                    object inner = harCondLogicSingleInnerField == null ? null : harCondLogicSingleInnerField.GetValue(cond);
                    if (inner == null || IsTransientConditionTree(inner, 0)) return true;
                    return !EvalHarCondition(inner, wrapper, ref resolveData, ignoreBodyPartMissing, depth + 1);
                }
                else if (harCondLogicAndType != null && harCondLogicAndType.IsInstanceOfType(cond))
                {
                    IList list = harCondLogicColListField == null ? null : harCondLogicColListField.GetValue(cond) as IList;
                    if (list == null) return true;
                    for (int i = 0; i < list.Count; i++)
                    {
                        if (!EvalHarCondition(list[i], wrapper, ref resolveData, ignoreBodyPartMissing, depth + 1)) return false;
                    }
                    return true;
                }
                else if (harCondLogicOrType != null && harCondLogicOrType.IsInstanceOfType(cond))
                {
                    IList list = harCondLogicColListField == null ? null : harCondLogicColListField.GetValue(cond) as IList;
                    if (list == null || list.Count == 0) return true;
                    for (int i = 0; i < list.Count; i++)
                    {
                        if (IsTransientConditionTree(list[i], 0)) return true;
                    }
                    for (int i = 0; i < list.Count; i++)
                    {
                        object tmpData = resolveData;
                        if (EvalHarCondition(list[i], wrapper, ref tmpData, ignoreBodyPartMissing, depth + 1))
                        {
                            resolveData = tmpData;
                            return true;
                        }
                    }
                    return false;
                }
                if (harCondSatisfiedMethod == null || wrapper == null) return true;
                object[] cargs = new object[] { wrapper, resolveData };
                bool ok = Convert.ToBoolean(harCondSatisfiedMethod.Invoke(cond, cargs));
                resolveData = cargs[1];
                return ok;
            }

            private static bool IsHairBackKeyword(string nm, string pt)
            {
                if (!string.IsNullOrEmpty(nm))
                {
                    if (nm.IndexOf("BG", StringComparison.OrdinalIgnoreCase) >= 0
                        || nm.IndexOf("back", StringComparison.OrdinalIgnoreCase) >= 0
                        || nm.IndexOf("rear", StringComparison.OrdinalIgnoreCase) >= 0)
                        return true;
                }
                if (!string.IsNullOrEmpty(pt))
                {
                    if (pt.IndexOf("/Rear", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("_Rear", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("RearHair", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("HairRear", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("HairBack", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("Hair_Back", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("Background", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.EndsWith("_bg", StringComparison.OrdinalIgnoreCase)
                        || pt.IndexOf("_bg_", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("_bg/", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("/addonB/", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("/addonC/", StringComparison.OrdinalIgnoreCase) >= 0
                        || PathHasHairB(pt)
                        || PathHasHairA(pt))
                        return true;
                }
                return false;
            }

            private static MethodInfo CachedCanDrawMethod(Type adType)
            {
                MethodInfo m;
                if (!adCanDrawMethodByType.TryGetValue(adType, out m))
                {
                    m = adType.GetMethod("CanDrawAddon",
                        BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
                        null, new Type[] { typeof(Pawn) }, null);
                    adCanDrawMethodByType[adType] = m;
                }
                return m;
            }

            internal static bool AddonCanDrawForPawn(object ad, Pawn pawn)
            {
                return AddonCanDrawForPawn(ad, pawn, MissingPartRuntime.HeadMissing);
            }

            internal static bool AddonCanDrawForPawn(object ad, Pawn pawn, bool ignoreBodyPartMissing)
            {
                if (ad == null || pawn == null) return true;
                try
                {
                    Type adType = ad.GetType();
                    if (bodyAddonBaseType == null)
                    {
                        Type bt = AccessTools.TypeByName("AlienRace.AlienPartGenerator+BodyAddon");
                        if (bt == null)
                        {
                            for (Type curT = adType; curT != null; curT = curT.BaseType)
                            {
                                if (curT.Name == "BodyAddon") { bt = curT; break; }
                            }
                        }
                        bodyAddonBaseType = bt;
                    }
                    MethodInfo canDrawM = CachedCanDrawMethod(adType);
                    if (canDrawM != null && bodyAddonBaseType != null && canDrawM.DeclaringType != bodyAddonBaseType)
                    {
                        if (ignoreBodyPartMissing)
                        {
                            FieldInfo hdf = DollPartReflection.CachedField(adHairDefNameFieldByType, adType, "hairDefName");
                            if (hdf != null)
                            {
                                string reqHair = hdf.GetValue(ad) as string;
                                if (!string.IsNullOrEmpty(reqHair))
                                {
                                    string pawnHair = (pawn.story != null && pawn.story.hairDef != null) ? pawn.story.hairDef.defName : null;
                                    return string.Equals(reqHair, pawnHair, StringComparison.OrdinalIgnoreCase);
                                }
                            }
                        }
                        return Convert.ToBoolean(canDrawM.Invoke(ad, new object[] { pawn }));
                    }
                    IList conds = BodyAddonConditionsOf(ad);
                    if (conds != null && conds.Count > 0)
                    {
                        EnsureHarConditionReflection();
                        if (harWrapperCtor != null && harCondSatisfiedMethod != null)
                        {
                            object wrapper = harWrapperCtor.Invoke(new object[] { pawn });
                            object resolveData = null;
                            if (harResolveDataCtor != null) resolveData = harResolveDataCtor.Invoke(null);
                            else if (harResolveDataType != null) resolveData = Activator.CreateInstance(harResolveDataType);
                            for (int i = 0; i < conds.Count; i++)
                            {
                                if (!EvalHarCondition(conds[i], wrapper, ref resolveData, ignoreBodyPartMissing, 0))
                                    return false;
                            }
                            return true;
                        }
                        if (canDrawM != null)
                        {
                            bool hasTransient = false;
                            for (int i = 0; i < conds.Count; i++)
                            {
                                object c = conds[i];
                                if (c != null && IsTransientConditionName(c.GetType().Name)) { hasTransient = true; break; }
                            }
                            if (!hasTransient) return Convert.ToBoolean(canDrawM.Invoke(ad, new object[] { pawn }));
                        }
                    }
                }
                catch (Exception) { }
                return true;
            }

            public static bool RaceHasHairAddon(ThingDef raceDef)
            {
                if (raceDef == null) return false;
                bool cached;
                if (raceHasHairAddonCache.TryGetValue(raceDef, out cached)) return cached;
                bool result = false;
                try
                {
                    object ar = AlienSettings(raceDef);
                    if (ar != null)
                    {
                        FieldInfo gsF = DollPartReflection.CachedField(gsFieldByType, ar.GetType(), "generalSettings");
                        object gs = gsF == null ? null : gsF.GetValue(ar);
                        if (gs != null)
                        {
                            FieldInfo apgF = DollPartReflection.CachedField(apgFieldByType, gs.GetType(), "alienPartGenerator");
                            object apg = apgF == null ? null : apgF.GetValue(gs);
                            if (apg != null)
                            {
                                FieldInfo baF = DollPartReflection.CachedField(baFieldByType, apg.GetType(), "bodyAddons");
                                System.Collections.IList addons = baF == null ? null : baF.GetValue(apg) as System.Collections.IList;
                                if (addons != null)
                                {
                                    for (int i = 0; i < addons.Count; i++)
                                    {
                                        object ad = addons[i];
                                        if (ad == null) continue;
                                        FieldInfo nmF = DollPartReflection.CachedField(adNameFieldByType, ad.GetType(), "name");
                                        FieldInfo ptF = DollPartReflection.CachedField(adPathFieldByType, ad.GetType(), "path");
                                        string nm = nmF == null ? "" : (nmF.GetValue(ad) as string ?? "");
                                        string pt = ptF == null ? "" : (ptF.GetValue(ad) as string ?? "");
                                        if (pt.StartsWith("Dummy/", StringComparison.OrdinalIgnoreCase)
                                            || pt.IndexOf("/Dummy/", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                                        if (IsHairBackKeyword(nm, pt)) continue;
                                        if (pt.IndexOf("Hair", StringComparison.OrdinalIgnoreCase) >= 0) { result = true; break; }
                                    }
                                }
                            }
                        }
                    }
                }
                catch (Exception) { }
                raceHasHairAddonCache[raceDef] = result;
                return result;
            }

            /* 把「这个种族有没有 HAR 头发」写给编辑器：Editor/hair-map.js */
            private static void WriteHairMap(ThingDef raceDef, AddonSet set)
            {
                try
                {
                    if (raceDef == null || set == null) return;
                    string key = raceDef.defName;
                    if (string.IsNullOrEmpty(key) || hairMapWritten.Contains(key)) return;
                    if (hairMapDir == null)
                    {
                        hairMapDir = "";
                        foreach (ModContentPack cp in LoadedModManager.RunningModsListForReading)
                        {
                            if (cp == null || cp.PackageId == null) continue;
                            if (cp.PackageId.IndexOf("nht.customdolls", StringComparison.OrdinalIgnoreCase) < 0) continue;
                            hairMapDir = cp.RootDir;
                            break;
                        }
                    }
                    if (string.IsNullOrEmpty(hairMapDir)) return;
                    bool addon = set.main >= 0 || set.bg >= 0 || set.extra.Count > 0 || set.backExtra.Count > 0;
                    string line = "window.__NHT_HAIRMAP=window.__NHT_HAIRMAP||{};"
                        + "window.__NHT_HAIRMAP[\"" + key + "\"]={addon:" + (addon ? "true" : "false")
                        + ",main:" + set.main + ",bg:" + set.bg
                        + ",extra:" + set.extra.Count + ",count:" + (set.main >= 0 ? 1 : 0) + "};\n";
                    // 写到 Editor/history/（默认锁定的本地目录），避免被推送到仓库
                    string dir = System.IO.Path.Combine(hairMapDir, "Editor", "history");
                    if (!System.IO.Directory.Exists(dir)) System.IO.Directory.CreateDirectory(dir);
                    System.IO.File.AppendAllText(System.IO.Path.Combine(dir, "hair-map.js"), line, new System.Text.UTF8Encoding(false));
                    hairMapWritten.Add(key);
                }
                catch (Exception) { }
            }

            private static readonly Dictionary<string, int> bboxTopCache = new Dictionary<string, int>();
            private static readonly List<string> autoFixLogged = new List<string>();

            private static int TexBboxTop(Texture2D t)
            {
                if (t == null) return -1;
                string key = t.name + "|" + t.width + "x" + t.height;
                int v;
                if (bboxTopCache.TryGetValue(key, out v)) return v;
                v = -1;
                try
                {
                    Color32[] px = null;
                    if (t.isReadable)
                    {
                        try { px = t.GetPixels32(); } catch (Exception) { px = null; }
                    }
                    if (px == null || px.Length != t.width * t.height)
                    {
                        // 贴图不可读：拷到临时 RenderTexture 再读
                        Texture2D copy = null;
                        RenderTexture rt = null;
                        RenderTexture prev = RenderTexture.active;
                        try
                        {
                            rt = RenderTexture.GetTemporary(t.width, t.height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
                            Graphics.Blit(t, rt);
                            RenderTexture.active = rt;
                            copy = new Texture2D(t.width, t.height, TextureFormat.RGBA32, false);
                            copy.ReadPixels(new Rect(0f, 0f, t.width, t.height), 0, 0);
                            copy.Apply();
                            px = copy.GetPixels32();
                        }
                        catch (Exception) { px = null; }
                        finally
                        {
                            RenderTexture.active = prev;
                            if (rt != null) RenderTexture.ReleaseTemporary(rt);
                            if (copy != null) UnityEngine.Object.Destroy(copy);
                        }
                    }
                    if (px != null && px.Length == t.width * t.height)
                    {
                        for (int y = t.height - 1; y >= 0 && v < 0; y--)
                        {
                            int row = y * t.width;
                            for (int x = 0; x < t.width; x++)
                            {
                                if (px[row + x].a > 8) { v = t.height - 1 - y; break; }
                            }
                        }
                    }
                }
                catch (Exception) { v = -1; }
                bboxTopCache[key] = v;
                return v;
            }

            private static DollBodyPartDef FindHeadPart(HumanlikeDoll hd)
            {
                if (hd == null) return null;
                if (hd.headPart != null && DecorPartRuntime.IsValidHeadPart(hd.headPart)) return hd.headPart;
                List<DollBodyPart> parts = hd.Parts;
                if (parts == null) return null;
                for (int i = 0; i < parts.Count; i++)
                {
                    DollBodyPart p = parts[i];
                    if (p != null && p.bodyPartId == 13 && DecorPartRuntime.IsValidHeadPart(p)) return p;
                }
                return null;
            }

            private static bool HeadTopUnits(out float topUnits, out float headH)
            {
                topUnits = 0f; headH = 0f;
                try
                {
                    HumanlikeDoll hd = (MissingPartRuntime.CurMainDoll as HumanlikeDoll)
                        ?? (curWidget != null ? MainDollOf(curWidget) : null);
                    DollBodyPartDef headDp = FindHeadPart(hd);
                    if (headDp == null) return false;
                    Vector2 px = headDp.GetSourcePixelSize();
                    headH = Math.Abs(headDp.height) * (px.y > 0f ? px.y : 1f);
                    topUnits = headDp.position.y - headH * 0.5f;
                    return true;
                }
                catch (Exception) { }
                return false;
            }

            private struct AutoFixKey : IEquatable<AutoFixKey>
            {
                public readonly int pawnId;
                public readonly int texId;
                public readonly HairFitDef fit;
                public readonly int rhInt;
                public readonly int listCount;
                public readonly int tuningVer;
                public readonly int dollEpoch;

                public AutoFixKey(int pawnId, int texId, HairFitDef fit, int rhInt, int listCount, int tuningVer, int dollEpoch)
                {
                    this.pawnId = pawnId;
                    this.texId = texId;
                    this.fit = fit;
                    this.rhInt = rhInt;
                    this.listCount = listCount;
                    this.tuningVer = tuningVer;
                    this.dollEpoch = dollEpoch;
                }

                public bool Equals(AutoFixKey other)
                {
                    return pawnId == other.pawnId && texId == other.texId && ReferenceEquals(fit, other.fit)
                        && rhInt == other.rhInt && listCount == other.listCount
                        && tuningVer == other.tuningVer && dollEpoch == other.dollEpoch;
                }

                public override bool Equals(object obj) { return obj is AutoFixKey && Equals((AutoFixKey)obj); }

                public override int GetHashCode()
                {
                    unchecked
                    {
                        int h = pawnId;
                        h = (h * 397) ^ texId;
                        h = (h * 397) ^ (fit != null ? fit.GetHashCode() : 0);
                        h = (h * 397) ^ rhInt;
                        h = (h * 397) ^ listCount;
                        h = (h * 397) ^ tuningVer;
                        h = (h * 397) ^ dollEpoch;
                        return h;
                    }
                }
            }

            private struct AutoFixVal
            {
                public float shiftPx;
                public float scaleMul;
            }

            private static readonly Dictionary<AutoFixKey, AutoFixVal> autoFixRuntimeCache =
                new Dictionary<AutoFixKey, AutoFixVal>();

            private static float AutoFixShift(string race, Texture2D tex, Rect[] pending, Rect dollRect, float k, Pawn pawn, out float scaleMul)
            {
                scaleMul = 1f;
                float rh = FitH(dollRect);   // t63：用拟合后的实际高度做比例基准（没有 UI 介入时等于矩形高
                try
                {
                    CustomDollsSettings st = CustomDollsMod.Settings;
                    if (st == null || !st.autoFixHair || string.IsNullOrEmpty(race) || tex == null) return 0f;
                    if (st.hairAutoFix == null) st.hairAutoFix = new List<string>();
                    int apid0 = pawn != null ? pawn.thingIDNumber : -1;
                    AutoFixKey rtKey = new AutoFixKey(apid0, tex.GetInstanceID(), hairFit, Mathf.RoundToInt(rh * 10f), st.hairAutoFix.Count, HairTuning.Version, Dolls.CacheEpoch);
                    AutoFixVal rtHit;
                    if (autoFixRuntimeCache.TryGetValue(rtKey, out rtHit))
                    {
                        scaleMul = rtHit.scaleMul;
                        return rtHit.shiftPx;
                    }
                    // 缓存按「娃娃/种族#小人@缩放,偏移」分开：切换娃娃（如 Ratkin_New）或重导出参数后自动失效
                    string dollName = null;
                    try
                    {
                        HumanlikeDoll pd = pawn != null ? Dolls.Pick(pawn) : null;
                        if (pd != null && !string.IsNullOrEmpty(pd.defName)) dollName = pd.defName;
                    }
                    catch (Exception) { }
                    string baseScope = string.IsNullOrEmpty(dollName) ? race : dollName;
                    string fitSig = hairFit == null ? "d"
                        : (hairFit.scale.ToString("F2", System.Globalization.CultureInfo.InvariantCulture)
                           + "," + hairFit.offsetY.ToString("F3", System.Globalization.CultureInfo.InvariantCulture));
                    string akey = baseScope + "#" + apid0 + "@" + fitSig;
                    // 手动调过的小人（有覆盖值）只在偏差很大（>25% 身高）时才校正
                    int apid = apid0;
                    bool manual = HairTuning.ManualPawn(apid);
                    for (int i = 0; i < st.hairAutoFix.Count; i++)
                    {
                        string[] p = (st.hairAutoFix[i] ?? "").Split('|');
                        if (p.Length >= 2 && p[0] == akey)
                        {
                            float f;
                            if (float.TryParse(p[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out f))
                            {
                                if (p.Length >= 3)
                                {
                                    float sm;
                                    if (float.TryParse(p[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out sm))
                                        scaleMul = sm;
                                }
                                float resShift = f * rh;
                                if (autoFixRuntimeCache.Count > 512) autoFixRuntimeCache.Clear();
                                AutoFixVal v0; v0.shiftPx = resShift; v0.scaleMul = scaleMul;
                                autoFixRuntimeCache[rtKey] = v0;
                                return resShift;
                            }
                        }
                    }
                    if (pending == null || pending.Length == 0) return 0f;
                    Rect r = pending[0];
                    int top = TexBboxTop(tex);
                    if (top < 0) return 0f;
                    float headTop, headH;
                    if (!HeadTopUnits(out headTop, out headH)) return 0f;
                    float contentTop = r.y + ((float)top / tex.height) * r.height;
                    float headTopPx = dollRect.y + dollRect.height / 2f + headTop * k;
                    float dev = contentTop - headTopPx;
                    float thr = (manual ? 0.25f : 0.10f) * rh;
                    if (Math.Abs(dev) < thr)
                    {
                        if (autoFixRuntimeCache.Count > 512) autoFixRuntimeCache.Clear();
                        AutoFixVal vz; vz.shiftPx = 0f; vz.scaleMul = 1f;
                        autoFixRuntimeCache[rtKey] = vz;
                        return 0f;
                    }
                    float shift = -(dev - Math.Sign(dev) * 0.05f * rh) * 0.5f;
                    bool vanillaRace = pawn != null && pawn.def != null && !RaceHasHairAddon(pawn.def);
                    if (vanillaRace) scaleMul = 1.05f;
                    if (Dolls.DebugOn)
                    {
                        Log.Message("[NHT hair auto] race=" + race + " tex=" + tex.width + "x" + tex.height
                            + " bboxTop=" + top + " dev=" + dev.ToString("F0") + " thr=" + thr.ToString("F0")
                            + " manual=" + manual + " shift=" + shift.ToString("F0"));
                    }
                    float frac = shift / rh;
                    st.hairAutoFix.Add(akey + "|" + frac.ToString("F4", System.Globalization.CultureInfo.InvariantCulture)
                        + "|" + scaleMul.ToString("F4", System.Globalization.CultureInfo.InvariantCulture));
                    st.Write();
                    if (Dolls.DebugOn)
                    {
                        Log.Message("[NHT hair auto] race=" + race + " tex=" + tex.width + "x" + tex.height
                            + " bboxTop=" + top + " contentTop=" + contentTop.ToString("F0")
                            + " headTop=" + headTopPx.ToString("F0") + " dev=" + dev.ToString("F0")
                            + " shift=" + shift.ToString("F0"));
                    }
                    AutoFixKey rtKey2 = new AutoFixKey(apid0, tex.GetInstanceID(), hairFit, Mathf.RoundToInt(rh * 10f), st.hairAutoFix.Count, HairTuning.Version, Dolls.CacheEpoch);
                    if (autoFixRuntimeCache.Count > 512) autoFixRuntimeCache.Clear();
                    AutoFixVal vn; vn.shiftPx = shift; vn.scaleMul = scaleMul;
                    autoFixRuntimeCache[rtKey2] = vn;
                    return shift;
                }
                catch (Exception) { return 0f; }
            }

            private static readonly Dictionary<Type, FieldInfo> extHairOffsetFieldByType = new Dictionary<Type, FieldInfo>();
            private static readonly Dictionary<Type, FieldInfo> extHairDrawSizeFieldByType = new Dictionary<Type, FieldInfo>();
            private static readonly Dictionary<Type, FieldInfo> extFrontHairPathFieldByType = new Dictionary<Type, FieldInfo>();
            private static readonly Dictionary<Type, FieldInfo> extBackHairPathFieldByType = new Dictionary<Type, FieldInfo>();

            private static FieldInfo CachedFirstField(Dictionary<Type, FieldInfo> cache, Type t, string n1, string n2, string n3)
            {
                FieldInfo f;
                if (cache.TryGetValue(t, out f)) return f;
                BindingFlags bf = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
                f = t.GetField(n1, bf);
                if (f == null && n2 != null) f = t.GetField(n2, bf);
                if (f == null && n3 != null) f = t.GetField(n3, bf);
                cache[t] = f;
                return f;
            }

            private static Vector2 ReadRaceHeadDrawSize(ThingDef raceDef)
            {
                if (raceDef == null) return Vector2.one;
                Vector2 cached;
                if (raceHeadDrawSizeCache.TryGetValue(raceDef, out cached)) return cached;
                Vector2 res = Vector2.one;
                try
                {
                    object ar = AlienSettings(raceDef);
                    if (ar != null)
                    {
                        FieldInfo gsF = DollPartReflection.CachedField(gsFieldByType, ar.GetType(), "generalSettings");
                        object gs = gsF == null ? null : gsF.GetValue(ar);
                        if (gs != null)
                        {
                            FieldInfo apgF = DollPartReflection.CachedField(apgFieldByType, gs.GetType(), "alienPartGenerator");
                            object apg = apgF == null ? null : apgF.GetValue(gs);
                            if (apg != null)
                            {
                                FieldInfo chF = DollPartReflection.CachedField(apgHeadDrawSizeFieldByType, apg.GetType(), "customHeadDrawSize");
                                if (chF != null)
                                {
                                    object hv = chF.GetValue(apg);
                                    if (hv is Vector2)
                                    {
                                        Vector2 v = (Vector2)hv;
                                        if (v.x > 0.01f && v.y > 0.01f) res = v;
                                    }
                                }
                            }
                        }
                    }
                }
                catch (Exception) { }
                raceHeadDrawSizeCache[raceDef] = res;
                return res;
            }

            private static VanillaHairExtInfo GetVanillaHairExtInfo(HairDef hd)
            {
                if (hd == null) return null;
                VanillaHairExtInfo cached;
                if (vanillaHairExtCache.TryGetValue(hd, out cached)) return cached;
                VanillaHairExtInfo info = null;
                try
                {
                    List<DefModExtension> exts = hd.modExtensions;
                    for (int i = 0; exts != null && i < exts.Count; i++)
                    {
                        DefModExtension ext = exts[i];
                        if (ext == null) continue;
                        Type et = ext.GetType();
                        FieldInfo offF = CachedFirstField(extHairOffsetFieldByType, et, "hairOffset", "southOffset", "offset");
                        FieldInfo dsF = CachedFirstField(extHairDrawSizeFieldByType, et, "drawSize", "hairScale", "scale");
                        FieldInfo fpF = CachedFirstField(extFrontHairPathFieldByType, et, "frontHairPath", "frontPath", null);
                        FieldInfo bpF = CachedFirstField(extBackHairPathFieldByType, et, "backHairPath", "backPath", null);
                        if (offF == null && dsF == null && fpF == null && bpF == null) continue;
                        if (info == null) info = new VanillaHairExtInfo();
                        if (offF != null && !info.hasOffset)
                        {
                            object ov = offF.GetValue(ext);
                            if (ov is Vector3)
                            {
                                Vector3 v3 = (Vector3)ov;
                                if (Math.Abs(v3.x) > 0.0005f || Math.Abs(v3.z) > 0.0005f)
                                {
                                    info.hasOffset = true;
                                    info.offsetX = v3.x;
                                    info.offsetZ = v3.z;
                                }
                            }
                            else if (ov is Vector2)
                            {
                                Vector2 v2 = (Vector2)ov;
                                if (Math.Abs(v2.x) > 0.0005f || Math.Abs(v2.y) > 0.0005f)
                                {
                                    info.hasOffset = true;
                                    info.offsetX = v2.x;
                                    info.offsetZ = v2.y;
                                }
                            }
                        }
                        if (dsF != null)
                        {
                            object dv = dsF.GetValue(ext);
                            if (dv is Vector2)
                            {
                                Vector2 v2 = (Vector2)dv;
                                if (v2.x > 0.01f && v2.y > 0.01f)
                                {
                                    info.scaleX = Mathf.Clamp(v2.x, 0.25f, 4f);
                                    info.scaleY = Mathf.Clamp(v2.y, 0.25f, 4f);
                                }
                            }
                            else if (dv is float)
                            {
                                float sf = (float)dv;
                                if (sf > 0.01f)
                                {
                                    float cs = Mathf.Clamp(sf, 0.25f, 4f);
                                    info.scaleX = cs;
                                    info.scaleY = cs;
                                }
                            }
                        }
                        if (fpF != null && string.IsNullOrEmpty(info.frontHairPath))
                        {
                            string fp = fpF.GetValue(ext) as string;
                            if (!string.IsNullOrEmpty(fp)) info.frontHairPath = fp;
                        }
                        if (bpF != null && string.IsNullOrEmpty(info.backHairPath))
                        {
                            string bp = bpF.GetValue(ext) as string;
                            if (!string.IsNullOrEmpty(bp)) info.backHairPath = bp;
                        }
                    }
                }
                catch (Exception) { }
                if (vanillaHairExtCache.Count > 512) vanillaHairExtCache.Clear();
                vanillaHairExtCache[hd] = info;
                return info;
            }

            private static void ApplyVanillaHairExtOffset(Pawn pawn, VanillaHairExtInfo ext, float sizePx, ref float cx, ref float cy, ref float w, ref float h)
            {
                if (ext == null) return;
                if (ext.hasOffset)
                {
                    Vector2 headScale = ReadRaceHeadDrawSize(pawn != null ? pawn.def : null);
                    float refWorldW = 1.5f * headScale.x;
                    float refWorldH = 1.5f * headScale.y;
                    if (refWorldW > 0.01f && Math.Abs(ext.offsetX) > 0.0005f)
                        cx += Mathf.Clamp(ext.offsetX / refWorldW, -1.5f, 1.5f) * sizePx;
                    if (refWorldH > 0.01f && Math.Abs(ext.offsetZ) > 0.0005f)
                        cy += Mathf.Clamp(-ext.offsetZ / refWorldH, -1.5f, 1.5f) * sizePx;
                }
                if (Math.Abs(ext.scaleX - 1f) > 0.001f) w *= ext.scaleX;
                if (Math.Abs(ext.scaleY - 1f) > 0.001f) h *= ext.scaleY;
            }

            private static Vector2 ReadAddonDrawSize(object ad)
            {
                if (ad == null) return Vector2.one;
                try
                {
                    FieldInfo df = DollPartReflection.CachedField(adDrawSizeFieldByType, ad.GetType(), "drawSize");
                    if (df != null)
                    {
                        object dv = df.GetValue(ad);
                        if (dv is Vector2)
                        {
                            Vector2 v = (Vector2)dv;
                            return new Vector2(v.x > 0.01f ? v.x : 1f, v.y > 0.01f ? v.y : 1f);
                        }
                    }
                }
                catch (Exception) { }
                return Vector2.one;
            }

            private static bool ReadAddonScaleWithPawn(object ad)
            {
                if (ad == null) return true;
                try
                {
                    FieldInfo sf = DollPartReflection.CachedField(adScaleWithPawnFieldByType, ad.GetType(), "scaleWithPawnDrawsize");
                    if (sf != null) return Convert.ToBoolean(sf.GetValue(ad));
                }
                catch (Exception) { }
                return true;
            }

            private static Vector3 EvalDirectionalSouthOffset(object dirOff, BodyTypeDef bodyType, HeadTypeDef headType)
            {
                if (dirOff == null) return Vector3.zero;
                try
                {
                    FieldInfo southF = DollPartReflection.CachedField(adSouthFieldByType, dirOff.GetType(), "south");
                    object south = southF == null ? null : southF.GetValue(dirOff);
                    if (south == null) return Vector3.zero;
                    Type st = south.GetType();
                    MethodInfo gm;
                    if (!rotOffGetOffsetMethodByType.TryGetValue(st, out gm))
                    {
                        gm = st.GetMethod("GetOffset", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
                            null, new Type[] { typeof(bool), typeof(BodyTypeDef), typeof(HeadTypeDef) }, null);
                        rotOffGetOffsetMethodByType[st] = gm;
                    }
                    if (gm != null)
                    {
                        object r = gm.Invoke(south, new object[] { false, bodyType, headType });
                        if (r is Vector3) return (Vector3)r;
                    }
                }
                catch (Exception) { }
                return Vector3.zero;
            }

            private static Vector3 ReadAddonSouthOffset(object ad, Pawn pawn)
            {
                if (ad == null) return Vector3.zero;
                try
                {
                    Type at = ad.GetType();
                    BodyTypeDef bt = (pawn != null && pawn.story != null && pawn.story.bodyType != null) ? pawn.story.bodyType : BodyTypeDefOf.Male;
                    HeadTypeDef ht = (pawn != null && pawn.story != null && pawn.story.headType != null) ? pawn.story.headType : HeadTypeDefOf.Skull;
                    FieldInfo defOffF = DollPartReflection.CachedField(adDefaultOffsetsFieldByType, at, "defaultOffsets");
                    object defOff = defOffF == null ? null : defOffF.GetValue(ad);
                    object dirOff = null;
                    if (pawn != null && pawn.gender == Gender.Female)
                    {
                        FieldInfo femF = DollPartReflection.CachedField(adFemaleOffsetsFieldByType, at, "femaleOffsets");
                        if (femF != null) dirOff = femF.GetValue(ad);
                    }
                    if (dirOff == null)
                    {
                        FieldInfo offF = DollPartReflection.CachedField(adOffsetsFieldByType, at, "offsets");
                        if (offF != null) dirOff = offF.GetValue(ad);
                    }
                    return EvalDirectionalSouthOffset(defOff, bt, ht) + EvalDirectionalSouthOffset(dirOff, bt, ht);
                }
                catch (Exception) { return Vector3.zero; }
            }

            private static RaceHairRefInfo GetRaceHairRefInfo(ThingDef raceDef, object apg, IList addons)
            {
                if (raceDef == null) return null;
                RaceHairRefInfo info;
                if (raceHairRefCache.TryGetValue(raceDef, out info)) return info;
                info = new RaceHairRefInfo();
                try
                {
                    if (apg != null)
                    {
                        FieldInfo chF = DollPartReflection.CachedField(apgHeadDrawSizeFieldByType, apg.GetType(), "customHeadDrawSize");
                        if (chF != null)
                        {
                            object hv = chF.GetValue(apg);
                            if (hv is Vector2)
                            {
                                Vector2 v = (Vector2)hv;
                                if (v.x > 0.01f && v.y > 0.01f) info.customHeadDrawSize = v;
                            }
                        }
                    }
                    int fallbackMainIdx = -1;
                    object fallbackMainAd = null;
                    for (int i = 0; addons != null && i < addons.Count; i++)
                    {
                        object ad = addons[i];
                        if (ad == null) continue;
                        string nm = BodyAddonNameOf(ad);
                        string pt = BodyAddonPathOf(ad);
                        if (pt.StartsWith("Dummy/", StringComparison.OrdinalIgnoreCase)
                            || pt.IndexOf("/Dummy/", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                        bool isAhoge = pt.IndexOf("Ahoge", StringComparison.OrdinalIgnoreCase) >= 0;
                        if (pt.IndexOf("Hair", StringComparison.OrdinalIgnoreCase) < 0 && !isAhoge) continue;
                        bool restricted = HasPositiveIdentityRestriction(ad);
                        if (isAhoge)
                        {
                            if (!restricted && info.refAhogeIdx < 0) { info.refAhogeIdx = i; info.refAhogeAddon = ad; }
                            continue;
                        }
                        if (IsHairBackKeyword(nm, pt))
                        {
                            if (!restricted && info.refBgIdx < 0) { info.refBgIdx = i; info.refBgAddon = ad; }
                            continue;
                        }
                        if (nm.IndexOf("highlight", StringComparison.OrdinalIgnoreCase) >= 0
                            || pt.IndexOf("highlight", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                        if (fallbackMainIdx < 0) { fallbackMainIdx = i; fallbackMainAd = ad; }
                        if (!restricted && info.refMainIdx < 0) { info.refMainIdx = i; info.refMainAddon = ad; }
                    }
                    if (info.refMainIdx < 0 && fallbackMainIdx >= 0)
                    {
                        info.refMainIdx = fallbackMainIdx;
                        info.refMainAddon = fallbackMainAd;
                    }
                }
                catch (Exception) { }
                raceHairRefCache[raceDef] = info;
                return info;
            }

            private static void ApplyRelativeHairGeometry(AddonMeta meta, int idx, object curAd, object refAd, int refIdx, Vector2 customHeadDrawSize, Pawn pawn)
            {
                if (meta == null || curAd == null || refAd == null || idx == refIdx) return;
                try
                {
                    Vector2 curDs = ReadAddonDrawSize(curAd);
                    Vector2 refDs = ReadAddonDrawSize(refAd);
                    bool curScalePawn = ReadAddonScaleWithPawn(curAd);
                    bool refScalePawn = ReadAddonScaleWithPawn(refAd);
                    Vector2 curHead = curScalePawn ? customHeadDrawSize : Vector2.one;
                    Vector2 refHead = refScalePawn ? customHeadDrawSize : Vector2.one;
                    float curWorldW = curDs.x * 1.5f * curHead.x;
                    float curWorldH = curDs.y * 1.5f * curHead.y;
                    float refWorldW = refDs.x * 1.5f * refHead.x;
                    float refWorldH = refDs.y * 1.5f * refHead.y;
                    if (refWorldW > 0.01f && refWorldH > 0.01f)
                    {
                        meta.relScaleX = Mathf.Clamp(curWorldW / refWorldW, 0.25f, 4f);
                        meta.relScaleY = Mathf.Clamp(curWorldH / refWorldH, 0.25f, 4f);
                        Vector3 curOff = ReadAddonSouthOffset(curAd, pawn);
                        Vector3 refOff = ReadAddonSouthOffset(refAd, pawn);
                        float dx = curOff.x - refOff.x;
                        float dz = curOff.z - refOff.z;
                        if (Math.Abs(dx) > 0.001f) meta.relOffFracX = Mathf.Clamp(dx / refWorldW, -1.5f, 1.5f);
                        if (Math.Abs(dz) > 0.001f) meta.relOffFracY = Mathf.Clamp(-dz / refWorldH, -1.5f, 1.5f);
                    }
                }
                catch (Exception) { }
            }

            private static AddonMeta ReadAddonMeta(object ad)
            {
                AddonMeta m = new AddonMeta();
                m.addon = ad;
                try
                {
                    Type at = ad.GetType();
                    FieldInfo ah = DollPartReflection.CachedField(adAlignFieldByType, at, "alignWithHead");
                    if (ah != null) m.alignHead = Convert.ToBoolean(ah.GetValue(ad));
                    FieldInfo ifb = DollPartReflection.CachedField(adInFrontFieldByType, at, "inFrontOfBody");
                    m.hasInFrontOfBody = ifb != null;
                    if (ifb != null) m.inFrontOfBody = Convert.ToBoolean(ifb.GetValue(ad));
                    FieldInfo offF = DollPartReflection.CachedField(adOffsetsFieldByType, at, "offsets");
                    object offs = offF == null ? null : offF.GetValue(ad);
                    if (offs != null)
                    {
                        FieldInfo southF = DollPartReflection.CachedField(adSouthFieldByType, offs.GetType(), "south");
                        object south = southF == null ? null : southF.GetValue(offs);
                        if (south != null)
                        {
                            FieldInfo lo = DollPartReflection.CachedField(adLayerOffFieldByType, south.GetType(), "layerOffset");
                            if (lo != null) m.layerOffset = Convert.ToSingle(lo.GetValue(south));
                        }
                    }
                }
                catch (Exception) { }
                return m;
            }

            private struct AddonPathKey : IEquatable<AddonPathKey>
            {
                public readonly int pawnId;
                public readonly int index;
                public readonly int variant;
                public readonly HairDef hairDef;
                public readonly BodyTypeDef bodyType;
                public readonly HeadTypeDef headType;
                public readonly Gender gender;
                public readonly DevelopmentalStage stage;
                public readonly int lifeStageIndex;
                public readonly int hediffSig;

                public AddonPathKey(int pawnId, int index, int variant, HairDef hairDef, BodyTypeDef bodyType, HeadTypeDef headType, Gender gender, DevelopmentalStage stage, int lifeStageIndex, int hediffSig)
                {
                    this.pawnId = pawnId;
                    this.index = index;
                    this.variant = variant;
                    this.hairDef = hairDef;
                    this.bodyType = bodyType;
                    this.headType = headType;
                    this.gender = gender;
                    this.stage = stage;
                    this.lifeStageIndex = lifeStageIndex;
                    this.hediffSig = hediffSig;
                }

                public bool Equals(AddonPathKey other)
                {
                    return pawnId == other.pawnId && index == other.index && variant == other.variant
                        && ReferenceEquals(hairDef, other.hairDef)
                        && ReferenceEquals(bodyType, other.bodyType)
                        && ReferenceEquals(headType, other.headType)
                        && gender == other.gender && stage == other.stage
                        && lifeStageIndex == other.lifeStageIndex
                        && hediffSig == other.hediffSig;
                }

                public override bool Equals(object obj) { return obj is AddonPathKey && Equals((AddonPathKey)obj); }

                public override int GetHashCode()
                {
                    unchecked
                    {
                        int h = pawnId;
                        h = (h * 397) ^ index;
                        h = (h * 397) ^ variant;
                        h = (h * 397) ^ (hairDef != null ? hairDef.GetHashCode() : 0);
                        h = (h * 397) ^ (bodyType != null ? bodyType.GetHashCode() : 0);
                        h = (h * 397) ^ (headType != null ? headType.GetHashCode() : 0);
                        h = (h * 397) ^ (int)gender;
                        h = (h * 397) ^ (int)stage;
                        h = (h * 397) ^ lifeStageIndex;
                        h = (h * 397) ^ hediffSig;
                        return h;
                    }
                }
            }

            private static readonly Dictionary<Type, MethodInfo> addonPathMethods = new Dictionary<Type, MethodInfo>();
            private static readonly Dictionary<Type, bool> addonPathArg2Nullable = new Dictionary<Type, bool>();
            private static readonly Dictionary<AddonPathKey, string> resolvedAddonPathCache = new Dictionary<AddonPathKey, string>();
            private static readonly object[] addonPathArgsBuf = new object[4];
            private static bool addonPathWarned;

            private static string ResolveAddonPath(Pawn pawn, int index, int variant)
            {
                try
                {
                    AddonMeta am;
                    if (cur == null || cur.meta == null || !cur.meta.TryGetValue(index, out am) || am.addon == null) return null;
                    Pawn_StoryTracker story = pawn != null ? pawn.story : null;
                    int lsIdx = (pawn != null && pawn.ageTracker != null) ? pawn.ageTracker.CurLifeStageIndex : 0;
                    int hSig = (ReferenceEquals(pawn, lastInitPawn) && lastInitSet != null) ? lastInitStateSig.HediffSig : ComputePawnAddonStateSig(pawn).HediffSig;
                    AddonPathKey pk = new AddonPathKey(
                        pawn != null ? pawn.thingIDNumber : -1,
                        index,
                        variant,
                        story != null ? story.hairDef : null,
                        story != null ? story.bodyType : null,
                        story != null ? story.headType : null,
                        pawn != null ? pawn.gender : Gender.None,
                        pawn != null ? pawn.DevelopmentalStage : DevelopmentalStage.Adult,
                        lsIdx,
                        hSig);
                    string cachedPath;
                    if (resolvedAddonPathCache.TryGetValue(pk, out cachedPath)) return cachedPath;

                    Type t = am.addon.GetType();
                    MethodInfo mi;
                    bool arg2Null = false;
                    if (!addonPathMethods.TryGetValue(t, out mi))
                    {
                        MethodInfo[] ms = t.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                        for (int i = 0; i < ms.Length; i++)
                        {
                            MethodInfo m = ms[i];
                            if (m.Name != "GetPath") continue;
                            ParameterInfo[] ps = m.GetParameters();
                            if (ps.Length == 4 && ps[0].ParameterType == typeof(Pawn))
                            {
                                mi = m;
                                arg2Null = ps[2].ParameterType == typeof(int?);
                                break;
                            }
                        }
                        addonPathMethods[t] = mi;
                        addonPathArg2Nullable[t] = arg2Null;
                    }
                    else
                    {
                        addonPathArg2Nullable.TryGetValue(t, out arg2Null);
                    }
                    if (mi == null) return null;
                    addonPathArgsBuf[0] = pawn;
                    addonPathArgsBuf[1] = variant;
                    addonPathArgsBuf[2] = arg2Null ? (object)(int?)variant : (object)variant;
                    addonPathArgsBuf[3] = null;
                    string resolved = mi.Invoke(am.addon, addonPathArgsBuf) as string;
                    addonPathArgsBuf[0] = null;
                    if (resolvedAddonPathCache.Count > 512) resolvedAddonPathCache.Clear();
                    resolvedAddonPathCache[pk] = resolved;
                    return resolved;
                }
                catch (Exception e)
                {
                    addonPathArgsBuf[0] = null;
                    if (!addonPathWarned)
                    {
                        addonPathWarned = true;
                        if (Dolls.DebugOn) Log.Warning("[NHT hair] addon path resolve failed: " + e.GetType().Name + " " + e.Message);
                    }
                    return null;
                }
            }

            /* 当前娃娃头部中心（NHT 娃娃坐标单位，相对娃娃中心） */
            private static bool headDeltaChecked;
            private static bool headDeltaValid;
            private static float headDeltaX, headDeltaY;

            private static bool HeadCenterDelta(out float dx, out float dy)
            {
                dx = 0f; dy = 0f;
                if (headDeltaChecked)
                {
                    if (headDeltaValid) { dx = headDeltaX; dy = headDeltaY; return true; }
                    return false;
                }
                headDeltaChecked = true;
                if (HeadCenterDeltaRaw(out dx, out dy))
                {
                    headDeltaX = dx; headDeltaY = dy; headDeltaValid = true;
                    return true;
                }
                return false;
            }

            private static bool HeadCenterDeltaRaw(out float dx, out float dy)
            {
                dx = 0f; dy = 0f;
                try
                {
                    HumanlikeDoll hd = (MissingPartRuntime.CurMainDoll as HumanlikeDoll)
                        ?? (curWidget != null ? MainDollOf(curWidget) : null);
                    DollBodyPartDef headDp = FindHeadPart(hd);
                    if (headDp == null) return false;
                    dx = headDp.position.x;
                    dy = headDp.position.y;
                    return true;
                }
                catch (Exception) { }
                return false;
            }

            private static readonly Dictionary<string, Vector2> refHeadCache = new Dictionary<string, Vector2>(StringComparer.Ordinal);
            private static readonly Dictionary<string, bool> refHeadMiss = new Dictionary<string, bool>(StringComparer.Ordinal);

            private static bool RefHead(string race, out float rx, out float ry)
            {
                rx = 0f; ry = 0f;
                if (string.IsNullOrEmpty(race)) return false;
                Vector2 cached;
                if (refHeadCache.TryGetValue(race, out cached)) { rx = cached.x; ry = cached.y; return true; }
                if (refHeadMiss.ContainsKey(race)) return false;
                try
                {
                    Dictionary<string, List<HumanlikeDoll>> map = Dolls.ByRace();
                    List<HumanlikeDoll> list = null;
                    string alias = Dolls.AliasRace(race);
                    if (map == null
                        || ((!map.TryGetValue(race, out list) || list == null || list.Count == 0)
                            && (string.IsNullOrEmpty(alias) || alias == race || !map.TryGetValue(alias, out list) || list == null || list.Count == 0)))
                    {
                        refHeadMiss[race] = true;
                        return false;
                    }
                    HumanlikeDoll pick = null;
                    int bestScore = int.MaxValue;
                    string bestDef = null;
                    for (int i = 0; i < list.Count; i++)
                    {
                        HumanlikeDoll d = list[i];
                        if (d == null) continue;
                        string bt = d.bodytype ?? "";
                        int score = (bt == "*" || bt.Length == 0) ? 0 : (bt == "Female" ? 1 : 2);
                        string dn = d.defName ?? "";
                        if (score < bestScore || (score == bestScore && string.CompareOrdinal(dn, bestDef ?? "") < 0))
                        {
                            bestScore = score; bestDef = dn; pick = d;
                        }
                    }
                    DollBodyPartDef headDp = FindHeadPart(pick);
                    if (headDp != null)
                    {
                        Vector2 v = headDp.position;
                        rx = v.x; ry = v.y;
                        refHeadCache[race] = v;
                        return true;
                    }
                }
                catch (Exception) { }
                refHeadMiss[race] = true;
                return false;
            }

            private static bool PathHasHairB(string pt)
            {
                int i = 0;
                while (true)
                {
                    i = pt.IndexOf("HairB", i, StringComparison.OrdinalIgnoreCase);
                    if (i < 0) return false;
                    bool leftOk = i == 0 || pt[i - 1] == '/' || pt[i - 1] == '_' || pt[i - 1] == '\\';
                    int j = i + 5;
                    bool rightOk = j >= pt.Length || char.IsDigit(pt[j]) || pt[j] == '.' || pt[j] == '_' || pt[j] == '/' || pt[j] == '\\';
                    if (leftOk && rightOk) return true;
                    i += 5;
                }
            }

            private static bool PathHasHairA(string pt)
            {
                return PathHasHairLetter(pt, 'A');
            }

            private static bool PathHasHairLetter(string pt, char letter)
            {
                string tag = "Hair" + letter;
                int i = 0;
                while (true)
                {
                    i = pt.IndexOf(tag, i, StringComparison.OrdinalIgnoreCase);
                    if (i < 0) return false;
                    bool leftOk = i == 0 || pt[i - 1] == '/' || pt[i - 1] == '_' || pt[i - 1] == '\\';
                    int j = i + tag.Length;
                    bool rightOk = j >= pt.Length || char.IsDigit(pt[j]) || pt[j] == '.' || pt[j] == '_' || pt[j] == '/' || pt[j] == '\\';
                    if (leftOk && rightOk) return true;
                    i += tag.Length;
                }
            }

            private static void InitAddons(ThingDef raceDef, Pawn pawn)
            {
                HairDef hd = (pawn == null || pawn.story == null) ? null : pawn.story.hairDef;
                List<int> activeVariants = AddonVariantsOf(pawn);
                int varHash = 17;
                if (activeVariants != null)
                {
                    for (int vi = 0; vi < activeVariants.Count; vi++)
                        varHash = unchecked(varHash * 31 + activeVariants[vi]);
                }
                else
                {
                    varHash = -1;
                }
                PawnAddonStateSig stateSig = ComputePawnAddonStateSig(pawn);
                bool headMissingNow = MissingPartRuntime.HeadMissing;
                if (pawn != null && ReferenceEquals(pawn, lastInitPawn) && ReferenceEquals(hd, lastInitHairDef)
                    && varHash == lastInitVarHash && headMissingNow == lastInitHeadMissing
                    && stateSig.Equals(lastInitStateSig) && lastInitSet != null)
                {
                    cur = lastInitSet;
                    return;
                }
                // 注意：这里不能在给 cur 赋值前提前 return。cur 是静态字段，提前返回会把上一个小人的数据串到当前帧
                AddonSetCacheKey cacheKey = new AddonSetCacheKey(
                    pawn != null ? pawn.thingIDNumber : -1, raceDef, hd, varHash, stateSig, headMissingNow);
                AddonSet cached;
                if (addonSets.TryGetValue(cacheKey, out cached))
                {
                    cur = cached;
                    lastInitPawn = pawn; lastInitHairDef = hd; lastInitVarHash = varHash;
                    lastInitStateSig = stateSig; lastInitHeadMissing = headMissingNow; lastInitSet = cached;
                    WriteHairMap(raceDef, cached);
                    return;
                }
                if (addonSets.Count >= 256) addonSets.Clear();
                cur = new AddonSet();
                addonSets[cacheKey] = cur;
                lastInitPawn = pawn; lastInitHairDef = hd; lastInitVarHash = varHash;
                lastInitStateSig = stateSig; lastInitHeadMissing = headMissingNow; lastInitSet = cur;
                try
                {
                    object ar = AlienSettings(raceDef);
                    if (ar == null) return;
                    FieldInfo gsF = DollPartReflection.CachedField(gsFieldByType, ar.GetType(), "generalSettings");
                    object gs = gsF == null ? null : gsF.GetValue(ar);
                    if (gs == null) return;
                    FieldInfo apgF = DollPartReflection.CachedField(apgFieldByType, gs.GetType(), "alienPartGenerator");
                    object apg = apgF == null ? null : apgF.GetValue(gs);
                    if (apg == null) return;
                    FieldInfo baF = DollPartReflection.CachedField(baFieldByType, apg.GetType(), "bodyAddons");
                    System.Collections.IList addons = baF == null ? null : baF.GetValue(apg) as System.Collections.IList;
                    if (addons == null) return;
                    RaceHairRefInfo refInfo = GetRaceHairRefInfo(raceDef, apg, addons);
                    for (int i = 0; i < addons.Count; i++)
                    {
                        // 负数=没有（例如女性发、Black 基因发在普通个体上），必须跳过，
                        // 否则第一层发会被选成 variant=-1，Draw 直接 return，宿主原生发又顶上来。
                        if (activeVariants != null && i < activeVariants.Count && activeVariants[i] < 0)
                        {
                            continue;
                        }
                        object ad = addons[i];
                        if (ad == null) continue;
                        string nm = BodyAddonNameOf(ad);
                        string pt = BodyAddonPathOf(ad);
                        if (!AddonCanDrawForPawn(ad, pawn, headMissingNow))
                        {
                            cur.skipped.Add(nm + " -> " + pt + " (CanDrawAddon=false)");
                            continue;
                        }
                        if (pt.StartsWith("Dummy/", StringComparison.OrdinalIgnoreCase)
                            || pt.IndexOf("/Dummy/", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            cur.skipped.Add(nm + " -> " + pt + " (dummy)");
                            continue;
                        }
                        AddonMeta meta = ReadAddonMeta(ad);
                        // t148：HAR 的 addonGraphics 已按 <conditions><HairType>… 过滤过，
                        // 这里以它为权威，避免把另一套发型的后层（例如 Viska 的 Hair2_mawei）当成主发。
                        bool isAhoge = pt.IndexOf("Ahoge", StringComparison.OrdinalIgnoreCase) >= 0;
                        if (pt.IndexOf("Hair", StringComparison.OrdinalIgnoreCase) < 0 && !isAhoge) continue;
                        if (isAhoge)
                        {
                            // 呆毛/额发：单独一层，画在头发之上；addonB/addonC 是同一套贴图的重复目录，只收一
                            string normAhoge = pt.Replace("/addonC/", "/addonB/");
                            string lowNm = nm.ToLowerInvariant();
                            bool dupAhoge = false;
                            for (int q = 0; q < cur.overPath.Count; q++)
                            {
                                if (string.Equals(cur.overPath[q].Replace("/addonC/", "/addonB/"), normAhoge, StringComparison.OrdinalIgnoreCase))
                                { dupAhoge = true; break; }
                                string n2 = cur.overNames[q];
                                if (n2 == lowNm)
                                { dupAhoge = true; break; }
                            }
                            if (!dupAhoge)
                            {
                                if (refInfo != null)
                                {
                                    object refAd = refInfo.refAhogeAddon ?? refInfo.refMainAddon;
                                    int refIdx = refInfo.refAhogeAddon != null ? refInfo.refAhogeIdx : refInfo.refMainIdx;
                                    ApplyRelativeHairGeometry(meta, i, ad, refAd, refIdx, refInfo.customHeadDrawSize, pawn);
                                }
                                cur.over.Add(i); cur.overPath.Add(pt); cur.overNames.Add(lowNm); cur.meta[i] = meta;
                            }
                            else { cur.skipped.Add(nm + " -> " + pt + " (duplicate ahoge)"); }
                            continue;
                        }
                        // 一次识别：HAR 的 layerOffset（<0 在后，>0 在前）
                        bool autoBack = meta.hasInFrontOfBody ? !meta.inFrontOfBody : meta.layerOffset < -0.001f;
                        bool autoFront = meta.layerOffset > 0.001f;
                        // 二次识别：命名/路径关键词（没有 layerOffset 的旧模组）
                        bool keyBack = IsHairBackKeyword(nm, pt);
                        bool isBg = keyBack;
                        if (!isBg && nm.IndexOf("hair", StringComparison.OrdinalIgnoreCase) < 0
                            && pt.IndexOf("Hair", StringComparison.OrdinalIgnoreCase) < 0) continue;
                        if (isBg)
                        {
                            // 后层一律在最底层画：第一个记成 bg；其它后层默认不画（可能又是另一套发型）
                            bool allLayersBg = (CustomDollsMod.Settings != null && CustomDollsMod.Settings.drawAllHairLayers);
                            bool thisA = PathHasHairA(pt);
                            bool thisB = PathHasHairB(pt);
                            bool bgIsA = cur.bg >= 0 && PathHasHairA(cur.bgPath);
                            if (refInfo != null)
                            {
                                object refAd = refInfo.refBgAddon ?? refInfo.refMainAddon;
                                int refIdx = refInfo.refBgAddon != null ? refInfo.refBgIdx : refInfo.refMainIdx;
                                ApplyRelativeHairGeometry(meta, i, ad, refAd, refIdx, refInfo.customHeadDrawSize, pawn);
                            }
                            if (!thisA && thisB && bgIsA)
                            {
                                // t118：已经有 A（后脑层）时，B（hairB / SideHair）作为侧层单独画，不再被丢弃
                                cur.side.Add(i); cur.sidePath.Add(pt); cur.meta[i] = meta;
                            }
                            else if (thisA && cur.bg >= 0 && PathHasHairB(cur.bgPath))
                            {
                                // 顺序反了：先把误当后层的 B 挪到侧层，A 才是后脑
                                cur.side.Add(cur.bg); cur.sidePath.Add(cur.bgPath);
                                cur.bg = i; cur.bgPath = pt; cur.meta[i] = meta;
                            }
                            else if (cur.bg < 0) { cur.bg = i; cur.bgPath = pt; cur.meta[i] = meta; }
                            else if (string.Equals(pt.Replace("/addonC/", "/addonB/"), cur.bgPath.Replace("/addonC/", "/addonB/"), StringComparison.OrdinalIgnoreCase))
                            {
                                // addonB/addonC 是同一套后层贴图的重复目录：只画一
                                cur.skipped.Add(nm + " -> " + pt + " (duplicate bg)");
                            }
                            else if (allLayersBg) { cur.backExtra.Add(i); cur.backExtraPath.Add(pt); cur.meta[i] = meta; }
                            else { cur.skipped.Add(nm + " -> " + pt); }
                        }
                        else
                        {
                            // milira highlight / BattleHighlight 是头部战斗高光，不是头发层，画出来会像第二根呆毛
                            if (nm.IndexOf("highlight", StringComparison.OrdinalIgnoreCase) >= 0
                                || pt.IndexOf("highlight", StringComparison.OrdinalIgnoreCase) >= 0)
                            {
                                cur.skipped.Add(nm + " -> " + pt + " (highlight, not hair)");
                                continue;
                            }
                            // 呆毛 / 高光：永远只算「附加层」，不能当主发（否则真发会被当成多余层丢掉）
                            bool small = nm.IndexOf("ahoge", StringComparison.OrdinalIgnoreCase) >= 0
                                      || nm.IndexOf("highlight", StringComparison.OrdinalIgnoreCase) >= 0
                                      || pt.IndexOf("ahoge", StringComparison.OrdinalIgnoreCase) >= 0
                                      || pt.IndexOf("highlight", StringComparison.OrdinalIgnoreCase) >= 0;
                            bool allLayers = (CustomDollsMod.Settings != null && CustomDollsMod.Settings.drawAllHairLayers);
                            if (refInfo != null)
                            {
                                ApplyRelativeHairGeometry(meta, i, ad, refInfo.refMainAddon, refInfo.refMainIdx, refInfo.customHeadDrawSize, pawn);
                            }
                            if (small)
                            {
                                if (allLayers || cur.extra.Count < 2) { cur.extra.Add(i); cur.extraPath.Add(pt); cur.meta[i] = meta; }
                                else { cur.skipped.Add(nm + " -> " + pt); }
                            }
                            else if (cur.main < 0)
                            {
                                // 第一层「正片头发」= 主发（前发 / 整头）
                                cur.main = i; cur.mainPath = pt; cur.meta[i] = meta;
                            }
                            else if (allLayers)
                            {
                                // 旧行为：其它发型也叠着
                                cur.extra.Add(i); cur.extraPath.Add(pt); cur.meta[i] = meta;
                            }
                            else
                            {
                                cur.skipped.Add(nm + " -> " + pt);
                            }
                        }
                    }
                    // t43：同时写一份到 Config/NHTCD_Debug.log（Player.log 的限流行为不变）
                    if (Dolls.DebugOn)
                    {
                        string hairKey = hd == null ? "" : (hd.defName ?? "");
                        string dbgKey = (raceDef == null ? "?" : raceDef.defName) + "|" + (pawn != null ? pawn.thingIDNumber.ToString() : "0") + "|" + hairKey;
                        StringBuilder dump = new StringBuilder("[NHT Custom Dolls] addon list:");
                        for (int i = 0; i < addons.Count; i++)
                        {
                            object ad2 = addons[i];
                            if (ad2 == null) continue;
                            dump.Append("\n  [" + i + "] " + BodyAddonNameOf(ad2) + " -> " + BodyAddonPathOf(ad2));
                        }
                        Dolls.LogDebug("addons:" + dbgKey, dump.ToString());
                        Dolls.LogDebug("addons:" + dbgKey + "|sum", "[NHT Custom Dolls] hair addons(" + dbgKey + "): main=" + cur.main + " bg=" + cur.bg
                        + " extra=" + cur.extra.Count + " over=" + cur.over.Count + " backExtra=" + cur.backExtra.Count
                        + " paths=" + cur.mainPath + " / " + cur.bgPath
                        + " 主发=" + (cur.mainPath ?? "-")
                        + " 附加=" + string.Join(", ", cur.extraPath.ToArray())
                        + (cur.skipped.Count > 0 ? " 跳过=" + string.Join(", ", cur.skipped.ToArray()) : ""));
                    }
                }
                catch (Exception) { }
                WriteHairMap(raceDef, cur);
            }



            internal static object FindAlienComp(Pawn p)
            {
                if (p == null) return null;
                if (ReferenceEquals(p, curPawn) && curAlienComp != null) return curAlienComp;
                if (p.AllComps == null) return null;
                for (int i = 0; i < p.AllComps.Count; i++)
                {
                    ThingComp c = p.AllComps[i];
                    if (c == null) continue;
                    if (alienCompType != null ? alienCompType.IsInstanceOfType(c) : c.GetType().Name == "AlienComp")
                        return c;
                }
                return null;
            }

            private static readonly Dictionary<Type, FieldInfo> addonGraphicsFieldByType = new Dictionary<Type, FieldInfo>();
            private static readonly Dictionary<Type, FieldInfo> graphicPathFieldByType = new Dictionary<Type, FieldInfo>();

            private static List<string> ActiveAddonPathsOf(Pawn pawn)
            {
                if (pawn == null || alienCompType == null) return null;
                try
                {
                    object c = FindAlienComp(pawn);
                    if (c == null) return null;
                    IList nodeProps = AlienNodePropsOf(c);
                    if (nodeProps != null && nodeProps.Count > 0)
                    {
                        List<string> npaths = new List<string>(nodeProps.Count);
                        for (int i = 0; i < nodeProps.Count; i++)
                        {
                            object ad; Graphic g; int idx;
                            ReadNodePropEntry(nodeProps[i], out ad, out g, out idx);
                            if (ad != null && !AddonCanDrawForPawn(ad, pawn, false)) continue;
                            string ap = (g != null && !string.IsNullOrEmpty(g.path)) ? g.path : BodyAddonPathOf(ad);
                            if (!string.IsNullOrEmpty(ap)) npaths.Add(ap);
                        }
                        return npaths;
                    }
                    FieldInfo agf = DollPartReflection.CachedField(addonGraphicsFieldByType, c.GetType(), "addonGraphics");
                    IList list = agf == null ? null : agf.GetValue(c) as IList;
                    if (list == null) return null;
                    List<string> paths = new List<string>(list.Count);
                    for (int i = 0; i < list.Count; i++)
                    {
                        object a = list[i];
                        if (a == null) continue;
                        FieldInfo pf = DollPartReflection.CachedField(graphicPathFieldByType, a.GetType(), "path");
                        string ap = pf == null ? null : pf.GetValue(a) as string;
                        if (!string.IsNullOrEmpty(ap)) paths.Add(ap);
                    }
                    return paths;
                }
                catch (Exception) { }
                return null;
            }

            // t153：该 pawn 的 HAR addonVariants（负数=该性别/基因下未激活）。
            internal static List<int> AddonVariantsOf(Pawn pawn)
            {
                if (pawn == null) return null;
                if (!looked) Lookup();
                if (alienCompType == null || addonVariantsField == null) return null;
                try
                {
                    object c = FindAlienComp(pawn);
                    return c == null ? null : (addonVariantsField.GetValue(c) as List<int>);
                }
                catch (Exception) { }
                return null;
            }

            // t153：把变体状态并入 InitAddons 缓存 key，避免男/女、基因变体共用同一张表。
            private static string AddonVariantSignature(Pawn pawn)
            {
                List<int> v = AddonVariantsOf(pawn);
                if (v == null || v.Count == 0) return "-";
                StringBuilder sb = new StringBuilder(v.Count * 3);
                for (int i = 0; i < v.Count; i++) { sb.Append(v[i]); sb.Append(','); }
                return sb.ToString();
            }
    }
}
