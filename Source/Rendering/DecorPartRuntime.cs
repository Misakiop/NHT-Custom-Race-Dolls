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
    internal static class DecorPartRuntime
    {
        private static DollRenderContext hoverCtx;
        private static Rect hoverRect;
        private static string hoverLabel;
        private static bool hoverActive;
        private static Type legacySettingsType;
        private static bool legacySettingsLooked;
        private static FieldInfo legacyShowOrganField, legacyShowBonesField;
        private static Type widgetCtxOwner;
        private static PropertyInfo widgetCtxProp;
        private static FieldInfo widgetCtxField;

        private static bool headGuardInstalled;

        // 防止上游 HumanlikeDoll.AddPart 把 defName 恰好含 "Head" 的子部位（如脸颊龙鳞、
        // 耳朵、光环装饰或 _NHTCD_Gray 灰件）覆盖掉娃娃原本合法的 headPart。
        internal static bool IsValidHeadPart(DollBodyPartDef p)
        {
            if (p == null) return false;
            if (p is DollBone || p is DollOrgan || p is DollEye) return false;
            string dn = p.defName;
            if (!string.IsNullOrEmpty(dn) && dn.EndsWith("_NHTCD_Gray", StringComparison.OrdinalIgnoreCase))
                return false;
            DecorPartExtension dext = p.GetModExtension<DecorPartExtension>();
            if (dext != null && dext.isDecor) return false;
            return true;
        }

        private static bool IsCanonicalHeadName(string defName)
        {
            if (string.IsNullOrEmpty(defName)) return false;
            if (string.Equals(defName, "Head", StringComparison.Ordinal)) return true;
            if (defName.EndsWith("_Head", StringComparison.Ordinal)) return true;
            string[] prefixes = new string[] { "FemaleHead", "MaleHead", "ThinHead", "FatHead", "HulkHead", "KidHead", "ChildHead", "BabyHead" };
            for (int i = 0; i < prefixes.Length; i++)
            {
                string pre = prefixes[i];
                if (string.Equals(defName, pre, StringComparison.Ordinal)
                    || defName.EndsWith("_" + pre, StringComparison.Ordinal))
                    return true;
            }
            return false;
        }

        public static void InstallHeadPartGuard()
        {
            if (headGuardInstalled) return;
            headGuardInstalled = true;
            try
            {
                MethodInfo humanAddPart = typeof(HumanlikeDoll).GetMethod("AddPart",
                    BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly,
                    null, new Type[] { typeof(DollBodyPart) }, null);
                if (humanAddPart == null) return;
                MethodInfo pre = typeof(DecorPartRuntime).GetMethod("HeadPartAddPrefix", BindingFlags.Static | BindingFlags.NonPublic);
                MethodInfo post = typeof(DecorPartRuntime).GetMethod("HeadPartAddPostfix", BindingFlags.Static | BindingFlags.NonPublic);
                if (pre == null || post == null) return;
                new Harmony("atian.nht.customdolls.headguard").Patch(
                    humanAddPart,
                    new HarmonyMethod(pre),
                    new HarmonyMethod(post),
                    null, null);
            }
            catch (Exception e)
            {
                Log.Warning("[NHT headPart] early guard install failed: " + e.GetType().Name + ": " + e.Message);
            }
        }

        private static void HeadPartAddPrefix(HumanlikeDoll __instance, out DollBodyPart __state)
        {
            __state = __instance != null ? __instance.headPart : null;
        }

        private static void HeadPartAddPostfix(HumanlikeDoll __instance, DollBodyPart part, DollBodyPart __state)
        {
            if (__instance == null) return;
            if (__state != null && IsValidHeadPart(__state))
            {
                if (!ReferenceEquals(__instance.headPart, __state))
                    __instance.headPart = __state;
                return;
            }
            if (__instance.headPart != null && !IsValidHeadPart(__instance.headPart))
            {
                __instance.headPart = null;
            }
        }

        private static DollBodyPart PickBestHeadPart(HumanlikeDoll hd)
        {
            if (hd == null || hd.Parts == null) return null;
            DollBodyPart canonical = null;
            DollBodyPart slot13 = null;
            DollBodyPart namedHead = null;
            for (int i = 0; i < hd.Parts.Count; i++)
            {
                DollBodyPart p = hd.Parts[i];
                if (!IsValidHeadPart(p)) continue;
                if (p.bodyPartId == 13 && IsCanonicalHeadName(p.defName))
                {
                    if (canonical == null) canonical = p;
                }
                else if (p.bodyPartId == 13)
                {
                    if (slot13 == null) slot13 = p;
                }
                else if (!string.IsNullOrEmpty(p.defName) && p.defName.EndsWith("Head", StringComparison.Ordinal))
                {
                    if (namedHead == null) namedHead = p;
                }
            }
            if (canonical != null) return canonical;
            if (slot13 != null) return slot13;
            return namedHead;
        }

        public static void RepairHumanlikeHeadParts()
        {
            try
            {
                List<HumanlikeDoll> dolls = DefDatabase<HumanlikeDoll>.AllDefsListForReading;
                if (dolls == null) return;
                int fixedCount = 0;
                for (int i = 0; i < dolls.Count; i++)
                {
                    HumanlikeDoll hd = dolls[i];
                    if (hd == null || hd.Parts == null || hd.Parts.Count == 0) continue;
                    if (IsValidHeadPart(hd.headPart)) continue;
                    DollBodyPart best = PickBestHeadPart(hd);
                    if (best != null && !ReferenceEquals(hd.headPart, best))
                    {
                        string oldName = hd.headPart != null ? hd.headPart.defName : "null";
                        hd.headPart = best;
                        fixedCount++;
                        if (Dolls.DebugOn)
                            Log.Message("[NHT headPart] repaired " + hd.defName + ": " + oldName + " -> " + best.defName);
                    }
                }
                if (fixedCount > 0 && Dolls.DebugOn)
                    Log.Message("[NHT headPart] repaired " + fixedCount + " doll headPart reference(s)");
            }
            catch (Exception) { }
        }

        public static void AddPartPrefix(DollBodyPartDef part)
        {
            try
            {
                if (part == null) return;
                DecorPartExtension ext = part.GetModExtension<DecorPartExtension>();
                if (ext != null && ext.isDecor)
                {
                    if (ext.followDamage && ext.followPartId >= 0) part.bodyPartId = ext.followPartId;
                    else if (part.bodyPartId < 0) part.bodyPartId = 0;
                }
            }
            catch (Exception) { }
        }

        private static void RegisterDecorList<T>(List<Doll> dirtyDolls, ref int added) where T : DollBodyPart
        {
            try
            {
                List<T> list = DefDatabase<T>.AllDefsListForReading;
                if (list == null) return;
                for (int i = 0; i < list.Count; i++)
                {
                    T p = list[i];
                    if (p == null) continue;
                    DecorPartExtension ext = p.GetModExtension<DecorPartExtension>();
                    if (ext == null || !ext.isDecor) continue;
                    if (ext.followDamage && ext.followPartId >= 0) p.bodyPartId = ext.followPartId;
                    else if (p.bodyPartId < 0) p.bodyPartId = 0;
                    if (string.IsNullOrEmpty(p.dollName)) continue;
                    Doll d = DefDatabase<HumanlikeDoll>.GetNamedSilentFail(p.dollName);
                    if (d == null) d = DefDatabase<Doll>.GetNamedSilentFail(p.dollName);
                    if (d == null || d.Parts == null || d.Parts.Contains(p)) continue;
                    if (p.tex == null && p.atlasTex == null)
                    {
                        try { p.PrepareBodyPart(); }
                        catch (Exception) { }
                    }
                    if (!d.Parts.Contains(p))
                    {
                        try { d.AddPart(p); }
                        catch (Exception) { }
                    }
                    if (d.Parts.Contains(p))
                    {
                        if (!dirtyDolls.Contains(d)) dirtyDolls.Add(d);
                        added++;
                    }
                }
            }
            catch (Exception) { }
        }

        public static void RegisterMissingDecorParts()
        {
            try
            {
                List<Doll> dirtyDolls = new List<Doll>();
                int added = 0;
                RegisterDecorList<DollBodyPart>(dirtyDolls, ref added);
                RegisterDecorList<DollBone>(dirtyDolls, ref added);
                RegisterDecorList<DollOrgan>(dirtyDolls, ref added);
                RegisterDecorList<DollEye>(dirtyDolls, ref added);
                for (int i = 0; i < dirtyDolls.Count; i++)
                {
                    try { dirtyDolls[i].Sort(); }
                    catch (Exception) { }
                }
                if (added > 0)
                    Log.Message("[NHT Custom Dolls] registered " + added + " decor part(s) across " + dirtyDolls.Count + " doll(s).");
            }
            catch (Exception e)
            {
                Log.Warning("[NHT Custom Dolls] RegisterMissingDecorParts failed: " + e.Message);
            }
        }

        public static void ResetFrame(object widget)
        {
            hoverActive = false;
            hoverLabel = null;
            hoverCtx = null;
            hoverRect = Rect.zero;
        }

        private static bool ReadLegacyFlag(bool wantOrgan)
        {
            try
            {
                if (!legacySettingsLooked)
                {
                    legacySettingsLooked = true;
                    legacySettingsType = typeof(HumanlikeDoll).Assembly.GetType("NiceHealthTab.NiceHediffTabSettings");
                    if (legacySettingsType != null)
                    {
                        legacyShowOrganField = legacySettingsType.GetField("ShowOrgan", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                        legacyShowBonesField = legacySettingsType.GetField("ShowBones", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                    }
                }
                FieldInfo f = wantOrgan ? legacyShowOrganField : legacyShowBonesField;
                if (f != null) return Convert.ToBoolean(f.GetValue(null));
            }
            catch (Exception) { }
            return false;
        }

        private static bool IsVisibleInCurrentView(DollBodyPartDef dp, DollRenderContext ctx, Doll doll)
        {
            if (dp == null) return false;
            if (doll is HandDoll || doll is FeetDoll) return dp.visibleByDefault;
            bool isOrgan = dp is DollOrgan;
            bool isBone = !isOrgan && (dp is DollBone);
            if (ctx != null)
            {
                int fm = (int)ctx.FilterMode;
                // DollFilterMode: 0 = None (外形), 1 = Bones (骨骼), 2 = Organs (器官)
                if (isOrgan) return fm == 2;
                if (isBone) return fm == 1;
                return fm == 0 && dp.visibleByDefault;
            }
            bool showOrgan = ReadLegacyFlag(true);
            bool showBones = ReadLegacyFlag(false);
            if (isOrgan) return showOrgan;
            if (isBone) return showBones;
            return !showOrgan && !showBones && dp.visibleByDefault;
        }

        internal static bool ExtractArgs(object[] args,
            out DollRenderContext ctx, out DollBodyPartDef dp, out Doll doll,
            out Rect rectDoll, out bool selectable, out int selectableIdx, out Vector2 extraOffset)
        {
            ctx = null; dp = null; doll = null;
            rectDoll = Rect.zero; selectable = false; selectableIdx = -1; extraOffset = Vector2.zero;
            if (args == null) return false;
            for (int i = 0; i < args.Length; i++)
            {
                object a = args[i];
                if (a == null) continue;
                if (ctx == null && a is DollRenderContext) ctx = (DollRenderContext)a;
                else if (dp == null && a is DollBodyPartDef) dp = (DollBodyPartDef)a;
                else if (doll == null && a is Doll) doll = (Doll)a;
                else if (rectDoll.width <= 0f && a is Rect) rectDoll = (Rect)a;
                else if (selectableIdx < 0 && a is bool) { selectable = (bool)a; selectableIdx = i; }
                else if (a is Vector2) extraOffset = (Vector2)a;
            }
            return dp != null && doll != null && rectDoll.width > 0.01f && rectDoll.height > 0.01f;
        }

        private static void CheckHover(DollRenderContext ctx, DollBodyPartDef dp, string lab, Rect partRect, bool selectable)
        {
            if (!selectable || string.IsNullOrEmpty(lab)) return;
            float mx = Mathf.Abs(partRect.width) * (1f - dp.hitboxScale.x);
            float my = Mathf.Abs(partRect.height) * (1f - dp.hitboxScale.y);
            Rect hitRect = GenUI.ContractedBy(partRect, mx, my);
            if (hitRect.width <= 0.01f || hitRect.height <= 0.01f) return;
            if (ctx != null && ctx.BlockOverlay && ctx.OverlayBlockRect != Rect.zero && Mouse.IsOver(ctx.OverlayBlockRect)) return;
            if (!Mouse.IsOver(hitRect)) return;
            hoverCtx = ctx;
            hoverRect = hitRect;
            hoverLabel = lab;
            hoverActive = true;
            if (ctx != null)
            {
                ctx.HoveredPart = null;
                ctx.HoverRect = Rect.zero;
                ctx.HoverTooltip = string.Empty;
            }
        }

        // 返回 true 表示已完全接管绘制（跳过宿主原版 DrawPart）；返回 false 表示继续走宿主原版 DrawPart
        public static bool HandlePartPrefix(object[] args, bool deferThis, bool hairTintActive)
        {
            DollRenderContext ctx;
            DollBodyPartDef dp;
            Doll doll;
            Rect rectDoll;
            bool selectable;
            int selectableIdx;
            Vector2 extraOffset;
            if (!ExtractArgs(args, out ctx, out dp, out doll, out rectDoll, out selectable, out selectableIdx, out extraOffset))
                return false;

            DecorPartExtension ext = dp.GetModExtension<DecorPartExtension>();
            NhtHandPartOverride hov = MissingPartRuntime.ActiveHandOverrideFor(dp);
            bool hasExtDecor = ext != null && ext.isDecor;
            bool hasHovDecor = hov != null && hov.isDecor;
            if (!hasExtDecor && !hasHovDecor) return false;

            bool followDamage = hasHovDecor ? hov.followDamage : ext.followDamage;
            int followPartId = hasHovDecor ? hov.followPartId : ext.followPartId;
            bool showTooltip = hasHovDecor ? hov.showTooltip : ext.showTooltip;
            string tipLabel = showTooltip ? (hasHovDecor ? hov.PickDecorLabel(dp) : ext.PickLabel(dp)) : "";

            if (!IsVisibleInCurrentView(dp, ctx, doll)) return true;

            Pawn effPawn = ctx != null ? ctx.Pawn : null;
            if (MissingPartRuntime.ShouldHidePartForMissing(effPawn, ctx, doll, dp)) return true;

            Rect partRect = dp.GetRect(doll.BoundingBox, rectDoll, extraOffset);

            if (followDamage)
            {
                if (followPartId >= 0 && dp.bodyPartId != followPartId)
                    dp.bodyPartId = followPartId;
                // 跟随指定部位伤情：交给宿主原版 DrawPart 绘制，但强制关闭宿主 selectable，
                // 避免纯贴纸挡点击或虚拟部位误显宿主部位名/弹出手术菜单
                if (selectableIdx >= 0) args[selectableIdx] = false;
                if (showTooltip) CheckHover(ctx, dp, tipLabel, partRect, selectable);
                return false;
            }

            // 默认模式（不跟随伤情）：独立绘制纯贴图，不受受伤变红/伤口/包扎/护甲影响
            // 若头部缺失且属于头部区域/头饰，与原版一致渲染为白色轮廓剪影（即使脖子也缺失仍保留剪影，除非开启手动目标缺失隐藏）
            if (!deferThis)
            {
                Texture2D tex = null;
                Rect uv = new Rect(0f, 0f, 1f, 1f);
                try { dp.GetSource(out tex, out uv); }
                catch (Exception) { tex = dp.tex; uv = new Rect(0f, 0f, 1f, 1f); }
                if (tex != null)
                {
                    Rect drawRect = partRect;
                    if (dp.width < 0f)
                        drawRect = new Rect(partRect.xMax, partRect.y, -partRect.width, partRect.height);
                    if (Dolls.DebugOn)
                        Dolls.LogDebug("decor:draw:" + dp.defName,
                            "[NHTCD decor] draw " + dp.defName + " rect=" + drawRect + " tex=" + tex.width + "x" + tex.height);
                    Color saved = GUI.color;
                    if (!(doll is HandDoll || doll is FeetDoll) && MissingPartRuntime.HeadMissing && MissingPartRuntime.PartFollowsHeadMissing(dp, doll))
                    {
                        GUI.color = Color.white;
                        tex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                    }
                    else if (!hairTintActive)
                    {
                        GUI.color = Color.white;
                    }
                    GUI.DrawTextureWithTexCoords(drawRect, tex, uv, true);
                    GUI.color = saved;
                }
            }

            if (showTooltip)
                CheckHover(ctx, dp, tipLabel, partRect, selectable);

            return true;
        }

        private static void DrawTooltipsPrefix(object __instance)
        {
            try
            {
                if (__instance == null) return;
                DollRenderContext ctx = null;
                Type wt = __instance.GetType();
                if (widgetCtxOwner != wt)
                {
                    widgetCtxOwner = wt;
                    widgetCtxProp = wt.GetProperty("Ctx", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    widgetCtxField = wt.GetField("ctx", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                }
                if (widgetCtxProp != null) ctx = widgetCtxProp.GetValue(__instance, null) as DollRenderContext;
                else if (widgetCtxField != null) ctx = widgetCtxField.GetValue(__instance) as DollRenderContext;
                if (ctx != null && ctx.HoverTooltip == null) ctx.HoverTooltip = string.Empty;

                if (!hoverActive || string.IsNullOrEmpty(hoverLabel)) return;
                if (hoverCtx != null && ctx != null && !object.ReferenceEquals(hoverCtx, ctx)) return;
                // 若有更高图层的真实部位命中了鼠标，ctx.HoveredPart 非空 → 优先显示真实部位提示
                if (ctx == null || ctx.HoveredPart == null)
                    TooltipHandler.TipRegion(hoverRect, hoverLabel);
            }
            catch (Exception) { }
            finally
            {
                // Repaint 阶段消费完后释放强引用，防止已关闭面板的 DollRenderContext / Pawn 滞留内存
                if (Event.current != null && Event.current.type == EventType.Repaint)
                    ResetFrame(null);
            }
        }
    }
}
