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
    internal static class BoneOrganRuntime
    {
        private static bool reflLooked;
        private static readonly Dictionary<DollBodyPartDef, bool> eyeDrawLogged = new Dictionary<DollBodyPartDef, bool>();
        private static Type nhtSettingsType;
        private static FieldInfo prostheticNoMissingField;
        private static FieldInfo showBonesField;
        private static FieldInfo showOrganField;
        private static FieldInfo showImplantedOrgansField;
        private static MethodInfo getCommonTooltipMethod;
        private static MethodInfo openFloatMenuMethod;

        private static void EnsureRefl()
        {
            if (reflLooked) return;
            reflLooked = true;
            try
            {
                Assembly nhtAsm = typeof(HumanlikeDoll).Assembly;
                nhtSettingsType = nhtAsm.GetType("NiceHealthTab.NiceHediffTabSettings");
                if (nhtSettingsType != null)
                {
                    BindingFlags sf = BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;
                    prostheticNoMissingField = nhtSettingsType.GetField("ProstheticNoMissingBodyParts", sf);
                    showBonesField = nhtSettingsType.GetField("ShowBones", sf);
                    showOrganField = nhtSettingsType.GetField("ShowOrgan", sf);
                    showImplantedOrgansField = nhtSettingsType.GetField("ShowImplantedOrgans", sf);
                }
                Type dpr = nhtAsm.GetType("NiceHealthTab.DollPartRenderer");
                if (dpr != null)
                {
                    getCommonTooltipMethod = dpr.GetMethod("GetCommonTooltip",
                        BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                }
                Type ops = nhtAsm.GetType("NiceHealthTab.DollOperations");
                if (ops != null)
                {
                    openFloatMenuMethod = ops.GetMethod("OpenFloatMenuForPart",
                        BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                }
            }
            catch (Exception) { }
        }

        private static bool ReadNhtBool(FieldInfo f, bool fallback)
        {
            EnsureRefl();
            if (f == null) return fallback;
            try { return Convert.ToBoolean(f.GetValue(null)); }
            catch (Exception) { return fallback; }
        }

        internal static bool IsTorsoRecord(DollRenderContext ctx, BodyPartRecord rec)
        {
            if (rec == null) return false;
            if (rec.parent == null) return true;
            if (ctx != null && ctx.Remap != null)
            {
                try
                {
                    int idx = ctx.Remap.Get(0);
                    if (idx >= 0 && rec.Index == idx) return true;
                }
                catch (Exception) { }
            }
            return false;
        }

        private static readonly Dictionary<BodyPartDef, bool> vanillaBoneCache = new Dictionary<BodyPartDef, bool>();
        private static readonly Dictionary<BodyPartDef, bool> vanillaOrganCache = new Dictionary<BodyPartDef, bool>();

        internal static bool IsVanillaNhtBone(DollBodyPartDef dp, BodyPartRecord rec)
        {
            BodyPartDef bpd = rec != null ? rec.def : null;
            if (bpd != null && !string.IsNullOrEmpty(bpd.defName))
            {
                bool hit;
                if (vanillaBoneCache.TryGetValue(bpd, out hit)) return hit;
                string key = Bootstrap.PartKey(bpd.defName);
                hit = key == "spine" || key == "ribcage" || key == "sternum" || key == "pelvis";
                vanillaBoneCache[bpd] = hit;
                return hit;
            }
            if (dp != null)
            {
                int id = dp.bodyPartId;
                if (id == 1 || id == 2 || id == 3 || id == 4) return true;
            }
            return false;
        }

        internal static bool IsVanillaNhtOrgan(DollBodyPartDef dp, BodyPartRecord rec)
        {
            BodyPartDef bpd = rec != null ? rec.def : null;
            if (bpd != null && !string.IsNullOrEmpty(bpd.defName))
            {
                bool hit;
                if (vanillaOrganCache.TryGetValue(bpd, out hit)) return hit;
                string key = Bootstrap.PartKey(bpd.defName);
                hit = key == "stomach" || key == "heart" || key == "lung" || key == "kidney"
                    || key == "liver" || key == "brain" || key == "nose";
                vanillaOrganCache[bpd] = hit;
                return hit;
            }
            if (dp != null)
            {
                int id = dp.bodyPartId;
                if ((id >= 5 && id <= 11) || id == 15 || id == 20) return true;
            }
            return false;
        }

        private static bool HostHasImplant(DollRenderContext ctx, DollBodyPartDef dp, BodyPartRecord rec)
        {
            if (ctx == null || rec == null) return false;
            try
            {
                if (dp != null && ctx.GetImplantInfo(dp, rec) != null) return true;
                if (ctx.GetImplantInfo(rec) != null) return true;
            }
            catch (Exception) { }
            return false;
        }

        private static bool TryGetDirectImplant(DollRenderContext ctx, Pawn pawn, BodyPartRecord rec, out Color implantColor)
        {
            implantColor = Color.white;
            if (rec == null || pawn == null || pawn.health == null || pawn.health.hediffSet == null) return false;
            if (pawn.health.hediffSet.PartIsMissing(rec)) return false;
            if (ctx != null)
            {
                try
                {
                    PartImplantInfo info = ctx.GetImplantInfo(rec);
                    if (info != null)
                    {
                        implantColor = info.Color;
                        return true;
                    }
                }
                catch (Exception) { }
            }
            List<Hediff> hediffs = pawn.health.hediffSet.hediffs;
            if (hediffs != null)
            {
                for (int i = 0; i < hediffs.Count; i++)
                {
                    Hediff h = hediffs[i];
                    if (h != null && h.Part == rec && h.Visible && h.def != null && h.def.countsAsAddedPartOrImplant)
                    {
                        implantColor = h.LabelColor;
                        return true;
                    }
                }
            }
            return false;
        }

        private static Color ResolveImplantDisplayColor(DollRenderContext ctx, Pawn pawn, BodyPartRecord implantRec, Color implantColor)
        {
            if (pawn == null || pawn.health == null || pawn.health.hediffSet == null || implantRec == null) return implantColor;
            try
            {
                float hp = pawn.health.hediffSet.GetPartHealth(implantRec);
                float maxHp = implantRec.def != null ? implantRec.def.GetMaxHealth(pawn) : 1f;
                if (maxHp > 0.001f && hp > 0f && (hp / maxHp) < 0.999f && ctx != null)
                {
                    return (hp / maxHp) < 0.4f ? ctx.BloodProfile.SeriousWoundColor : ctx.BloodProfile.LightWoundColor;
                }
            }
            catch (Exception) { }
            return implantColor;
        }

        internal static bool FindSelfOrAncestorImplant(DollRenderContext ctx, Pawn pawn, BodyPartRecord rec,
            out Color displayColor, out BodyPartRecord implantRec, out bool isFromAncestor)
        {
            displayColor = Color.white;
            implantRec = null;
            isFromAncestor = false;
            if (rec == null || pawn == null) return false;

            Color rawCol;
            if (TryGetDirectImplant(ctx, pawn, rec, out rawCol))
            {
                implantRec = rec;
                displayColor = ResolveImplantDisplayColor(ctx, pawn, rec, rawCol);
                isFromAncestor = false;
                return true;
            }

            BodyPartRecord p = rec.parent;
            int hops = 0;
            while (p != null && hops < 16 && !IsTorsoRecord(ctx, p))
            {
                if (TryGetDirectImplant(ctx, pawn, p, out rawCol))
                {
                    implantRec = p;
                    displayColor = ResolveImplantDisplayColor(ctx, pawn, p, rawCol);
                    isFromAncestor = true;
                    return true;
                }
                p = p.parent;
                hops++;
            }
            return false;
        }

        internal static bool HasActiveNonTorsoParentImplant(DollRenderContext ctx, Pawn pawn, BodyPartRecord rec)
        {
            EnsureRefl();
            if (!ReadNhtBool(prostheticNoMissingField, true)) return false;
            if (rec == null || rec.parent == null || IsTorsoRecord(ctx, rec.parent)) return false;
            Color c;
            BodyPartRecord ir;
            bool fromAnc;
            return FindSelfOrAncestorImplant(ctx, pawn, rec.parent, out c, out ir, out fromAnc);
        }

        private static bool HasMissingAncestor(Pawn pawn, BodyPartRecord rec)
        {
            if (pawn == null || pawn.health == null || pawn.health.hediffSet == null || rec == null) return false;
            BodyPartRecord p = rec.parent;
            int hops = 0;
            while (p != null && hops < 16)
            {
                if (pawn.health.hediffSet.PartIsMissing(p)) return true;
                p = p.parent;
                hops++;
            }
            return false;
        }

        private static void DrawBoneOrOrganWithHover(DollRenderContext ctx, DollBodyPartDef dp, Doll doll,
            Rect rectDoll, Vector2 extraOffset, bool selectable, Pawn pawn, BodyPartRecord targetRec, Color drawColor)
        {
            EnsureRefl();
            Rect partRect = dp.GetRect(doll.BoundingBox, rectDoll, extraOffset);
            Rect drawRect = partRect;
            if (dp.width < 0f)
                drawRect = new Rect(partRect.xMax, partRect.y, -partRect.width, partRect.height);

            float mx = Mathf.Abs(partRect.width) * (1f - dp.hitboxScale.x);
            float my = Mathf.Abs(partRect.height) * (1f - dp.hitboxScale.y);
            Rect hitRect = GenUI.ContractedBy(partRect, mx, my);

            bool hovered = selectable && hitRect.width > 0.01f && hitRect.height > 0.01f && Mouse.IsOver(hitRect);
            if (hovered && ctx != null && ctx.BlockOverlay && ctx.OverlayBlockRect != Rect.zero && Mouse.IsOver(ctx.OverlayBlockRect))
                hovered = false;

            Color finalCol = hovered ? Color.Lerp(drawColor, Color.white, 0.2f) : drawColor;
            Texture2D tex = null;
            Rect uv = new Rect(0f, 0f, 1f, 1f);
            try { dp.GetSource(out tex, out uv); }
            catch (Exception) { tex = dp.tex; uv = new Rect(0f, 0f, 1f, 1f); }
            if (tex != null)
            {
                Color saved = GUI.color;
                GUI.color = finalCol;
                dp.PartColor = finalCol;
                GUI.DrawTextureWithTexCoords(drawRect, tex, uv, true);
                GUI.color = saved;
            }

            if (hovered && ctx != null && !ctx.ArmorMode)
            {
                ctx.HoveredPart = targetRec;
                ctx.HoverRect = partRect;
                string tip = null;
                if (getCommonTooltipMethod != null)
                {
                    try { tip = getCommonTooltipMethod.Invoke(null, new object[] { pawn, targetRec }) as string; }
                    catch (Exception) { tip = null; }
                }
                if (string.IsNullOrEmpty(tip) && targetRec != null)
                    tip = targetRec.LabelCap;
                ctx.HoverTooltip = tip ?? string.Empty;
                if (ctx.HitPercentMode)
                    ctx.HoverFilterCandidate = targetRec;
                if (Event.current != null && Event.current.type == EventType.MouseDown && openFloatMenuMethod != null)
                {
                    try { openFloatMenuMethod.Invoke(null, new object[] { pawn, targetRec, ctx.ThingForMedBills }); }
                    catch (Exception) { }
                }
            }
        }

        // 返回 true 表示本模块已处理（阻止宿主继续绘制黑块或错误浮现）；返回 false 表示走宿主原版 DrawPart
        public static bool HandlePartPrefix(object[] args, bool deferThis)
        {
            try
            {
                DollRenderContext ctx;
                DollBodyPartDef dp;
                Doll doll;
                Rect rectDoll;
                bool selectable;
                int selectableIdx;
                Vector2 extraOffset;
                if (!DecorPartRuntime.ExtractArgs(args, out ctx, out dp, out doll, out rectDoll, out selectable, out selectableIdx, out extraOffset))
                    return false;

                bool isBone = dp is DollBone;
                bool isOrgan = dp is DollOrgan;
                if (!isBone && !isOrgan) return false;

                DecorPartExtension dext = dp.GetModExtension<DecorPartExtension>();
                if (dext != null && dext.isDecor) return false;

                if (ctx == null) return false;
                if (ctx.OperationPreviewEnabled && ctx.OperationHighlightActive) return false;
                if (ctx.ArmorMode) return false;

                int fm = (int)ctx.FilterMode;
                if (isBone && fm == 2) return false;
                if (!isBone && fm == 1) return false;

                Pawn pawn = ctx.Pawn;
                if (pawn == null || pawn.health == null || pawn.health.hediffSet == null) return false;

                BodyPartRecord rec = MissingPartRuntime.ResolvePartRecordBySlot(pawn, ctx, dp.bodyPartId);
                if (rec == null) return false;

                bool partMissing = pawn.health.hediffSet.PartIsMissing(rec);
                bool prostheticNoMissing = ReadNhtBool(prostheticNoMissingField, true);
                Color impColor;
                BodyPartRecord impRec;
                bool fromAnc;
                bool hasImplant = FindSelfOrAncestorImplant(ctx, pawn, rec, out impColor, out impRec, out fromAnc);
                if (fromAnc && !prostheticNoMissing) hasImplant = false;

                CustomDollsSettings st = CustomDollsMod.Settings;
                bool showVanillaBonesOnBody = st == null || st.showVanillaImplantedBonesOnBody;
                bool showCustomBonesOnBody = st != null && st.showCustomImplantedBonesOnBody;
                bool showVanillaOrgansOnBody = st == null || st.showVanillaImplantedOrgansOnBody;
                bool showCustomOrgansOnBody = st != null && st.showCustomImplantedOrgansOnBody;

                if (isBone)
                {
                    if (fm == 2) return false;
                    if (hasImplant)
                    {
                        bool isVanilla = IsVanillaNhtBone(dp, rec);
                        bool allowFloat = isVanilla ? showVanillaBonesOnBody : showCustomBonesOnBody;
                        bool hostHas = HostHasImplant(ctx, dp, rec);
                        if (fm == 0)
                        {
                            if (!allowFloat) return true;
                            if (fromAnc || !hostHas)
                            {
                                if (!ReadNhtBool(showBonesField, true) || !ReadNhtBool(showImplantedOrgansField, true))
                                    return true;
                                if (!deferThis)
                                    DrawBoneOrOrganWithHover(ctx, dp, doll, rectDoll, extraOffset, selectable, pawn, impRec, impColor);
                                return true;
                            }
                            return false;
                        }
                        if (fm == 1 && ((partMissing && fromAnc) || !hostHas))
                        {
                            if (!deferThis)
                                DrawBoneOrOrganWithHover(ctx, dp, doll, rectDoll, extraOffset, selectable, pawn, impRec, impColor);
                            return true;
                        }
                        return false;
                    }
                    else
                    {
                        if (partMissing)
                        {
                            if (HasMissingAncestor(pawn, rec)) return true;
                            if (rec.depth == BodyPartDepth.Outside) return true;
                        }
                        return false;
                    }
                }
                else
                {
                    if (fm == 1) return false;
                    if (hasImplant)
                    {
                        bool isVanilla = IsVanillaNhtOrgan(dp, rec);
                        bool allowFloat = isVanilla ? showVanillaOrgansOnBody : showCustomOrgansOnBody;
                        bool hostHas = HostHasImplant(ctx, dp, rec);
                        if (fm == 0)
                        {
                            if (!allowFloat) return true;
                            if (fromAnc || !hostHas)
                            {
                                if (!ReadNhtBool(showOrganField, true) || !ReadNhtBool(showImplantedOrgansField, true))
                                    return true;
                                if (!deferThis)
                                    DrawBoneOrOrganWithHover(ctx, dp, doll, rectDoll, extraOffset, selectable, pawn, impRec, impColor);
                                return true;
                            }
                            return false;
                        }
                        if (fm == 2 && ((partMissing && fromAnc) || !hostHas))
                        {
                            if (!deferThis)
                                DrawBoneOrOrganWithHover(ctx, dp, doll, rectDoll, extraOffset, selectable, pawn, impRec, impColor);
                            return true;
                        }
                        return false;
                    }
                    else
                    {
                        if (partMissing && HasMissingAncestor(pawn, rec)) return true;
                        return false;
                    }
                }
            }
            catch (Exception)
            {
                return false;
            }
        }

        // 个别画布开启「始终显示眼睛」时直接绘制 DollEye，绕过 NHT 的隐藏眼睛设置与眼窝深灰着色，
        // 同时保留悬停提示、点击手术菜单、缺失/灰化/受伤/植入体染色与头部缺失剪影。
        public static bool HandleAlwaysShowEyePrefix(object[] args, bool deferThis, bool fallbackTint)
        {
            try
            {
                DollRenderContext ctx;
                DollBodyPartDef dp;
                Doll doll;
                Rect rectDoll;
                bool selectable;
                int selectableIdx;
                Vector2 extraOffset;
                if (!DecorPartRuntime.ExtractArgs(args, out ctx, out dp, out doll, out rectDoll, out selectable, out selectableIdx, out extraOffset))
                    return false;

                DollEye eye = dp as DollEye;
                if (eye == null) return false;

                if (ctx != null)
                {
                    if (ctx.OperationPreviewEnabled && ctx.OperationHighlightActive) return false;
                    if (ctx.ArmorMode) return false;
                    if ((int)ctx.FilterMode != 0) return true;
                }

                Pawn pawn = ctx != null ? ctx.Pawn : null;
                if (pawn == null && args != null)
                {
                    for (int i = 0; i < args.Length; i++)
                    {
                        if (args[i] is Pawn) { pawn = (Pawn)args[i]; break; }
                    }
                }
                if (pawn == null || pawn.health == null || pawn.health.hediffSet == null) return false;

                bool headSil = MissingPartRuntime.HeadMissing && MissingPartRuntime.PartFollowsHeadMissing(dp, doll);
                if (headSil && !MissingPartRuntime.ShowMissingOutline) return true;

                BodyPartRecord rec = MissingPartRuntime.ResolvePartRecordBySlot(pawn, ctx, dp.bodyPartId);
                if (!headSil && rec != null && pawn.health.hediffSet.PartIsMissing(rec)) return false;

                Color drawColor = Color.white;
                if (!headSil && rec != null)
                {
                    Color impColor;
                    BodyPartRecord impRec;
                    bool fromAnc;
                    if (FindSelfOrAncestorImplant(ctx, pawn, rec, out impColor, out impRec, out fromAnc) && !fromAnc)
                    {
                        drawColor = impColor;
                    }
                    else
                    {
                        float hp = pawn.health.hediffSet.GetPartHealth(rec);
                        float maxHp = rec.def != null ? rec.def.GetMaxHealth(pawn) : 1f;
                        if (maxHp > 0.001f && hp > 0f && (hp / maxHp) < 0.999f)
                        {
                            drawColor = ctx != null
                                ? ((hp / maxHp) < 0.4f ? ctx.BloodProfile.SeriousWoundColor : ctx.BloodProfile.LightWoundColor)
                                : new Color(0.88f, 0.36f, 0.36f);
                        }
                    }
                }

                EnsureRefl();
                Rect partRect = dp.GetRect(doll.BoundingBox, rectDoll, extraOffset);
                Rect drawRect = dp.width < 0f
                    ? new Rect(partRect.xMax, partRect.y, -partRect.width, partRect.height)
                    : partRect;

                float mx = Mathf.Abs(partRect.width) * (1f - dp.hitboxScale.x);
                float my = Mathf.Abs(partRect.height) * (1f - dp.hitboxScale.y);
                Rect hitRect = GenUI.ContractedBy(partRect, mx, my);

                bool hovered = selectable && hitRect.width > 0.01f && hitRect.height > 0.01f && Mouse.IsOver(hitRect);
                if (hovered && ctx != null && ctx.BlockOverlay && ctx.OverlayBlockRect != Rect.zero && Mouse.IsOver(ctx.OverlayBlockRect))
                    hovered = false;

                if (!deferThis)
                {
                    Texture2D tex = dp.tex;
                    Rect uv = new Rect(0f, 0f, 1f, 1f);
                    if (tex == null)
                    {
                        try { dp.GetSource(out tex, out uv); }
                        catch (Exception) { tex = dp.tex; uv = new Rect(0f, 0f, 1f, 1f); }
                    }
                    if (tex != null)
                    {
                        if (headSil) tex = MissingPartRuntime.SilhouettePixOutlineTex(tex);
                        Color finalCol = headSil ? Color.white : (hovered ? Color.Lerp(drawColor, Color.white, 0.2f) : drawColor);
                        if (fallbackTint && !headSil)
                            finalCol = new Color(finalCol.r * GUI.color.r, finalCol.g * GUI.color.g, finalCol.b * GUI.color.b, finalCol.a * GUI.color.a);
                        Color saved = GUI.color;
                        GUI.color = finalCol;
                        dp.PartColor = finalCol;
                        GUI.DrawTextureWithTexCoords(drawRect, tex, uv, true);
                        GUI.color = saved;
                        if (Dolls.DebugOn && !eyeDrawLogged.ContainsKey(dp))
                        {
                            eyeDrawLogged[dp] = true;
                            Log.Message("[NHT eye] direct draw " + dp.defName + " rect=" + drawRect + " tex=" + tex.width + "x" + tex.height + " col=" + finalCol);
                        }
                    }
                }

                if (hovered && ctx != null && !ctx.ArmorMode && rec != null)
                {
                    ctx.HoveredPart = rec;
                    ctx.HoverRect = partRect;
                    string tip = null;
                    if (getCommonTooltipMethod != null)
                    {
                        try { tip = getCommonTooltipMethod.Invoke(null, new object[] { pawn, rec }) as string; }
                        catch (Exception) { tip = null; }
                    }
                    if (string.IsNullOrEmpty(tip))
                        tip = rec.LabelCap;
                    ctx.HoverTooltip = tip ?? string.Empty;
                    if (ctx.HitPercentMode)
                        ctx.HoverFilterCandidate = rec;
                    if (Event.current != null && Event.current.type == EventType.MouseDown && openFloatMenuMethod != null)
                    {
                        try { openFloatMenuMethod.Invoke(null, new object[] { pawn, rec, ctx.ThingForMedBills }); }
                        catch (Exception) { }
                    }
                }

                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }
    }
}
