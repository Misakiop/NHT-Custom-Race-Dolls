using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using HarmonyLib;
using UnityEngine;
using Verse;

namespace NHTRJWLayoutPatch
{
    /* 独立内置补丁（NHT_RJW_LayoutPatch.dll）：
     * 1. 动态适配 Nice Health Tab - RJW Genitalia 1.2.0 在非原生娃娃列尺寸（如 LFS UI 侧栏）下的
     *    面板、按钮、肛门窗口与部位排版；原生 213.4 x 379.8 尺寸下 fx=fy=1 恒等无副作用。
     * 2. 在 NiceHealthTab.DollWidget.Draw 上补挂 DollStateApplier.Prefix(Pawn)，修复 LFS 等绕过
     *    HealthCardUtility.DrawPawnHealthCard 的自绘列下部位状态不生效的问题。
     * 3. 在 NiceHealthTab.DollRenderer.DrawDoll 上按 rjwHairOverChest 控制胸部/乳头图层在头发之下或之上。
     * 4. 通过反射读取 NHT_CustomDolls.CustomDollsMod.Settings（rjwLayoutAdapt / rjwHairOverChest）
     *    与 NHT_CustomDolls.Dolls.DollScaleFor，保持零编译期耦合，可独立部署/删除。 */
    [StaticConstructorOnStartup]
    public class LayoutPatch
    {
        private const string HarmonyId = "atian.nht.rjw.layoutpatch";
        private const string Tag = "[NHT-RJW LayoutPatch] ";
        private const float DesignW = 320f;
        private const float DesignH = 633f;
        private const float SnapEps = 0.0001f;
        private const float SameEps = 0.05f;
        private const int ChestLayerTarget = 10;
        private const int NippleLayerTarget = 11;
        private const string RjwAddonPackageId = "zoc2k.nicehealthtab.rjwgenitalia";

        private static readonly BindingFlags AnyStatic = BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;

        private static bool tried;
        private static bool ready;
        private static bool loggedPanelOf;
        private static bool loggedButtonOf;
        private static bool loggedAnusWindow;
        private static bool loggedPanelArg;
        private static bool loggedButtonArg;
        private static bool loggedAnus;
        private static bool loggedFailure;

        private static float bodyUniform = 1f;
        private static int bodyUniformFrame = -1;
        private static Pawn scalePawn;
        private static MethodInfo mDollScaleFor;
        private static bool scaleTypeTried;

        private static Type panelType;
        private static FieldInfo fFraction;
        private static FieldInfo fTemplateScale;
        private static FieldInfo fUnits;
        private static FieldInfo fPanelPx;
        private static FieldInfo fButtonPx;
        private static FieldInfo fAnusWindowPx;
        private static FieldInfo fPanelBox;
        private static FieldInfo fAnusBox;
        private static FieldInfo fLastRect;
        private static FieldInfo fLastFrame;
        private static FieldInfo fDrawing;

        private static Type anusWindowType;
        private static FieldInfo fAnusDrawnFrame;

        private static MethodInfo mPanelOf;
        private static MethodInfo mButtonOf;
        private static MethodInfo mDrawAnusWindow;
        private static MethodInfo mDrawPanel;
        private static MethodInfo mDrawButton;
        private static MethodInfo mAnusPlacement;

        private static FieldInfo fWidgetPawn;
        private static MethodInfo mApplyState;
        private static object lastStateWidget;
        private static int lastStateFrame = -1;
        private static bool loggedState;
        private static bool stateFailed;

        private static FieldInfo gateHairFlag;
        private static MethodInfo mSortByLayer;
        private static FieldInfo fBaseLayer;
        private static FieldInfo fLayerShift;
        private static FieldInfo fDollParts;
        private static readonly Dictionary<Type, FieldInfo> defLayerFields = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> defNameFields = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<string, bool> loggedDollNames = new Dictionary<string, bool>();
        private static bool loggedHairLayers;
        private static bool loggedRestoreLayers;
        private static bool layerHookFailed;

        private static bool gateResolved;
        private static object gateSettings;
        private static FieldInfo gateFlag;
        private static int gateRetryFrame = -1;
        private static int findRetries;

        static LayoutPatch()
        {
            Install();
        }

        internal static bool AddonActive()
        {
            try
            {
                List<ModContentPack> running = LoadedModManager.RunningModsListForReading;
                for (int i = 0; i < running.Count; i++)
                {
                    if (running[i] != null && string.Equals(running[i].PackageId, RjwAddonPackageId, StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
            }
            catch (Exception) { }
            try
            {
                return ModsConfig.IsActive(RjwAddonPackageId);
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static void Install()
        {
            if (tried || ready) return;
            try
            {
                if (!AddonActive())
                {
                    tried = true;
                    return;
                }
                tried = true;
                if (!Find())
                {
                    if (findRetries < 2)
                    {
                        findRetries++;
                        tried = false;
                        LongEventHandler.ExecuteWhenFinished(delegate { Install(); });
                    }
                    else
                    {
                        Log.Warning(Tag + "NHTRJWGenitalia.PanelRenderer not found although Nice Health Tab - RJW Genitalia is enabled; patch inactive.");
                    }
                    return;
                }
                if (!Bind())
                {
                    Log.Warning(Tag + "could not bind the RJW 1.2.0 layout members; patch inactive.");
                    return;
                }
                string why;
                if (!Probe(out why))
                {
                    Log.Warning(Tag + "version probe failed (" + why + "); patch inactive.");
                    return;
                }
                if (!SelfCheck(out why))
                {
                    Log.Warning(Tag + "numeric self-check failed (" + why + "); patch inactive.");
                    return;
                }
                Harmony harmony = new Harmony(HarmonyId);
                Patch(harmony, mPanelOf, null, "PanelOfPostfix");
                Patch(harmony, mButtonOf, null, "ButtonOfPostfix");
                Patch(harmony, mDrawAnusWindow, "DrawAnusWindowPrefix", null);
                Patch(harmony, mDrawPanel, "DrawPanelPrefix", null);
                Patch(harmony, mDrawButton, "DrawButtonPrefix", null);
                Patch(harmony, mAnusPlacement, "AnusPlacementPrefix", null);
                InstallStateHook(harmony);
                InstallLayerHook(harmony);
                ready = true;
                Vector2 u = Units();
                Log.Message(Tag + "installed (dynamic doll layout; auto-enabled with LFS InspectorTabs, configurable in Mod Settings > Custom Race Dolls > 内置补丁). native inner "
                    + u.x.ToString("F1") + " x " + (u.y / Fraction()).ToString("F1")
                    + ", template scale " + TemplateScale().ToString("F2")
                    + ", doll fraction " + Fraction().ToString("F2") + ".");
            }
            catch (Exception ex)
            {
                ready = false;
                Log.Error(Tag + "install threw " + ex.GetType().Name + ": " + ex.Message + "\n" + ex.StackTrace);
            }
        }

        private static void Patch(Harmony harmony, MethodBase original, string prefix, string postfix)
        {
            if (original == null) return;
            MethodInfo pre = prefix == null ? null : Hook(prefix);
            MethodInfo post = postfix == null ? null : Hook(postfix);
            try
            {
                harmony.Patch(
                    original,
                    pre == null ? null : new HarmonyMethod(pre),
                    post == null ? null : new HarmonyMethod(post),
                    null, null);
            }
            catch (Exception ex)
            {
                Log.Warning(Tag + "could not patch " + original.Name + ": " + ex.Message);
            }
        }

        private static MethodInfo Hook(string name)
        {
            return typeof(LayoutPatch).GetMethod(name, AnyStatic);
        }

        private static bool Find()
        {
            try
            {
                Assembly[] assemblies = AppDomain.CurrentDomain.GetAssemblies();
                for (int i = 0; i < assemblies.Length; i++)
                {
                    Type type = null;
                    try { type = assemblies[i].GetType("NHTRJWGenitalia.PanelRenderer", false); }
                    catch (Exception) { }
                    if (type != null)
                    {
                        panelType = type;
                        return true;
                    }
                }
            }
            catch (Exception) { }
            return false;
        }

        private static bool Bind()
        {
            if (panelType == null) return false;
            fFraction = panelType.GetField("DollFraction", AnyStatic);
            fTemplateScale = panelType.GetField("TemplateScale", AnyStatic);
            fUnits = panelType.GetField("DollRectUnits", AnyStatic);
            fPanelPx = panelType.GetField("PanelPx", AnyStatic);
            fButtonPx = panelType.GetField("ButtonPx", AnyStatic);
            fAnusWindowPx = panelType.GetField("AnusWindowPx", AnyStatic);
            fPanelBox = panelType.GetField("PanelBox", AnyStatic);
            fAnusBox = panelType.GetField("AnusBox", AnyStatic);
            fLastRect = panelType.GetField("lastDollRect", AnyStatic);
            fLastFrame = panelType.GetField("lastDollFrame", AnyStatic);
            fDrawing = panelType.GetField("Drawing", AnyStatic);
            if (fFraction == null || fTemplateScale == null || fUnits == null
                || fPanelPx == null || fButtonPx == null || fAnusWindowPx == null
                || fPanelBox == null || fAnusBox == null || fLastRect == null || fLastFrame == null)
            {
                return false;
            }
            mPanelOf = Method("PanelOf", typeof(Rect), typeof(Rect));
            mButtonOf = Method("ButtonOf", typeof(Rect), typeof(Rect));
            mDrawAnusWindow = Method("DrawAnusWindow", typeof(void), typeof(Rect));
            mDrawPanel = Method("DrawPanel", typeof(void), typeof(object), typeof(Rect), typeof(Rect));
            mDrawButton = Method("DrawButton", typeof(void), typeof(object), typeof(object), typeof(Rect));
            mAnusPlacement = Method("AnusPlacement", typeof(bool), typeof(Rect), typeof(Vector2), typeof(float), typeof(Vector2).MakeByRefType(), typeof(float).MakeByRefType());
            return mPanelOf != null && mButtonOf != null && mDrawAnusWindow != null
                && mDrawPanel != null && mDrawButton != null && mAnusPlacement != null;
        }

        private static MethodInfo Method(string name, Type ret, params Type[] args)
        {
            try
            {
                MethodInfo method = panelType.GetMethod(name, AnyStatic, null, args, null);
                if (method == null || method.ReturnType != ret) return null;
                return method;
            }
            catch (Exception)
            {
                return null;
            }
        }

        private static bool Probe(out string why)
        {
            why = null;
            float frac = Fraction();
            float ts = TemplateScale();
            Vector2 units = Units();
            Rect panelPx = RectOf(fPanelPx);
            Rect panelBox = RectOf(fPanelBox);
            Rect anusBox = RectOf(fAnusBox);
            Rect anusWinPx = RectOf(fAnusWindowPx);
            if (frac < 0.1f || frac > 1f)
            {
                why = "DollFraction=" + frac.ToString("F3");
                return false;
            }
            if (ts < 0.5f)
            {
                why = "TemplateScale=" + ts.ToString("F3");
                return false;
            }
            if (units.x < 50f || units.y < 50f)
            {
                why = "DollRectUnits=" + units.x.ToString("F1") + "x" + units.y.ToString("F1");
                return false;
            }
            if (Mathf.Abs(units.x * ts - DesignW) > 0.5f || Mathf.Abs(units.y / frac * ts - DesignH) > 0.5f)
            {
                why = "design constants mismatch (units=" + units.x.ToString("F2") + "x" + units.y.ToString("F2")
                    + " ts=" + ts.ToString("F3") + " fraction=" + frac.ToString("F3") + ")";
                return false;
            }
            if (panelPx.width <= 0f || panelBox.width <= 0f)
            {
                why = "PanelPx/PanelBox empty";
                return false;
            }
            float dx = Mathf.Abs(anusWinPx.x - (panelPx.x + anusBox.x - panelBox.x));
            float dy = Mathf.Abs(anusWinPx.y - (panelPx.y + anusBox.y - panelBox.y));
            if (dx > 0.01f || dy > 0.01f)
            {
                why = "AnusWindowPx identity off by " + dx.ToString("F3") + "/" + dy.ToString("F3");
                return false;
            }
            return true;
        }

        private static bool SelfCheck(out string why)
        {
            why = null;
            float ts = TemplateScale();
            Rect inner1;
            float fx, fy;
            if (!Factors(new Rect(0f, 0f, 213.3333f, 379.8f), out inner1, out fx, out fy))
            {
                why = "vanilla factors failed";
                return false;
            }
            if (fx != 1f || fy != 1f)
            {
                why = "vanilla not identity: fx=" + fx.ToString("F6") + " fy=" + fy.ToString("F6");
                return false;
            }
            Rect inner2;
            float fx2, fy2;
            if (!Factors(new Rect(0f, 0f, 213.4f, 341.82f), out inner2, out fx2, out fy2))
            {
                why = "short-column factors failed";
                return false;
            }
            Rect anusWin = MapRectUniform(inner2, Template(inner2, RectOf(fAnusWindowPx)), fx2, fy2);
            if (!Near(anusWin, new Rect(172.59f, 242.4f, 33.6f, 42.6f), 0.02f))
            {
                why = "short-column anus window=" + Fmt(anusWin);
                return false;
            }
            Rect btnRaw = MapRectUniform(inner2, Template(inner2, RectOf(fButtonPx)), fx2, fy2);
            Rect btn = ClampInside(btnRaw, inner2);
            if (!Near(btn, new Rect(172.59f, 294.6f, 33.6f, 42.6f), 0.02f))
            {
                why = "short-column button=" + Fmt(btn);
                return false;
            }
            Vector2 panelPos = new Vector2(124f, 146.5f);
            Vector2 mapped = MapPanelPos(panelPos, fx2, fy2);
            Rect panelPx = RectOf(fPanelPx);
            float pcx = panelPx.x + panelPx.width * 0.5f;
            float pcy = panelPx.y + panelPx.height * 0.5f;
            float ux = (pcx + mapped.x) / ts;
            float uy = (pcy + mapped.y) / ts;
            float wx = (pcx + panelPos.x) * (fx2 / ts);
            float wy = (pcy + panelPos.y) * (fy2 / ts);
            if (Mathf.Abs(ux - wx) > 0.02f || Mathf.Abs(uy - wy) > 0.02f)
            {
                why = "anus u=" + ux.ToString("F3") + "," + uy.ToString("F3")
                    + " want=" + wx.ToString("F3") + "," + wy.ToString("F3");
                return false;
            }
            Rect bb = new Rect(-180f, -465f, 360f, 910f);
            float gStock = GlyphScale(bb, new Rect(0f, 0f, 213.4f, 379.8f), 1f, 1f);
            if (Mathf.Abs(gStock - 1f) > 0.001f)
            {
                why = "stock glyph scale=" + gStock.ToString("F4");
                return false;
            }
            Rect tallRect = new Rect(0f, 0f, 214f, 440.1f);
            Rect inner3;
            float fx3, fy3;
            if (!Factors(tallRect, out inner3, out fx3, out fy3))
            {
                why = "tall-column factors failed";
                return false;
            }
            float gTall = GlyphScale(bb, tallRect, fx3, fy3);
            float fitTall = Mathf.Min(tallRect.width / bb.width, tallRect.height / bb.height);
            float fitStock = Mathf.Min(213.4f / bb.width, 379.8f / bb.height);
            float wantTall = fitTall / fitStock;
            if (Mathf.Abs(gTall - wantTall) > 0.002f)
            {
                why = "tall glyph scale=" + gTall.ToString("F4") + " want=" + wantTall.ToString("F4");
                return false;
            }
            return true;
        }

        private static void InstallStateHook(Harmony harmony)
        {
            try
            {
                Type wType = null;
                FieldInfo fwt = panelType.GetField("widgetType", AnyStatic);
                if (fwt != null) wType = fwt.GetValue(null) as Type;
                if (wType == null) wType = FindType("NiceHealthTab.DollWidget");
                Type applierType = FindType("NHTRJWGenitalia.DollStateApplier");
                anusWindowType = FindType("NHTRJWGenitalia.AnusWindow");
                fAnusDrawnFrame = anusWindowType == null ? null : anusWindowType.GetField("drawnFrame", AnyStatic);
                fWidgetPawn = wType == null ? null : wType.GetField("Pawn", BindingFlags.Instance | BindingFlags.Public);
                mApplyState = applierType == null ? null : applierType.GetMethod("Prefix", AnyStatic, null, new Type[] { typeof(Pawn) }, null);
                MethodInfo drawMethod = wType == null ? null : wType.GetMethod("Draw", BindingFlags.Instance | BindingFlags.Public, null, Type.EmptyTypes, null);
                if (drawMethod == null || fWidgetPawn == null || mApplyState == null)
                {
                    Log.Warning(Tag + "per-pawn state hook not installed (DollWidget.Draw/Pawn or DollStateApplier.Prefix missing); the addon's HealthCardUtility hook stays in charge.");
                    return;
                }
                harmony.Patch(drawMethod, new HarmonyMethod(typeof(LayoutPatch).GetMethod("WidgetDrawPrefix", AnyStatic)), null, null, null);
                Log.Message(Tag + "per-pawn state hook installed on NiceHealthTab.DollWidget.Draw (the LFS inspector column does not go through the vanilla health card).");
            }
            catch (Exception ex)
            {
                Log.Warning(Tag + "could not install the per-pawn state hook: " + ex.Message);
            }
        }

        private static void InstallLayerHook(Harmony harmony)
        {
            try
            {
                Type rendererType = FindType("NiceHealthTab.DollRenderer");
                Type foreignType = FindType("NHTRJWGenitalia.ForeignDolls");
                MethodInfo drawDoll = null;
                if (rendererType != null)
                {
                    MethodInfo[] methods = rendererType.GetMethods(AnyStatic);
                    for (int i = 0; i < methods.Length; i++)
                    {
                        MethodInfo mi = methods[i];
                        if (mi.Name != "DrawDoll") continue;
                        ParameterInfo[] ps = mi.GetParameters();
                        if (ps.Length >= 2 && ps[1].ParameterType != typeof(Rect))
                        {
                            drawDoll = mi;
                            break;
                        }
                    }
                }
                mSortByLayer = foreignType == null ? null : foreignType.GetMethod("SortByLayer", AnyStatic, null, new Type[] { typeof(IList) }, null);
                fBaseLayer = foreignType == null ? null : foreignType.GetField("baseLayer", AnyStatic);
                fLayerShift = foreignType == null ? null : foreignType.GetField("layerShift", AnyStatic);
                Type dollType = null;
                if (drawDoll != null)
                {
                    ParameterInfo[] ps2 = drawDoll.GetParameters();
                    if (ps2.Length > 1) dollType = ps2[1].ParameterType;
                }
                fDollParts = dollType == null ? null : dollType.GetField("Parts", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.FlattenHierarchy);
                if (drawDoll == null || mSortByLayer == null || fBaseLayer == null || fLayerShift == null || fDollParts == null)
                {
                    Log.Warning(Tag + "hair/chest layer hook not installed (DollRenderer.DrawDoll, Doll.Parts or the addon's layer bookkeeping is missing); the addon's own layer order is kept.");
                    return;
                }
                harmony.Patch(drawDoll, new HarmonyMethod(typeof(LayoutPatch).GetMethod("DollDrawPrefix", AnyStatic)), null, null, null);
                Log.Message(Tag + "hair/chest layer hook installed on NiceHealthTab.DollRenderer.DrawDoll.");
            }
            catch (Exception ex)
            {
                Log.Warning(Tag + "could not install the hair/chest layer hook: " + ex.GetType().Name + ": " + ex.Message);
            }
        }

        private static void DollDrawPrefix(object[] __args)
        {
            if (!ready || layerHookFailed) return;
            try
            {
                object doll = (__args != null && __args.Length > 1) ? __args[1] : null;
                if (doll == null || fDollParts == null) return;
                IList list = fDollParts.GetValue(doll) as IList;
                if (list == null || list.Count == 0) return;
                bool hairOver = HairOverChest();
                bool changed = false;
                for (int i = 0; i < list.Count; i++)
                {
                    object part = list[i];
                    string name = DefNameOf(part);
                    if (name == null) continue;
                    bool isChest = name.StartsWith("NHTRJW_Chest_", StringComparison.Ordinal);
                    bool isNipple = !isChest && name.StartsWith("NHTRJW_Nipples_", StringComparison.Ordinal);
                    if (!isChest && !isNipple) continue;
                    int targetLayer = hairOver ? (isChest ? ChestLayerTarget : NippleLayerTarget) : AddonLayerOf(part);
                    if (targetLayer >= 0)
                    {
                        FieldInfo lf = DefLayerField(part.GetType());
                        if (lf != null && (int)lf.GetValue(part) != targetLayer)
                        {
                            lf.SetValue(part, targetLayer);
                            changed = true;
                        }
                    }
                }
                if (changed || NeedsSort(list))
                {
                    mSortByLayer.Invoke(null, new object[] { list });
                    string dollName = DefNameOf(doll);
                    if (dollName != null && !loggedDollNames.ContainsKey(dollName))
                    {
                        loggedDollNames[dollName] = true;
                        Log.Message(Tag + "layer pass doll=" + dollName + " parts=" + list.Count
                            + " chest=" + PartPos(list, "NHTRJW_Chest_")
                            + " nipples=" + PartPos(list, "NHTRJW_Nipples_")
                            + " hairOverChest=" + hairOver);
                    }
                    if (hairOver && !loggedHairLayers)
                    {
                        loggedHairLayers = true;
                        LogOnce("Layers", "hair now covers the chest and nipples (chest layer " + ChestLayerTarget + ", nipples " + NippleLayerTarget + ").");
                    }
                    else if (!hairOver && !loggedRestoreLayers)
                    {
                        loggedRestoreLayers = true;
                        LogOnce("LayersRestore", "the addon's layer order restored (chest and nipples back above the hair layer).");
                    }
                }
            }
            catch (Exception ex)
            {
                if (!layerHookFailed)
                {
                    layerHookFailed = true;
                    Log.Warning(Tag + "hair/chest layer pass failed once: " + ex.GetType().Name + ": " + ex.Message);
                }
            }
        }

        private static bool HairOverChest()
        {
            try
            {
                if ((gateSettings == null || gateHairFlag == null) && Time.frameCount >= gateRetryFrame)
                {
                    gateRetryFrame = Time.frameCount + 60;
                    ResolveGate();
                }
                if (gateSettings == null || gateHairFlag == null) return false;
                return (bool)gateHairFlag.GetValue(gateSettings);
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static int AddonLayerOf(object def)
        {
            try
            {
                IDictionary dict = fBaseLayer == null ? null : (fBaseLayer.GetValue(null) as IDictionary);
                if (dict != null && def != null && dict.Contains(def))
                {
                    return (int)dict[def] + (int)fLayerShift.GetValue(null);
                }
            }
            catch (Exception) { }
            return -1;
        }

        private static string DefNameOf(object def)
        {
            if (def == null) return null;
            try
            {
                Type t = def.GetType();
                FieldInfo field;
                if (!defNameFields.TryGetValue(t, out field))
                {
                    field = t.GetField("defName", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    defNameFields[t] = field;
                }
                return field == null ? null : (field.GetValue(def) as string);
            }
            catch (Exception)
            {
                return null;
            }
        }

        private static FieldInfo DefLayerField(Type type)
        {
            if (type == null) return null;
            FieldInfo value;
            if (defLayerFields.TryGetValue(type, out value)) return value;
            value = type.GetField("layer", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            defLayerFields[type] = value;
            return value;
        }

        private static bool NeedsSort(IList parts)
        {
            int prev = int.MinValue;
            for (int i = 0; i < parts.Count; i++)
            {
                object obj = parts[i];
                if (obj == null) continue;
                FieldInfo lf = DefLayerField(obj.GetType());
                if (lf != null)
                {
                    int cur = (int)lf.GetValue(obj);
                    if (cur < prev) return true;
                    prev = cur;
                }
            }
            return false;
        }

        private static string PartPos(IList parts, string prefix)
        {
            for (int i = 0; i < parts.Count; i++)
            {
                object obj = parts[i];
                string name = DefNameOf(obj);
                if (name != null && name.StartsWith(prefix, StringComparison.Ordinal))
                {
                    FieldInfo lf = DefLayerField(obj.GetType());
                    int layer = lf == null ? -1 : (int)lf.GetValue(obj);
                    return i + "@" + layer;
                }
            }
            return "-";
        }

        private static Type FindType(string fullName)
        {
            try
            {
                Assembly[] assemblies = AppDomain.CurrentDomain.GetAssemblies();
                for (int i = 0; i < assemblies.Length; i++)
                {
                    Type type = null;
                    try { type = assemblies[i].GetType(fullName, false); }
                    catch (Exception) { }
                    if (type != null) return type;
                }
            }
            catch (Exception) { }
            return null;
        }

        private static void WidgetDrawPrefix(object __instance)
        {
            if (__instance == null || fWidgetPawn == null || mApplyState == null || !Enabled()) return;
            try
            {
                int frameCount = Time.frameCount;
                Pawn pawn = fWidgetPawn.GetValue(__instance) as Pawn;
                if (pawn == null) return;
                scalePawn = pawn;
                if (fAnusDrawnFrame != null) fAnusDrawnFrame.SetValue(null, -1);
                if (!object.ReferenceEquals(lastStateWidget, __instance) || lastStateFrame != frameCount)
                {
                    lastStateWidget = __instance;
                    lastStateFrame = frameCount;
                    mApplyState.Invoke(null, new object[] { pawn });
                    if (!loggedState)
                    {
                        loggedState = true;
                        LogOnce("DollState", "per-pawn doll state applied from the widget draw (LFS path), pawn=" + pawn.LabelShortCap);
                    }
                }
            }
            catch (Exception ex)
            {
                if (!stateFailed)
                {
                    stateFailed = true;
                    Log.Warning(Tag + "per-pawn state application failed once: " + ex.GetType().Name + ": " + ex.Message);
                }
            }
        }

        private static void PanelOfPostfix(Rect __0, ref Rect __result)
        {
            if (!On()) return;
            try
            {
                Rect inner;
                float fx, fy;
                if (Factors(__0, out inner, out fx, out fy) && (fx != 1f || fy != 1f))
                {
                    Rect orig = __result;
                    __result = MapRect(inner, orig, fx, fy);
                    if (!loggedPanelOf)
                    {
                        loggedPanelOf = true;
                        LogOnce("PanelOf", "panel " + Fmt2(orig) + " -> " + Fmt2(__result)
                            + " (fx=" + fx.ToString("F4") + " fy=" + fy.ToString("F4") + " inner=" + Fmt(inner) + ")");
                    }
                }
            }
            catch (Exception e)
            {
                HookFail("PanelOf", e);
            }
        }

        private static void ButtonOfPostfix(Rect __0, ref Rect __result)
        {
            if (!On()) return;
            try
            {
                Rect inner;
                float fx, fy;
                if (Factors(__0, out inner, out fx, out fy) && (fx != 1f || fy != 1f))
                {
                    Rect orig = __result;
                    __result = ClampInside(MapRectUniform(inner, orig, fx, fy), inner);
                    if (!loggedButtonOf)
                    {
                        loggedButtonOf = true;
                        LogOnce("ButtonOf", "button " + Fmt2(orig) + " -> " + Fmt2(__result)
                            + " (fx=" + fx.ToString("F4") + " fy=" + fy.ToString("F4") + ")");
                    }
                }
            }
            catch (Exception e)
            {
                HookFail("ButtonOf", e);
            }
        }

        private static void DrawAnusWindowPrefix(ref Rect __0)
        {
            if (!On() || IsDrawing()) return;
            try
            {
                Rect frame, inner;
                float fx, fy;
                if (!DrawnFrameRect(out frame) || !Factors(frame, out inner, out fx, out fy) || (fx == 1f && fy == 1f))
                {
                    return;
                }
                Rect px = RectOf(fAnusWindowPx);
                if (px.width > 0f && Near(__0, Template(inner, px), SameEps))
                {
                    Rect orig = __0;
                    __0 = MapRectUniform(inner, orig, fx, fy);
                    if (!loggedAnusWindow)
                    {
                        loggedAnusWindow = true;
                        LogOnce("DrawAnusWindow", "anus window " + Fmt2(orig) + " -> " + Fmt2(__0));
                    }
                }
            }
            catch (Exception e)
            {
                HookFail("DrawAnusWindow", e);
            }
        }

        private static void DrawPanelPrefix(object __0, ref Rect __1, ref Rect __2)
        {
            if (!On()) return;
            try
            {
                Rect frame, inner;
                float fx, fy;
                if (DrawnFrameRect(out frame) && Factors(frame, out inner, out fx, out fy) && (fx != 1f || fy != 1f))
                {
                    Rect panelPx = RectOf(fPanelPx);
                    Rect btnPx = RectOf(fButtonPx);
                    bool mappedPanel = false;
                    bool mappedButton = false;
                    if (panelPx.width > 0f && Near(__1, Template(inner, panelPx), SameEps))
                    {
                        __1 = MapRect(inner, __1, fx, fy);
                        mappedPanel = true;
                    }
                    if (btnPx.width > 0f && Near(__2, Template(inner, btnPx), SameEps))
                    {
                        __2 = ClampInside(MapRectUniform(inner, __2, fx, fy), inner);
                        mappedButton = true;
                    }
                    if ((mappedPanel || mappedButton) && !loggedPanelArg)
                    {
                        loggedPanelArg = true;
                        LogOnce("DrawPanel", "panel=" + Fmt2(__1) + " button=" + Fmt2(__2)
                            + " (mapped panel=" + mappedPanel + " button=" + mappedButton + ")");
                    }
                }
            }
            catch (Exception e)
            {
                HookFail("DrawPanel", e);
            }
        }

        private static void DrawButtonPrefix(object __0, object __1, ref Rect __2)
        {
            if (!On()) return;
            try
            {
                Rect frame, inner;
                float fx, fy;
                if (!DrawnFrameRect(out frame) || !Factors(frame, out inner, out fx, out fy) || (fx == 1f && fy == 1f))
                {
                    return;
                }
                Rect btnPx = RectOf(fButtonPx);
                if (btnPx.width > 0f && Near(__2, Template(inner, btnPx), SameEps))
                {
                    Rect orig = __2;
                    __2 = ClampInside(MapRectUniform(inner, orig, fx, fy), inner);
                    if (!loggedButtonArg)
                    {
                        loggedButtonArg = true;
                        LogOnce("DrawButton", "button " + Fmt2(orig) + " -> " + Fmt2(__2));
                    }
                }
            }
            catch (Exception e)
            {
                HookFail("DrawButton", e);
            }
        }

        private static void AnusPlacementPrefix(Rect __0, ref Vector2 __1, ref float __2)
        {
            if (!On()) return;
            try
            {
                Rect frame, inner;
                float fx, fy;
                if (__2 > 0f && DrawnFrameRect(out frame) && Factors(frame, out inner, out fx, out fy) && (fx != 1f || fy != 1f))
                {
                    Vector2 origPos = __1;
                    float origScale = __2;
                    __1 = MapPanelPos(__1, fx, fy);
                    float gs = GlyphScale(__0, frame, fx, fy);
                    bodyUniform = gs;
                    bodyUniformFrame = Time.frameCount;
                    __2 *= gs;
                    if (!loggedAnus)
                    {
                        loggedAnus = true;
                        LogOnce("AnusPlacement", "panel pos " + FmtV(origPos) + " scale " + origScale.ToString("F3")
                            + " -> " + FmtV(__1) + " scale " + __2.ToString("F3")
                            + " (body " + gs.ToString("F4") + ")");
                    }
                }
            }
            catch (Exception e)
            {
                HookFail("AnusPlacement", e);
            }
        }

        private static Vector2 MapPanelPos(Vector2 panelPos, float fx, float fy)
        {
            float ts = TemplateScale();
            Rect panelPx = RectOf(fPanelPx);
            float pcx = panelPx.x + panelPx.width * 0.5f;
            float pcy = panelPx.y + panelPx.height * 0.5f;
            float sx = fx / ts;
            float sy = fy / ts;
            return new Vector2(ts * ((pcx + panelPos.x) * sx) - pcx, ts * ((pcy + panelPos.y) * sy) - pcy);
        }

        private static float GlyphScale(Rect bb, Rect frame, float fx, float fy)
        {
            float fallback = Mathf.Min(fx, fy);
            if (bb.width <= 1f || bb.height <= 1f || frame.width <= 1f || frame.height <= 1f) return fallback;
            Vector2 u = Units();
            float fitCur = Mathf.Min(frame.width / bb.width, frame.height / bb.height);
            float fitRef = Mathf.Min(u.x / bb.width, u.y / bb.height);
            if (fitCur <= 0.0001f || fitRef <= 0.0001f) return fallback;
            float ratio = fitCur / fitRef;
            if (ratio < 0.25f || ratio > 4f) return fallback;
            return ratio;
        }

        private static float BodyUniform(float fx, float fy)
        {
            if (bodyUniformFrame == Time.frameCount && bodyUniform > 0f) return bodyUniform;
            return Mathf.Min(fx, fy);
        }

        private static float CurrentGlobalScale()
        {
            try
            {
                if (scalePawn == null || scalePawn.def == null) return 1f;
                if (!scaleTypeTried)
                {
                    scaleTypeTried = true;
                    Type dollsType = FindType("NHT_CustomDolls.Dolls");
                    if (dollsType != null)
                    {
                        mDollScaleFor = dollsType.GetMethod("DollScaleFor", AnyStatic, null, new Type[] { typeof(string) }, null);
                    }
                }
                if (mDollScaleFor == null) return 1f;
                object res = mDollScaleFor.Invoke(null, new object[] { scalePawn.def.defName });
                float s = res == null ? 1f : Convert.ToSingle(res);
                if (s < 0.05f || s > 3f) return 1f;
                return s;
            }
            catch (Exception)
            {
                return 1f;
            }
        }

        private static bool Factors(Rect dollRect, out Rect inner, out float fx, out float fy)
        {
            inner = new Rect(0f, 0f, 0f, 0f);
            fx = 1f;
            fy = 1f;
            float frac = Fraction();
            float ts = TemplateScale();
            if (frac <= 0.01f || frac > 1f || ts < 0.5f) return false;
            if (dollRect.width <= 1f || dollRect.height <= 1f) return false;
            inner = new Rect(dollRect.x, dollRect.y, dollRect.width, dollRect.height / frac);
            float gs = CurrentGlobalScale();
            if (Mathf.Abs(gs - 1f) > 0.001f)
            {
                float cx = inner.center.x;
                float cy = inner.center.y;
                float nw = inner.width * gs;
                float nh = inner.height * gs;
                inner = new Rect(cx - nw * 0.5f, cy - nh * 0.5f, nw, nh);
            }
            float rw = inner.width / DesignW;
            float rh = inner.height / DesignH;
            if (rw <= 0.01f || rh <= 0.01f) return false;
            fx = rw * ts;
            fy = rh * ts;
            if (Mathf.Abs(fx - 1f) <= SnapEps) fx = 1f;
            if (Mathf.Abs(fy - 1f) <= SnapEps) fy = 1f;
            return true;
        }

        private static Rect MapRect(Rect inner, Rect r, float fx, float fy)
        {
            if (fx == 1f && fy == 1f) return r;
            return new Rect(inner.x + (r.x - inner.x) * fx, inner.y + (r.y - inner.y) * fy, r.width * fx, r.height * fy);
        }

        private static Rect MapRectUniform(Rect inner, Rect r, float fx, float fy)
        {
            float u = BodyUniform(fx, fy);
            float cx = inner.x + (r.center.x - inner.x) * fx;
            float cy = inner.y + (r.center.y - inner.y) * fy;
            float nw = r.width * u;
            float nh = r.height * u;
            return new Rect(cx - nw * 0.5f, cy - nh * 0.5f, nw, nh);
        }

        private static Rect Template(Rect inner, Rect px)
        {
            float ts = TemplateScale();
            return new Rect(inner.x + px.x / ts, inner.y + px.y / ts, px.width / ts, px.height / ts);
        }

        private static Rect ClampInside(Rect r, Rect inner)
        {
            float w = Mathf.Min(r.width, inner.width);
            float h = Mathf.Min(r.height, inner.height);
            float x = Mathf.Clamp(r.x, inner.x, Mathf.Max(inner.x, inner.xMax - w));
            float y = Mathf.Clamp(r.y, inner.y, Mathf.Max(inner.y, inner.yMax - h));
            return new Rect(x, y, w, h);
        }

        private static bool Near(Rect a, Rect b, float eps)
        {
            return Mathf.Abs(a.x - b.x) <= eps
                && Mathf.Abs(a.y - b.y) <= eps
                && Mathf.Abs(a.width - b.width) <= eps
                && Mathf.Abs(a.height - b.height) <= eps;
        }

        private static bool On()
        {
            return ready && Enabled();
        }

        private static bool Enabled()
        {
            try
            {
                if ((!gateResolved || gateSettings == null || gateFlag == null) && Time.frameCount >= gateRetryFrame)
                {
                    gateRetryFrame = Time.frameCount + 60;
                    ResolveGate();
                }
                if (gateSettings == null || gateFlag == null) return false;
                return (bool)gateFlag.GetValue(gateSettings);
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static void ResolveGate()
        {
            try
            {
                Assembly[] assemblies = AppDomain.CurrentDomain.GetAssemblies();
                for (int i = 0; i < assemblies.Length; i++)
                {
                    Type modType = null;
                    Type setType = null;
                    try
                    {
                        modType = assemblies[i].GetType("NHT_CustomDolls.CustomDollsMod", false);
                        setType = assemblies[i].GetType("NHT_CustomDolls.CustomDollsSettings", false);
                    }
                    catch (Exception) { }
                    if (modType == null || setType == null) continue;
                    FieldInfo sf = modType.GetField("Settings", BindingFlags.Static | BindingFlags.Public);
                    if (sf == null) continue;
                    object settings = sf.GetValue(null);
                    if (settings != null)
                    {
                        FieldInfo lf = setType.GetField("rjwLayoutAdapt", BindingFlags.Instance | BindingFlags.Public);
                        if (lf != null)
                        {
                            gateSettings = settings;
                            gateFlag = lf;
                            gateHairFlag = setType.GetField("rjwHairOverChest", BindingFlags.Instance | BindingFlags.Public);
                            gateResolved = true;
                            break;
                        }
                    }
                }
            }
            catch (Exception) { }
        }

        private static bool IsDrawing()
        {
            try
            {
                return fDrawing != null && (bool)fDrawing.GetValue(null);
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static bool DrawnFrameRect(out Rect r)
        {
            r = new Rect(0f, 0f, 0f, 0f);
            try
            {
                if (fLastFrame == null || fLastRect == null) return false;
                int f = (int)fLastFrame.GetValue(null);
                if (f != Time.frameCount) return false;
                r = (Rect)fLastRect.GetValue(null);
                return r.width > 1f && r.height > 1f;
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static float Fraction()
        {
            try { return fFraction == null ? 0.9f : (float)fFraction.GetValue(null); }
            catch (Exception) { return 0.9f; }
        }

        private static float TemplateScale()
        {
            try { return fTemplateScale == null ? 1.5f : (float)fTemplateScale.GetValue(null); }
            catch (Exception) { return 1.5f; }
        }

        private static Vector2 Units()
        {
            try { return fUnits == null ? new Vector2(213.4f, 379.8f) : (Vector2)fUnits.GetValue(null); }
            catch (Exception) { return new Vector2(213.4f, 379.8f); }
        }

        private static Rect RectOf(FieldInfo field)
        {
            try { return field == null ? new Rect(0f, 0f, 0f, 0f) : (Rect)field.GetValue(null); }
            catch (Exception) { return new Rect(0f, 0f, 0f, 0f); }
        }

        private static void LogOnce(string where, string message)
        {
            try { Log.Message(Tag + where + ": " + message); }
            catch (Exception) { }
        }

        private static void HookFail(string where, Exception e)
        {
            if (loggedFailure) return;
            loggedFailure = true;
            try
            {
                Log.Warning(Tag + "hook " + where + " threw " + e.GetType().Name + ": " + e.Message + " (vanilla result kept; further hook errors are not logged)");
            }
            catch (Exception) { }
        }

        private static string Fmt(Rect r)
        {
            return "(" + r.x.ToString("F1") + "," + r.y.ToString("F1") + "," + r.width.ToString("F1") + "," + r.height.ToString("F1") + ")";
        }

        private static string Fmt2(Rect r)
        {
            return "(" + r.x.ToString("F2") + "," + r.y.ToString("F2") + "," + r.width.ToString("F2") + "," + r.height.ToString("F2") + ")";
        }

        private static string FmtV(Vector2 v)
        {
            return "(" + v.x.ToString("F2") + "," + v.y.ToString("F2") + ")";
        }
    }
}
