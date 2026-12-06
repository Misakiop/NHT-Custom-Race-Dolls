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
                foreach (HairFitDef d in DefDatabase<HairFitDef>.AllDefs)
                {
                    if (d == null) continue;
                    string k = d.race ?? "*";
                    HairFitDef prev;
                    if (!hairFits.TryGetValue(k, out prev) || (!IsPrimaryHairFit(prev, k) && IsPrimaryHairFit(d, k)))
                        hairFits[k] = d;
                }
                // t70c：种族映射（RaceAliasDef）的目标种族若已有 HairFitDef，映射过来的种族直接共用
                try
                {
                    foreach (RaceAliasDef a in DefDatabase<RaceAliasDef>.AllDefs)
                    {
                        if (a == null || string.IsNullOrEmpty(a.from) || string.IsNullOrEmpty(a.to)) continue;
                        HairFitDef tf;
                        if (hairFits.TryGetValue(a.to, out tf) && tf != null && !hairFits.ContainsKey(a.from))
                            hairFits[a.from] = tf;
                    }
                }
                catch (Exception) { }
                dummyFitCache = null;   // DummyHarVanillaFit 的种族缓存跟着失效
            }

            public static void ResetFitCache()
            {
                hairFit = null;
                hairOverrideValid = false;
            }

            private static void UseFit(string race)
            {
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
                    CustomDollsSettings st = CustomDollsMod.Settings;
                    bool canvasRace = false;
                    try
                    {
                        ThingDef rd = DefDatabase<ThingDef>.GetNamedSilentFail(race);
                        // t10-P8/t23-C2：Dummy-HAR（如 Mincho）与「有种族 FitDef 的非 HAR」（如 Ratkin）
                        // 否则齿轮窗会按原版像素单位写值（1.172 / -23.805 这类脏值直接生效）
                        canvasRace = rd != null && CanvasRace(rd);
                    }
                    catch (Exception) { }
                    bool globalAllowed = canvasRace
                        ? (st == null || st.harHairUseEditor)
                        : (st != null && st.vanillaHairUseEditor);
                    int pid = curPawn != null ? curPawn.thingIDNumber : -1;
                    bool pawnAllowed = globalAllowed;
                    if (st != null && pid >= 0 && !HairTuning.SyncPawn(pid))
                        pawnAllowed = HairTuning.GetPawnFlag(st.pawnCustom, pid, globalAllowed);
                    bool allowed = pawnAllowed;
                    if (allowed)
                    {
                        bool synced = pid >= 0 && HairTuning.SyncPawn(pid);
                        bool byPawn = !synced && pid >= 0 && HairTuning.TryGet("p" + pid, out os, out oxx, out oyy);
                        // HAR 的合法范围是 ±1 画布单位、0.1–2.5 倍；超出就丢弃这条残留覆盖。
                        if (byPawn && canvasRace && !HairTuning.ValidHarValues(os, oxx, oyy))
                        {
                            HairTuning.Clear("p" + pid);
                            byPawn = false;
                            os = 1f; oxx = 0f; oyy = 0f;
                            if (Dolls.DebugOn) Log.Message("[NHT hair] dropped invalid pawn override p" + pid);
                        }
                        // t80：映射族群历史上被冻结成「默认三元组」的残留，每人每局只迁移一次；
                        // 之后按目标种族的值正常读写，不再反复扫描/清理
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
                        if (!hairOverrideValid) hairOverrideValid = HairTuning.TryGet(race, out os, out oxx, out oyy);
                        if (hairOverrideValid && canvasRace && !HairTuning.ValidHarValues(os, oxx, oyy))
                        {
                            HairTuning.Clear(race);
                            hairOverrideValid = false;
                            os = 1f; oxx = 0f; oyy = 0f;
                            if (Dolls.DebugOn) Log.Message("[NHT hair] dropped invalid race override " + race);
                        }
                        // 没开同步、又还没有自己的值时：把当前看到的值固定成本人值，
                        // 否则它会一直跟着种族值走（表现为“关了同步还是同步”）
                        if (!synced && !byPawn && pid >= 0)
                        {
                            float fs, fx0, fy0;
                            // t23-C2：画布种族固定的是 HairFitDef 三元组（HairScale/Off 在无覆盖时就是
                            if (canvasRace) { fs = HairScale(0.78f); fx0 = HairOffX(0f); fy0 = HairOffY(-0.21f); }
                            else if (hairFit != null) { fs = hairFit.vanillaScale; fx0 = hairFit.vanillaOffsetX; fy0 = hairFit.vanillaOffsetY; }
                            else { fs = 1f; fx0 = 0f; fy0 = 0f; }
                            // 看起来像默认值、需要以后再清理的覆盖。
                            bool sameAsFit = canvasRace && hairFit != null
                                && Mathf.Abs(fs - hairFit.scale) < 0.001f
                                && Mathf.Abs(fx0 - hairFit.offsetX) < 0.001f
                                && Mathf.Abs(fy0 - hairFit.offsetY) < 0.001f;
                            if (!sameAsFit) HairTuning.Set("p" + pid, fs, fx0, fy0);
                        }
                    }
                }
                hairOverrideScale = os; hairOverrideOX = oxx; hairOverrideOY = oyy;
                if (Dolls.DebugOn && Dolls.LogOnce("fit:" + (rawRace ?? "-") + ":" + (hairOverrideValid ? "p" : "d")))
                {
                    Log.Message("[NHT fit] race=" + (rawRace ?? "-") + " alias=" + (race ?? "-")
                        + " fit=" + (hairFit == null ? "null" : (hairFit.scale + "/" + hairFit.offsetX + "/" + hairFit.offsetY))
                        + " override=" + hairOverrideValid + " os=" + os + "/" + oxx + "/" + oyy
                        + " canvas=" + CanvasRace(DefDatabase<ThingDef>.GetNamedSilentFail(rawRace)));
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
                    lastInitPawn = null;
                    lastInitHairDef = null;
                    lastInitVarHash = 0;
                    lastInitSet = null;
                    skipLogged.Clear();
                    aboveLogged = false;
                    hairMapWritten.Clear();
                    // 必须置空（不能只 Clear）：UseFit 只在 null 时重新加载 Def
                    hairFits = null;
                    hairFit = null;
                    hairLayerKey = null;
                    hairLayerDef = null;
                    hairOverrideValid = false;
                    PartTintAndFollowRuntime.ResetCache();
                    EyeDisplayRuntime.ResetCache();
                }
                catch (Exception) { }
            }

            private static Type bodyAddonBaseType;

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
                        || pt.IndexOf("/addonB/", StringComparison.OrdinalIgnoreCase) >= 0
                        || pt.IndexOf("/addonC/", StringComparison.OrdinalIgnoreCase) >= 0
                        || PathHasHairB(pt)
                        || PathHasHairA(pt))
                        return true;
                }
                return false;
            }

            private static bool AddonCanDrawForPawn(object ad, Pawn pawn)
            {
                if (ad == null || pawn == null) return true;
                try
                {
                    if (bodyAddonBaseType == null)
                    {
                        Type bt = AccessTools.TypeByName("AlienRace.AlienPartGenerator+BodyAddon");
                        if (bt == null)
                        {
                            for (Type curT = ad.GetType(); curT != null; curT = curT.BaseType)
                            {
                                if (curT.Name == "BodyAddon") { bt = curT; break; }
                            }
                        }
                        bodyAddonBaseType = bt;
                    }
                    MethodInfo canDrawM = ad.GetType().GetMethod("CanDrawAddon",
                        BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
                        null, new Type[] { typeof(Pawn) }, null);
                    if (canDrawM != null && bodyAddonBaseType != null && canDrawM.DeclaringType != bodyAddonBaseType)
                    {
                        if (MissingPartRuntime.HeadMissing)
                        {
                            FieldInfo hdf = AccessTools.Field(ad.GetType(), "hairDefName");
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
                    if (canDrawM != null)
                    {
                        FieldInfo cf = AccessTools.Field(ad.GetType(), "conditions");
                        System.Collections.IList conds = cf == null ? null : cf.GetValue(ad) as System.Collections.IList;
                        if (conds != null && conds.Count > 0)
                        {
                            bool hasStyle = false;
                            for (int i = 0; i < conds.Count; i++)
                            {
                                object c = conds[i];
                                if (c == null) continue;
                                string cn = c.GetType().Name;
                                if (cn == "ConditionStyle") hasStyle = true;
                                if (cn.IndexOf("Apparel", StringComparison.OrdinalIgnoreCase) >= 0
                                    || cn.IndexOf("Posture", StringComparison.OrdinalIgnoreCase) >= 0
                                    || cn.IndexOf("Moving", StringComparison.OrdinalIgnoreCase) >= 0
                                    || cn.IndexOf("Drafted", StringComparison.OrdinalIgnoreCase) >= 0
                                    || cn.IndexOf("Job", StringComparison.OrdinalIgnoreCase) >= 0
                                    || cn.IndexOf("BodyPart", StringComparison.OrdinalIgnoreCase) >= 0
                                    || cn.IndexOf("Damage", StringComparison.OrdinalIgnoreCase) >= 0
                                    || cn.IndexOf("RotStage", StringComparison.OrdinalIgnoreCase) >= 0)
                                {
                                    hasStyle = false;
                                    break;
                                }
                            }
                            if (hasStyle) return Convert.ToBoolean(canDrawM.Invoke(ad, new object[] { pawn }));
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
                    try { px = t.GetPixels32(); } catch (Exception) { px = null; }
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

            private static bool HeadTopUnits(out float topUnits, out float headH)
            {
                topUnits = 0f; headH = 0f;
                try
                {
                    if (curWidget == null) return false;
                    PropertyInfo ctxP = curWidget.GetType().GetProperty("Ctx", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    object ctx = ctxP == null ? null : ctxP.GetValue(curWidget);
                    if (ctx == null) return false;
                    FieldInfo mainF = AccessTools.Field(ctx.GetType(), "MainDoll");
                    object doll = mainF == null ? null : mainF.GetValue(ctx);
                    if (doll == null) return false;
                    FieldInfo hpF = AccessTools.Field(doll.GetType(), "headPart");
                    string headName = hpF == null ? null : hpF.GetValue(doll) as string;
                    FieldInfo partsF = AccessTools.Field(doll.GetType(), "Parts");
                    System.Collections.IList parts = partsF == null ? null : partsF.GetValue(doll) as System.Collections.IList;
                    if (parts == null || string.IsNullOrEmpty(headName)) return false;
                    foreach (object pt in parts)
                    {
                        FieldInfo dF = AccessTools.Field(pt.GetType(), "defName");
                        string dn = dF == null ? null : dF.GetValue(pt) as string;
                        if (dn != headName) continue;
                        FieldInfo pf = AccessTools.Field(pt.GetType(), "position");
                        FieldInfo hf2 = AccessTools.Field(pt.GetType(), "height");
                        if (pf == null) return false;
                        Vector2 pos = (Vector2)pf.GetValue(pt);
                        headH = hf2 == null ? 0f : Math.Abs(Convert.ToSingle(hf2.GetValue(pt)));
                        topUnits = pos.y - headH / 2f;
                        return true;
                    }
                }
                catch (Exception) { }
                return false;
            }

            private static float AutoFixShift(string race, Texture2D tex, Rect[] pending, Rect dollRect, float k, Pawn pawn, out float scaleMul)
            {
                scaleMul = 1f;
                float rh = FitH(dollRect);   // t63：用拟合后的实际高度做比例基准（没有 UI 介入时等于矩形高
                try
                {
                    CustomDollsSettings st = CustomDollsMod.Settings;
                    if (st == null || !st.autoFixHair || string.IsNullOrEmpty(race) || tex == null) return 0f;
                    if (st.hairAutoFix == null) st.hairAutoFix = new List<string>();
                    // 缓存按「娃娃/种族#小人@缩放,偏移」分开：切换娃娃（如 Ratkin_New）或重导出参数后自动失效
                    int apid0 = pawn != null ? pawn.thingIDNumber : -1;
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
                    int apid = pawn != null ? pawn.thingIDNumber : -1;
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
                                return f * rh;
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
                    if (Math.Abs(dev) < thr) return 0f;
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
                    return shift;
                }
                catch (Exception) { return 0f; }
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

            private static readonly Dictionary<Type, MethodInfo> addonPathMethods = new Dictionary<Type, MethodInfo>();
            private static bool addonPathWarned;
            private static string ResolveAddonPath(Pawn pawn, int index, int variant)
            {
                try
                {
                    AddonMeta am;
                    if (cur == null || cur.meta == null || !cur.meta.TryGetValue(index, out am) || am.addon == null) return null;
                    Type t = am.addon.GetType();
                    MethodInfo mi;
                    if (!addonPathMethods.TryGetValue(t, out mi))
                    {
                        foreach (MethodInfo m in t.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic))
                        {
                            if (m.Name != "GetPath") continue;
                            ParameterInfo[] ps = m.GetParameters();
                            if (ps.Length == 4 && ps[0].ParameterType == typeof(Pawn)) { mi = m; break; }
                        }
                        addonPathMethods[t] = mi;
                    }
                    if (mi == null) return null;
                    ParameterInfo[] pars = mi.GetParameters();
                    object[] args = new object[4];
                    args[0] = pawn;
                    args[1] = variant;
                    args[2] = pars[2].ParameterType == typeof(int?) ? (object)(int?)variant : (object)variant;
                    args[3] = null;
                    return mi.Invoke(am.addon, args) as string;
                }
                catch (Exception e)
                {
                    if (!addonPathWarned)
                    {
                        addonPathWarned = true;
                        if (Dolls.DebugOn) Log.Warning("[NHT hair] addon path resolve failed: " + e.GetType().Name + " " + e.Message);
                    }
                    return null;
                }
            }

            /* 当前娃娃头部中心（NHT 娃娃坐标单位，相对娃娃中心） */
            private static bool headDeltaValid;
            private static float headDeltaX, headDeltaY;

            private static bool HeadCenterDelta(out float dx, out float dy)
            {
                dx = 0f; dy = 0f;
                if (headDeltaValid) { dx = headDeltaX; dy = headDeltaY; return true; }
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
                    if (curWidget == null) return false;
                    PropertyInfo ctxP = curWidget.GetType().GetProperty("Ctx", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    object ctx = ctxP == null ? null : ctxP.GetValue(curWidget);
                    if (ctx == null) return false;
                    FieldInfo mainF = AccessTools.Field(ctx.GetType(), "MainDoll");
                    object doll = mainF == null ? null : mainF.GetValue(ctx);
                    if (doll == null) return false;
                    FieldInfo hpF = AccessTools.Field(doll.GetType(), "headPart");
                    string headName = hpF == null ? null : hpF.GetValue(doll) as string;
                    FieldInfo partsF = AccessTools.Field(doll.GetType(), "Parts");
                    System.Collections.IList parts = partsF == null ? null : partsF.GetValue(doll) as System.Collections.IList;
                    if (parts == null || string.IsNullOrEmpty(headName)) return false;
                    foreach (object pt in parts)
                    {
                        FieldInfo dF = AccessTools.Field(pt.GetType(), "defName");
                        string dn = dF == null ? null : dF.GetValue(pt) as string;
                        if (dn != headName) continue;
                        FieldInfo pf = AccessTools.Field(pt.GetType(), "position");
                        if (pf == null) return false;
                        Vector2 pos = (Vector2)pf.GetValue(pt);
                        dx = pos.x; dy = pos.y;
                        return true;
                    }
                }
                catch (Exception) { }
                return false;
            }

            private static string BodytypeName(object doll)
            {
                try
                {
                    object bt = ReadEnumLike(doll, "bodytype");
                    if (bt == null) return "";
                    string n = bt as string;
                    if (n != null) return n;
                    object dn = ReadEnumLike(bt, "defName");
                    if (dn is string) return (string)dn;
                    return bt.ToString() ?? "";
                }
                catch (Exception) { return ""; }
            }

            private static readonly Dictionary<string, Vector2> refHeadCache = new Dictionary<string, Vector2>();

            private static bool RefHead(string race, out float rx, out float ry)
            {
                rx = 0f; ry = 0f;
                if (!string.IsNullOrEmpty(race))
                {
                    Vector2 cached;
                    if (refHeadCache.TryGetValue(race, out cached)) { rx = cached.x; ry = cached.y; return true; }
                }
                try
                {
                    if (string.IsNullOrEmpty(race)) return false;
                    Dictionary<string, List<HumanlikeDoll>> map = Dolls.ByRace();
                    List<HumanlikeDoll> list;
                    if (map == null || !map.TryGetValue(race, out list) || list == null || list.Count == 0) return false;
                    HumanlikeDoll pick = null;
                    int bestScore = int.MaxValue;
                    string bestDef = null;
                    for (int i = 0; i < list.Count; i++)
                    {
                        HumanlikeDoll d = list[i];
                        if (d == null) continue;
                        string bt = BodytypeName(d);
                        int score = (bt == "*" || bt.Length == 0) ? 0 : (bt == "Female" ? 1 : 2);
                        string dn = d.defName ?? "";
                        if (score < bestScore || (score == bestScore && string.CompareOrdinal(dn, bestDef ?? "") < 0))
                        {
                            bestScore = score; bestDef = dn; pick = d;
                        }
                    }
                    if (pick == null) return false;
                    object hp = ReadEnumLike(pick, "headPart");
                    string headName = hp as string;
                    if (string.IsNullOrEmpty(headName)) return false;
                    object partsObj = ReadEnumLike(pick, "parts");
                    System.Collections.IList parts = partsObj as System.Collections.IList;
                    if (parts == null) return false;
                    for (int i = 0; i < parts.Count; i++)
                    {
                        object p = parts[i];
                        if (p == null) continue;
                        object dn = ReadEnumLike(p, "defName");
                        if (!(dn is string) || (string)dn != headName) continue;
                        object pos = ReadEnumLike(p, "position");
                        if (pos is Vector2)
                        {
                            Vector2 v = (Vector2)pos; rx = v.x; ry = v.y;
                            if (!string.IsNullOrEmpty(race)) refHeadCache[race] = v;
                            return true;
                        }
                    }
                }
                catch (Exception) { }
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
                if (pawn != null && ReferenceEquals(pawn, lastInitPawn) && ReferenceEquals(hd, lastInitHairDef)
                    && varHash == lastInitVarHash && lastInitSet != null)
                {
                    cur = lastInitSet;
                    return;
                }
                string hairKey = hd == null ? "" : (hd.defName ?? "");
                // 注意：这里不能在给 cur 赋值前提前 return。cur 是静态字段，提前返回会把上一个
                string key = (raceDef == null ? "?" : raceDef.defName) + "|" + hairKey + "|" + AddonVariantSignature(pawn);
                AddonSet cached;
                if (addonSets.TryGetValue(key, out cached))
                {
                    cur = cached;
                    lastInitPawn = pawn; lastInitHairDef = hd; lastInitVarHash = varHash; lastInitSet = cached;
                    WriteHairMap(raceDef, cached);
                    return;
                }
                cur = new AddonSet();
                addonSets[key] = cur;
                lastInitPawn = pawn; lastInitHairDef = hd; lastInitVarHash = varHash; lastInitSet = cur;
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
                        FieldInfo nmF = DollPartReflection.CachedField(adNameFieldByType, ad.GetType(), "name");
                        FieldInfo ptF = DollPartReflection.CachedField(adPathFieldByType, ad.GetType(), "path");
                        string nm = nmF == null ? "" : (nmF.GetValue(ad) as string ?? "");
                        string pt = ptF == null ? "" : (ptF.GetValue(ad) as string ?? "");
                        if (!AddonCanDrawForPawn(ad, pawn))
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
                            if (!dupAhoge) { cur.over.Add(i); cur.overPath.Add(pt); cur.overNames.Add(lowNm); cur.meta[i] = meta; }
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
                            if (!thisA && thisB && bgIsA)
                            {
                                // t118：已经有 A（后脑层）时，B（hairB / SideHair）作为侧层单独画，不再被丢弃
                                cur.side.Add(i); cur.sidePath.Add(pt);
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
                            else if (allLayersBg) { cur.backExtra.Add(i); cur.backExtraPath.Add(pt); }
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
                            if (small)
                            {
                                if (allLayers || cur.extra.Count < 2) { cur.extra.Add(i); cur.extraPath.Add(pt); }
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
                                cur.extra.Add(i); cur.extraPath.Add(pt); cur.meta[i] = meta; cur.meta[i] = meta;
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
                        StringBuilder dump = new StringBuilder("[NHT Custom Dolls] addon list:");
                        for (int i = 0; i < addons.Count; i++)
                        {
                            object ad2 = addons[i];
                            if (ad2 == null) continue;
                            FieldInfo nm2 = DollPartReflection.CachedField(adNameFieldByType, ad2.GetType(), "name");
                            FieldInfo pt2 = DollPartReflection.CachedField(adPathFieldByType, ad2.GetType(), "path");
                            dump.Append("\n  [" + i + "] " + (nm2 == null ? "?" : (nm2.GetValue(ad2) as string))
                                + " -> " + (pt2 == null ? "?" : (pt2.GetValue(ad2) as string)));
                        }
                        Dolls.LogDebug("addons:" + key, dump.ToString());
                        Dolls.LogDebug("addons:" + key + "|sum", "[NHT Custom Dolls] hair addons(" + key + "): main=" + cur.main + " bg=" + cur.bg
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

            private static List<string> ActiveAddonPathsOf(Pawn pawn)
            {
                if (pawn == null || alienCompType == null) return null;
                try
                {
                    foreach (ThingComp c in pawn.AllComps)
                    {
                        if (!alienCompType.IsInstanceOfType(c)) continue;
                        FieldInfo agf = AccessTools.Field(c.GetType(), "addonGraphics");
                        IList list = agf == null ? null : agf.GetValue(c) as IList;
                        if (list == null) return null;
                        List<string> paths = new List<string>();
                        for (int i = 0; i < list.Count; i++)
                        {
                            object a = list[i];
                            FieldInfo pf = a == null ? null : AccessTools.Field(a.GetType(), "path");
                            string ap = pf == null ? null : pf.GetValue(a) as string;
                            if (!string.IsNullOrEmpty(ap)) paths.Add(ap);
                        }
                        return paths;
                    }
                }
                catch (Exception) { }
                return null;
            }

            // t153：该 pawn 的 HAR addonVariants（负数=该性别/基因下未激活）。
            private static List<int> AddonVariantsOf(Pawn pawn)
            {
                if (pawn == null || alienCompType == null || addonVariantsField == null) return null;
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
