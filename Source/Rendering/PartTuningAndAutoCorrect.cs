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
    /* t164：部位微调。值沿用 HairTuning 的存储格式（key|scale|ox|oy），
       key 为 "p<id>#part:<defName>" 或 "<race>#part:<defName>"，不新建数据结构。 */
    internal static class PartTuning
    {
        internal static FieldInfo PosF, Wf, Hf, TexF;
        internal static PropertyInfo PosP;
        private static bool ensured;

        // t183：部位参数的绘制缓存；HairTuning.Version 变了就整表清空重读，
        // 避免每帧拼 key + Split('|')。ponytail: 全表清空，部位数量很小，够用。
        private struct Tune { public float s, x, y; public bool ok; }
        private static readonly Dictionary<int, Dictionary<DollBodyPartDef, Tune>> cache =
            new Dictionary<int, Dictionary<DollBodyPartDef, Tune>>();
        private static int cacheVer = -1;

        internal static bool HasPos { get { return PosF != null || PosP != null; } }

        // t169：宿主字段是 internal/nonpublic（IL: ldfld DollBodyPartDef::width），
        // 而且可能声明在基类；这里沿 BaseType 链枚举字段，按类型/名字挑，找不到就把字段名列进日志
        internal static void Ensure()
        {
            if (ensured) return;
            ensured = true;
            PosF = null; PosP = null; Wf = null; Hf = null; TexF = null;
            List<string> names = new List<string>();
            for (Type t = typeof(DollBodyPartDef); t != null && t != typeof(object); t = t.BaseType)
            {
                FieldInfo[] fs = t.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly);
                for (int i = 0; i < fs.Length; i++)
                {
                    FieldInfo f = fs[i];
                    names.Add(t.Name + "." + f.Name + ":" + f.FieldType.Name);
                    string n = (f.Name ?? "").ToLowerInvariant();
                    if (PosF == null && f.FieldType == typeof(Vector2) && (n == "position" || n.Contains("pos"))) PosF = f;
                    else if (Wf == null && f.FieldType == typeof(float) && n == "width") Wf = f;
                    else if (Hf == null && f.FieldType == typeof(float) && n == "height") Hf = f;
                    else if (TexF == null && typeof(Texture2D).IsAssignableFrom(f.FieldType) && n.Contains("tex")) TexF = f;
                }
            }
            if (PosF == null)
                PosP = typeof(DollBodyPartDef).GetProperty("position", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            Dolls.LogDebug("part:fields",
                "[NHTCD part] fields pos=" + (PosF != null ? PosF.Name : (PosP != null ? "prop:" + PosP.Name : "null"))
                + " w=" + (Wf != null ? Wf.Name : "null") + " h=" + (Hf != null ? Hf.Name : "null")
                + " tex=" + (TexF != null ? TexF.Name : "null") + " all=" + string.Join(",", names.ToArray()));
        }

        internal static Vector2 GetPos(DollBodyPartDef d)
        {
            return PosF != null ? (Vector2)PosF.GetValue(d) : (Vector2)PosP.GetValue(d, null);
        }

        internal static void SetPos(DollBodyPartDef d, Vector2 v)
        {
            if (PosF != null) PosF.SetValue(d, v);
            else PosP.SetValue(d, v, null);
        }

        // t190：部位在补丁里的基准缩放（width）；滑条显示绝对值时用它换算。
        internal static float BaseWidth(DollBodyPartDef d)
        {
            if (d == null) return 1f;
            Ensure();
            try
            {
                if (Wf != null)
                {
                    float w = (float)Wf.GetValue(d);
                    if (w > 0.001f) return w;
                }
            }
            catch (Exception) { }
            return 1f;
        }

        internal static string TexName(DollBodyPartDef d)
        {
            if (d == null) return null;
            Ensure();
            Texture2D tex = TexF != null ? TexF.GetValue(d) as Texture2D : null;
            return tex != null ? tex.name : null;
        }

        // 先查本人 key，再查种族 key；只影响绘制，不改 Def 永久值（Prefix 写入、Postfix 还原）。t171：灰度件是独立的 Def（<基础部位>_NHTCD_Gray），剥掉后缀继承基础部位的参数，
        // 这样色彩开关无论开没开，彩色件与灰度件都按同一套 scale/ox/oy 移动
        internal static bool TryGet(Pawn pawn, DollBodyPartDef def, out float scale, out float ox, out float oy)
        {
            scale = 1f; ox = 0f; oy = 0f;
            if (pawn == null || def == null || string.IsNullOrEmpty(def.defName)) return false;
            if (cacheVer != HairTuning.Version) { cache.Clear(); cacheVer = HairTuning.Version; }
            int pid = pawn.thingIDNumber;
            Dictionary<DollBodyPartDef, Tune> map;
            if (!cache.TryGetValue(pid, out map))
            {
                if (cache.Count >= 512) cache.Clear();
                map = new Dictionary<DollBodyPartDef, Tune>();
                cache[pid] = map;
            }
            Tune hit;
            if (map.TryGetValue(def, out hit)) { scale = hit.s; ox = hit.x; oy = hit.y; return hit.ok; }
            const string graySuffix = "_NHTCD_Gray";
            string baseName = def.defName;
            bool gray = baseName.EndsWith(graySuffix, StringComparison.OrdinalIgnoreCase);
            if (gray) baseName = baseName.Substring(0, baseName.Length - graySuffix.Length);
            string suffix = "#part:" + baseName;
            bool ok = false;
            bool synced = pid >= 0 && HairTuning.SyncPawn(pid);
            if (synced)
            {
                string effRace = Dolls.EffectiveRaceKey(pawn);
                ok = !string.IsNullOrEmpty(effRace) && HairTuning.TryGet(effRace + suffix, out scale, out ox, out oy);
                if (!ok && pawn.def != null && !string.IsNullOrEmpty(pawn.def.defName)
                    && !string.Equals(effRace, pawn.def.defName, StringComparison.Ordinal))
                {
                    ok = HairTuning.TryGet(pawn.def.defName + suffix, out scale, out ox, out oy);
                }
            }
            else if (pid >= 0)
            {
                ok = HairTuning.TryGet("p" + pid + suffix, out scale, out ox, out oy);
            }
            if (gray && Dolls.DebugOn)
                Dolls.LogDebug("part:gray:" + def.defName,
                    "[NHTCD part] gray follow " + def.defName + " -> " + baseName + " ok=" + ok);
            if (!ok) { scale = 1f; ox = 0f; oy = 0f; }
            map[def] = new Tune { s = scale, x = ox, y = oy, ok = ok };
            return ok;
        }
    }

    // t184：矫正 = 一次性把当前部位的滑条设成「目标位置 − 基准位置」。
    // 绘制路径不再叠加任何 live 偏移；只有「矫正」按钮会调用 TryTarget。
    internal static class AutoCorrect
    {
        private static readonly Dictionary<string, string> refDollByPart = new Dictionary<string, string>();
        private static readonly Dictionary<string, Vector2> offsets = new Dictionary<string, Vector2>();
        private static FieldInfo partsField, imgField, posField, wField;
        private static bool fieldsReady;

        internal static bool Enabled
        {
            get { return CustomDollsMod.Settings != null && CustomDollsMod.Settings.autoCorrectFollowParts; }
        }

        // t185：该部位是否在 AddonFollowDef 里登记（即开启了「自动变换」）。
        internal static bool HasFollow(string part)
        {
            if (string.IsNullOrEmpty(part)) return false;
            const string gray = "_NHTCD_Gray";
            if (part.EndsWith(gray, StringComparison.OrdinalIgnoreCase))
                part = part.Substring(0, part.Length - gray.Length);
            try
            {
                List<AddonFollowDef> defs = DefDatabase<AddonFollowDef>.AllDefsListForReading;
                for (int di = 0; defs != null && di < defs.Count; di++)
                {
                    AddonFollowDef d = defs[di];
                    if (d == null || d.parts == null) continue;
                    for (int i = 0; i < d.parts.Count; i++)
                    {
                        AddonFollowPart fp = d.parts[i];
                        if (fp != null && string.Equals(fp.part, part, StringComparison.OrdinalIgnoreCase))
                            return true;
                    }
                }
            }
            catch (Exception) { }
            return false;
        }

        // 返回该部位在当前娃娃上的目标位置（绝对坐标）；没有参考娃娃/不适用时返回 false。
        internal static bool TryTarget(Pawn pawn, DollBodyPartDef def, HumanlikeDoll cur, out Vector2 target)
        {
            target = Vector2.zero;
            if (pawn == null || def == null || cur == null) return false;
            EnsureFields();
            if (posField == null) return false;
            string part = def.defName ?? "";
            const string gray = "_NHTCD_Gray";
            if (part.EndsWith(gray, StringComparison.OrdinalIgnoreCase))
                part = part.Substring(0, part.Length - gray.Length);
            Vector2 basePos = (Vector2)posField.GetValue(def);
            string refName = RefDoll(pawn, cur, part);
            if (string.IsNullOrEmpty(refName)) return false;
            // 当前娃娃就是参考娃娃：目标就是基准位置（点一下等于清零滑条）。
            if (string.Equals(refName, cur.defName, StringComparison.OrdinalIgnoreCase))
            {
                target = basePos;
                return true;
            }
            HumanlikeDoll refD;
            try { refD = DefDatabase<HumanlikeDoll>.GetNamedSilentFail(refName); }
            catch (Exception) { return false; }
            if (refD == null) return false;
            Rect rb, cb;
            try { rb = refD.BoundingBox; cb = cur.BoundingBox; }
            catch (Exception) { return false; }
            if (rb.width <= 0.01f || rb.height <= 0.01f || cb.width <= 0.01f || cb.height <= 0.01f) return false;
            Vector2 mapped = new Vector2(
                cb.x + (basePos.x - rb.x) / rb.width * cb.width,
                cb.y + (basePos.y - rb.y) / rb.height * cb.height);
            Vector2 off = Offset(cur, refD);
            target = new Vector2(mapped.x + off.x, mapped.y + off.y);
            return true;
        }

        private static string RefDoll(Pawn pawn, HumanlikeDoll cur, string part)
        {
            string race = Dolls.AliasRace(pawn.def != null ? pawn.def.defName : null);
            string doll = cur.defName ?? "";
            string key = (race ?? "") + "|" + doll + "|" + part;
            string hit;
            if (refDollByPart.TryGetValue(key, out hit)) return hit;
            string found = null;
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
                    // 参考娃娃以 AddonFollowDef.doll 为准；当前娃娃可能来自编辑器档案，
                    // defName 和参考娃娃不同，所以不能要求两者同名，只优先取同名的那张卡。
                    string exact = null, any = null;
                    for (int i = 0; i < d.parts.Count; i++)
                    {
                        AddonFollowPart fp = d.parts[i];
                        if (fp == null || !string.Equals(fp.part, part, StringComparison.OrdinalIgnoreCase)) continue;
                        string cand = string.IsNullOrEmpty(d.doll) || d.doll == "*" ? null : d.doll;
                        if (cand == null) continue;
                        if (string.Equals(cand, doll, StringComparison.OrdinalIgnoreCase)) exact = cand;
                        else if (any == null) any = cand;
                    }
                    if (exact != null) { found = exact; break; }
                    if (any != null && found == null) found = any;
                }
            }
            catch (Exception) { found = null; }
            refDollByPart[key] = found;
            return found;
        }

        private static Vector2 Offset(HumanlikeDoll cur, HumanlikeDoll refD)
        {
            string key = (cur.defName ?? "") + "|" + (refD.defName ?? "");
            Vector2 hit;
            if (offsets.TryGetValue(key, out hit)) return hit;
            Vector2 result = Vector2.zero;
            try
            {
                EnsureFields();
                System.Collections.IList a = partsField != null ? partsField.GetValue(cur) as System.Collections.IList : null;
                System.Collections.IList b = partsField != null ? partsField.GetValue(refD) as System.Collections.IList : null;
                if (a != null && b != null && imgField != null && posField != null && wField != null)
                {
                    Dictionary<string, Vector2> map = new Dictionary<string, Vector2>(StringComparer.OrdinalIgnoreCase);
                    for (int i = 0; i < b.Count; i++)
                    {
                        DollBodyPartDef p = b[i] as DollBodyPartDef;
                        if (p == null) continue;
                        string k = Key(p);
                        if (k != null && !map.ContainsKey(k)) map[k] = (Vector2)posField.GetValue(p);
                    }
                    List<float> dx = new List<float>(), dy = new List<float>();
                    for (int i = 0; i < a.Count; i++)
                    {
                        DollBodyPartDef p = a[i] as DollBodyPartDef;
                        if (p == null) continue;
                        string k = Key(p);
                        Vector2 q;
                        if (k != null && map.TryGetValue(k, out q))
                        {
                            Vector2 pp = (Vector2)posField.GetValue(p);
                            dx.Add(pp.x - q.x);
                            dy.Add(pp.y - q.y);
                        }
                    }
                    if (dx.Count >= 3)
                    {
                        dx.Sort(); dy.Sort();
                        result = new Vector2(dx[dx.Count / 2], dy[dy.Count / 2]);
                    }
                }
            }
            catch (Exception) { result = Vector2.zero; }
            offsets[key] = result;
            return result;
        }

        private static string Key(DollBodyPartDef p)
        {
            if (imgField == null || wField == null) return null;
            string img = imgField.GetValue(p) as string;
            if (string.IsNullOrEmpty(img)) return null;
            float w = (float)wField.GetValue(p);
            return img + (w < 0f ? "|-" : "|+");
        }

        private static void EnsureFields()
        {
            if (fieldsReady) return;
            fieldsReady = true;
            partsField = typeof(HumanlikeDoll).GetField("Parts", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            imgField = typeof(DollBodyPartDef).GetField("imagePath", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            posField = typeof(DollBodyPartDef).GetField("position", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            wField = typeof(DollBodyPartDef).GetField("width", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
        }
    }
}
