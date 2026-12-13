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
    // ------------------------------------------------------------------ helpers
    public static partial class Dolls
    {
        public const string Prefix = "atian.nht.customdolls";

        private static List<HumanlikeDoll> all;
        private static Dictionary<string, List<HumanlikeDoll>> byRace;

        public static CustomDollsSettings Settings
        {
            get { return CustomDollsMod.Settings; }
        }

        // v6：编辑器「默认开色彩」开关导出的种族——启动时从 colorOffRaces 移出一次并记入
        // colorDefaultOnDone；之后玩家在设置里手动关色彩不会被覆盖
        internal static void ApplyHairColorModeDefaults()
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return;
            List<HairColorModeDef> defs;
            try { defs = DefDatabase<HairColorModeDef>.AllDefsListForReading; }
            catch (Exception) { return; }
            if (defs == null || defs.Count == 0) return;
            if (st.colorDefaultOnDone == null) st.colorDefaultOnDone = new List<string>();
            if (st.colorOffRaces == null) st.colorOffRaces = new List<string>();
            bool changed = false;
            foreach (HairColorModeDef def in defs)
            {
                if (def == null || !def.defaultColorOn || string.IsNullOrEmpty(def.race)) continue;
                string race = def.race.Trim();
                if (race.Length == 0 || st.colorDefaultOnDone.Contains(race)) continue;
                st.colorDefaultOnDone.Add(race);
                st.colorOffRaces.Remove(race);
                changed = true;
            }
            if (changed)
            {
                HairTuning.InvalidateIndex();
                st.Write();
            }
        }

        /// <summary>调试模式：只影响日志，不影响任何绘制行为</summary>
        public static bool DebugOn
        {
            get { return CustomDollsMod.Settings != null && CustomDollsMod.Settings.debug; }
        }

        /* t10-P13：统一限流入口。所有「每帧可能触发」的日志都必须走这里。
           - 同一个 key 只打一次；全局硬上限 200 条，超过后只留一条 [NHT log] muted 提示
           - 调用点先用 Dolls.DebugOn 短路，debug 关闭时不拼 key、不拼字符串
           - 一次性关键日志（[NHT halo]、[NHT color] restore、灰度回退）不走这里，避免被限流吞掉 */
        private const int LogCap = 200;
        private static readonly List<string> logKeys = new List<string>();
        private static int logCount;
        private static bool logMuted;

        public static int ArmorMirrorBodyPart = -1;
        // 护甲图标在 Postfix 里必须用这份数据，否则 read 到的 def 可能已被还原（镜像状态下 pos/width 回到原值）。
        public static readonly Dictionary<string, Vector3> ArmorDrawn = new Dictionary<string, Vector3>();

        public static bool LogOnce(string key)
        {
            if (!DebugOn || logMuted) return false;
            if (logCount >= LogCap)
            {
                logMuted = true;
                Log.Warning("[NHT log] muted (cap reached) after " + LogCap + " debug lines");
                return false;
            }
            if (key != null)
            {
                if (logKeys.Contains(key)) return false;
                logKeys.Add(key);
            }
            logCount++;
            return true;
        }

        /* t43：统一调试日志入口 =「文件通道 + 原 Player.log 通道」。
           - 文件通道有自己的去重键与更宽的名额（4000 条），不受 Player.log 的 200 条上限影响；
           - Player.log 仍走 LogOnce（同一 key 只一次、200 条上限），行为与 t38 之后完全一致；
           - debug 关闭时立刻 return，不拼 key、不建文件。 */
        private static readonly List<string> fileKeys = new List<string>();
        private const int FileEntryCap = 4000;
        private static int fileCount;
        private static bool fileMuted;

        /* t47-F5：ExposeData 的 PostLoadInit 阶段 CustomDollsMod.Settings 还是 null，LogDebug 会直接返回，
           所以把「需要补报 color:restore」记下来，等 Bootstrap（Settings 已就绪）再补一条。 */
        internal static bool PendingColorRestore;

        /* t47：只写文件通道、不碰 Player.log 的入口（halo 需要「Player.log 只第一条、文件全量」） */
        public static void LogDebugFile(string key, string msg)
        {
            if (!DebugOn || msg == null) return;
            if (Settings != null && Settings.debugLogToFile && !fileMuted)
            {
                string k = key ?? msg;
                if (!fileKeys.Contains(k))
                {
                    if (fileCount < FileEntryCap)
                    {
                        fileKeys.Add(k);
                        fileCount++;
                        DbgFile.Write(msg);
                    }
                    else
                    {
                        // 名额用尽：只留一条提示，之后本会话不再写文件
                        fileMuted = true;
                        DbgFile.Write("[NHTCD] debug log entry cap reached (" + FileEntryCap + ")");
                    }
                }
            }
        }

        public static void LogDebug(string key, string msg)
        {
            if (!DebugOn || msg == null) return;
            LogDebugFile(key, msg);
            if (LogOnce(key)) Log.Message(msg);
        }

        private struct HandOverrideKey : IEquatable<HandOverrideKey>
        {
            public readonly string race;
            public readonly string doll;
            public readonly string part;

            public HandOverrideKey(string race, string doll, string part)
            {
                this.race = race ?? "";
                this.doll = doll ?? "";
                this.part = part ?? "";
            }

            public bool Equals(HandOverrideKey other)
            {
                return string.Equals(race, other.race, StringComparison.Ordinal)
                    && string.Equals(doll, other.doll, StringComparison.Ordinal)
                    && string.Equals(part, other.part, StringComparison.Ordinal);
            }

            public override bool Equals(object obj) { return obj is HandOverrideKey && Equals((HandOverrideKey)obj); }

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

        private struct RacePartKey : IEquatable<RacePartKey>
        {
            public readonly string race;
            public readonly string part;

            public RacePartKey(string race, string part)
            {
                this.race = race ?? "";
                this.part = part ?? "";
            }

            public bool Equals(RacePartKey other)
            {
                return string.Equals(race, other.race, StringComparison.Ordinal)
                    && string.Equals(part, other.part, StringComparison.Ordinal);
            }

            public override bool Equals(object obj) { return obj is RacePartKey && Equals((RacePartKey)obj); }

            public override int GetHashCode()
            {
                unchecked { return (race.GetHashCode() * 397) ^ part.GetHashCode(); }
            }
        }

        private struct RaceBodyKey : IEquatable<RaceBodyKey>
        {
            public readonly string race;
            public readonly string body;

            public RaceBodyKey(string race, string body)
            {
                this.race = race ?? "";
                this.body = body ?? "";
            }

            public bool Equals(RaceBodyKey other)
            {
                return string.Equals(race, other.race, StringComparison.Ordinal)
                    && string.Equals(body, other.body, StringComparison.Ordinal);
            }

            public override bool Equals(object obj) { return obj is RaceBodyKey && Equals((RaceBodyKey)obj); }

            public override int GetHashCode()
            {
                unchecked { return (race.GetHashCode() * 397) ^ body.GetHashCode(); }
            }
        }

        internal static int CacheEpoch;

        private static Dictionary<HandOverrideKey, NhtHandPartOverride> handOverrideCache;
        private static Dictionary<RacePartKey, List<NhtHandPartOverride>> handOverrideByRacePart;

        // t128：没有导出任何 NhtHandPartOverride 时，两只手/脚钩子必须完全不介入。
        private static int handOverrideCount = -1;
        public static bool HasHandOverrides()
        {
            if (handOverrideCount < 0)
            {
                int n = 0;
                try { n = DefDatabase<NhtHandPartOverride>.AllDefsListForReading.Count; } catch (Exception) { n = 0; }
                handOverrideCount = n;
            }
            return handOverrideCount > 0;
        }

        public static NhtHandPartOverride HandOverrideFor(string race, string doll, string part)
        {
            if (string.IsNullOrEmpty(race) || string.IsNullOrEmpty(doll) || string.IsNullOrEmpty(part)) return null;
            race = AliasRace(race);
            if (handOverrideCache == null)
            {
                handOverrideCache = new Dictionary<HandOverrideKey, NhtHandPartOverride>();
                handOverrideByRacePart = new Dictionary<RacePartKey, List<NhtHandPartOverride>>();
                try
                {
                    List<NhtHandPartOverride> defs = DefDatabase<NhtHandPartOverride>.AllDefsListForReading;
                    for (int i = 0; defs != null && i < defs.Count; i++)
                    {
                        NhtHandPartOverride d = defs[i];
                        if (d == null || string.IsNullOrEmpty(d.race) || string.IsNullOrEmpty(d.part)) continue;
                        handOverrideCache[new HandOverrideKey(d.race, d.doll, d.part)] = d;
                        RacePartKey rp = new RacePartKey(d.race, d.part);
                        List<NhtHandPartOverride> list;
                        if (!handOverrideByRacePart.TryGetValue(rp, out list))
                        {
                            list = new List<NhtHandPartOverride>();
                            handOverrideByRacePart[rp] = list;
                        }
                        list.Add(d);
                    }
                }
                catch (Exception) { }
            }
            NhtHandPartOverride v;
            if (handOverrideCache.TryGetValue(new HandOverrideKey(race, doll, part), out v)) return v;
            // t128：导出的 doll 名与运行时娃娃名可能不一致（HandDoll / HandsDoll 等）。
            List<NhtHandPartOverride> cands;
            if (handOverrideByRacePart != null && handOverrideByRacePart.TryGetValue(new RacePartKey(race, part), out cands) && cands != null && cands.Count == 1)
                return cands[0];
            return null;
        }

        public static bool HasHandOverrideForRacePart(string race, string part)
        {
            if (string.IsNullOrEmpty(race) || string.IsNullOrEmpty(part)) return false;
            race = AliasRace(race);
            if (handOverrideCache == null) HandOverrideFor(race, "HandDoll", part); // 触发懒建
            List<NhtHandPartOverride> cands;
            return handOverrideByRacePart != null
                && handOverrideByRacePart.TryGetValue(new RacePartKey(race, part), out cands)
                && cands != null && cands.Count > 0;
        }

        internal static void InvalidateBodyCaches()
        {
            bodyAliasList = null;
            normBodyNameCache = null;
            normBodyByRaceCache = null;
            stripBodyForDollCache = null;
            CacheEpoch++;
            ClearPickCache();
        }

        internal static void ClearPickCache()
        {
            lastPickFrame = -1;
            lastPickPawn = null;
            lastPickResult = null;
        }

        public static void Invalidate()
        {
            all = null;
            byRace = null;
            knownDollBodyTypes = null;
            knownDollBodyTypesIgnoreCase = null;
            raceAliasCache = null;
            handOverrideCache = null;
            handOverrideByRacePart = null;
            handOverrideCount = -1;
            vanillaCache = null;
            InvalidateBodyCaches();
            Bootstrap.ClearRemapCache();
            // 同时让 UseFit 重新读取开关/按小人保存的覆盖值，
            // 否则关同步、开自定义坐标后滑块写入的新值不会生效（非 HAR 尤其明显）
            Bootstrap.ResetFitCache();
        }

        private static Dictionary<string, bool> knownDollBodyTypes;
        private static Dictionary<string, bool> knownDollBodyTypesIgnoreCase;

        private static void Build()
        {
            all = new List<HumanlikeDoll>();
            byRace = new Dictionary<string, List<HumanlikeDoll>>();
            knownDollBodyTypes = new Dictionary<string, bool>(StringComparer.Ordinal);
            knownDollBodyTypesIgnoreCase = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            List<HumanlikeDoll> defs = DefDatabase<HumanlikeDoll>.AllDefsListForReading;
            for (int i = 0; i < defs.Count; i++)
            {
                HumanlikeDoll d = defs[i];
                if (d == null) continue;
                all.Add(d);
                if (!string.IsNullOrEmpty(d.bodytype))
                {
                    knownDollBodyTypes[d.bodytype] = true;
                    knownDollBodyTypesIgnoreCase[d.bodytype] = true;
                }
                string key = string.IsNullOrEmpty(d.xenotype) ? "*" : d.xenotype;
                if (key == "*") continue;
                List<HumanlikeDoll> list;
                if (!byRace.TryGetValue(key, out list))
                {
                    list = new List<HumanlikeDoll>();
                    byRace[key] = list;
                }
                list.Add(d);
            }
        }

        private static void Ensure()
        {
            if (all == null || byRace == null) Build();
        }

        /// <summary>race defName -> the dolls that declare it as their xenotype</summary>
        public static Dictionary<string, List<HumanlikeDoll>> ByRace()
        {
            Ensure();
            return byRace;
        }

        /// <summary>NHT 自带的原版体型娃娃（Male / Female / Fat / Hulk / Kid），按 defName 去重</summary>
        private static List<HumanlikeDoll> vanillaCache;
        public static List<HumanlikeDoll> Vanilla()
        {
            if (vanillaCache != null) return vanillaCache;
            Ensure();
            vanillaCache = new List<HumanlikeDoll>();
            List<string> seen = new List<string>();
            for (int i = 0; i < all.Count; i++)
            {
                HumanlikeDoll d = all[i];
                if (d == null || string.IsNullOrEmpty(d.defName)) continue;
                string xen = d.xenotype;
                bool isBase = string.IsNullOrEmpty(xen) || xen == "*" || xen == "NHT_KidKidKid";
                if (!isBase) continue;
                bool dup = false;
                for (int k = 0; k < seen.Count; k++)
                {
                    if (string.Equals(seen[k], d.defName, StringComparison.OrdinalIgnoreCase)) { dup = true; break; }
                }
                if (dup) continue;
                seen.Add(d.defName);
                vanillaCache.Add(d);
            }
            List<string> order = new List<string> { "Male", "Female", "Fat", "Hulk" };
            vanillaCache.Sort(delegate (HumanlikeDoll a, HumanlikeDoll b)
            {
                int ia = order.IndexOf(a.defName), ib = order.IndexOf(b.defName);
                if (ia < 0) ia = 99;
                if (ib < 0) ib = 99;
                if (ia != ib) return ia.CompareTo(ib);
                return string.Compare(a.defName, b.defName, StringComparison.OrdinalIgnoreCase);
            });
            return vanillaCache;
        }

        /// <summary>NHT 自带的「基础体型」xenotype 标记（Kid 等），它们不是种族</summary>
        public static bool IsBaseXenotype(string xen)
        {
            return string.IsNullOrEmpty(xen) || xen == "*" || xen == "NHT_KidKidKid";
        }

        public static List<HumanlikeDoll> ForRace(string race)
        {
            Ensure();
            List<HumanlikeDoll> list;
            if (race != null && byRace.TryGetValue(race, out list)) return list;
            // t70：同模组种族映射（RaceAliasDef: from → to），让未单独作画的种族复用目标种族的娃娃
            string target = RaceAliasTarget(race);
            if (target != null && byRace.TryGetValue(target, out list)) return list;
            return null;
        }

        /// <summary>t70：种族映射缓存（from → to），首次使用时从 DefDatabase 构建</summary>
        private static Dictionary<string, string> raceAliasCache;

        /// <summary>t70b：把种族名解析成它映射到的目标种族（无映射时原样返回）</summary>
        public static string AliasRace(string race)
        {
            string t = RaceAliasTarget(race);
            return string.IsNullOrEmpty(t) ? race : t;
        }

        /// <summary>t148：编辑器「整体缩放」导出的每种族缩放；RJW 等外部部位用它对齐。</summary>
        private static Dictionary<string, float> dollScaleCache;

        public static float DollScaleFor(string race)
        {
            if (string.IsNullOrEmpty(race)) return 1f;
            if (dollScaleCache == null)
            {
                dollScaleCache = new Dictionary<string, float>(StringComparer.OrdinalIgnoreCase);
                try
                {
                    List<DollScaleDef> defs = DefDatabase<DollScaleDef>.AllDefsListForReading;
                    for (int i = 0; defs != null && i < defs.Count; i++)
                    {
                        DollScaleDef d = defs[i];
                        if (d == null || string.IsNullOrEmpty(d.race) || d.race == "*") continue;
                        float s = d.scale <= 0f ? 1f : d.scale;
                        if (s < 0.1f) s = 0.1f;
                        if (s > 3f) s = 3f;
                        dollScaleCache[d.race] = s;
                    }
                }
                catch (Exception) { }
            }
            string key = AliasRace(race);
            float v;
            if (key != null && dollScaleCache.TryGetValue(key, out v)) return v;
            return 1f;
        }

        private static string RaceAliasTarget(string race)
        {
            if (string.IsNullOrEmpty(race)) return null;
            if (raceAliasCache == null)
            {
                Ensure();
                raceAliasCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                // dollName -> 规范种族/异种 key（d.xenotype），供 RaceAliasDef 目标兜底与 ColorVariantDef 异种自动关联共用
                Dictionary<string, string> dollToRace = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; all != null && i < all.Count; i++)
                {
                    HumanlikeDoll d = all[i];
                    if (d == null || string.IsNullOrEmpty(d.defName)) continue;
                    string dk = d.xenotype;
                    if (IsBaseXenotype(dk) || string.Equals(dk, "Baseliner", StringComparison.OrdinalIgnoreCase)) continue;
                    if (!dollToRace.ContainsKey(d.defName)) dollToRace[d.defName] = dk;
                }
                try
                {
                    List<RaceAliasDef> defs = DefDatabase<RaceAliasDef>.AllDefsListForReading;
                    for (int i = 0; defs != null && i < defs.Count; i++)
                    {
                        RaceAliasDef a = defs[i];
                        if (a == null || string.IsNullOrEmpty(a.from) || string.IsNullOrEmpty(a.to)) continue;
                        if (byRace != null && byRace.ContainsKey(a.from)) continue;
                        string to = a.to;
                        string resolved;
                        if ((byRace == null || !byRace.ContainsKey(to)) && dollToRace.TryGetValue(to, out resolved))
                            to = resolved;
                        if (!raceAliasCache.ContainsKey(a.from)) raceAliasCache[a.from] = to;
                    }
                }
                catch (Exception) { }
                // 单画布多异种自动关联：若 ColorVariantDef 为某个未单独建娃娃的异种定义了换图，
                // 且其部位归属于某个异种/种族娃娃，自动将该异种映射到该娃娃所属异种（绝不抢占独立娃娃或显式 RaceAliasDef）
                try
                {
                    List<ColorVariantDef> cvs = DefDatabase<ColorVariantDef>.AllDefsListForReading;
                    if (cvs != null && cvs.Count > 0 && dollToRace.Count > 0)
                    {
                        Dictionary<string, string> partToDoll = null;
                        for (int i = 0; i < cvs.Count; i++)
                        {
                            ColorVariantDef v = cvs[i];
                            if (v == null || string.IsNullOrEmpty(v.xenotype)) continue;
                            string vx = v.xenotype;
                            if (IsBaseXenotype(vx) || string.Equals(vx, "Baseliner", StringComparison.OrdinalIgnoreCase)) continue;
                            if ((byRace != null && byRace.ContainsKey(vx)) || raceAliasCache.ContainsKey(vx)) continue;
                            if (v.parts == null || v.parts.Count == 0) continue;
                            if (partToDoll == null)
                            {
                                partToDoll = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                                List<DollBodyPartDef> dps = DefDatabase<DollBodyPartDef>.AllDefsListForReading;
                                for (int pi = 0; dps != null && pi < dps.Count; pi++)
                                {
                                    DollBodyPart bp = dps[pi] as DollBodyPart;
                                    if (bp != null && !string.IsNullOrEmpty(bp.defName) && !string.IsNullOrEmpty(bp.dollName))
                                        partToDoll[bp.defName] = bp.dollName;
                                }
                            }
                            for (int pi = 0; pi < v.parts.Count; pi++)
                            {
                                ColorVariantPart vp = v.parts[pi];
                                if (vp == null || string.IsNullOrEmpty(vp.part)) continue;
                                string dn, target;
                                if (partToDoll.TryGetValue(vp.part, out dn)
                                    && dollToRace.TryGetValue(dn, out target)
                                    && !string.IsNullOrEmpty(target)
                                    && !string.Equals(target, vx, StringComparison.OrdinalIgnoreCase))
                                {
                                    raceAliasCache[vx] = target;
                                    break;
                                }
                            }
                        }
                    }
                }
                catch (Exception) { }
            }
            string toOut;
            return raceAliasCache.TryGetValue(race, out toOut) ? toOut : null;
        }

        /// <summary>
        /// 小人的有效种族/异种 key：
        /// 普通种族返回 pawn.def.defName；
        /// Human 且拥有非基础异种且该异种命中自定义娃娃时，返回经别名折算后的规范异种 key，
        /// 使 Biotech 异种的发型参数、控制面板与部位微调与原版 Human 彻底隔离且同系亚种共享。
        /// </summary>
        public static string EffectiveRaceKey(Pawn pawn)
        {
            if (pawn == null || pawn.def == null) return null;
            string race = pawn.def.defName;
            if (string.Equals(race, "Human", StringComparison.OrdinalIgnoreCase))
            {
                string xen = XenotypeOf(pawn);
                if (!IsBaseXenotype(xen) && !string.Equals(xen, "Baseliner", StringComparison.OrdinalIgnoreCase))
                {
                    List<HumanlikeDoll> xl = ForRace(xen);
                    if (xl != null && xl.Count > 0)
                    {
                        string aliased = AliasRace(xen);
                        return string.IsNullOrEmpty(aliased) ? xen : aliased;
                    }
                }
            }
            return race;
        }

        public static string GenderOf(Pawn pawn)
        {
            if (pawn == null || pawn.gender == Gender.None) return "None";
            return pawn.gender == Gender.Male ? "Male" : "Female";
        }

        public static string BodyOf(Pawn pawn)
        {
            try
            {
                if (pawn != null && pawn.story != null && pawn.story.bodyType != null)
                {
                    return pawn.story.bodyType.defName;
                }
            }
            catch (Exception) { }
            return "*";
        }

        private static List<BodyAliasDef> bodyAliasList;
        private static Dictionary<string, string> normBodyNameCache;
        private static Dictionary<RaceBodyKey, string> normBodyByRaceCache;
        private static Dictionary<RaceBodyKey, string> stripBodyForDollCache;

        private static List<BodyAliasDef> GetBodyAliases()
        {
            if (bodyAliasList == null)
            {
                try { bodyAliasList = DefDatabase<BodyAliasDef>.AllDefsListForReading; }
                catch (Exception) { bodyAliasList = new List<BodyAliasDef>(); }
            }
            return bodyAliasList;
        }

        public static BodyAliasDef FindAlias(string race, string body)
        {
            if (string.IsNullOrEmpty(body)) return null;
            try
            {
                List<BodyAliasDef> aliases = GetBodyAliases();
                if (aliases == null || aliases.Count == 0) return null;
                for (int i = 0; i < aliases.Count; i++)
                {
                    BodyAliasDef a = aliases[i];
                    if (a == null || string.IsNullOrEmpty(a.fromBody) || a.fromBody != body) continue;
                    if (string.IsNullOrEmpty(a.toBody)) continue;
                    if (!string.IsNullOrEmpty(race) && !string.IsNullOrEmpty(a.race) && a.race != "*" && a.race != race) continue;
                    return a;
                }
            }
            catch (Exception) { }
            return null;
        }

        public static string NormalizeBodyName(string body)
        {
            if (string.IsNullOrEmpty(body) || body == "*") return body;
            if (normBodyNameCache == null) normBodyNameCache = new Dictionary<string, string>(StringComparer.Ordinal);
            string cached;
            if (normBodyNameCache.TryGetValue(body, out cached)) return cached;
            string res = body;
            try
            {
                BodyAliasDef alias = FindAlias(null, body);
                if (alias != null)
                {
                    res = alias.toBody;
                }
                else
                {
                    Ensure();
                    // 已有精确形态的 Doll 时不走别名（允许以后为附加形态单独建画布）
                    if (knownDollBodyTypes != null && knownDollBodyTypes.ContainsKey(body))
                    {
                        res = body;
                    }
                    else
                    {
                        List<string> suffixes = (Settings != null && Settings.bodyAliasSuffixes != null)
                            ? Settings.bodyAliasSuffixes : null;
                        if (suffixes != null && suffixes.Count > 0)
                        {
                            for (int i = 0; i < suffixes.Count; i++)
                            {
                                string suf = suffixes[i];
                                if (string.IsNullOrEmpty(suf) || !body.EndsWith(suf, StringComparison.OrdinalIgnoreCase)) continue;
                                string cand = body.Substring(0, body.Length - suf.Length);
                                if (string.IsNullOrEmpty(cand)) continue;
                                if (knownDollBodyTypes != null && knownDollBodyTypes.ContainsKey(cand))
                                {
                                    res = cand;
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            catch (Exception) { res = body; }
            if (normBodyNameCache.Count > 512) normBodyNameCache.Clear();
            normBodyNameCache[body] = res;
            return res;
        }

        public static string NormalizeBody(string race, string body)
        {
            if (string.IsNullOrEmpty(body) || body == "*") return body;
            if (normBodyByRaceCache == null) normBodyByRaceCache = new Dictionary<RaceBodyKey, string>();
            RaceBodyKey rk = new RaceBodyKey(race, body);
            string cached;
            if (normBodyByRaceCache.TryGetValue(rk, out cached)) return cached;
            string res = body;
            try
            {
                BodyAliasDef alias = FindAlias(race, body);
                if (alias != null)
                {
                    res = alias.toBody;
                }
                else
                {
                    string norm = NormalizeBodyName(body);
                    if (norm != body)
                    {
                        res = norm;
                    }
                    else
                    {
                        List<HumanlikeDoll> list = ForRace(race);
                        List<string> suffixes = (Settings != null && Settings.bodyAliasSuffixes != null) ? Settings.bodyAliasSuffixes : null;
                        if (list != null && list.Count > 0 && suffixes != null && suffixes.Count > 0)
                        {
                            for (int i = 0; i < suffixes.Count; i++)
                            {
                                string suf = suffixes[i];
                                if (string.IsNullOrEmpty(suf) || !body.EndsWith(suf, StringComparison.OrdinalIgnoreCase)) continue;
                                string cand = body.Substring(0, body.Length - suf.Length);
                                for (int k = 0; k < list.Count; k++)
                                {
                                    HumanlikeDoll d = list[k];
                                    string db = string.IsNullOrEmpty(d.bodytype) ? "*" : d.bodytype;
                                    if (db == cand) { res = cand; break; }
                                }
                                if (res != body) break;
                            }
                        }
                    }
                }
            }
            catch (Exception) { res = body; }
            if (normBodyByRaceCache.Count > 512) normBodyByRaceCache.Clear();
            normBodyByRaceCache[rk] = res;
            return res;
        }

        public static readonly string[] NhtBodyScopes = new string[] { "Male", "Female", "Fat", "Hulk", "Kid" };

        public static string BucketFor(string body, string gender)
        {
            if (string.Equals(body, "Kid", StringComparison.OrdinalIgnoreCase)
                || string.Equals(body, "Child", StringComparison.OrdinalIgnoreCase)
                || string.Equals(body, "Baby", StringComparison.OrdinalIgnoreCase))
                return "Kid";
            if (string.Equals(body, "Fat", StringComparison.OrdinalIgnoreCase)) return "Fat";
            if (string.Equals(body, "Hulk", StringComparison.OrdinalIgnoreCase)) return "Hulk";
            if (string.Equals(body, "Male", StringComparison.OrdinalIgnoreCase)) return "Male";
            if (string.Equals(body, "Female", StringComparison.OrdinalIgnoreCase)) return "Female";
            if (string.Equals(gender, "Male", StringComparison.OrdinalIgnoreCase)) return "Male";
            return "Female";
        }

        public static string BodyBucketOf(Pawn pawn)
        {
            try
            {
                if (pawn != null)
                {
                    DevelopmentalStage ds = pawn.DevelopmentalStage;
                    if (ds == DevelopmentalStage.Child || ds == DevelopmentalStage.Baby || ds == DevelopmentalStage.Newborn)
                        return "Kid";
                }
            }
            catch (Exception) { }
            return BucketFor(BodyOf(pawn), GenderOf(pawn));
        }

        public static string Key(string race, string gender, string body)
        {
            return race + "|" + gender + "|" + body;
        }

        public static string GetRule(string race, string gender, string body)
        {
            if (Settings == null || Settings.rules == null || Settings.rules.Count == 0) return null;
            string v;
            if (Settings.rules.TryGetValue(Key(race, gender, body), out v) && !string.IsNullOrEmpty(v)) return v;
            if (Settings.rules.TryGetValue(Key(race, gender, "*"), out v) && !string.IsNullOrEmpty(v)) return v;
            if (Settings.rules.TryGetValue(Key(race, "*", body), out v) && !string.IsNullOrEmpty(v)) return v;
            if (Settings.rules.TryGetValue(Key(race, "*", "*"), out v) && !string.IsNullOrEmpty(v)) return v;
            return null;
        }

        public static string GetExactRule(string race, string gender, string body)
        {
            if (Settings == null || Settings.rules == null || Settings.rules.Count == 0) return null;
            string v;
            if (Settings.rules.TryGetValue(Key(race, gender, body), out v) && !string.IsNullOrEmpty(v)) return v;
            return null;
        }

        public static string GetRuleForBucket(string race, string gender, string body, string bucket)
        {
            if (Settings == null || Settings.rules == null || Settings.rules.Count == 0) return null;
            string v;
            if (!string.IsNullOrEmpty(body) && body != "*")
            {
                if (Settings.rules.TryGetValue(Key(race, gender, body), out v) && !string.IsNullOrEmpty(v)) return v;
                if (Settings.rules.TryGetValue(Key(race, "*", body), out v) && !string.IsNullOrEmpty(v)) return v;
            }
            if (!string.IsNullOrEmpty(bucket) && !string.Equals(bucket, body, StringComparison.OrdinalIgnoreCase))
            {
                if (Settings.rules.TryGetValue(Key(race, gender, bucket), out v) && !string.IsNullOrEmpty(v)) return v;
                if (Settings.rules.TryGetValue(Key(race, "*", bucket), out v) && !string.IsNullOrEmpty(v)) return v;
            }
            if (Settings.rules.TryGetValue(Key(race, gender, "*"), out v) && !string.IsNullOrEmpty(v)) return v;
            if (Settings.rules.TryGetValue(Key(race, "*", "*"), out v) && !string.IsNullOrEmpty(v)) return v;
            return null;
        }

        public static void SetRule(string race, string gender, string body, string dollDefName)
        {
            if (Settings == null) return;
            if (Settings.rules == null) Settings.rules = new Dictionary<string, string>();
            string k = Key(race, gender, body);
            if (string.IsNullOrEmpty(dollDefName)) Settings.rules.Remove(k);
            else Settings.rules[k] = dollDefName;
            CacheEpoch++;
            ClearPickCache();
        }

        /// <summary>the doll this pawn should use, or null to leave NHT alone</summary>
        /// <summary>t116：小人当前的基因异种名（没有基因系统/没有异种时返回空）</summary>
        public static string XenotypeOf(Pawn pawn)
        {
            try
            {
                if (pawn != null && pawn.genes != null && pawn.genes.Xenotype != null)
                    return pawn.genes.Xenotype.defName;
            }
            catch (Exception) { }
            return "";
        }

        private static bool IsNhtVanillaScopeName(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            for (int i = 0; i < NhtBodyScopes.Length; i++)
            {
                if (string.Equals(NhtBodyScopes[i], name, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return string.Equals(name, "Thin", StringComparison.OrdinalIgnoreCase)
                || string.Equals(name, "Child", StringComparison.OrdinalIgnoreCase)
                || string.Equals(name, "Baby", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// 按编辑器「适用体型（Male/Female/Fat/Hulk/Kid）」与「设为默认画布」规则自动选择娃娃：
        /// 1) 仅考虑勾选了当前体型 bucket 的娃娃（未勾选该体型的娃娃不应用到该体型）；
        /// 2) 精确自定义 HAR BodyTypeDef 形态匹配优先（+1000，兼容 Mincho Slime 等特殊形态）；
        /// 3) 设为默认画布（isDefault=true）优先（+500）；
        /// 4) 适用体型越专一越优先（如仅 Kid 1 项 +100 > 全部 5 项 +20），确保专用体型画布自动接管对应体型；
        /// 5) 若同种族没有任何画布覆盖该体型，返回 null 交还给 NHT 原版体型。
        /// </summary>
        public static HumanlikeDoll AutoPickFor(List<HumanlikeDoll> list, string gender, string body, string bucket)
        {
            return AutoPickFor(list, null, gender, body, bucket);
        }

        private static string StripBodyAliasForDoll(string race, string body)
        {
            if (string.IsNullOrEmpty(body) || body == "*") return body;
            if (stripBodyForDollCache == null) stripBodyForDollCache = new Dictionary<RaceBodyKey, string>();
            RaceBodyKey rk = new RaceBodyKey(race, body);
            string cached;
            if (stripBodyForDollCache.TryGetValue(rk, out cached)) return cached;
            string res = null;
            BodyAliasDef alias = FindAlias(race, body);
            if (alias != null)
            {
                res = alias.toBody;
            }
            else
            {
                List<string> suffixes = (Settings != null && Settings.bodyAliasSuffixes != null) ? Settings.bodyAliasSuffixes : null;
                if (suffixes != null && suffixes.Count > 0)
                {
                    Ensure();
                    for (int i = 0; i < suffixes.Count; i++)
                    {
                        string suf = suffixes[i];
                        if (string.IsNullOrEmpty(suf) || !body.EndsWith(suf, StringComparison.OrdinalIgnoreCase)) continue;
                        string cand = body.Substring(0, body.Length - suf.Length);
                        if (string.IsNullOrEmpty(cand)) continue;
                        if (IsNhtVanillaScopeName(cand) || (knownDollBodyTypesIgnoreCase != null && knownDollBodyTypesIgnoreCase.ContainsKey(cand)))
                        {
                            res = cand;
                            break;
                        }
                    }
                }
                if (res == null)
                    res = string.IsNullOrEmpty(race) ? NormalizeBodyName(body) : NormalizeBody(race, body);
            }
            if (stripBodyForDollCache.Count > 512) stripBodyForDollCache.Clear();
            stripBodyForDollCache[rk] = res;
            return res;
        }

        public static HumanlikeDoll AutoPickFor(List<HumanlikeDoll> list, string race, string gender, string body, string bucket)
        {
            if (list == null || list.Count == 0) return null;
            HumanlikeDoll best = null;
            int bestScore = -1;
            for (int i = 0; i < list.Count; i++)
            {
                HumanlikeDoll d = list[i];
                if (d == null) continue;
                DollScopeExtension ext = d.GetModExtension<DollScopeExtension>();
                bool scopeOk = (ext == null) || ext.HasScope(bucket);
                if (!scopeOk) continue;

                bool isDef = ext != null && ext.isDefault;
                string dg = string.IsNullOrEmpty(d.gender) ? "*" : d.gender;
                string db = string.IsNullOrEmpty(d.bodytype) ? "*" : d.bodytype;
                string dbNorm = db == "*" ? "*" : StripBodyAliasForDoll(race, db);
                if (string.IsNullOrEmpty(dbNorm)) dbNorm = db;
                bool customFormDoll = dbNorm != "*" && !IsNhtVanillaScopeName(dbNorm);
                bool exactBody = dbNorm != "*" && !string.IsNullOrEmpty(body)
                    && (string.Equals(dbNorm, body, StringComparison.OrdinalIgnoreCase)
                        || string.Equals(db, body, StringComparison.OrdinalIgnoreCase));
                // 专属自定义形态娃娃（如 Mincho_Body_Slime）只匹配对应 BodyTypeDef，不抢占普通形态；
                // 但若该娃娃已被标为默认画布（isDefault=true）或整族只有这一张画布（如 Yuran/Viska），仍正常启用。
                if (customFormDoll && !exactBody && !isDef && list.Count > 1) continue;

                int score = 0;
                if (customFormDoll && exactBody) score += 1000;
                else if (exactBody) score += 10;
                if (isDef) score += 500;
                int scCount = ext == null ? 5 : ext.ScopeCount();
                if (scCount < 1) scCount = 1;
                if (scCount > 5) scCount = 5;
                score += (6 - scCount) * 20;
                if (!string.IsNullOrEmpty(gender) && gender != "*" && string.Equals(dg, gender, StringComparison.OrdinalIgnoreCase)) score += 5;
                else if (dg == "*") score += 2;
                if (db == "*") score += 1;

                if (score > bestScore)
                {
                    bestScore = score;
                    best = d;
                }
            }
            return best;
        }

        // 单帧同小人轻量复用（单帧内 WindowWidthFor / ShouldHideDoll / GetMainDoll / EvaluateHeadState / UseFit 等会重复调用 4–7 次）
        private static int lastPickFrame = -1;
        private static int lastPickEpoch = -1;
        private static Pawn lastPickPawn;
        private static HumanlikeDoll lastPickResult;

        public static HumanlikeDoll Pick(Pawn pawn)
        {
            if (pawn == null || pawn.def == null) return null;
            int frame = Time.frameCount;
            if (lastPickFrame == frame && lastPickEpoch == CacheEpoch && ReferenceEquals(lastPickPawn, pawn))
                return lastPickResult;
            HumanlikeDoll picked = PickUncached(pawn);
            lastPickFrame = frame;
            lastPickEpoch = CacheEpoch;
            lastPickPawn = pawn;
            lastPickResult = picked;
            return picked;
        }

        private static HumanlikeDoll PickUncached(Pawn pawn)
        {
            string race = pawn.def.defName;
            List<HumanlikeDoll> list = null;
            string xenCached = null;
            bool xenLooked = false;
            // t116：只做异种的模组（Expie 这类）不改种族，小人仍是 Human；非 Baseliner 异种优先匹配异种娃娃
            if (string.Equals(race, "Human", StringComparison.OrdinalIgnoreCase))
            {
                xenCached = XenotypeOf(pawn);
                xenLooked = true;
                if (!IsBaseXenotype(xenCached) && !string.Equals(xenCached, "Baseliner", StringComparison.OrdinalIgnoreCase))
                {
                    List<HumanlikeDoll> xlFirst = ForRace(xenCached);
                    if (xlFirst != null && xlFirst.Count > 0)
                    {
                        list = xlFirst;
                        string ax = AliasRace(xenCached);
                        race = string.IsNullOrEmpty(ax) ? xenCached : ax;
                    }
                }
            }
            if (list == null || list.Count == 0) list = ForRace(race);
            if (list == null || list.Count == 0)
            {
                string xen = xenLooked ? xenCached : XenotypeOf(pawn);
                if (!string.IsNullOrEmpty(xen))
                {
                    List<HumanlikeDoll> xl = ForRace(xen);
                    if (xl != null && xl.Count > 0) { list = xl; race = xen; }
                }
            }
            if (list == null || list.Count == 0) return null;

            string gender = GenderOf(pawn);
            string body = NormalizeBody(race, BodyOf(pawn));
            string bucket = BodyBucketOf(pawn);

            string rule = GetRuleForBucket(race, gender, body, bucket);
            if (!string.IsNullOrEmpty(rule))
            {
                HumanlikeDoll named = DefDatabase<HumanlikeDoll>.GetNamedSilentFail(rule);
                if (named != null) return named;
            }

            return AutoPickFor(list, race, gender, body, bucket);
        }

        /// <summary>O(1) 快速判断小人是否拥有自定义娃娃（不做规则字符串拼接与体型筛选，供热路径 UI 调用）。</summary>
        public static bool HasDollForPawn(Pawn pawn)
        {
            if (pawn == null || pawn.def == null) return false;
            List<HumanlikeDoll> list = ForRace(pawn.def.defName);
            if (list != null && list.Count > 0) return true;
            string xen = XenotypeOf(pawn);
            if (!string.IsNullOrEmpty(xen))
            {
                List<HumanlikeDoll> xl = ForRace(xen);
                if (xl != null && xl.Count > 0) return true;
            }
            return false;
        }

        /// <summary>该小人是否匹配到了本模组的自定义娃娃（含种族映射 RaceAliasDef 与异种回退）。</summary>
        public static bool HasCustomDoll(Pawn pawn)
        {
            return Pick(pawn) != null;
        }
    }
}
