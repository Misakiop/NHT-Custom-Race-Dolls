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
            public readonly List<string> names = new List<string>();
            public readonly List<int> ids = new List<int>();
            public readonly List<string> defaultOffNames = new List<string>();
            public readonly List<int> defaultOffIds = new List<int>();
        }
        private static Dictionary<string, Entry> byRace;
        private static Dictionary<string, Entry> byDoll;
        private static bool loaded;
        private static bool anyDefaultOff;

        public static void Ensure()
        {
            if (loaded) return;
            loaded = true;
            anyDefaultOff = false;
            byRace = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
            byDoll = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
            try
            {
                foreach (DesatPartsDef d in DefDatabase<DesatPartsDef>.AllDefs)
                {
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
                    if (!e.names.Contains(p.part)) e.names.Add(p.part);
                    if (p.defaultOff)
                    {
                        anyDefaultOff = true;
                        if (!e.defaultOffNames.Contains(p.part)) e.defaultOffNames.Add(p.part);
                    }
                }
                else
                {
                    if (!e.ids.Contains(p.id)) e.ids.Add(p.id);   // 旧数据没有 defName 时才按 id 兜底
                    if (p.defaultOff)
                    {
                        anyDefaultOff = true;
                        if (!e.defaultOffIds.Contains(p.id)) e.defaultOffIds.Add(p.id);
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
        }

        private static bool Hit(Entry e, string part, int id)
        {
            if (e == null) return false;
            if (!string.IsNullOrEmpty(part) && e.names.Contains(part)) return true;
            return id >= 0 && e.ids.Contains(id);
        }

        private static bool HitDefaultOff(Entry e, string part, int id)
        {
            if (e == null) return false;
            if (!string.IsNullOrEmpty(part) && e.defaultOffNames.Contains(part)) return true;
            return id >= 0 && e.defaultOffIds.Contains(id);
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
            if (hasOff || hasOn)
            {
                string arace = !string.IsNullOrEmpty(race) ? Dolls.AliasRace(race) : race;
                string k = Key(arace, doll, part, id);
                string kDoll = (!string.IsNullOrEmpty(doll) && !string.Equals(doll, arace, StringComparison.OrdinalIgnoreCase))
                    ? Key(doll, doll, part, id) : null;
                if (hasOff && (st.desatOff.Contains(k) || (kDoll != null && st.desatOff.Contains(kDoll))))
                    return false;
                if (hasOn && (st.desatOn.Contains(k) || (kDoll != null && st.desatOn.Contains(kDoll))))
                    return true;
            }
            return !IsDefaultOff(race, doll, part, id);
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
