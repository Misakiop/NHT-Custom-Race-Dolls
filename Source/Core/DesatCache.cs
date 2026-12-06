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
    public static class Desat
    {
        private class Entry
        {
            public readonly Dictionary<string, bool> names = new Dictionary<string, bool>(StringComparer.Ordinal);
            public readonly Dictionary<int, bool> ids = new Dictionary<int, bool>();
            public readonly Dictionary<string, bool> defaultOffNames = new Dictionary<string, bool>(StringComparer.Ordinal);
            public readonly Dictionary<int, bool> defaultOffIds = new Dictionary<int, bool>();
        }

        private struct DesatPartKey : IEquatable<DesatPartKey>
        {
            public readonly string race;
            public readonly string doll;
            public readonly string part;
            public readonly int id;

            public DesatPartKey(string race, string doll, string part, int id)
            {
                this.race = race ?? "";
                this.doll = doll ?? "";
                this.part = part ?? "";
                this.id = id;
            }

            public bool Equals(DesatPartKey other)
            {
                return id == other.id
                    && string.Equals(race, other.race, StringComparison.Ordinal)
                    && string.Equals(doll, other.doll, StringComparison.Ordinal)
                    && string.Equals(part, other.part, StringComparison.Ordinal);
            }

            public override bool Equals(object obj) { return obj is DesatPartKey && Equals((DesatPartKey)obj); }

            public override int GetHashCode()
            {
                unchecked
                {
                    int h = id;
                    h = (h * 397) ^ race.GetHashCode();
                    h = (h * 397) ^ doll.GetHashCode();
                    h = (h * 397) ^ part.GetHashCode();
                    return h;
                }
            }
        }

        private static Dictionary<string, Entry> byRace;
        private static Dictionary<string, Entry> byDoll;
        private static bool loaded;
        private static bool anyDefaultOff;

        private static int setsEpoch = -1;
        private static int setsMutEpoch;
        private static CustomDollsSettings setsSettings;
        private static readonly Dictionary<string, bool> offKeySet = new Dictionary<string, bool>(StringComparer.Ordinal);
        private static readonly Dictionary<string, bool> onKeySet = new Dictionary<string, bool>(StringComparer.Ordinal);
        private static readonly Dictionary<DesatPartKey, bool> partOnCache = new Dictionary<DesatPartKey, bool>();

        public static void InvalidateOverrides()
        {
            setsMutEpoch++;
        }

        private static void EnsureOverrideSets(CustomDollsSettings st)
        {
            if (st == null) return;
            if (setsEpoch == setsMutEpoch && ReferenceEquals(setsSettings, st)) return;
            setsSettings = st;
            setsEpoch = setsMutEpoch;
            offKeySet.Clear();
            onKeySet.Clear();
            partOnCache.Clear();
            if (st.desatOff != null)
            {
                for (int i = 0; i < st.desatOff.Count; i++)
                {
                    string s = st.desatOff[i];
                    if (!string.IsNullOrEmpty(s)) offKeySet[s] = true;
                }
            }
            if (st.desatOn != null)
            {
                for (int i = 0; i < st.desatOn.Count; i++)
                {
                    string s = st.desatOn[i];
                    if (!string.IsNullOrEmpty(s)) onKeySet[s] = true;
                }
            }
        }

        public static void Ensure()
        {
            if (loaded) return;
            loaded = true;
            anyDefaultOff = false;
            byRace = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
            byDoll = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
            try
            {
                List<DesatPartsDef> defs = DefDatabase<DesatPartsDef>.AllDefsListForReading;
                for (int i = 0; defs != null && i < defs.Count; i++)
                {
                    DesatPartsDef d = defs[i];
                    if (d == null || d.parts == null || d.parts.Count == 0) continue;
                    if (!string.IsNullOrEmpty(d.race) && d.race != "*") Add(byRace, d.race, d.parts);
                    if (!string.IsNullOrEmpty(d.doll) && d.doll != "*") Add(byDoll, d.doll, d.parts);
                    if (CustomDollsMod.Settings != null && CustomDollsMod.Settings.debug)
                        Log.Message("[NHT desat] def " + d.defName + " race=" + d.race + " parts=" + d.parts.Count);
                }
            }
            catch (Exception e)
            {
                Log.ErrorOnce("[NHT Custom Dolls] desat defs failed: " + e, 0x4E434445);
            }
        }

        private static void Add(Dictionary<string, Entry> map, string key, List<DesatPartRef> parts)
        {
            Entry e;
            if (!map.TryGetValue(key, out e))
            {
                e = new Entry();
                map[key] = e;
            }
            for (int i = 0; i < parts.Count; i++)
            {
                DesatPartRef p = parts[i];
                if (p == null) continue;
                if (!string.IsNullOrEmpty(p.part))
                {
                    e.names[p.part] = true;
                    if (p.defaultOff)
                    {
                        anyDefaultOff = true;
                        e.defaultOffNames[p.part] = true;
                    }
                }
                else
                {
                    e.ids[p.id] = true;   // 旧数据没有 defName 时才按 id 兜底
                    if (p.defaultOff)
                    {
                        anyDefaultOff = true;
                        e.defaultOffIds[p.id] = true;
                    }
                }
            }
        }

        public static void Reset()
        {
            loaded = false;
            anyDefaultOff = false;
            byRace = null;
            byDoll = null;
            setsMutEpoch++;
            partOnCache.Clear();
        }

        private static bool Hit(Entry e, string part, int id)
        {
            if (e == null) return false;
            if (!string.IsNullOrEmpty(part) && e.names.ContainsKey(part)) return true;
            return id >= 0 && e.ids.ContainsKey(id);
        }

        private static bool HitDefaultOff(Entry e, string part, int id)
        {
            if (e == null) return false;
            if (!string.IsNullOrEmpty(part) && e.defaultOffNames.ContainsKey(part)) return true;
            return id >= 0 && e.defaultOffIds.ContainsKey(id);
        }

        public static bool Controlled(string race, string doll, string part, int id)
        {
            if (id < 0 && string.IsNullOrEmpty(part)) return false;
            Ensure();
            Entry e;
            string arace = Dolls.AliasRace(race);
            if (!string.IsNullOrEmpty(arace) && byRace != null && byRace.TryGetValue(arace, out e) && Hit(e, part, id)) return true;
            if (!string.IsNullOrEmpty(doll) && byDoll != null && byDoll.TryGetValue(doll, out e) && Hit(e, part, id)) return true;
            return false;
        }

        public static bool IsDefaultOff(string race, string doll, string part, int id)
        {
            if (id < 0 && string.IsNullOrEmpty(part)) return false;
            Ensure();
            if (!anyDefaultOff) return false;
            Entry e;
            string arace = Dolls.AliasRace(race);
            if (!string.IsNullOrEmpty(arace) && byRace != null && byRace.TryGetValue(arace, out e) && HitDefaultOff(e, part, id)) return true;
            if (!string.IsNullOrEmpty(doll) && byDoll != null && byDoll.TryGetValue(doll, out e) && HitDefaultOff(e, part, id)) return true;
            return false;
        }

        public static string Key(string race, string doll, string part, int id)
        {
            string k = !string.IsNullOrEmpty(race) ? race : (string.IsNullOrEmpty(doll) ? "*" : doll);
            return k + "#" + (!string.IsNullOrEmpty(part) ? part : ("id" + id));
        }

        public static bool PartOn(string race, string doll, string part, int id)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            bool hasOff = st != null && st.desatOff != null && st.desatOff.Count > 0;
            bool hasOn = st != null && st.desatOn != null && st.desatOn.Count > 0;
            if (!hasOff && !hasOn)
                return !IsDefaultOff(race, doll, part, id);

            EnsureOverrideSets(st);
            DesatPartKey cacheKey = new DesatPartKey(race, doll, part, id);
            bool cached;
            if (partOnCache.TryGetValue(cacheKey, out cached)) return cached;

            string arace = !string.IsNullOrEmpty(race) ? Dolls.AliasRace(race) : race;
            string k = Key(arace, doll, part, id);
            string kDoll = (!string.IsNullOrEmpty(doll) && !string.Equals(doll, arace, StringComparison.OrdinalIgnoreCase))
                ? Key(doll, doll, part, id) : null;
            bool res;
            if (hasOff && (offKeySet.ContainsKey(k) || (kDoll != null && offKeySet.ContainsKey(kDoll))))
                res = false;
            else if (hasOn && (onKeySet.ContainsKey(k) || (kDoll != null && onKeySet.ContainsKey(kDoll))))
                res = true;
            else
                res = !IsDefaultOff(race, doll, part, id);

            if (partOnCache.Count > 2048) partOnCache.Clear();
            partOnCache[cacheKey] = res;
            return res;
        }

        public static void SetPartOn(string race, string doll, string part, int id, bool on)
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return;
            if (st.desatOff == null) st.desatOff = new List<string>();
            if (st.desatOn == null) st.desatOn = new List<string>();
            string arace = !string.IsNullOrEmpty(race) ? Dolls.AliasRace(race) : race;
            string k = Key(arace, doll, part, id);
            st.desatOff.Remove(k);
            st.desatOn.Remove(k);
            bool dfltOn = !IsDefaultOff(race, doll, part, id);
            if (on != dfltOn)
            {
                if (!on) st.desatOff.Add(k);
                else st.desatOn.Add(k);
            }
            setsMutEpoch++;
            st.Write();
        }

        /// <summary>这个部位现在要不要按灰度画：受控 +（总开关关 或 单独关）</summary>
        public static bool GrayNeeded(string race, string doll, string part, int id)
        {
            if (!Controlled(race, doll, part, id)) return false;
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null) return false;
            if (!st.desatColorsOn) return true;
            return !PartOn(race, doll, part, id);
        }
    }
}
