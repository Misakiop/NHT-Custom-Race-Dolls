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
        public static bool GetPawnFlag(List<string> list, int pawnId, bool dflt)
        {
            if (list == null || pawnId < 0) return dflt;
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
            for (int i = list.Count - 1; i >= 0; i--)
            {
                string e = list[i] ?? "";
                if (e.StartsWith(pawnId + ":")) list.RemoveAt(i);
            }
            list.Add(pawnId + ":" + (val ? "1" : "0"));
            st.Write();
        }

        public static bool ManualPawn(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairManualPawns == null || pawnId < 0) return false;
            return st.hairManualPawns.Contains(pawnId.ToString());
        }

        public static void MarkManual(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || pawnId < 0) return;
            if (st.hairManualPawns == null) st.hairManualPawns = new List<string>();
            string k = pawnId.ToString();
            if (!st.hairManualPawns.Contains(k)) { st.hairManualPawns.Add(k); st.Write(); }
        }

        public static void ClearManual(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairManualPawns == null || pawnId < 0) return;
            if (st.hairManualPawns.Remove(pawnId.ToString())) st.Write();
        }

        public static bool SyncPawn(int pawnId)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairSyncPawns == null || pawnId < 0) return false;
            return st.hairSyncPawns.Contains(pawnId.ToString());
        }

        public static void SetSyncPawn(int pawnId, bool on)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || pawnId < 0) return;
            if (st.hairSyncPawns == null) st.hairSyncPawns = new List<string>();
            string key = pawnId.ToString();
            st.hairSyncPawns.Remove(key);
            if (on) st.hairSyncPawns.Add(key);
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
            if (st == null || st.colorOffRaces == null || string.IsNullOrEmpty(race)) return false;
            return st.colorOffRaces.Contains(race);
        }

        public static bool ColorOff(Pawn pawn, string fallbackRace)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.colorOffRaces == null || st.colorOffRaces.Count == 0) return false;
            string k = ColorKey(pawn, fallbackRace);
            return !string.IsNullOrEmpty(k) && st.colorOffRaces.Contains(k);
        }

        public static void SetColorOff(string race, bool off)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race)) return;
            if (st.colorOffRaces == null) st.colorOffRaces = new List<string>();
            st.colorOffRaces.Remove(race);
            if (off) st.colorOffRaces.Add(race);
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

        public static bool TryGet(string race, out float scale, out float ox, out float oy)
        {
            scale = 1f; ox = 0f; oy = 0f;
            if (string.IsNullOrEmpty(race)) return false;
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return false;
            List<string> src = race.StartsWith("p") ? st.hairPawnOverrides : st.hairOverrides;
            if (src == null) return false;
            for (int i = 0; i < src.Count; i++)
            {
                string[] parts = (src[i] ?? "").Split('|');
                if (parts.Length != 4 || parts[0] != race) continue;
                float.TryParse(parts[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out scale);
                float.TryParse(parts[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out ox);
                float.TryParse(parts[3], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out oy);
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
                    dst[i] = val; Version++; st.Write(); return;
                }
            }
            dst.Add(val);
            Version++;
            st.Write();
        }

        public static void Clear(string race)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return;
            List<string> dst = race.StartsWith("p") ? st.hairPawnOverrides : st.hairOverrides;
            if (dst == null) return;
            for (int i = dst.Count - 1; i >= 0; i--)
            {
                string[] parts = (dst[i] ?? "").Split('|');
                if (parts.Length == 4 && parts[0] == race) dst.RemoveAt(i);
            }
            Version++;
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
                if (!float.TryParse(parts[1], out sc)) sc = 1f;
                string nv = race + "|" + Fmt(sc) + "|" + Fmt(ox) + "|" + Fmt(oy);
                if (dst[i] == nv) return;
                dst[i] = nv; Version++; st.Write(); return;
            }
            dst.Add(race + "|" + Fmt(1f) + "|" + Fmt(ox) + "|" + Fmt(oy));
            Version++; st.Write();
        }

        // t189：一次修复——旧版矫正把发型 scale 写进了 #part: 条目（Yuran 右耳 0.78 把耳朵拉长/缩小）。
        // 部位参数的缩放默认是 1.0；只重置缩放，X/Y 保留。
        public static void FixPartScalesV1()
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return;
            int n = FixPartScalesList(st.hairOverrides) + FixPartScalesList(st.hairPawnOverrides);
            if (n > 0) { Version++; st.Write(); }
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
            if (removed > 0) { Version++; st.Write(); }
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
            if (changed > 0) { Version++; st.Write(); }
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
            if (st == null || st.vanillaHairOff == null || string.IsNullOrEmpty(race)) return false;
            return st.vanillaHairOff.Contains(race);
        }

        public static void SetVanillaRaceOff(string race, bool off)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || string.IsNullOrEmpty(race)) return;
            if (st.vanillaHairOff == null) st.vanillaHairOff = new List<string>();
            st.vanillaHairOff.Remove(race);
            if (off) st.vanillaHairOff.Add(race);
            st.Write();
        }
    }
}
