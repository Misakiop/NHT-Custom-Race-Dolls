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
            private static void RecordDrawnPart(object[] __args)
            {
                try
                {
                    DollBodyPartDef p = DollPartReflection.PartDefOfArgs(__args) as DollBodyPartDef;
                    if (p == null) return;
                    Dolls.ArmorDrawn[p.defName] = new Vector3(p.position.x, p.position.y, p.width);
                }
                catch (Exception) { }
            }

            private static bool xrayHideHair;
            private static bool headSilActive;
            private static object headSilPart;
            private static FieldInfo headSilField;
            private static Texture2D headSilOldTex;

            private static bool ModHandlesHairNow(Pawn pawn)
            {
                if (pawn == null || pawn.def == null) return false;
                if (hairLayerDef != null) return true;
                if (cur != null && cur.main >= 0) return true;
                if (AutoFrontHairAddon(pawn, cur)) return true;
                if (DummyHarHairWithFit(pawn) || DummyHarVanillaFit(pawn)) return true;
                if (HasMechHair(pawn)) return true;
                if (!RaceHasHairAddon(pawn.def) && CustomDollsMod.Settings != null
                    && CustomDollsMod.Settings.tintVanillaHair && CustomDollsMod.Settings.enableHairTintOverlay)
                {
                    UseFit(Dolls.EffectiveRaceKey(pawn));
                    if (hairFit != null && !string.IsNullOrEmpty(hairFit.race) && hairFit.race != "*") return true;
                }
                return false;
            }

            private static bool HeadOverlayPrefix(object[] __args)
            {
                try
                {
                    if (__args == null) return true;
                    Pawn pawn = null;
                    int status = -1;
                    for (int i = 0; i < __args.Length; i++)
                    {
                        object a = __args[i];
                        if (a == null) continue;
                        if (pawn == null && a is Pawn) pawn = (Pawn)a;
                        else if (status < 0 && a.GetType().Name == "DollPartStatus")
                        {
                            try { status = Convert.ToInt32(a); } catch (Exception) { }
                        }
                    }
                    if (status != 1) return true;
                    if (!MissingPartRuntime.ShowMissingOutline) return false;
                    if (ModHandlesHairNow(pawn ?? curPawn)) return false;
                }
                catch (Exception) { }
                return true;
            }

            private static void ApplyHeadMissingSilhouette(object[] args)
            {
                headSilActive = false;
                if (!MissingPartRuntime.HeadMissing || !MissingPartRuntime.ShowMissingOutline || curPawn == null) return;
                try
                {
                    object partObj = DollPartReflection.PartDefOfArgs(args);
                    DollBodyPartDef dp = partObj as DollBodyPartDef;
                    if (dp == null) return;
                    DecorPartExtension dext = dp.GetModExtension<DecorPartExtension>();
                    if (dext != null && dext.isDecor && !dext.followDamage) return;
                    Doll d = DollPartReflection.DollOfArgs(args);
                    if (!MissingPartRuntime.PartFollowsHeadMissing(dp, d)) return;
                    if (dp.bodyPartId >= 0)
                    {
                        bool ownParentMiss = false;
                        if (MissingPartRuntime.IsSlotMissing(curPawn, MissingPartRuntime.CurCtx, dp.bodyPartId, out ownParentMiss))
                            return;
                    }
                    FieldInfo tf = DollPartReflection.TexFieldOf(partObj);
                    if (tf == null) return;
                    Texture2D curTex = tf.GetValue(partObj) as Texture2D;
                    if (curTex == null) return;
                    Texture2D sil = MissingPartRuntime.SilhouettePixOutlineTex(curTex);
                    if (sil == null || ReferenceEquals(sil, curTex)) return;
                    tf.SetValue(partObj, sil);
                    headSilPart = partObj;
                    headSilField = tf;
                    headSilOldTex = curTex;
                    headSilActive = true;
                }
                catch (Exception) { headSilActive = false; }
            }

            private static void RestoreHeadMissingSilhouette()
            {
                if (!headSilActive) return;
                if (headSilPart != null && headSilField != null)
                {
                    try { headSilField.SetValue(headSilPart, headSilOldTex); } catch (Exception) { }
                }
                headSilPart = null;
                headSilField = null;
                headSilOldTex = null;
                headSilActive = false;
            }

            private static bool HandleCustomPartPrefix(object[] args, bool deferThis, bool fallbackTint)
            {
                DollBodyPartDef dp0 = DollPartReflection.PartDefOfArgs(args) as DollBodyPartDef;
                if (dp0 == null) return false;
                if (dp0 is DollEye)
                {
                    Doll d0 = DollPartReflection.DollOfArgs(args) ?? MissingPartRuntime.CurMainDoll;
                    if (EyeDisplayRuntime.DollAlwaysShowEyes(d0) && BoneOrganRuntime.HandleAlwaysShowEyePrefix(args, deferThis, fallbackTint))
                        return true;
                }
                else if ((dp0 is DollBone || dp0 is DollOrgan) && BoneOrganRuntime.HandlePartPrefix(args, deferThis))
                {
                    return true;
                }
                if (DecorPartRuntime.HandlePartPrefix(args, deferThis, fallbackTint)) return true;
                return false;
            }

            private static bool PartPrefix(object[] __args)
            {
                EyeDisplayRuntime.ResetFrame();
                if (curPawn == null)
                {
                    try { HandOverrideRuntime.Apply(__args); } catch (Exception) { }
                    try
                    {
                        DollRenderContext hctx; DollBodyPartDef hdp; Doll hdoll; Rect hr; bool hs; int hsi; Vector2 ho;
                        if (DecorPartRuntime.ExtractArgs(__args, out hctx, out hdp, out hdoll, out hr, out hs, out hsi, out ho))
                        {
                            Pawn hpawn = hctx != null ? hctx.Pawn : null;
                            if (hpawn != null && hdp != null && (!ColorVariantRuntime.VariantOnlyMatches(hdp, hpawn) || ColorVariantRuntime.IsColorVariantHidden(hdp, hpawn)))
                                return false;
                            if (hpawn != null && MissingPartRuntime.ShouldHidePartForMissing(hpawn, hctx, hdoll, hdp))
                                return false;
                        }
                        if (HandleCustomPartPrefix(__args, false, false)) return false;
                    }
                    catch (Exception) { }
                    EyeDisplayRuntime.Apply(__args);
                    return true;
                }
                bool deferThis = false;
                try
                {
                    if (SkipPart(__args)) return false;
                    DollBodyPartDef dpCheck = DollPartReflection.PartDefOfArgs(__args) as DollBodyPartDef;
                    if (dpCheck != null && (!ColorVariantRuntime.VariantOnlyMatches(dpCheck, curPawn) || ColorVariantRuntime.IsColorVariantHidden(dpCheck, curPawn)))
                        return false;
                    if (dpCheck != null && MissingPartRuntime.ShouldHidePartForMissing(curPawn, MissingPartRuntime.CurCtx, DollPartReflection.DollOfArgs(__args), dpCheck))
                        return false;
                    // t65：置顶部位（topParts/aboveParts）只保留「头发之后」那一次绘制，
                    // 常规阶段不再画一遍，避免同样的像素（尤其带 alpha 的腮/提灯）叠两层。
                    deferThis = DeferTopPart(__args);
                    ColorVariantRuntime.Apply(__args);
                    HandOverrideRuntime.Apply(__args);   // t127
                    if (dpCheck != null && MissingPartRuntime.ActiveHandOverrideFor(dpCheck) != null
                        && MissingPartRuntime.ShouldHidePartForMissing(curPawn, MissingPartRuntime.CurCtx, DollPartReflection.DollOfArgs(__args), dpCheck))
                        return false;
                    PartTintAndFollowRuntime.ApplyHairTint(__args);
                    PartTintAndFollowRuntime.ApplyHalo(__args);
                    // t12-A3：光环以外的 AddonFollow 部位（呆毛/尾巴）按同一份 wantGray 换灰化贴图
                    PartTintAndFollowRuntime.TryGrayAddonFollowStatic(__args);
                    ApplyHeadMissingSilhouette(__args);
                    MissingPartRuntime.TryDrawMissingHeadChildSilhouette(__args, curPawn, deferThis, xrayHideHair);
                    // t52b：抓「宿主真正用来画这个部位」的 position/width 快照，给护甲图标补丁
                    RecordDrawnPart(__args);

                    bool fallbackTint = PartTintAndFollowRuntime.FallbackTintActive;
                    if (xrayHideHair || mainDrawn)
                    {
                        if (HandleCustomPartPrefix(__args, deferThis, fallbackTint)) return false;
                        if (!deferThis) EyeDisplayRuntime.Apply(__args);
                        return !deferThis;
                    }

                    int layer = -1;
                    if (__args != null)
                        for (int i = 0; i < __args.Length && layer < 0; i++) layer = DollPartReflection.LayerOfArg(__args[i]);
                    if (layer < 0)
                    {
                        if (HandleCustomPartPrefix(__args, deferThis, fallbackTint)) return false;
                        if (!deferThis) EyeDisplayRuntime.Apply(__args);
                        return !deferThis;
                    }

                    if (IsOtherDollArgs(__args))
                    {
                        if (HandleCustomPartPrefix(__args, deferThis, fallbackTint)) return false;
                        if (!deferThis) EyeDisplayRuntime.Apply(__args);
                        return !deferThis;
                    }

                    int hl = HairLayerNow();
                    bool cross = lastLayer == int.MinValue
                        ? (layer >= hl)
                        : ((lastLayer < hl && layer >= hl) || (lastLayer > hl && layer <= hl));
                    lastLayer = layer;
                    if (!cross)
                    {
                        if (HandleCustomPartPrefix(__args, deferThis, fallbackTint)) return false;
                        if (!deferThis) EyeDisplayRuntime.Apply(__args);
                        return !deferThis;
                    }

                    // 卡片正面发层（DMS 机兵固定发型 / 发型组合）：按 HairFitDef.layer 插入部位栈，避免盖住胸腹植入内脏
                    bool cardFront = hairLayerDef != null && !hairLayerDef.nativeFront;
                    // Dummy-HAR（bodyAddon 全 Dummy）种族：按 HairFitDef 把「原版发型贴图」画在这个发层位置
                    bool midHair = !cardFront && DummyHarVanillaFit(curPawn)
                        && (hairLayerDef == null || hairLayerDef.nativeFront);
                    if (cardFront)
                    {
                        if (IsXray(curWidget) && !HairVisibleInXray())
                        {
                            hairLayerFrontDrawn = true;
                        }
                        else if (hairLayerDef.front != null)
                        {
                            for (int fi = 0; fi < hairLayerDef.front.Count; fi++)
                                DrawHairPath(curPawn, curRect, hairLayerDef.front[fi]);
                            hairLayerFrontDrawn = true;
                        }
                    }
                    else if (midHair)
                    {
                        // 让 Postfix 知道「这条已处理、别再补画」，同时不动 curPawn（避免影响后续帧）。
                        if (IsXray(curWidget) && !HairVisibleInXray())
                        {
                            vanillaMidDrawn = true;
                            // t48-F1：debug 关闭时连 key 都不拼（每帧路径
                            if (Dolls.DebugOn)
                                Dolls.LogDebug("xray-hide:" + curPawn.def.defName,
                                    "[NHT hair] hidden in xray race=" + curPawn.def.defName);
                        }
                        else
                        {
                            DrawVanillaHairColored(curPawn, curRect);
                            vanillaMidDrawn = true;
                            // 验收用：确认头发真的画在部件栈的 layer16 位置（而不是外面的最上层兜底
                            if (Dolls.DebugOn && !hairGateLogged.Contains("layer:" + curPawn.def.defName))
                            {
                                hairGateLogged.Add("layer:" + curPawn.def.defName);
                                Log.Message("[NHT hair] draw@layer race=" + curPawn.def.defName + " layer=" + hl
                                    + " insertedAt=layer" + layer);
                            }
                        }
                    }
                    else if (!string.IsNullOrEmpty(mechHairFront))
                    {
                        if (!(IsXray(curWidget) && !HairVisibleInXray()))
                            DrawMechHair(curPawn, curRect, mechHairFront, mechHairColor);
                    }
                    else
                    {
                        Draw(null, curPawn, curRect, cur.main, cur.mainPath);
                        for (int k = 0; k < cur.extra.Count; k++)
                            Draw(null, curPawn, curRect, cur.extra[k], cur.extraPath[k]);
                    }
                    mainDrawn = true; extrasDrawn = true;

                    // t10-P13：每帧每娃娃都会走到这里 —— 同种族只留第一条
                    if (Dolls.DebugOn)
                    {
                        Dolls.LogDebug("insert:" + curPawn.def.defName, "[NHT hair insert] race=" + curPawn.def.defName + " hairLayer=" + hl
                            + " insertedAt=layer" + layer + " (main=" + cur.main + ", extra=" + cur.extra.Count
                            + (midHair ? ", vanillaMid=true" : "") + ")");
                    }
                    if (HandleCustomPartPrefix(__args, deferThis, PartTintAndFollowRuntime.FallbackTintActive)) return false;
                }
                catch (Exception) { }
                if (!deferThis) EyeDisplayRuntime.Apply(__args);
                return !deferThis;
            }


            private static void PartPostfix(object[] __args)
            {
                EyeDisplayRuntime.Restore();
                RestoreHeadMissingSilhouette();
                PartTintAndFollowRuntime.RestorePart();
                ColorVariantRuntime.Restore(__args);
                HandOverrideRuntime.Restore(__args);   // t127
            }


            private static void Prefix(object __instance, Rect dollRect)
            {
                if (failed || __instance == null) return;
                try
                {
                    TextureEffects.TrimCachesIfNeeded();
                    MissingPartRuntime.TrimCachesIfNeeded();
                    HitboxOffsetContext.ClearIfDangling();
                    DecorPartRuntime.ResetFrame(__instance);
                    EyeDisplayRuntime.ResetFrame();
                    mechHairFront = null; mechHairBehind = null; mechHairColor = Color.white;
                    xrayHideHair = false;
                    Lookup();
                    if (pawnField == null) pawnField = AccessTools.Field(__instance.GetType(), "Pawn");
                    if (pawnField == null) { failed = true; return; }
                    Pawn pawn = (Pawn)pawnField.GetValue(__instance);
                    if (pawn == null) return;
                    MissingPartRuntime.EvaluateHeadState(__instance, pawn);
                    if (pawn.story == null)
                    {
                        // 机械体/无 story 单位：仍初始化绘制上下文以支持部位快照/颜色变体/机械体发型（如 Milira.CompMilianHairSwitch）
                        curPawn = pawn; curWidget = __instance;
                        curRect = dollRect;
                        curFitK = -1f;
                        ComputeFit(__instance, dollRect);
                        drawnThisFrame = false; mainDrawn = false; extrasDrawn = false; lastLayer = int.MinValue;
                        hairRecolored = false;
                        Dolls.ArmorMirrorBodyPart = -1;
                        Dolls.ArmorDrawn.Clear();
                        vanillaMidDrawn = false;
                        hairLayerFrontDrawn = false;
                        headDeltaChecked = false;
                        headDeltaValid = false;
                        cur = EmptyAddonSet;
                        UseFit(pawn.def != null ? pawn.def.defName : null);
                        if (IsXray(__instance) && !HairVisibleInXray()) { xrayHideHair = true; return; }
                        if (TryReadMechHair(pawn, out mechHairFront, out mechHairBehind, out mechHairColor))
                        {
                            hairLayerDef = null;
                            lastLayerValid = false;
                            if (!string.IsNullOrEmpty(mechHairBehind))
                                DrawMechHair(pawn, curRect, mechHairBehind, mechHairColor);
                            if (hairFit != null && !hairFit.front && !string.IsNullOrEmpty(mechHairFront))
                            {
                                DrawMechHair(pawn, curRect, mechHairFront, mechHairColor);
                                mainDrawn = true; extrasDrawn = true;
                            }
                        }
                        else
                        {
                            LoadHairLayerDef(pawn);
                            if (hairLayerDef != null)
                            {
                                if (hairLayerDef.fixedForDoll && !string.IsNullOrEmpty(hairLayerDef.doll)
                                    && (hairFit == null || hairFit.race == "*"))
                                {
                                    UseFit(hairLayerDef.doll);
                                }
                                if (hairLayerDef.back != null)
                                {
                                    for (int bi = 0; bi < hairLayerDef.back.Count; bi++)
                                        DrawHairPath(pawn, curRect, hairLayerDef.back[bi]);
                                }
                            }
                        }
                        return;
                    }
                    curAlienComp = null;
                    curPawn = pawn; curWidget = __instance;
                    if (alienCompType != null && addonVariantsField != null)
                        curAlienComp = FindAlienComp(pawn);
                    curRect = dollRect;
                    curFitK = -1f;
                    ComputeFit(__instance, dollRect);   // t62b：矩形不变，按 Doll.Fit 的实际缩放换算头发
                    drawnThisFrame = false; mainDrawn = false; extrasDrawn = false; lastLayer = int.MinValue; 
                    hairRecolored = false;
                    Dolls.ArmorMirrorBodyPart = -1;   // t52：每帧重置镜像部位记
                    Dolls.ArmorDrawn.Clear();          // t52b：每帧重置「绘制时快照」
                    vanillaMidDrawn = false;
                    hairLayerFrontDrawn = false;
                    headDeltaChecked = false;
                    headDeltaValid = false;
                    if (IsXray(__instance))
                    {
                        // 游戏内设置可全局打开；编辑器导出的 showInXray 可对单个种族打开
                        // 器官/骨骼视图下只隐藏头发，不再清空 curPawn，以免影响部位变体与灰化判断
                        if (!HairVisibleInXray()) xrayHideHair = true;
                    }
                    InitAddons(pawn.def, pawn); 
                    LoadHairLayerDef(pawn);
                    if (hairLayerDef != null) cur = EmptyAddonSet;   // t152：卡片覆盖自动 addon，卡片层单独画
                    string effRace = Dolls.EffectiveRaceKey(pawn);
                    DumpDollParts(effRace);   // t64 诊断
                    UseFit(effRace);
                    if (hairLayerDef != null && hairLayerDef.fixedForDoll && !string.IsNullOrEmpty(hairLayerDef.doll)
                        && (hairFit == null || hairFit.race == "*"))
                    {
                        UseFit(hairLayerDef.doll);
                    }
                    // t10-P13：每帧都会打（t7: 1.5s 内 277 条）—— 同种族只留第一条，计入全局上限
                    if (Dolls.DebugOn)
                    {
                        Dolls.LogDebug("fit:" + effRace, "[NHT hair fit] race=" + effRace
                            + " fitRace=" + (hairFit == null ? "null" : hairFit.race)
                            + " scale=" + (HairScale(-1f)).ToString("F3")
                            + " offX=" + (HairOffX(0f)).ToString("F3")
                            + " offY=" + (HairOffY(0f)).ToString("F3")
                            + " front=" + (hairFit == null ? "null" : hairFit.front.ToString())
                            + " main=" + cur.main + " bg=" + cur.bg
                            + " extra=" + cur.extra.Count + " backExtra=" + cur.backExtra.Count);
                    }
                    if (xrayHideHair) return;                                   // 后层也不要画
                    if (hairLayerDef != null && hairLayerDef.back != null)
                        for (int bi = 0; bi < hairLayerDef.back.Count; bi++) DrawHairPath(pawn, curRect, hairLayerDef.back[bi]);
                    Draw(__instance, pawn, curRect, cur.bg, cur.bgPath);      // 后层：先画，压在所有部位后面
                    if (cur.main < 0) DrawVanillaHairBack(pawn, curRect);
                    for (int s = 0; s < cur.side.Count; s++)
                        Draw(__instance, pawn, curRect, cur.side[s], cur.sidePath[s]);   // 侧层（Yuran SideHair
                    for (int b = 0; b < cur.backExtra.Count; b++)
                        Draw(__instance, pawn, curRect, cur.backExtra[b], cur.backExtraPath[b]);
                    if (hairFit != null && !hairFit.front)
                        Draw(__instance, pawn, curRect, cur.main, cur.mainPath);   // 主层也放到背后
                }
                catch (Exception e)
                {
                    failed = true;
                    Log.Warning("[NHT Custom Dolls] hair prefix: " + e);
                }
            }

            private static void Postfix()
            {
                try
                {
                    bool selfHair = hairPending;
                    if (curPawn != null && !xrayHideHair && !mainDrawn)
                    {
                        if (!string.IsNullOrEmpty(mechHairFront))
                        {
                            if (!(IsXray(curWidget) && !HairVisibleInXray()))
                                DrawMechHair(curPawn, curRect, mechHairFront, mechHairColor);
                            mainDrawn = true; extrasDrawn = true;
                        }
                        else if (hairLayerDef != null && !hairLayerDef.nativeFront)
                        {
                            if (!(IsXray(curWidget) && !HairVisibleInXray()) && hairLayerDef.front != null)
                            {
                                for (int fi = 0; fi < hairLayerDef.front.Count; fi++)
                                    DrawHairPath(curPawn, curRect, hairLayerDef.front[fi]);
                            }
                            hairLayerFrontDrawn = true;
                            mainDrawn = true; extrasDrawn = true;
                        }
                        else
                        {
                            // 没找到插入点（例如头发层级高于所有部位）→ 兜底画在最上层
                            Draw(null, curPawn, curRect, cur.main, cur.mainPath);
                            for (int k = 0; k < cur.extra.Count; k++)
                                Draw(null, curPawn, curRect, cur.extra[k], cur.extraPath[k]);
                            mainDrawn = true; extrasDrawn = true;
                            if (Dolls.DebugOn)
                            {
                                Log.Warning("[NHT hair insert] 没找到插入点，兜底画在最上层：" + curPawn.def.defName
                                    + " hairLayer=" + HairLayerNow());
                            }
                        }
                    }
                    else if (curPawn != null && !xrayHideHair && !extrasDrawn)
                    {
                        for (int k = 0; k < cur.extra.Count; k++)
                            Draw(null, curPawn, curRect, cur.extra[k], cur.extraPath[k]);
                        extrasDrawn = true;
                    }

                    // t50：骨骼/器官视图下，顶层兜底也必须隐藏。
                    // 不会触发；不在这里挡的话 DrawVanillaHairColored 会按娃娃中心把头发画在骨架正中
                    if (curPawn != null && (xrayHideHair || (IsXray(curWidget) && !HairVisibleInXray()))) curPawn = null;

                    // 原版 HairDef 种族：按发色补画一层（开关打开时才画）。
                    bool dummyHarNow = curPawn != null && RaceHasHairAddon(curPawn.def) && DummyHarHair();
                    // 否则关掉色彩就会整层消失。正常情况下它已在 PartPrefix 的发层位置画过（vanillaMidDrawn），
                    // 只有没插进去时（例如部件栈里没有 layer>=16 的插入点）才在这里兜底画
                    bool dummyHarFitNow = curPawn != null && DummyHarVanillaFit(curPawn);
                    if (curPawn != null && cur.main < 0 && !hairRecolored && !selfHair && !vanillaMidDrawn
                        && (hairLayerDef == null || hairLayerDef.nativeFront)
                        && (dummyHarNow || dummyHarFitNow
                            || (CustomDollsMod.Settings != null && CustomDollsMod.Settings.tintVanillaHair
                                && CustomDollsMod.Settings.enableHairTintOverlay)))
                    {
                        if (Dolls.DebugOn && dummyHarFitNow && !hairGateLogged.Contains(curPawn.def.defName))
                        {
                            hairGateLogged.Add(curPawn.def.defName);
                            Log.Message("[NHT hair] fallback top draw race=" + curPawn.def.defName
                                + " (no part-stack insert)");
                        }
                        string effPostRace = Dolls.EffectiveRaceKey(curPawn);
                        UseFit(effPostRace);
                        bool hasFit = hairFit != null && !string.IsNullOrEmpty(hairFit.race) && hairFit.race != "*";
                        if (hasFit)
                        {
                            if (Dolls.DebugOn && colorHairLogged < 6)
                            {
                                colorHairLogged++;
                                // t43：Player.log 仍只留前 6 条；文件通道按 race 去重、不受 6 条限制
                                Dolls.LogDebug("vanilla-colored:" + effPostRace,
                                    "[NHT hair] vanilla colored race=" + effPostRace + " fit=" + hairFit.race);
                            }
                            DrawVanillaHairColored(curPawn, curRect);
                        }
                    }

                    
                    // 呆毛/额发层（独立附加件，画在普通头发之上）
                    // t186：HAR 的 addonGraphics 有时会同时给出基础呆毛与角色专属呆毛，
                    // 同一娃娃只画第一条（首选/基础），避免叠成两层。
                    if (curPawn != null && cur.main >= 0 && cur.over.Count > 0)
                    {
                        UseFit(Dolls.EffectiveRaceKey(curPawn));
                        Draw(null, curPawn, curRect, cur.over[0], cur.overPath[0]);
                    }

                    if (curPawn != null && !hairLayerFrontDrawn && hairLayerDef != null && !hairLayerDef.nativeFront && hairLayerDef.front != null)
                    {
                        for (int fi = 0; fi < hairLayerDef.front.Count; fi++) DrawHairPath(curPawn, curRect, hairLayerDef.front[fi]);
                        hairLayerFrontDrawn = true;
                    }

                    if (curPawn != null && curWidget != null) RedrawAboveHair(curWidget, curPawn, curRect); 
                    
                    hairPending = false;
                    try { DrawHairGear(curPawn, curRect); } catch (Exception) { } 
                }
                catch (Exception) { }
                mechHairFront = null; mechHairBehind = null;
                xrayHideHair = false;
                MissingPartRuntime.ResetFrame();
                HitboxOffsetContext.ClearIfDangling();
                curAlienComp = null;
                curWidget = null;
                curPawn = null;
            }
    }
}
