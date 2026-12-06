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
    public static class HairTuning
    {
        private struct TuningTriple
        {
            public float s, ox, oy;
        }

        // 版本号驱动的内存解析索引（保持 CustomDollsSettings 的 List<string> 序列化格式 100% 不变，热路径 O(1) 零分配）
        private static int indexEpoch = -1;
        private static int mutEpoch;
        private static CustomDollsSettings indexedSettings;
        private static readonly Dictionary<int, bool> syncSet = new Dictionary<int, bool>();
        private static readonly Dictionary<int, bool> manualSet = new Dictionary<int, bool>();
        private static readonly Dictionary<int, bool> pawnColorMap = new Dictionary<int, bool>();
        private static readonly Dictionary<int, bool> pawnCustomMap = new Dictionary<int, bool>();
        private static readonly Dictionary<string, bool> colorOffSet = new Dictionary<string, bool>(StringComparer.Ordinal);
        private static readonly Dictionary<string, bool> vanillaOffSet = new Dictionary<string, bool>(StringComparer.Ordinal);
        private static readonly Dictionary<string, TuningTriple> raceOverrideMap = new Dictionary<string, TuningTriple>(StringComparer.Ordinal);
        private static readonly Dictionary<string, TuningTriple> pawnOverrideMap = new Dictionary<string, TuningTriple>(StringComparer.Ordinal);
        private static readonly Dictionary<int, TuningTriple> pawnDirectOverrideMap = new Dictionary<int, TuningTriple>();

        public static void InvalidateIndex()
        {
            mutEpoch++;
        }

        private static void ParseIntSet(List<string> src, Dictionary<int, bool> dst)
        {
            dst.Clear();
            if (src == null) return;
            for (int i = 0; i < src.Count; i++)
            {
                string s = src[i];
                int id;
                if (!string.IsNullOrEmpty(s) && int.TryParse(s, out id)) dst[id] = true;
            }
        }

        private static void ParsePawnFlagMap(List<string> src, Dictionary<int, bool> dst)
        {
            dst.Clear();
            if (src == null) return;
            // 原线性查找返回首条命中，这里仅在未含该 key 时写入，语义 100% 一致
            for (int i = 0; i < src.Count; i++)
            {
                string e = src[i];
                if (string.IsNullOrEmpty(e)) continue;
                int colon = e.IndexOf(':');
                if (colon <= 0) continue;
                int id;
                if (int.TryParse(e.Substring(0, colon), out id) && !dst.ContainsKey(id))
                    dst[id] = e.EndsWith("1", StringComparison.Ordinal);
            }
        }

        private static void ParseStringSet(List<string> src, Dictionary<string, bool> dst)
        {
            dst.Clear();
            if (src == null) return;
            for (int i = 0; i < src.Count; i++)
            {
                string s = src[i];
                if (!string.IsNullOrEmpty(s)) dst[s] = true;
            }
        }

        private static void ParseOverrideMap(List<string> src, Dictionary<string, TuningTriple> dst, Dictionary<int, TuningTriple> directPawn)
        {
            dst.Clear();
            if (directPawn != null) directPawn.Clear();
            if (src == null) return;
            for (int i = 0; i < src.Count; i++)
            {
                string entry = src[i];
                if (string.IsNullOrEmpty(entry)) continue;
                string[] parts = entry.Split('|');
                if (parts.Length != 4) continue;
                string key = parts[0];
                if (string.IsNullOrEmpty(key) || dst.ContainsKey(key)) continue;
                TuningTriple t;
                t.s = 1f; t.ox = 0f; t.oy = 0f;
                float.TryParse(parts[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out t.s);
                float.TryParse(parts[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out t.ox);
                float.TryParse(parts[3], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out t.oy);
                dst[key] = t;
                if (directPawn != null && key.Length > 1 && key[0] == 'p' && key.IndexOf('#') < 0)
                {
                    int pid;
                    if (int.TryParse(key.Substring(1), out pid) && !directPawn.ContainsKey(pid))
                        directPawn[pid] = t;
                }
            }
        }

        private static void EnsureIndex(CustomDollsSettings st)
        {
            if (st == null) return;
            if (indexEpoch == mutEpoch && ReferenceEquals(indexedSettings, st)) return;
            indexedSettings = st;
            indexEpoch = mutEpoch;
            ParseIntSet(st.hairSyncPawns, syncSet);
            ParseIntSet(st.hairManualPawns, manualSet);
            ParsePawnFlagMap(st.pawnColor, pawnColorMap);
            ParsePawnFlagMap(st.pawnCustom, pawnCustomMap);
            ParseStringSet(st.colorOffRaces, colorOffSet);
            ParseStringSet(st.vanillaHairOff, vanillaOffSet);
            ParseOverrideMap(st.hairOverrides, raceOverrideMap, null);
            ParseOverrideMap(st.hairPawnOverrides, pawnOverrideMap, pawnDirectOverrideMap);
        }

        public static bool GetPawnFlag(List<string> list, int pawnId, bool dflt)
        {
            if (list == null || pawnId < 0) return dflt;
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st != null)
            {
                if (ReferenceEquals(list, st.pawnColor))
                {
                    EnsureIndex(st);
                    bool v;
                    return pawnColorMap.TryGetValue(pawnId, out v) ? v : dflt;
                }
                if (ReferenceEquals(list, st.pawnCustom))
                {
                    EnsureIndex(st);
                    bool v;
                    return pawnCustomMap.TryGetValue(pawnId, out v) ? v : dflt;
                }
            }
            if (list.Count == 0) return dflt;
            string k = pawnId + ":";
            for (int i = 0; i < list.Count; i++)
            {
                string e = list[i] ?? "";
                if (e.StartsWith(k)) return e.EndsWith("1");
            }
            return dflt;
        }

        public static void SetPawnFlag(List<string> list, int pawnId, bool val)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || pawnId < 0) return;
            if (list == null) return;
            string prefix = pawnId + ":";
            for (int i = list.Count - 1; i >= 0; i--)
            {
                string e = list[i] ?? "";
                if (e.StartsWith(prefix)) list.RemoveAt(i);
            }
            list.Add(prefix + (val ? "1" : "0"));
            mutEpoch++;
            st.Write();
        }

        public static bool ManualPawn(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairManualPawns == null || st.hairManualPawns.Count == 0 || pawnId < 0) return false;
            EnsureIndex(st);
            return manualSet.ContainsKey(pawnId);
        }

        public static void MarkManual(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || pawnId < 0) return;
            if (st.hairManualPawns == null) st.hairManualPawns = new List<string>();
            string k = pawnId.ToString();
            if (!st.hairManualPawns.Contains(k)) { st.hairManualPawns.Add(k); mutEpoch++; st.Write(); }
        }

        public static void ClearManual(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairManualPawns == null || pawnId < 0) return;
            if (st.hairManualPawns.Remove(pawnId.ToString())) { mutEpoch++; st.Write(); }
        }

        public static bool SyncPawn(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairSyncPawns == null || st.hairSyncPawns.Count == 0 || pawnId < 0) return false;
            EnsureIndex(st);
            return syncSet.ContainsKey(pawnId);
        }

        public static void SetSyncPawn(int pawnId, bool on)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || pawnId < 0) return;
            if (st.hairSyncPawns == null) st.hairSyncPawns = new List<string>();
            string key = pawnId.ToString();
            st.hairSyncPawns.Remove(key);
            if (on) st.hairSyncPawns.Add(key);
            mutEpoch++;
            st.Write();
        }

        /// <summary>色彩开关按种族/异种隔离的 key：Human 且拥有非基础异种（非空/非 Baseliner/非 NHT_KidKidKid）时用 xenotype defName。</summary>
        public static string ColorKey(Pawn pawn, string fallbackRace)
        {
            string r = (pawn != null && pawn.def != null && !string.IsNullOrEmpty(pawn.def.defName))
                ? pawn.def.defName : fallbackRace;
            if (pawn != null && string.Equals(r, "Human", StringComparison.OrdinalIgnoreCase))
            {
                string xen = Dolls.XenotypeOf(pawn);
                if (!Dolls.IsBaseXenotype(xen) && !string.Equals(xen, "Baseliner", StringComparison.OrdinalIgnoreCase))
                    return xen;
            }
            return r;
        }

        public static bool ColorOff(string race)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.colorOffRaces == null || st.colorOffRaces.Count == 0 || string.IsNullOrEmpty(race)) return false;
            EnsureIndex(st);
            return colorOffSet.ContainsKey(race);
        }

        public static bool ColorOff(Pawn pawn, string fallbackRace)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.colorOffRaces == null || st.colorOffRaces.Count == 0) return false;
            string k = ColorKey(pawn, fallbackRace);
            if (string.IsNullOrEmpty(k)) return false;
            EnsureIndex(st);
            return colorOffSet.ContainsKey(k);
        }

        public static void SetColorOff(string race, bool off)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race)) return;
            if (st.colorOffRaces == null) st.colorOffRaces = new List<string>();
            st.colorOffRaces.Remove(race);
            if (off) st.colorOffRaces.Add(race);
            mutEpoch++;
            st.Write();
        }

        private static string Fmt(float v) { return v.ToString("F4", System.Globalization.CultureInfo.InvariantCulture); }

        // t183：部位滑块的缓存版本；Set/Clear 时自增，PartTuning 据此清缓存。
        public static int Version;

        /// <summary>HAR 的值是「画布比例」，超出这个范围说明是旧版按像素保存的残留值。</summary>
        public static bool ValidHarValues(float scale, float ox, float oy)
        {
            if (float.IsNaN(scale) || float.IsNaN(ox) || float.IsNaN(oy)) return false;
            if (float.IsInfinity(scale) || float.IsInfinity(ox) || float.IsInfinity(oy)) return false;
            return scale >= 0.05f && scale <= 3f && Math.Abs(ox) <= 2f && Math.Abs(oy) <= 2f;
        }

        internal static bool TryGetPawn(int pawnId, out float scale, out float ox, out float oy)
        {
            scale = 1f; ox = 0f; oy = 0f;
            if (pawnId < 0) return false;
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairPawnOverrides == null || st.hairPawnOverrides.Count == 0) return false;
            EnsureIndex(st);
            TuningTriple t;
            if (pawnDirectOverrideMap.TryGetValue(pawnId, out t))
            {
                scale = t.s; ox = t.ox; oy = t.oy;
                return true;
            }
            return false;
        }

        public static bool TryGet(string race, out float scale, out float ox, out float oy)
        {
            scale = 1f; ox = 0f; oy = 0f;
            if (string.IsNullOrEmpty(race)) return false;
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return false;
            bool isPawn = race[0] == 'p';
            List<string> src = isPawn ? st.hairPawnOverrides : st.hairOverrides;
            if (src == null || src.Count == 0) return false;
            EnsureIndex(st);
            Dictionary<string, TuningTriple> map = isPawn ? pawnOverrideMap : raceOverrideMap;
            TuningTriple t;
            if (map.TryGetValue(race, out t))
            {
                scale = t.s; ox = t.ox; oy = t.oy;
                return true;
            }
            return false;
        }

        public static void Set(string race, float scale, float ox, float oy)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race)) return;
            List<string> dst = race.StartsWith("p") ? st.hairPawnOverrides : st.hairOverrides;
            if (dst == null) { dst = new List<string>(); if (race.StartsWith("p")) st.hairPawnOverrides = dst; else st.hairOverrides = dst; }
            string val = race + "|" + Fmt(scale) + "|" + Fmt(ox) + "|" + Fmt(oy);
            for (int i = 0; i < dst.Count; i++)
            {
                string[] parts = (dst[i] ?? "").Split('|');
                if (parts.Length == 4 && parts[0] == race)
                {
                    if (dst[i] == val) return;
                    dst[i] = val; Version++; mutEpoch++; st.Write(); return;
                }
            }
            dst.Add(val);
            Version++;
            mutEpoch++;
            st.Write();
        }

        public static void Clear(string race)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race)) return;
            List<string> dst = race.StartsWith("p") ? st.hairPawnOverrides : st.hairOverrides;
            if (dst == null) return;
            for (int i = dst.Count - 1; i >= 0; i--)
            {
                string[] parts = (dst[i] ?? "").Split('|');
                if (parts.Length == 4 && parts[0] == race) dst.RemoveAt(i);
            }
            Version++;
            mutEpoch++;
            st.Write();
        }

        // t188：矫正只改 X/Y，保留原有缩放；没有条目时按部位默认缩放 1.0 新建。
        // 之前用窗口里的 scale 写入，会把部位缩放改成当前滑条值（Yuran 耳朵被拉长/缩放被重置的根因）。
        public static void SetOffset(string race, float ox, float oy)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race)) return;
            List<string> dst = race.StartsWith("p") ? st.hairPawnOverrides : st.hairOverrides;
            if (dst == null) return;
            for (int i = 0; i < dst.Count; i++)
            {
                string[] parts = (dst[i] ?? "").Split('|');
                if (parts.Length != 4 || parts[0] != race) continue;
                float sc;
                if (!float.TryParse(parts[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out sc)) sc = 1f;
                string nv = race + "|" + Fmt(sc) + "|" + Fmt(ox) + "|" + Fmt(oy);
                if (dst[i] == nv) return;
                dst[i] = nv; Version++; mutEpoch++; st.Write(); return;
            }
            dst.Add(race + "|" + Fmt(1f) + "|" + Fmt(ox) + "|" + Fmt(oy));
            Version++; mutEpoch++; st.Write();
        }

        // t189：一次修复——旧版矫正把发型 scale 写进了 #part: 条目（Yuran 右耳 0.78 把耳朵拉长/缩小）。
        // 部位参数的缩放默认是 1.0；只重置缩放，X/Y 保留。
        public static void FixPartScalesV1()
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return;
            int n = FixPartScalesList(st.hairOverrides) + FixPartScalesList(st.hairPawnOverrides);
            if (n > 0) { Version++; mutEpoch++; st.Write(); }
        }

        private static int FixPartScalesList(List<string> list)
        {
            if (list == null) return 0;
            int n = 0;
            for (int i = 0; i < list.Count; i++)
            {
                string[] p = (list[i] ?? "").Split('|');
                if (p.Length != 4 || p[0].IndexOf("#part:", StringComparison.Ordinal) < 0) continue;
                string nv = p[0] + "|" + Fmt(1f) + "|" + p[2] + "|" + p[3];
                if (list[i] != nv) { list[i] = nv; n++; }
            }
            return n;
        }

        // t178：警告窗「全部重置」——清掉该作用域下的所有部位条目（<key>#part:<defName>），
        // 发型条目不动（发型有自己的「重置」按钮）。返回删除条数
        public static int ClearPartPrefix(string baseKey)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(baseKey)) return 0;
            string prefix = baseKey + "#part:";
            int removed = 0;
            removed += RemovePartPrefix(st.hairOverrides, prefix);
            removed += RemovePartPrefix(st.hairPawnOverrides, prefix);
            if (removed > 0) { Version++; mutEpoch++; st.Write(); }
            return removed;
        }

        // t195：本人模式「全部重置」——只给当前小人写部位默认值（1/0/0），
        // 让本人条目覆盖种族旧值，但不动种族条目。
        public static int ResetPartsForPawn(string race, int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race) || pawnId < 0) return 0;
            string rk = race + "#part:";
            string pk = "p" + pawnId + "#part:";
            List<string> defs = new List<string>();
            CollectPartDefs(st.hairOverrides, rk, defs);
            CollectPartDefs(st.hairPawnOverrides, rk, defs);
            CollectPartDefs(st.hairOverrides, pk, defs);
            CollectPartDefs(st.hairPawnOverrides, pk, defs);
            if (defs.Count == 0) return 0;
            if (st.hairPawnOverrides == null) st.hairPawnOverrides = new List<string>();
            int changed = 0;
            foreach (string d in defs)
            {
                string key = pk + d;
                string val = key + "|1.0000|0.0000|0.0000";
                int idx = st.hairPawnOverrides.FindIndex(s => s != null && s.Split('|')[0] == key);
                if (idx >= 0)
                {
                    if (st.hairPawnOverrides[idx] != val) { st.hairPawnOverrides[idx] = val; changed++; }
                }
                else { st.hairPawnOverrides.Add(val); changed++; }
            }
            if (changed > 0) { Version++; mutEpoch++; st.Write(); }
            return changed;
        }

        private static void CollectPartDefs(List<string> list, string prefix, List<string> defs)
        {
            if (list == null) return;
            foreach (string entry in list)
            {
                if (string.IsNullOrEmpty(entry)) continue;
                string[] parts = entry.Split('|');
                if (parts.Length != 4) continue;
                if (parts[0].StartsWith(prefix, StringComparison.Ordinal))
                    if (!defs.Contains(parts[0].Substring(prefix.Length))) defs.Add(parts[0].Substring(prefix.Length));
            }
        }

        private static int RemovePartPrefix(List<string> list, string prefix)
        {
            if (list == null) return 0;
            int removed = 0;
            for (int i = list.Count - 1; i >= 0; i--)
            {
                string entry = list[i] ?? "";
                int bar = entry.IndexOf('|');
                string key = bar < 0 ? entry : entry.Substring(0, bar);
                if (key.StartsWith(prefix, StringComparison.Ordinal)) { list.RemoveAt(i); removed++; }
            }
            return removed;
        }

        public static bool VanillaRaceOff(string race)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.vanillaHairOff == null || st.vanillaHairOff.Count == 0 || string.IsNullOrEmpty(race)) return false;
            EnsureIndex(st);
            return vanillaOffSet.ContainsKey(race);
        }

        public static void SetVanillaRaceOff(string race, bool off)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race)) return;
            if (st.vanillaHairOff == null) st.vanillaHairOff = new List<string>();
            st.vanillaHairOff.Remove(race);
            if (off) st.vanillaHairOff.Add(race);
            mutEpoch++;
            st.Write();
        }
    }
}
