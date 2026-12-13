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
    // ------------------------------------------------------------------ hooks
    [StaticConstructorOnStartup]
    public static partial class Bootstrap
    {
        public static void ResetFitCache()
        {
            HairFix.ResetFitCache();
        }

        internal static bool CanvasRace(ThingDef def)
        {
            return HairFix.CanvasRace(def);
        }

        internal static bool CanvasRace(string raceKey, Pawn pawn)
        {
            return HairFix.CanvasRace(raceKey, pawn);
        }

        static Bootstrap()
        {
            try
            {
                // t78：版本横幅 + 种族映射清单（每次启动一条，方便核对实际加载的 DLL）
                try
                {
                    StringBuilder sb = new StringBuilder();
                    int n = 0;
                    List<RaceAliasDef> aliases = DefDatabase<RaceAliasDef>.AllDefsListForReading;
                    for (int ai = 0; aliases != null && ai < aliases.Count; ai++)
                    {
                        RaceAliasDef a = aliases[ai];
                        if (a == null) continue;
                        if (n > 0) sb.Append(", ");
                        sb.Append(a.from).Append("->").Append(a.to);
                        n++;
                    }
                    Log.Message("[NHT build] t196 layers=" + DefDatabase<HairLayerDef>.AllDefsListForReading.Count + " loaded, debug=" + (CustomDollsMod.Settings != null && CustomDollsMod.Settings.debug)
                        + " raceAlias=" + n + (n > 0 ? (" [" + sb.ToString() + "]") : ""));
                }
                catch (Exception e) { Log.Message("[NHT build] alias dump failed: " + e.GetType().Name); }

                try
                {
                    if (CustomDollsMod.Settings != null) CustomDollsMod.Settings.AutoEnableRjwLayoutIfNeeded();
                }
                catch (Exception) { }

                Harmony harmony = new Harmony(Dolls.Prefix);
                int patched = 0;

                MethodInfo getMain = AccessTools.Method(typeof(DollRenderContext), "GetMainDoll",
                    new Type[] { typeof(Pawn), typeof(string), typeof(string), typeof(string) });
                if (getMain != null)
                {
                    harmony.Patch(getMain, null,
                        new HarmonyMethod(typeof(Bootstrap).GetMethod("GetMainDollPostfix", BindingFlags.Static | BindingFlags.NonPublic)), null, null);
                    patched++;
                }
                else
                {
                    Log.Warning("[NHT Custom Dolls] DollRenderContext.GetMainDoll not found.");
                }

                // 附加形态别名：让 *_YR_Bote 之类在 NHT 的 DollManager 里复用主形态
                try
                {
                    Type dmOpen = null;
                    foreach (Type t in typeof(HumanlikeDoll).Assembly.GetTypes())
                    {
                        if (t.Name == "DollManager`1" && t.IsGenericTypeDefinition) { dmOpen = t; break; }
                    }
                    Type[] dollTypes = new Type[] { typeof(HumanlikeDoll), typeof(HandDoll), typeof(FeetDoll) };
                    for (int i = 0; dmOpen != null && i < dollTypes.Length; i++)
                    {
                        Type dm = dmOpen.MakeGenericType(dollTypes[i]);
                        MethodInfo getDoll = dm.GetMethod("GetDoll", new Type[] { typeof(string), typeof(string), typeof(string) });
                        if (getDoll == null) continue;
                        harmony.Patch(getDoll,
                            new HarmonyMethod(typeof(Bootstrap).GetMethod("BodyAliasPrefix", BindingFlags.Static | BindingFlags.NonPublic)), null, null, null);
                        patched++;
                    }
                }
                catch (Exception e)
                {
                    if (CustomDollsMod.Settings != null && CustomDollsMod.Settings.debug) Log.Warning("[NHT Custom Dolls] body alias patch skipped: " + e.Message);
                }

                MethodInfo getXeno = AccessTools.Method(typeof(DollDrawer), "GetXenotype", new Type[] { typeof(Pawn) });
                if (getXeno != null)
                {
                    harmony.Patch(getXeno,
                        new HarmonyMethod(typeof(Bootstrap).GetMethod("GetXenotypePrefix", BindingFlags.Static | BindingFlags.NonPublic)), null, null, null);
                    patched++;
                }

                MethodInfo solve = AccessTools.Method(typeof(BodyPartIndexesRemap), "Solve", new Type[] { typeof(Pawn) });
                if (solve != null)
                {
                    harmony.Patch(solve, null,
                        new HarmonyMethod(typeof(Bootstrap).GetMethod("SolvePostfix", BindingFlags.Static | BindingFlags.NonPublic)), null, null);
                    patched++;
                }

                // 机械体/非类人自定义娃娃支持：原模组 NHT 默认按 WildManUtility.NonHumanlikeOrWildMan 隐藏娃娃列，
                // 这里只对「在本模组有自定义娃娃（含 RaceAliasDef）」的非类人单位放行，不影响原版机械体与动物。
                try
                {
                    Assembly nhtAsm = typeof(HumanlikeDoll).Assembly;
                    MethodInfo transpiler = typeof(Bootstrap).GetMethod("NonHumanlikeToHideDollTranspiler", BindingFlags.Static | BindingFlags.NonPublic);

                    Type newTabType = nhtAsm.GetType("NiceHealthTab.NewTabViewRenderer");
                    if (newTabType != null)
                    {
                        MethodInfo winW = AccessTools.Method(newTabType, "WindowWidthFor", new Type[] { typeof(Pawn) });
                        if (winW != null)
                        {
                            harmony.Patch(winW, null,
                                new HarmonyMethod(typeof(Bootstrap).GetMethod("WindowWidthForPostfix", BindingFlags.Static | BindingFlags.NonPublic)), null, null);
                            patched++;
                        }
                        MethodInfo drawWin = AccessTools.Method(newTabType, "DrawWindow");
                        if (drawWin != null && transpiler != null)
                        {
                            harmony.Patch(drawWin, null, null, new HarmonyMethod(transpiler), null);
                            patched++;
                        }
                    }

                    Type legacyListingPatch = nhtAsm.GetType("NiceHealthTab.Patches+DrawHediffListing_Patch");
                    MethodInfo legacyPrefix = legacyListingPatch == null ? null : AccessTools.Method(legacyListingPatch, "Prefix");
                    if (legacyPrefix != null && transpiler != null)
                    {
                        harmony.Patch(legacyPrefix, null, null, new HarmonyMethod(transpiler), null);
                        patched++;
                    }

                    // [LFS] UI Rethemed - Inspector Tabs：其 NiceHealthTab_Body 列独立配置了
                    // <hideFor>Verse.WildManUtility.NonHumanlikeOrWildMan</hideFor>，绕过了 NHT 原生窗口，
                    // 这里对配置了自定义娃娃的非类人/机械体在 ShowsFor Postfix 放行（同时尊重 LFS 自身的 failed/TurnedOff）。
                    Type lfsTabCol = AccessTools.TypeByName("UIRethemed.InspectorTabs.TabColumnDef");
                    if (lfsTabCol != null)
                    {
                        MethodInfo showsFor = AccessTools.Method(lfsTabCol, "ShowsFor", new Type[] { typeof(Pawn) });
                        MethodInfo lfsPostfix = typeof(Bootstrap).GetMethod("LfsTabColumnShowsForPostfix", BindingFlags.Static | BindingFlags.NonPublic);
                        if (showsFor != null && lfsPostfix != null)
                        {
                            lfsTabColFailedField = AccessTools.Field(lfsTabCol, "failed");
                            lfsTabColTurnedOffProp = AccessTools.Property(lfsTabCol, "TurnedOff");
                            harmony.Patch(showsFor, null, new HarmonyMethod(lfsPostfix), null, null);
                            patched++;
                        }
                    }

                    // 护甲覆盖判定对 pawn.apparel 为空的机械体做空指针保护
                    MethodInfo apparelBoolGuard = typeof(Bootstrap).GetMethod("ApparelNullGuardBoolPrefix", BindingFlags.Static | BindingFlags.NonPublic);
                    MethodInfo apparelCalcGuard = typeof(Bootstrap).GetMethod("ApparelNullGuardCalcPrefix", BindingFlags.Static | BindingFlags.NonPublic);
                    Type partRendererType = nhtAsm.GetType("NiceHealthTab.DollPartRenderer");
                    MethodInfo prCovers = partRendererType == null ? null : AccessTools.Method(partRendererType, "IsApparelCoversPart", new Type[] { typeof(Pawn), typeof(BodyPartRecord) });
                    if (prCovers != null && apparelBoolGuard != null)
                    {
                        harmony.Patch(prCovers, new HarmonyMethod(apparelBoolGuard), null, null, null);
                        patched++;
                    }
                    MethodInfo ddCovers = AccessTools.Method(typeof(DollDrawer), "IsApparelCoversPart", new Type[] { typeof(Pawn), typeof(BodyPartRecord) });
                    if (ddCovers != null && apparelBoolGuard != null)
                    {
                        harmony.Patch(ddCovers, new HarmonyMethod(apparelBoolGuard), null, null, null);
                        patched++;
                    }
                    MethodInfo ddCalc = AccessTools.Method(typeof(DollDrawer), "CalcArmorCover",
                        new Type[] { typeof(Pawn), typeof(BodyPartRecord), typeof(float).MakeByRefType() });
                    if (ddCalc != null && apparelCalcGuard != null)
                    {
                        harmony.Patch(ddCalc, new HarmonyMethod(apparelCalcGuard), null, null, null);
                        patched++;
                    }
                    MethodInfo getOutline = AccessTools.Method(typeof(Doll), "GetOutlineRect", new Type[] { typeof(Rect) });
                    if (getOutline != null)
                    {
                        harmony.Patch(getOutline, null,
                            new HarmonyMethod(typeof(Bootstrap).GetMethod("GetOutlineRectPostfix", BindingFlags.Static | BindingFlags.NonPublic)), null, null);
                        patched++;
                    }
                }
                catch (Exception e)
                {
                    Log.Warning("[NHT Custom Dolls] non-humanlike doll patch failed: " + e);
                }

                // hair: HAR races draw hair as body addons, so swap the texture while NHT draws
                Type widgetType = typeof(HumanlikeDoll).Assembly.GetType("NiceHealthTab.DollWidget");
                MethodInfo drawMain = widgetType == null ? null : AccessTools.Method(widgetType, "DrawMainDoll");
                Type hairFix = typeof(HairFix);
                if (drawMain != null && hairFix != null)
                {
                    harmony.Patch(drawMain,
                        new HarmonyMethod(hairFix.GetMethod("Prefix", BindingFlags.Static | BindingFlags.NonPublic)),
                        new HarmonyMethod(hairFix.GetMethod("Postfix", BindingFlags.Static | BindingFlags.NonPublic)), null, null);
                    patched++;
                    int partHooks = 0;
                    MethodInfo drawDollPrefix = typeof(HandOverrideRuntime).GetMethod("DrawDollPrefix", BindingFlags.Static | BindingFlags.NonPublic);
                    MethodInfo drawDollPostfix = typeof(HandOverrideRuntime).GetMethod("DrawDollPostfix", BindingFlags.Static | BindingFlags.NonPublic);
                    foreach (Type tt in typeof(HumanlikeDoll).Assembly.GetTypes())
                    {
                        MethodInfo[] ms;
                        try { ms = tt.GetMethods(BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic); }
                        catch (Exception) { continue; }
                        foreach (MethodInfo mi in ms)
                        {
                            if (mi.IsAbstract) continue;
                            if (mi.Name == "DrawDoll")
                            {
                                try
                                {
                                    harmony.Patch(mi,
                                        new HarmonyMethod(drawDollPrefix),
                                        new HarmonyMethod(drawDollPostfix), null, null);
                                }
                                catch (Exception) { }
                                continue;
                            }
                            if (mi.Name != "DrawPart") continue;
                            try
                            {
                                harmony.Patch(mi,
                                    new HarmonyMethod(hairFix.GetMethod("PartPrefix", BindingFlags.Static | BindingFlags.NonPublic)),
                                    new HarmonyMethod(hairFix.GetMethod("PartPostfix", BindingFlags.Static | BindingFlags.NonPublic)), null, null);
                                partHooks++;
                                if (Dolls.DebugOn && partHooks <= 5)
                                {
                                    StringBuilder sb = new StringBuilder();
                                    foreach (ParameterInfo pi0 in mi.GetParameters()) sb.Append(pi0.ParameterType.Name).Append(' ').Append(pi0.Name).Append(", ");
                                    Log.Message("[NHT part sig] " + tt.Name + "." + mi.Name + "(" + sb.ToString().TrimEnd(' ', ',') + ")");
                                }
                            }
                            catch (Exception) { }
                        }
                    }
                    
                    // 个别画布「始终显示眼睛」：Patch NHT 汇编里所有 get_ShowEyes 属性 getter（NHT 里 ShowEyes 是计算属性）
                    int eyeShowHooks = 0;
                    try
                    {
                        MethodInfo showEyesPostfix = typeof(EyeDisplayRuntime).GetMethod("ShowEyesPostfix", BindingFlags.Static | BindingFlags.NonPublic);
                        if (showEyesPostfix != null)
                        {
                            BindingFlags gbf = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly;
                            foreach (Type tt in typeof(HumanlikeDoll).Assembly.GetTypes())
                            {
                                MethodInfo getShowEyes = null;
                                try { getShowEyes = tt.GetMethod("get_ShowEyes", gbf); }
                                catch (Exception) { }
                                if (getShowEyes == null || getShowEyes.IsAbstract || getShowEyes.ContainsGenericParameters) continue;
                                try
                                {
                                    harmony.Patch(getShowEyes, null, new HarmonyMethod(showEyesPostfix), null, null);
                                    eyeShowHooks++;
                                    patched++;
                                    Log.Message("[NHT Custom Dolls] eye show hook #" + eyeShowHooks + ": " + tt.FullName + "." + getShowEyes.Name);
                                }
                                catch (Exception) { }
                            }
                        }
                    }
                    catch (Exception) { }
                    if (eyeShowHooks == 0) Log.Warning("[NHT Custom Dolls] eye show hook: 0 get_ShowEyes found!");

                    // A 方案：给 NHT 画原版头发的方法挂前缀（开关打开时跳过白发）
                    int hairDrawHooks = 0;
                    try
                    {
                        MethodInfo hairDrawPrefix = hairFix.GetMethod("HairDrawPrefix", BindingFlags.Static | BindingFlags.NonPublic);
                        foreach (Type tt in typeof(HumanlikeDoll).Assembly.GetTypes())
                        {
                            MethodInfo[] ms;
                            try { ms = tt.GetMethods(BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic); }
                            catch (Exception) { continue; }
                            foreach (MethodInfo mi in ms)
                            {
                                if (mi.IsAbstract || mi.ContainsGenericParameters) continue;
                                string nm = mi.Name;
                                if (nm.IndexOf("Draw", StringComparison.OrdinalIgnoreCase) < 0) continue;
                                if (nm.IndexOf("Hair", StringComparison.OrdinalIgnoreCase) < 0) continue;
                                try
                                {
                                    harmony.Patch(mi, new HarmonyMethod(hairDrawPrefix), null, null, null);
                                    hairDrawHooks++;
                                    if (Dolls.DebugOn && hairDrawHooks <= 20)
                                    {
                                        StringBuilder hb = new StringBuilder();
                                        foreach (ParameterInfo hpi in mi.GetParameters()) hb.Append(hpi.ParameterType.Name).Append(' ').Append(hpi.Name).Append(", ");
                                        Log.Message("[NHT hair cand] " + tt.Name + "." + nm + "(" + hb.ToString().TrimEnd(' ', ',') + ")");
                                    }
                                }
                                catch (Exception) { }
                            }
                        }
                    }
                    catch (Exception) { }
                    Log.Message("[NHT Custom Dolls] vanilla hair skip hooks=" + hairDrawHooks);
                    Log.Message("[NHT Custom Dolls] hair hook on " + widgetType.FullName + ".DrawMainDoll, part hooks=" + partHooks);

                    // 头部缺失剪影与原版头饰覆盖拦截
                    try
                    {
                        Type dprType = typeof(HumanlikeDoll).Assembly.GetType("NiceHealthTab.DollPartRenderer");
                        MethodInfo dho = dprType == null ? null : AccessTools.Method(dprType, "DrawHeadOverlay");
                        if (dho != null)
                        {
                            harmony.Patch(dho,
                                new HarmonyMethod(hairFix.GetMethod("HeadOverlayPrefix", BindingFlags.Static | BindingFlags.NonPublic)),
                                null, null, null);
                            patched++;
                        }
                    }
                    catch (Exception) { }

                    // 装饰贴纸 / 虚拟部位自定义悬停提示与注册补救（无条件挂载，不依赖 debug 开关）
                    try
                    {
                        MethodInfo drawTipsDecor = AccessTools.Method(widgetType, "DrawTooltips");
                        if (drawTipsDecor != null)
                        {
                            harmony.Patch(drawTipsDecor,
                                new HarmonyMethod(typeof(DecorPartRuntime).GetMethod("DrawTooltipsPrefix", BindingFlags.Static | BindingFlags.NonPublic)),
                                null, null, null);
                        }
                        MethodInfo addPartPrefix = typeof(DecorPartRuntime).GetMethod("AddPartPrefix", BindingFlags.Static | BindingFlags.Public);
                        MethodInfo addPart = AccessTools.Method(typeof(Doll), "AddPart", new Type[] { typeof(DollBodyPart) })
                            ?? AccessTools.Method(typeof(Doll), "AddPart", new Type[] { typeof(DollBodyPartDef) });
                        if (addPart != null && addPartPrefix != null)
                        {
                            harmony.Patch(addPart, new HarmonyMethod(addPartPrefix), null, null, null);
                            patched++;
                        }
                        MethodInfo humanAddPart = typeof(HumanlikeDoll).GetMethod("AddPart",
                            BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly,
                            null, new Type[] { typeof(DollBodyPart) }, null);
                        if (humanAddPart != null && humanAddPart != addPart && addPartPrefix != null)
                        {
                            harmony.Patch(humanAddPart, new HarmonyMethod(addPartPrefix), null, null, null);
                            patched++;
                        }
                        DecorPartRuntime.RegisterMissingDecorParts();
                        DecorPartRuntime.RepairHumanlikeHeadParts();
                    }
                    catch (Exception) { }

                    if (Dolls.DebugOn) try
                    {
                        MethodInfo drawTips = AccessTools.Method(widgetType, "DrawTooltips");
                        if (drawTips != null)
                        {
                            harmony.Patch(drawTips, null,
                                new HarmonyMethod(typeof(Bootstrap).GetMethod("TooltipDiagPostfix", BindingFlags.Static | BindingFlags.NonPublic)), null, null);
                            Log.Message("[NHT hover] tooltip diag hook installed");
                        }
                        else Log.Message("[NHT hover] DrawTooltips not found");
                        // t112（临时诊断）：看提示有没有登记进 TooltipHandler、登记时 ctx 里的文本是否还在
                        try
                        {
                            Type th = AccessTools.TypeByName("Verse.TooltipHandler");
                            MethodInfo dtg = th == null ? null : AccessTools.Method(th, "DoTooltipGUI");
                            if (dtg != null)
                            {
                                harmony.Patch(dtg,
                                    new HarmonyMethod(typeof(Bootstrap).GetMethod("TooltipGuiDiagPrefix", BindingFlags.Static | BindingFlags.NonPublic)), null, null, null);
                                Log.Message("[NHT hover] dotip diag hook installed");
                            }
                        }
                        catch (Exception) { }
                    }
                    catch (Exception e) { Log.Message("[NHT hover] hook failed: " + e.GetType().Name); }
                }
                else
                {
                    Log.Warning("[NHT Custom Dolls] hair hook target missing: widget=" + (widgetType != null)
                        + " method=" + (drawMain != null) + " class=" + (hairFix != null));
                }

                try { Dolls.ApplyHairColorModeDefaults(); } catch (Exception) { }
                Dictionary<string, List<HumanlikeDoll>> map = Dolls.ByRace();
                if (Dolls.DebugOn) Log.Message("[NHT Custom Dolls] hooks: " + patched + ", races with dolls: " + (map == null ? 0 : map.Count));
                // t47-B1/F5：boot 行整体放进 DebugOn（CurrentPath 现在无副作用），
                // 并在这里补发 ExposeData 阶段无法落盘的 color:restore 提示（那时 Settings 还是 null）。
                if (Dolls.DebugOn)
                {
                    Dolls.LogDebug("boot", "[NHT Custom Dolls] hooks: " + patched + ", races with dolls: " + (map == null ? 0 : map.Count)
                        + ", log file=" + Dolls.DbgFile.CurrentPath);
                    if (Dolls.PendingColorRestore)
                    {
                        Dolls.PendingColorRestore = false;
                        Dolls.LogDebug("color:restore", "[NHT color] restore desatColorsOn=true (legacy)");
                    }
                }
            }
            catch (Exception e)
            {
                Log.Error("[NHT Custom Dolls] bootstrap failed: " + e);
            }
        }

        public static void ClearHairAutoFix()
        {
            try
            {
                CustomDollsSettings st = CustomDollsMod.Settings;
                if (st != null && st.hairAutoFix != null)
                {
                    st.hairAutoFix.Clear();
                    st.Write();
                }
                Dolls.Invalidate();
            }
            catch (Exception) { }
        }

        public static void ResetHairState()
        {
            try { HairFix.ResetCache(); } catch (Exception) { }
        }

        public static void ResetAllSettings()
        {
            try
            {
                CustomDollsSettings st = CustomDollsMod.Settings;
                if (st != null) st.ResetToDefaults();
                HairTuning.Version++;
                Desat.Reset();
                ResetHairState();
                ResetHairDiag();
                Dolls.Invalidate();
                Dolls.ApplyHairColorModeDefaults();
                try
                {
                    if (Find.WindowStack != null)
                        Find.WindowStack.TryRemove(typeof(HairAdjustWindow), false);
                }
                catch (Exception) { }
                Log.Message("[NHT Custom Dolls] all settings and adjustment caches reset to defaults.");
            }
            catch (Exception e)
            {
                Log.Error("[NHT Custom Dolls] reset all settings failed: " + e);
            }
        }

        /// <summary>齿轮按钮在屏幕上的位置（给调整窗口定位用）</summary>
        public static Rect HairGearRect;

        /* t82：HairGearRect 是绘制所在 GUI 组的局部坐标，检视面板的 windowRect 在 LFS 下拿不到（返回 0,0），
           所以每次绘制时把齿轮左上角用 UI.GUIToScreenPoint 换成屏幕 UI 坐标；再用鼠标全局坐标交叉校验。 */
        public static Rect HairGearScreenUI;
        // t88：小窗口锚点用“旧的齿轮位置”（镜像前），窗口位置改回退后整体下移 5px
        public static Rect HairGearLegacyLocal;
        public static Rect HairGearLegacyScreen;

        public static Rect GearInScreen(Rect local)
        {
            try
            {
                MainButtonDef def = DefDatabase<MainButtonDef>.GetNamedSilentFail("Inspect");
                MainTabWindow mt = (def != null) ? def.TabWindow : null;
                if (mt != null)
                {
                    Rect wr = mt.windowRect;
                    return new Rect(local.x + wr.x, local.y + wr.y, local.width, local.height);
                }
            }
            catch (Exception) { }
            return local;
        }
        internal static int gearCloseFrame = -1;

        public static bool GearUnderMouseUI()
        {
            try
            {
                Vector2 m = UI.MousePositionOnUI;
                Rect g = HairGearScreenUI;
                if (g.width > 1f && g.height > 1f && g.Contains(m)) return true;
                Rect g2 = GearInScreen(HairGearRect);
                if (g2.width > 1f && g2.height > 1f && g2.Contains(m)) return true;
                Event e = Event.current;
                if (e != null && HairGearRect.width > 1f && HairGearRect.Contains(e.mousePosition)) return true;
            }
            catch (Exception) { }
            return false;
        }
        internal static bool gearCloseInGear;

        /// <summary>这个种族的头发是不是 HAR 附加件（true = HAR 头发；false = 原版 HairDef）</summary>
        public static bool RaceHasHarHair(ThingDef raceDef)
        {
            return HairFix.RaceHasHairAddon(raceDef);
        }

        private static void BodyAliasPrefix(ref string bodytype)
        {
            try { bodytype = Dolls.NormalizeBodyName(bodytype); }
            catch (Exception) { }
        }

        // 让背景轮廓图（Outline）跟随编辑器导出的偏移（exportOffset）与整体缩放（globalScale）
        private static void GetOutlineRectPostfix(Doll __instance, Rect Desired, ref Rect __result)
        {
            try
            {
                if (__instance == null) return;
                DollOutlineExtension ext = __instance.GetModExtension<DollOutlineExtension>();
                if (ext == null) return;
                Rect bb = __instance.BoundingBox;
                if (bb.width <= 0.01f || bb.height <= 0.01f) return;
                float kx = Desired.width / bb.width;
                float ky = Desired.height / bb.height;
                float sx = ext.scaleX > 0.01f ? ext.scaleX : (ext.scale > 0.01f ? ext.scale : 1f);
                float sy = ext.scaleY > 0.01f ? ext.scaleY : (ext.scale > 0.01f ? ext.scale : 1f);
                if (Mathf.Abs(sx - 1f) > 0.001f || Mathf.Abs(sy - 1f) > 0.001f)
                {
                    Vector2 c = __result.center;
                    float nw = __result.width * sx;
                    float nh = __result.height * sy;
                    __result = new Rect(c.x - nw * 0.5f, c.y - nh * 0.5f, nw, nh);
                }
                __result.x += ext.offsetX * kx;
                __result.y += ext.offsetY * ky;
            }
            catch (Exception) { }
        }

        // replace the doll NHT picked for this pawn (race keyed, with gender/bodytype fallback)
        private static void GetMainDollPostfix(Pawn pawn, ref HumanlikeDoll __result)        {
            try
            {
                HumanlikeDoll pick = Dolls.Pick(pawn);
                if (pick != null) __result = pick;
            }
            catch (Exception e)
            {
                Log.ErrorOnce("[NHT Custom Dolls] pick failed: " + e, 0x4E434431);
            }
        }

        // 仅当非类人单位（如米莉安机械体）在本模组有自定义娃娃时，才允许 NHT 显示娃娃列
        internal static bool ShouldHideDollForPawn(Pawn pawn)
        {
            if (pawn == null) return true;
            if (!WildManUtility.NonHumanlikeOrWildMan(pawn)) return false;
            try { return !Dolls.HasCustomDoll(pawn); }
            catch (Exception) { return true; }
        }

        private static void WindowWidthForPostfix(Pawn pawn, ref float __result)
        {
            try
            {
                if (pawn != null && WildManUtility.NonHumanlikeOrWildMan(pawn) && Dolls.HasCustomDoll(pawn))
                {
                    if (__result < 796f) __result = 796f;
                }
            }
            catch (Exception) { }
        }

        private static FieldInfo lfsTabColFailedField;
        private static PropertyInfo lfsTabColTurnedOffProp;

        private static void LfsTabColumnShowsForPostfix(object __instance, Pawn pawn, ref bool __result)
        {
            if (__result || __instance == null || pawn == null) return;
            try
            {
                Def def = __instance as Def;
                if (def == null || !string.Equals(def.defName, "NiceHealthTab_Body", StringComparison.Ordinal)) return;
                if (lfsTabColFailedField != null && (bool)lfsTabColFailedField.GetValue(__instance)) return;
                if (lfsTabColTurnedOffProp != null && (bool)lfsTabColTurnedOffProp.GetValue(__instance, null)) return;
                if (!ShouldHideDollForPawn(pawn)) __result = true;
            }
            catch (Exception) { }
        }

        private static IEnumerable<CodeInstruction> NonHumanlikeToHideDollTranspiler(IEnumerable<CodeInstruction> instructions)
        {
            MethodInfo orig = AccessTools.Method(typeof(WildManUtility), "NonHumanlikeOrWildMan", new Type[] { typeof(Pawn) });
            MethodInfo repl = typeof(Bootstrap).GetMethod("ShouldHideDollForPawn", BindingFlags.Static | BindingFlags.NonPublic);
            foreach (CodeInstruction ci in instructions)
            {
                if (orig != null && repl != null && object.Equals(ci.operand, orig))
                {
                    ci.operand = repl;
                }
                yield return ci;
            }
        }

        private static bool ApparelNullGuardBoolPrefix(Pawn pawn, ref bool __result)
        {
            if (pawn == null || pawn.apparel == null || pawn.apparel.WornApparel == null)
            {
                __result = false;
                return false;
            }
            return true;
        }

        private static bool ApparelNullGuardCalcPrefix(Pawn pawn, ref float TotalArmorValue, ref int __result)
        {
            if (pawn == null || pawn.apparel == null || pawn.apparel.WornApparel == null)
            {
                TotalArmorValue = 0f;
                __result = 0;
                return false;
            }
            return true;
        }

        /* t111（临时诊断）：把 ctx 的悬浮状态打出来，判断「没有部位名」是
           HoveredPart 为空（hovered 没命中）、还是 HoverTooltip 为空、还是 ArmorMode。 */
        private static int hoverDiagFrame = -1000;
        private static DollRenderContext lastHoverCtx;
        private static int dotipDiagFrame = -1000;

        internal static void ClearHoverDiag()
        {
            lastHoverCtx = null;
        }

        /* t112（临时诊断）：TooltipHandler.DoTooltipGUI 在整帧最后执行，
           如果此时 ctx 里的文本已经没了，说明提示虽然登记了、取文本时却是空。 */
        private static void TooltipGuiDiagPrefix()
        {
            try
            {
                if (!Dolls.DebugOn) return;
                if (Time.frameCount - dotipDiagFrame < 30) return;
                Type th = AccessTools.TypeByName("Verse.TooltipHandler");
                FieldInfo f = th == null ? null : th.GetField("activeTips", BindingFlags.Static | BindingFlags.NonPublic);
                IDictionary dict = f == null ? null : f.GetValue(null) as IDictionary;
                int n = dict == null ? -1 : dict.Count;
                string ctxTip = lastHoverCtx == null ? "noctx"
                    : (lastHoverCtx.HoverTooltip == null ? "null" : ("len" + lastHoverCtx.HoverTooltip.Length));
                string ctxPart = (lastHoverCtx == null || lastHoverCtx.HoveredPart == null)
                    ? "NULL" : lastHoverCtx.HoveredPart.def.defName;
                if (n <= 0 && ctxTip == "null") return;
                dotipDiagFrame = Time.frameCount;
                Log.Message("[NHT hover] dotip tips=" + n + " ctxTip=" + ctxTip + " ctxPart=" + ctxPart
                    + " evt=" + Event.current.type);
            }
            catch (Exception) { }
        }
        private static void TooltipDiagPostfix(object __instance)
        {
            try
            {
                if (!Dolls.DebugOn || __instance == null) return;
                if (Time.frameCount - hoverDiagFrame < 30) return;
                hoverDiagFrame = Time.frameCount;
                PropertyInfo pi = __instance.GetType().GetProperty("Ctx",
                    BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (pi == null) { Log.Message("[NHT hover] no Ctx property"); return; }
                DollRenderContext ctx = pi.GetValue(__instance, null) as DollRenderContext;
                if (ctx == null) { Log.Message("[NHT hover] ctx null"); return; }
                lastHoverCtx = ctx;
                string r18 = "?", r19 = "?", r64 = "?";
                try
                {
                    if (ctx.Remap != null)
                    {
                        r18 = ctx.Remap.Get(18).ToString();
                        r19 = ctx.Remap.Get(19).ToString();
                        r64 = ctx.Remap.Get(64).ToString();
                    }
                }
                catch (Exception) { }
                string mouse = "?";
                try { Event e0 = Event.current; if (e0 != null) mouse = e0.mousePosition.ToString(); } catch (Exception) { }
                Pawn p = ctx.Pawn;
                Log.Message("[NHT hover] hovered=" + (ctx.HoveredPart == null ? "NULL" : ctx.HoveredPart.def.defName)
                    + " tip=" + (ctx.HoverTooltip == null ? "null" : ("len" + ctx.HoverTooltip.Length))
                    + " hoverRect=" + ctx.HoverRect
                    + " armor=" + ctx.ArmorMode + " filter=" + ctx.FilterMode
                    + " block=" + ctx.BlockOverlay + " blockRect=" + ctx.OverlayBlockRect
                    + " map18=" + r18 + " map19=" + r19 + " map64=" + r64
                    + " pawn=" + (p == null ? "null" : p.def.defName)
                    + " mouse=" + mouse);
            }
            catch (Exception) { }
        }

        // legacy view: the doll registry key is the race defName
        private static bool GetXenotypePrefix(Pawn pawn, ref string __result)        {
            try
            {
                if (pawn == null || pawn.def == null) return true;
                if (string.Equals(pawn.def.defName, "Human", StringComparison.OrdinalIgnoreCase))
                {
                    string xen = Dolls.XenotypeOf(pawn);
                    if (!Dolls.IsBaseXenotype(xen) && !string.Equals(xen, "Baseliner", StringComparison.OrdinalIgnoreCase)
                        && Dolls.ForRace(xen) != null)
                    {
                        string ax = Dolls.AliasRace(xen);
                        __result = string.IsNullOrEmpty(ax) ? xen : ax;
                        return false;
                    }
                }
                if (Dolls.ForRace(pawn.def.defName) != null)
                {
                    __result = pawn.def.defName;
                    return false;
                }
            }
            catch (Exception) { }
            return true;
        }


        public static void ResetHairDiag()
        {
            try { HairFix.ResetDiag(); } catch (Exception) { }
        }
    }
}
