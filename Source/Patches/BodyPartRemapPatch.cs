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
    public static partial class Bootstrap
    {
        private static readonly List<string> loggedBodies = new List<string>();


        // races with their own BodyDef: map human body part names onto the race's parts
        private static readonly List<string> bodyOrderLogged = new List<string>();

        // bodies whose saved remap was thrown away and rebuilt (t129)
        private static readonly List<string> repairedBodies = new List<string>();

        private struct RemapCacheKey : IEquatable<RemapCacheKey>
        {
            public readonly BodyDef body;
            public readonly HumanlikeDoll doll;
            public readonly BodyPartIndexesRemap orig;

            public RemapCacheKey(BodyDef body, HumanlikeDoll doll, BodyPartIndexesRemap orig)
            {
                this.body = body;
                this.doll = doll;
                this.orig = orig;
            }

            public bool Equals(RemapCacheKey other)
            {
                return ReferenceEquals(body, other.body)
                    && ReferenceEquals(doll, other.doll)
                    && ReferenceEquals(orig, other.orig);
            }

            public override bool Equals(object obj) { return obj is RemapCacheKey && Equals((RemapCacheKey)obj); }

            public override int GetHashCode()
            {
                unchecked
                {
                    int h = body != null ? body.GetHashCode() : 0;
                    h = (h * 397) ^ (doll != null ? doll.GetHashCode() : 0);
                    h = (h * 397) ^ (orig != null ? orig.GetHashCode() : 0);
                    return h;
                }
            }
        }

        // DollRenderContext.Prepare 每帧都会调用 BodyPartIndexesRemap.Solve(pawn)（每帧 2 次），
        // 按 (BodyDef, HumanlikeDoll, origResult) 缓存稳定实例，同时让宿主 UpdateIndexValidation 的引用比对命中。
        private static readonly Dictionary<RemapCacheKey, BodyPartIndexesRemap> solvedRemapCache =
            new Dictionary<RemapCacheKey, BodyPartIndexesRemap>();

        internal static void ClearRemapCache()
        {
            solvedRemapCache.Clear();
        }

        private static void SolvePostfix(Pawn pawn, ref BodyPartIndexesRemap __result)
        {
            try
            {
                if (pawn == null || pawn.def == null || pawn.def.race == null) return;
                if (Dolls.ForRace(pawn.def.defName) == null) return;

                BodyDef body = pawn.def.race.body;
                // t108：不再跳过 Human —— Miho 这类「原版 Human 身体 + 64+ 自定义部位」
                if (body == null) return;

                HumanlikeDoll pickDoll = Dolls.Pick(pawn);
                RemapCacheKey cacheKey = new RemapCacheKey(body, pickDoll, __result);
                BodyPartIndexesRemap cachedRemap;
                if (solvedRemapCache.TryGetValue(cacheKey, out cachedRemap))
                {
                    if (cachedRemap != null) __result = cachedRemap;
                    return;
                }

                // NHT keeps the real mapping in its settings dictionary; the renderer however
                // works off the pair list, which the settings UI leaves empty. Publish the pairs
                // from NHT's own numbers (never rebuild them by hand) and only fill the spare
                // slots when the dictionary has none.
                Dictionary<int, int> existing = RemapDict(__result);
                if (existing == null)
                {
                    // "*" 默认实例，写进去会污染之后所有身体（1.6 下半身消失的根因）。
                    existing = BuildRemap(body);
                    if (existing.Count == 0)
                    {
                        if (solvedRemapCache.Count > 256) solvedRemapCache.Clear();
                        solvedRemapCache[cacheKey] = null;
                        return;
                    }
                }

                // t125/t126：NHT 给的对照表可能是按“身体下标”直译出来的，遇到身体里
                // 有额外夹层部位（如 Nyaron 的 NR_CatTail 排在 Spine 前面）会整体错位一格，
                // 表现为部位乱掉/悬停名字不对。这里按 def 名逐槽校验，错得多就用自己的名字匹配重建。
                try
                {
                    List<BodyPartRecord> allAp = body.AllParts;
                    int checkedSlots = 0;
                    int mismatched = 0;
                    List<int> bad = new List<int>();
                    foreach (KeyValuePair<int, int> kv in existing)
                    {
                        if (kv.Key < 0 || kv.Key >= NHT_SLOT_DEFS.Length) continue;
                        int wantSide = SideOfLabel(NHT_SLOT_LABELS[kv.Key]);
                        int idx = kv.Value;
                        bool slotBad = false;
                        if (idx < 0 || idx >= allAp.Count) slotBad = true;
                        else
                        {
                            string want = NHT_SLOT_DEFS[kv.Key];
                            string have = allAp[idx].def == null ? "" : allAp[idx].def.defName;
                            if (!string.Equals(want, have, StringComparison.OrdinalIgnoreCase) && want.Length > 0) slotBad = true;
                            else if (wantSide != 0)
                            {
                                int haveSide = SideOfLabel(PartLabelOf(allAp[idx]));
                                if (haveSide != 0 && haveSide != wantSide) slotBad = true;
                            }
                        }
                        if (wantSide == 0 && NHT_SLOT_DEFS[kv.Key].Length == 0) continue;
                        checkedSlots++;
                        if (slotBad) { mismatched++; bad.Add(kv.Key); }
                    }
                    // 就丢弃它、按本身体重建 —— 绝不能让 Ratkin 用 Milira 的表。
                    // 注意：污染表常见形态是「0..45 正确 + 46..63 缺失 + 64..99 多余」，
                    // 缺失的槽位不会出现在 existing 里，所以必须单独数缺失数
                    int missingSlots = 0;
                    for (int s = 0; s < NHT_SLOT_DEFS.Length; s++)
                    {
                        if (!existing.ContainsKey(s)) missingSlots++;
                    }
                    if (mismatched + missingSlots > 6)
                    {
                        Dictionary<int, int> rebuilt = BuildRemap(body);
                        if (rebuilt.Count > 0)
                        {
                            existing = rebuilt;
                            if (!repairedBodies.Contains(body.defName))
                            {
                                repairedBodies.Add(body.defName);
                                Log.Message("[NHT Custom Dolls] remap rebuilt for " + body.defName + " (mismatched=" + mismatched + ", missing=" + missingSlots + ")");
                            }
                        }
                    }
                }
                catch (Exception) { }

                // 兼容「自定义前缀 / 混合自定义部位身体」（如 Milian_Body、DMS_Synthroid 等）：
                // 编辑器按精确 defName 对齐 0..63，其余部位排到 64+；而 BuildRemap 剥前缀后会把部分自定义部位归进 0..63，
                // 导致 64+ 槽位错位或缺失。只要当前娃娃（含手/脚覆写）用到了 >= 64 的槽位，就在保留 0..63 标准槽位的同时，
                // 把 64+ 槽位整体同步为与编辑器完全一致的 BuildEditorExactRemap 编号。
                try
                {
                    bool usesExtra = false;
                    if (pickDoll != null && pickDoll.Parts != null)
                    {
                        for (int pi = 0; pi < pickDoll.Parts.Count; pi++)
                        {
                            DollBodyPartDef pd = pickDoll.Parts[pi];
                            if (pd != null && pd.bodyPartId >= 64)
                            {
                                usesExtra = true;
                                break;
                            }
                        }
                    }
                    if (usesExtra)
                    {
                        Dictionary<int, int> edMap = BuildEditorExactRemap(body);
                        int edExtraCount = 0;
                        foreach (KeyValuePair<int, int> kv in edMap)
                        {
                            if (kv.Key >= 64) edExtraCount++;
                        }
                        if (edExtraCount > 0)
                        {
                            List<int> usedBody063 = new List<int>();
                            foreach (KeyValuePair<int, int> kv in existing)
                            {
                                if (kv.Key >= 0 && kv.Key < 64 && !usedBody063.Contains(kv.Value)) usedBody063.Add(kv.Value);
                            }
                            foreach (KeyValuePair<int, int> kv in edMap)
                            {
                                if (kv.Key >= 0 && kv.Key < 64 && !existing.ContainsKey(kv.Key) && !usedBody063.Contains(kv.Value))
                                {
                                    existing[kv.Key] = kv.Value;
                                    usedBody063.Add(kv.Value);
                                }
                            }
                            List<int> stale = new List<int>();
                            foreach (KeyValuePair<int, int> kv in existing)
                            {
                                if (kv.Key >= 64 && !edMap.ContainsKey(kv.Key)) stale.Add(kv.Key);
                            }
                            for (int si = 0; si < stale.Count; si++) existing.Remove(stale[si]);
                            int syncedExtra = 0;
                            foreach (KeyValuePair<int, int> kv in edMap)
                            {
                                if (kv.Key >= 64)
                                {
                                    int curVal;
                                    if (!existing.TryGetValue(kv.Key, out curVal) || curVal != kv.Value)
                                    {
                                        existing[kv.Key] = kv.Value;
                                        syncedExtra++;
                                    }
                                }
                            }
                            if (syncedExtra > 0 && Dolls.DebugOn && Dolls.LogOnce("edremap:" + body.defName))
                                Log.Message("[NHT Custom Dolls] synced " + syncedExtra + " editor 64+ remap slot(s) for " + body.defName);
                        }
                    }
                }
                catch (Exception) { }

                // 一次性诊断：游戏里 AllParts 的真实下标顺序（编辑器对照表就用它校准）
                // t123：整段只在 debug 开启时输出（body order / remap / body-map 写入提示都是排查用）
                if (Dolls.DebugOn && !bodyOrderLogged.Contains(body.defName))
                {
                    bodyOrderLogged.Add(body.defName);
                    try
                    {
                        List<string> desc = new List<string>();
                        List<BodyPartRecord> ap = body.AllParts;
                        for (int bi = 0; bi < ap.Count && bi < 80; bi++)
                            desc.Add(bi + ":" + (ap[bi].def == null ? "?" : ap[bi].def.defName));
                        Log.Message("[NHT body order] " + body.defName + " n=" + ap.Count + " | " + string.Join(",", desc.ToArray()));
                        // 同时把 NHT 的“槽位→身体下标”对照也打出来（尾巴这类自定义部位靠它）
                        List<string> remapDesc = new List<string>();
                        foreach (KeyValuePair<int, int> kv2 in existing)
                        {
                            string dn = (kv2.Value >= 0 && kv2.Value < ap.Count && ap[kv2.Value].def != null) ? ap[kv2.Value].def.defName : "?";
                            remapDesc.Add(kv2.Key + "->" + kv2.Value + ":" + dn);
                            if (remapDesc.Count >= 80) break;
                        }
                        Log.Message("[NHT remap] " + body.defName + " | " + string.Join(",", remapDesc.ToArray()));

                        // 把对照表写到编辑器目录，供“按真实槽位修正对照表”使
                        try
                        {
                            string dir = null;
                            foreach (ModContentPack cp in LoadedModManager.RunningModsListForReading)
                            {
                                if (cp == null || cp.PackageId == null) continue;
                                if (cp.PackageId.IndexOf("nht.customdolls", StringComparison.OrdinalIgnoreCase) >= 0)
                                { dir = cp.RootDir; break; }
                            }
                            if (dir != null)
                            {
                                // t124：写到 Editor\meta（编辑器正式读取位置），目录不存在就建
                                string metaDir = System.IO.Path.Combine(dir, "Editor", "meta");
                                if (!System.IO.Directory.Exists(metaDir)) System.IO.Directory.CreateDirectory(metaDir);
                                string path = System.IO.Path.Combine(metaDir, "body-map.json");
                                StringBuilder sb = new StringBuilder();
                                sb.Append("{\"body\":\"").Append(body.defName).Append("\",\"pairs\":[");
                                List<int> written063 = new List<int>();
                                foreach (KeyValuePair<int, int> kv3 in existing)
                                {
                                    if (kv3.Key >= 0 && kv3.Key < 64 && !written063.Contains(kv3.Value)) written063.Add(kv3.Value);
                                }
                                bool first = true;
                                foreach (KeyValuePair<int, int> kv3 in existing)
                                {
                                    if (kv3.Key >= 64 && written063.Contains(kv3.Value)) continue;
                                    string dn = (kv3.Value >= 0 && kv3.Value < ap.Count && ap[kv3.Value].def != null) ? ap[kv3.Value].def.defName : "?";
                                    if (!first) sb.Append(",");
                                    first = false;
                                    sb.Append("{\"nht\":").Append(kv3.Key).Append(",\"body\":").Append(kv3.Value)
                                      .Append(",\"def\":\"").Append(dn).Append("\"}");
                                }
                                sb.Append("]}");
                                System.IO.File.WriteAllText(path, sb.ToString());
                                // 每个身体单独一份，避免被别的种族覆
                                string perBody = System.IO.Path.Combine(metaDir, "body-map-" + body.defName + ".json");
                                System.IO.File.WriteAllText(perBody, sb.ToString());
                                Log.Message("[NHT body map] written " + perBody);
                            }
                        }
                        catch (Exception) { }
                    }
                    catch (Exception) { }
                }

                List<string> pairs = new List<string>();
                List<int> usedIdx = new List<int>();
                bool hasSlots = false;
                foreach (KeyValuePair<int, int> kv in existing)
                {
                    pairs.Add(kv.Key.ToString() + ", " + kv.Value.ToString());
                    usedIdx.Add(kv.Value);
                    if (kv.Key >= 64) hasSlots = true;
                }

                if (!hasSlots)
                {
                    List<BodyPartRecord> dst = body.AllParts;
                    int slot = 64;
                    for (int j = 0; j < dst.Count && slot < 96; j++)
                    {
                        if (usedIdx.Contains(j)) continue;
                        pairs.Add(slot.ToString() + ", " + j.ToString());
                        slot++;
                    }
                }

                BodyPartIndexesRemap remap = Activator.CreateInstance<BodyPartIndexesRemap>();
                remap.defName = "NHTCD_AutoRemap_" + body.defName;
                remap.bodyDefName = body.defName;
                remap.parts = pairs;
                remap.Initialize();
                if (solvedRemapCache.Count > 256) solvedRemapCache.Clear();
                solvedRemapCache[cacheKey] = remap;
                __result = remap;

                if (!loggedBodies.Contains(body.defName))
                {
                    loggedBodies.Add(body.defName);
                    if (Dolls.DebugOn) Log.Message("[NHT Custom Dolls] map " + body.defName + ": pairs=" + pairs.Count
                        + " from NHT=" + existing.Count + " slots=" + hasSlots);
                }
            }
            catch (Exception e)
            {
                Log.ErrorOnce("[NHT Custom Dolls] part map failed: " + e, 0x4E434432);
            }
        }


        private static readonly string[] NHT_SLOT_DEFS = new string[] { "Torso", "Ribcage", "Sternum", "Pelvis", "Spine", "Stomach", "Heart", "Lung", "Lung", "Kidney", "Kidney", "Liver", "Neck", "Head", "Skull", "Brain", "Eye", "Eye", "Ear", "Ear", "Nose", "Jaw", "Tongue", "Shoulder", "Clavicle", "Arm", "Humerus", "Radius", "Hand", "Finger", "Finger", "Finger", "Finger", "Finger", "Shoulder", "Clavicle", "Arm", "Humerus", "Radius", "Hand", "Finger", "Finger", "Finger", "Finger", "Finger", "Waist", "Leg", "Femur", "Tibia", "Foot", "Toe", "Toe", "Toe", "Toe", "Toe", "Leg", "Femur", "Tibia", "Foot", "Toe", "Toe", "Toe", "Toe", "Toe" };
        /* 与 NHT_SLOT_DEFS 一一对应的左右标签（空串=不分左右）。
           没有它就只能按 def 名匹配，遇到“种族比人类少一节手指/脚趾”的身体（Yuran 4 指 3 趾）
           会把后面每一格都顶偏一格，整条腿/手的部位就全错位了。 */
        private static readonly string[] NHT_SLOT_LABELS = new string[] {
            "", "", "", "", "", "", "",
            "left lung", "right lung", "left kidney", "right kidney", "", "", "", "", "",
            "left eye", "right eye", "left ear", "right ear", "", "", "",
            "left shoulder", "left clavicle", "left arm", "left humerus", "left radius", "left hand",
            "left pinky", "left ring finger", "left middle finger", "left index finger", "left thumb",
            "right shoulder", "right clavicle", "right arm", "right humerus", "right radius", "right hand",
            "right pinky", "right ring finger", "right middle finger", "right index finger", "right thumb",
            "", "left leg", "left femur", "left tibia", "left foot",
            "left little toe", "left fourth toe", "left middle toe", "left second toe", "left big toe",
            "right leg", "right femur", "right tibia", "right foot",
            "right little toe", "right fourth toe", "right middle toe", "right second toe", "right big toe" };

        private static string NormPartLabel(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            string[] parts = s.ToLowerInvariant().Split(new char[] { ' ', '_', '-', '(', ')', '.', ',', '/', '\\' }, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) return "";
            List<string> list = new List<string>(parts);
            list.Sort(StringComparer.Ordinal);
            return string.Join(" ", list.ToArray());
        }

        private static string PartLabelOf(BodyPartRecord rec)
        {
            if (rec == null) return "";
            string lab = null;
            try { lab = rec.customLabel; } catch (Exception) { lab = null; }
            if (string.IsNullOrEmpty(lab) && rec.def != null) lab = rec.def.label;
            return NormPartLabel(lab);
        }

        private static int RemapMatchCount(Dictionary<int, int> map, List<BodyPartRecord> ap)
        {
            int n = 0;
            foreach (KeyValuePair<int, int> kv in map)
            {
                if (kv.Key < 0 || kv.Key >= NHT_SLOT_DEFS.Length) continue;
                string want = NHT_SLOT_DEFS[kv.Key];
                if (string.IsNullOrEmpty(want)) continue;
                if (kv.Value < 0 || kv.Value >= ap.Count) continue;
                string have = ap[kv.Value].def == null ? "" : ap[kv.Value].def.defName;
                if (string.Equals(want, have, StringComparison.OrdinalIgnoreCase)) n++;
            }
            return n;
        }

        private static bool RemapLooksSane(Dictionary<int, int> map, int bodyCount)
        {
            List<int> seen = new List<int>();
            foreach (KeyValuePair<int, int> kv in map)
            {
                if (kv.Value < 0 || kv.Value >= bodyCount) return false;
                if (seen.Contains(kv.Value)) return false;
                seen.Add(kv.Value);
            }
            return true;
        }

        // t130：逐槽校验/改写会把本来正确的对照表改坏（Yuran 表现为只剩躯干/颈/头），默认关闭。
        private static int SideOfLabel(string lab)
        {
            if (string.IsNullOrEmpty(lab)) return 0;
            string[] w = lab.Split(' ');
            for (int i = 0; i < w.Length; i++)
            {
                if (string.Equals(w[i], "left", StringComparison.OrdinalIgnoreCase)) return -1;
                if (string.Equals(w[i], "right", StringComparison.OrdinalIgnoreCase)) return 1;
            }
            if (lab.IndexOf("左", StringComparison.Ordinal) >= 0) return -1;
            if (lab.IndexOf("右", StringComparison.Ordinal) >= 0) return 1;
            return 0;
        }

        private static int PartSideOf(BodyPartRecord rec)
        {
            int hops = 0;
            BodyPartRecord cur = rec;
            while (cur != null && hops < 5)
            {
                int s = SideOfLabel(PartLabelOf(cur));
                if (s != 0) return s;
                cur = cur.parent;
                hops++;
            }
            return 0;
        }

        private static Dictionary<int, int> BuildRemap(BodyDef body)
        {
            // t138：按「槽位顺序 vs 身体顺序」做最长公共子序列对齐（跳过翅膀/角/尾巴/光环等额外部位），
            Dictionary<int, int> map = new Dictionary<int, int>();
            if (body == null) return map;
            List<BodyPartRecord> all = body.AllParts;
            int n = NHT_SLOT_DEFS.Length;
            int m = all.Count;
            bool[] used = new bool[m];
            int[] slotOf = new int[n];
            for (int i = 0; i < n; i++) slotOf[i] = -1;
            if (m == 0) return map;

            string[] slotKey = new string[n];
            int[] slotSide = new int[n];
            for (int k2 = 0; k2 < n; k2++)
            {
                slotKey[k2] = PartKey(NHT_SLOT_DEFS[k2]);
                slotSide[k2] = k2 < NHT_SLOT_LABELS.Length ? SideOfLabel(NormPartLabel(NHT_SLOT_LABELS[k2])) : 0;
            }
            string[] partKey = new string[m];
            int[] partSide = new int[m];
            for (int p = 0; p < m; p++)
            {
                partKey[p] = all[p].def == null ? "" : PartKey(all[p].def.defName);
                partSide[p] = PartSideOf(all[p]);
            }

            int[,] dp = new int[n + 1, m + 1];
            for (int i = 1; i <= n; i++)
            {
                for (int j = 1; j <= m; j++)
                {
                    int best = dp[i - 1, j] > dp[i, j - 1] ? dp[i - 1, j] : dp[i, j - 1];
                    if (slotKey[i - 1].Length > 0 && slotKey[i - 1] == partKey[j - 1]
                        && (slotSide[i - 1] == 0 || partSide[j - 1] == 0 || slotSide[i - 1] == partSide[j - 1])
                        && dp[i - 1, j - 1] + 1 > best)
                    {
                        best = dp[i - 1, j - 1] + 1;
                    }
                    dp[i, j] = best;
                }
            }
            {
                int i = n, j = m;
                while (i > 0 && j > 0)
                {
                    bool canMatch = slotKey[i - 1].Length > 0 && slotKey[i - 1] == partKey[j - 1]
                        && (slotSide[i - 1] == 0 || partSide[j - 1] == 0 || slotSide[i - 1] == partSide[j - 1]);
                    if (canMatch && dp[i, j] == dp[i - 1, j - 1] + 1)
                    {
                        slotOf[i - 1] = j - 1; used[j - 1] = true; i--; j--;
                    }
                    else if (dp[i - 1, j] >= dp[i, j - 1]) i--;
                    else j--;
                }
            }

            for (int k = 0; k < slotOf.Length; k++) if (slotOf[k] >= 0) map[k] = slotOf[k];
            int slot = NHT_SLOT_DEFS.Length;
            for (int p = 0; p < all.Count; p++)
            {
                if (used[p]) continue;
                map[slot] = p;
                slot++;
            }
            return map;
        }

        private static int FingerToeOrdinal(string lab)
        {
            if (string.IsNullOrEmpty(lab)) return 0;
            if (lab.IndexOf("pinky", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("little", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("小指", StringComparison.Ordinal) >= 0
                || lab.IndexOf("小趾", StringComparison.Ordinal) >= 0) return 1;
            if (lab.IndexOf("ring", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("fourth", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("无名指", StringComparison.Ordinal) >= 0
                || lab.IndexOf("第四趾", StringComparison.Ordinal) >= 0
                || lab.IndexOf("四趾", StringComparison.Ordinal) >= 0) return 2;
            if (lab.IndexOf("middle", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("中指", StringComparison.Ordinal) >= 0
                || lab.IndexOf("中趾", StringComparison.Ordinal) >= 0) return 3;
            if (lab.IndexOf("index", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("second", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("食指", StringComparison.Ordinal) >= 0
                || lab.IndexOf("第二趾", StringComparison.Ordinal) >= 0
                || lab.IndexOf("二趾", StringComparison.Ordinal) >= 0) return 4;
            if (lab.IndexOf("thumb", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("big", StringComparison.OrdinalIgnoreCase) >= 0
                || lab.IndexOf("拇指", StringComparison.Ordinal) >= 0
                || lab.IndexOf("大趾", StringComparison.Ordinal) >= 0
                || lab.IndexOf("大脚趾", StringComparison.Ordinal) >= 0) return 5;
            return 0;
        }

        /* 与编辑器 remapFromBodyParts() 同口径：按精确 defName（不剥前缀）对齐 0..63，
           未精确命中的部位按 body.AllParts 顺序排入 64+。供 Milian_Body 等全前缀身体补齐 64+ 槽位。 */
        private static Dictionary<int, int> BuildEditorExactRemap(BodyDef body)
        {
            Dictionary<int, int> map = new Dictionary<int, int>();
            if (body == null) return map;
            List<BodyPartRecord> all = body.AllParts;
            int m = all.Count;
            if (m == 0) return map;
            int n = NHT_SLOT_DEFS.Length;
            bool[] used = new bool[m];
            int[] slotOf = new int[n];
            for (int i = 0; i < n; i++) slotOf[i] = -1;

            string[] defs = new string[m];
            string[] labs = new string[m];
            int[] sides = new int[m];
            int[] ords = new int[m];
            for (int p = 0; p < m; p++)
            {
                defs[p] = all[p].def == null ? "" : (all[p].def.defName ?? "").ToLowerInvariant();
                labs[p] = PartLabelOf(all[p]);
                sides[p] = PartSideOf(all[p]);
                ords[p] = FingerToeOrdinal(labs[p]);
            }

            // 第一轮：带左右标签的精确匹配
            for (int s = 0; s < n; s++)
            {
                string dn = (NHT_SLOT_DEFS[s] ?? "").ToLowerInvariant();
                string ln = s < NHT_SLOT_LABELS.Length ? NormPartLabel(NHT_SLOT_LABELS[s]) : "";
                if (ln.Length == 0) continue;
                for (int i = 0; i < m; i++)
                {
                    if (used[i] || defs[i] != dn || labs[i] != ln) continue;
                    used[i] = true; slotOf[s] = i; break;
                }
            }
            // 第一轮补（跨语言兼容，解决中文客户端下 DMS_Synthroid 等混合标准部位被挤进 64+ 的错位）：
            // Pass 1b-i: 精确 defName + 左右侧 + 指/趾序数
            for (int s = 0; s < n; s++)
            {
                if (slotOf[s] >= 0) continue;
                string dn = (NHT_SLOT_DEFS[s] ?? "").ToLowerInvariant();
                string ln = s < NHT_SLOT_LABELS.Length ? NormPartLabel(NHT_SLOT_LABELS[s]) : "";
                if (ln.Length == 0) continue;
                int wantSide = SideOfLabel(ln);
                int wantOrd = FingerToeOrdinal(ln);
                for (int i = 0; i < m; i++)
                {
                    if (used[i] || defs[i] != dn) continue;
                    if (wantSide != 0 && sides[i] != wantSide) continue;
                    if (wantOrd != 0 && ords[i] != wantOrd) continue;
                    used[i] = true; slotOf[s] = i; break;
                }
            }
            // Pass 1b-ii: 无可识别序数时按精确 defName + 同侧出现顺序兜底
            for (int s = 0; s < n; s++)
            {
                if (slotOf[s] >= 0) continue;
                string dn = (NHT_SLOT_DEFS[s] ?? "").ToLowerInvariant();
                string ln = s < NHT_SLOT_LABELS.Length ? NormPartLabel(NHT_SLOT_LABELS[s]) : "";
                if (ln.Length == 0) continue;
                int wantSide = SideOfLabel(ln);
                if (wantSide == 0) continue;
                for (int i = 0; i < m; i++)
                {
                    if (used[i] || defs[i] != dn || sides[i] != wantSide) continue;
                    used[i] = true; slotOf[s] = i; break;
                }
            }
            // 第二轮：无左右信息时按出现顺序补
            for (int s = 0; s < n; s++)
            {
                if (slotOf[s] >= 0) continue;
                string dn = (NHT_SLOT_DEFS[s] ?? "").ToLowerInvariant();
                string ln = s < NHT_SLOT_LABELS.Length ? NormPartLabel(NHT_SLOT_LABELS[s]) : "";
                if (ln.Length == 0) continue;
                for (int i = 0; i < m; i++)
                {
                    if (used[i] || defs[i] != dn) continue;
                    if (labs[i].Length > 0 && labs[i] != dn) continue;
                    used[i] = true; slotOf[s] = i; break;
                }
            }
            // 第三轮：无标签槽位（Torso / Waist 等）按 def 精确匹配
            for (int s = 0; s < n; s++)
            {
                if (slotOf[s] >= 0) continue;
                string dn = (NHT_SLOT_DEFS[s] ?? "").ToLowerInvariant();
                string ln = s < NHT_SLOT_LABELS.Length ? NormPartLabel(NHT_SLOT_LABELS[s]) : "";
                if (ln.Length > 0) continue;
                for (int i = 0; i < m; i++)
                {
                    if (!used[i] && defs[i] == dn) { used[i] = true; slotOf[s] = i; break; }
                }
            }

            for (int s = 0; s < n; s++) if (slotOf[s] >= 0) map[s] = slotOf[s];
            int extra = 64;
            for (int i = 0; i < m; i++)
            {
                if (!used[i]) map[extra++] = i;
            }
            return map;
        }

        private static readonly string[] MECH_PREFIXES = new string[] {
            "synthetic", "synthic", "mechanical", "artificial", "prosthetic", "cybernetic",
            "android", "robotic", "bionic", "cyber", "synth", "robot", "mech", "bio"
        };

        /* 身体 def 常带种族前缀（Mincho_Torso / Milira_Halo / DMS_SynthicArm）或机械体复合前缀（MechanicalHand / MechFinger），
           剥离前缀并识别常见机械体器官/传感器英文关键词后，才能和 NHT 槽位的标准名（Hand / Finger / Foot / Toe / Eye / Heart 等）对上。 */
        internal static string PartKey(string defName)
        {
            if (string.IsNullOrEmpty(defName)) return "";
            int i = defName.LastIndexOf('_');
            string s = (i >= 0 && i + 1 < defName.Length) ? defName.Substring(i + 1) : defName;
            string low = s.ToLowerInvariant();
            if (low == "sightsensor" || low == "opticsensor" || low == "visualsensor") return "eye";
            if (low == "hearingsensor" || low == "audiosensor") return "ear";
            if (low == "smellsensor") return "nose";
            if (low == "reactor" || low == "bioreactor" || low == "powercore") return "heart";
            if (low == "fluidreprocessor" || low == "liquidfilter") return "kidney";
            if (low == "mechanicalthorax" || low == "thorax" || low == "chassis" || low == "heavychassis") return "torso";
            for (int p = 0; p < MECH_PREFIXES.Length; p++)
            {
                string pre = MECH_PREFIXES[p];
                if (low.Length > pre.Length + 2 && low.StartsWith(pre, StringComparison.Ordinal))
                {
                    string rest = low.Substring(pre.Length);
                    if (rest == "hand" || rest == "finger" || rest == "foot" || rest == "toe"
                        || rest == "arm" || rest == "leg" || rest == "shoulder" || rest == "head"
                        || rest == "neck" || rest == "torso" || rest == "eye" || rest == "ear"
                        || rest == "jaw" || rest == "nose" || rest == "pelvis" || rest == "spine"
                        || rest == "ribcage" || rest == "skull" || rest == "clavicle"
                        || rest == "humerus" || rest == "radius" || rest == "femur" || rest == "tibia"
                        || rest == "brain" || rest == "heart" || rest == "lung" || rest == "kidney"
                        || rest == "liver" || rest == "stomach")
                    {
                        return rest;
                    }
                    if (rest == "thorax") return "torso";
                    if (rest == "reactor") return "heart";
                }
            }
            return low;
        }

        private static Dictionary<int, int> RemapDict(BodyPartIndexesRemap remap)
        {
            try
            {
                if (remap == null) return null;
                System.Reflection.FieldInfo f = typeof(BodyPartIndexesRemap).GetField("PartsRemap",
                    System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic);
                if (f == null) return null;
                Dictionary<int, int> d = f.GetValue(remap) as Dictionary<int, int>;
                return (d != null && d.Count > 0) ? d : null;
            }
            catch (Exception) { return null; }
        }
    }
}
