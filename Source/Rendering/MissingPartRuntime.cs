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
    internal static class MissingPartRuntime
    {
        internal static bool HeadMissing;
        internal static float HeadY;
        internal static bool HeadYValid;
        internal static DollRenderContext CurCtx;
        internal static Doll CurMainDoll;

        private struct PartMissingMeta
        {
            public PartMissingExtension mext;
            public DecorPartExtension dext;
            // -2=显式关闭, +2=显式开启, -1=骨骼/器官或非头部词, +1=头饰词, 0=按 Y 坐标动态判定
            public sbyte headTag;
        }

        private static readonly Dictionary<int, Texture2D> silOutlineCache = new Dictionary<int, Texture2D>();
        private static readonly Dictionary<DollBodyPartDef, PartMissingMeta> partMetaCache =
            new Dictionary<DollBodyPartDef, PartMissingMeta>();
        private static Type ctxOwnerType;
        private static PropertyInfo ctxOwnerProp;
        private static FieldInfo ctxOwnerField;

        internal static void TrimCachesIfNeeded()
        {
            if (silOutlineCache.Count > 256)
            {
                foreach (KeyValuePair<int, Texture2D> kv in silOutlineCache)
                {
                    if (kv.Value != null) UnityEngine.Object.Destroy(kv.Value);
                }
                silOutlineCache.Clear();
            }
        }

        private static readonly string[] NON_HEAD_KW = new string[] {
            "neck", "颈", "torso", "躯干", "wing", "翼", "翅", "shoulder", "肩",
            "arm", "臂", "hand", "手", "leg", "腿", "foot", "feet", "脚",
            "tail", "尾", "hip", "pelvis", "骨盆", "spine", "脊柱", "rib", "胸",
            "belly", "腹", "breast", "chest"
        };

        private static readonly string[] HEAD_ACC_KW = new string[] {
            "halo", "光环", "u5149u73af", "天线", "u5929u7ebf", "黑洞", "u9ed1u6d1e",
            "头饰", "头环", "horn", "角", "u89d2", "antenna", "触角", "gill",
            "腮", "u816e", "ahoge", "呆毛", "ear", "耳", "u8033", "crown", "冠", "tiara"
        };

        internal static bool ShowMissingOutline
        {
            get { return CustomDollsMod.Settings == null || CustomDollsMod.Settings.showMissingOutline; }
        }

        internal static NhtHandPartOverride ActiveHandOverride;
        internal static object ActiveHandOverridePart;

        internal static NhtHandPartOverride ActiveHandOverrideFor(object part)
        {
            return (part != null && ReferenceEquals(part, ActiveHandOverridePart)) ? ActiveHandOverride : null;
        }

        internal static void ResetFrame()
        {
            HeadMissing = false;
            HeadY = 0f;
            HeadYValid = false;
            CurCtx = null;
            CurMainDoll = null;
            ActiveHandOverride = null;
            ActiveHandOverridePart = null;
        }

        internal static Color[] SafePixels(Texture2D t)
        {
            if (t == null) return null;
            if (t.isReadable)
            {
                try
                {
                    Color[] p = t.GetPixels();
                    if (p != null && p.Length == t.width * t.height) return p;
                }
                catch (Exception) { }
            }
            RenderTexture rt = null;
            Texture2D copy = null;
            RenderTexture prev = RenderTexture.active;
            try
            {
                rt = RenderTexture.GetTemporary(t.width, t.height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
                Graphics.Blit(t, rt);
                RenderTexture.active = rt;
                copy = new Texture2D(t.width, t.height, TextureFormat.RGBA32, false);
                copy.ReadPixels(new Rect(0f, 0f, t.width, t.height), 0, 0);
                copy.Apply(false, false);
                return copy.GetPixels();
            }
            catch (Exception) { return null; }
            finally
            {
                RenderTexture.active = prev;
                if (rt != null) RenderTexture.ReleaseTemporary(rt);
                if (copy != null) UnityEngine.Object.Destroy(copy);
            }
        }

        internal static Texture2D SilhouettePixOutlineTex(Texture2D src)
        {
            if (src == null) return null;
            int id = src.GetInstanceID();
            Texture2D hit;
            if (silOutlineCache.TryGetValue(id, out hit) && hit != null) return hit;
            try
            {
                Color[] px = SafePixels(src);
                if (px == null) return src;
                int opaqueCnt = 0;
                int strongCnt = 0;
                float sumA = 0f;
                for (int i = 0; i < px.Length; i++)
                {
                    float a = px[i].a;
                    if (a > 0.08f)
                    {
                        float pa = Mathf.Min(1f - px[i].r, a);
                        opaqueCnt++;
                        sumA += pa;
                        if (pa > 0.5f) strongCnt++;
                    }
                }
                bool needFloor = opaqueCnt > 0 && (sumA / opaqueCnt) < 0.08f && ((float)strongCnt / opaqueCnt) < 0.03f;
                for (int i = 0; i < px.Length; i++)
                {
                    float a = px[i].a;
                    float pa = Mathf.Min(1f - px[i].r, a);
                    if (needFloor) pa = Mathf.Max(pa, a * 0.45f);
                    px[i].r = 1f;
                    px[i].g = 1f;
                    px[i].b = 1f;
                    px[i].a = pa;
                }
                Texture2D t = new Texture2D(src.width, src.height, TextureFormat.RGBA32, false);
                t.SetPixels(px);
                t.Apply(false, false);
                t.wrapMode = src.wrapMode;
                t.filterMode = src.filterMode;
                silOutlineCache[id] = t;
                return t;
            }
            catch (Exception) { return src; }
        }

        private static DollRenderContext ContextOfWidget(object widget)
        {
            if (widget == null) return null;
            try
            {
                Type wt = widget.GetType();
                if (ctxOwnerType != wt)
                {
                    ctxOwnerType = wt;
                    ctxOwnerProp = wt.GetProperty("Ctx", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    ctxOwnerField = wt.GetField("ctx", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                }
                if (ctxOwnerProp != null) return ctxOwnerProp.GetValue(widget, null) as DollRenderContext;
                if (ctxOwnerField != null) return ctxOwnerField.GetValue(widget) as DollRenderContext;
            }
            catch (Exception) { }
            return null;
        }

        internal static BodyPartRecord ResolvePartRecordBySlot(Pawn pawn, DollRenderContext ctx, int slotId)
        {
            if (pawn == null || pawn.RaceProps == null || pawn.RaceProps.body == null) return null;
            List<BodyPartRecord> all = pawn.RaceProps.body.AllParts;
            if (all == null || all.Count == 0) return null;
            if (slotId >= 0 && ctx != null && ctx.Remap != null)
            {
                try
                {
                    int idx = ctx.Remap.Get(slotId);
                    if (idx >= 0 && idx < all.Count) return all[idx];
                }
                catch (Exception) { }
            }
            if (slotId == 13)
            {
                for (int i = 0; i < all.Count; i++)
                {
                    BodyPartRecord rec = all[i];
                    if (rec != null && rec.def == BodyPartDefOf.Head) return rec;
                }
                for (int i = 0; i < all.Count; i++)
                {
                    BodyPartRecord rec = all[i];
                    if (rec == null || rec.def == null || string.IsNullOrEmpty(rec.def.defName)) continue;
                    string dn = rec.def.defName;
                    if (string.Equals(dn, "Head", StringComparison.OrdinalIgnoreCase)
                        || dn.EndsWith("_Head", StringComparison.OrdinalIgnoreCase)
                        || dn.EndsWith("Head", StringComparison.OrdinalIgnoreCase))
                        return rec;
                }
            }
            return null;
        }

        internal static bool IsSlotMissing(Pawn pawn, DollRenderContext ctx, int slotId, out bool parentMissing)
        {
            parentMissing = false;
            if (pawn == null || pawn.health == null || pawn.health.hediffSet == null) return false;
            BodyPartRecord rec = ResolvePartRecordBySlot(pawn, ctx, slotId);
            if (rec == null) return false;
            bool miss = pawn.health.hediffSet.PartIsMissing(rec);
            if (miss && rec.parent != null)
                parentMissing = pawn.health.hediffSet.PartIsMissing(rec.parent);
            return miss;
        }

        internal static void EvaluateHeadState(object widget, Pawn pawn)
        {
            ResetFrame();
            if (pawn == null) return;
            try
            {
                DollRenderContext ctx = ContextOfWidget(widget);
                Doll mainDoll = (ctx != null && ctx.MainDoll != null) ? ctx.MainDoll : (Doll)Dolls.Pick(pawn);
                CurCtx = ctx;
                CurMainDoll = mainDoll;

                DollBodyPartDef headDp = (mainDoll is HumanlikeDoll) ? ((HumanlikeDoll)mainDoll).headPart : null;
                if (headDp != null)
                {
                    HeadY = headDp.position.y;
                    HeadYValid = true;
                }

                BodyPartRecord headRec = (headDp != null && headDp.bodyPartId >= 0)
                    ? ResolvePartRecordBySlot(pawn, ctx, headDp.bodyPartId) : null;
                if (headRec == null) headRec = ResolvePartRecordBySlot(pawn, ctx, 13);
                if (headRec != null && pawn.health != null && pawn.health.hediffSet != null)
                {
                    HeadMissing = pawn.health.hediffSet.PartIsMissing(headRec);
                }
            }
            catch (Exception) { }
        }

        private static PartMissingMeta GetPartMeta(DollBodyPartDef dp)
        {
            PartMissingMeta meta;
            if (partMetaCache.TryGetValue(dp, out meta)) return meta;
            PartMissingExtension mext = dp.GetModExtension<PartMissingExtension>();
            DecorPartExtension dext = dp.GetModExtension<DecorPartExtension>();
            meta.mext = mext;
            meta.dext = dext;
            if (mext != null && mext.followHeadMissing < 0)
            {
                meta.headTag = -2;
            }
            else if (mext != null && mext.followHeadMissing > 0)
            {
                meta.headTag = 2;
            }
            else if (dp is DollBone || dp is DollOrgan)
            {
                meta.headTag = -1;
            }
            else
            {
                string text = (dp.defName ?? "") + " " + (dp.label ?? "");
                PartNameExtension pne = dp.GetModExtension<PartNameExtension>();
                if (pne != null)
                    text += " " + (pne.labelCn ?? "") + " " + (pne.labelEn ?? "");
                string low = text.ToLowerInvariant();
                sbyte tag = 0;
                for (int i = 0; i < NON_HEAD_KW.Length; i++)
                {
                    if (low.IndexOf(NON_HEAD_KW[i], StringComparison.Ordinal) >= 0) { tag = -1; break; }
                }
                if (tag == 0)
                {
                    for (int i = 0; i < HEAD_ACC_KW.Length; i++)
                    {
                        if (low.IndexOf(HEAD_ACC_KW[i], StringComparison.Ordinal) >= 0) { tag = 1; break; }
                    }
                }
                meta.headTag = tag;
            }
            partMetaCache[dp] = meta;
            return meta;
        }

        internal static bool IsAutoHeadRegionPart(DollBodyPartDef dp, Doll doll)
        {
            if (dp == null || dp is DollBone || dp is DollOrgan) return false;
            HumanlikeDoll hd = doll as HumanlikeDoll;
            if (hd != null && hd.headPart == dp) return false;
            PartMissingMeta meta = GetPartMeta(dp);
            if (meta.headTag == -1) return false;
            if (meta.headTag == 1) return true;
            if (HeadYValid && dp.position.y <= HeadY + 35f && dp.bodyPartId != 12) return true;
            return false;
        }

        internal static bool PartFollowsHeadMissing(DollBodyPartDef dp, Doll doll)
        {
            if (dp == null) return false;
            PartMissingMeta meta = GetPartMeta(dp);
            if (meta.headTag == -2) return false;
            if (meta.headTag == 2) return true;
            if (meta.headTag == -1) return false;
            HumanlikeDoll hd = doll as HumanlikeDoll;
            if (hd != null && hd.headPart == dp) return false;
            if (meta.headTag == 1) return true;
            return HeadYValid && dp.position.y <= HeadY + 35f && dp.bodyPartId != 12;
        }

        internal static bool IsSlotMissingForHide(Pawn pawn, DollRenderContext ctx, int slotId)
        {
            if (pawn == null || pawn.health == null || pawn.health.hediffSet == null) return false;
            BodyPartRecord rec = ResolvePartRecordBySlot(pawn, ctx, slotId);
            if (rec == null) return false;
            if (!pawn.health.hediffSet.PartIsMissing(rec)) return false;
            // 若目标部位仅因上级肢体安装了义肢/植入物（如仿生腿/仿生臂）而被标为 Missing，
            // 且开启了 ProstheticNoMissingBodyParts，则目标在人偶上仍显示为义肢，不应触发隐藏。
            if (BoneOrganRuntime.HasActiveNonTorsoParentImplant(ctx, pawn, rec)) return false;
            return true;
        }

        internal static bool ShouldHidePartForMissing(Pawn pawn, DollRenderContext ctx, Doll doll, DollBodyPartDef dp)
        {
            if (pawn == null || dp == null) return false;
            NhtHandPartOverride hov = ActiveHandOverrideFor(dp);
            if (hov != null && hov.hideWhenTargetMissing)
            {
                int tgt = hov.hideTargetPartId >= 0
                    ? hov.hideTargetPartId
                    : (hov.isDecor && hov.followDamage && hov.followPartId >= 0 ? hov.followPartId : -1);
                if (tgt >= 0)
                {
                    if (IsSlotMissingForHide(pawn, ctx, tgt)) return true;
                }
                else if (HeadMissing)
                {
                    return true;
                }
            }
            PartMissingMeta meta = GetPartMeta(dp);
            PartMissingExtension mext = meta.mext;
            if (mext != null && mext.hideWhenTargetMissing)
            {
                if (mext.hideTargetPartId >= 0)
                {
                    if (IsSlotMissingForHide(pawn, ctx, mext.hideTargetPartId)) return true;
                }
                else if (meta.dext != null && meta.dext.isDecor && meta.dext.followDamage && meta.dext.followPartId >= 0)
                {
                    if (IsSlotMissingForHide(pawn, ctx, meta.dext.followPartId)) return true;
                }
                else if (HeadMissing)
                {
                    return true;
                }
            }
            if (!ShowMissingOutline && HeadMissing && !(doll is HandDoll || doll is FeetDoll) && PartFollowsHeadMissing(dp, doll)) return true;
            return false;
        }

        internal static void TryDrawMissingHeadChildSilhouette(object[] args, Pawn pawn, bool deferThis, bool xrayHideHair)
        {
            if (!HeadMissing || !ShowMissingOutline || deferThis || xrayHideHair) return;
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
                    return;

                Pawn effPawn = pawn ?? (ctx != null ? ctx.Pawn : null);
                if (effPawn == null || effPawn.health == null || effPawn.health.hediffSet == null) return;

                if (ctx != null && ((int)ctx.FilterMode != 0 || ctx.ArmorMode)) return;

                if (dp is DollBone || dp is DollOrgan || dp is DollEye) return;
                HumanlikeDoll hd = doll as HumanlikeDoll;
                if (hd != null && hd.headPart == dp) return;
                PartMissingMeta meta = GetPartMeta(dp);
                if (meta.dext != null && meta.dext.isDecor) return;
                if (!PartFollowsHeadMissing(dp, doll)) return;
                if (dp.bodyPartId < 0) return;

                BodyPartRecord rec = ResolvePartRecordBySlot(effPawn, ctx, dp.bodyPartId);
                if (rec == null || !effPawn.health.hediffSet.PartIsMissing(rec)) return;
                if (BoneOrganRuntime.HasActiveNonTorsoParentImplant(ctx, effPawn, rec)) return;

                Texture2D tex = null;
                Rect uv = new Rect(0f, 0f, 1f, 1f);
                try { dp.GetSource(out tex, out uv); }
                catch (Exception) { tex = dp.tex; uv = new Rect(0f, 0f, 1f, 1f); }
                if (tex == null) return;
                Texture2D sil = SilhouettePixOutlineTex(tex);
                if (sil == null) return;

                Rect partRect = dp.GetRect(doll.BoundingBox, rectDoll, extraOffset);
                Rect drawRect = partRect;
                if (dp.width < 0f)
                    drawRect = new Rect(partRect.xMax, partRect.y, -partRect.width, partRect.height);
                Color saved = GUI.color;
                GUI.color = Color.white;
                GUI.DrawTextureWithTexCoords(drawRect, sil, uv, true);
                GUI.color = saved;
            }
            catch (Exception) { }
        }
    }
}
