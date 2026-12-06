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
    /*
     * t40：护甲图标位置补丁。
     * t35 的 IL 实证（_analysis/coord-hitbox-armor-trace.md §2.3）：NHT 本版对 DollBodyPartDef.notifyPosition
     * 只有写、没有读 —— 护甲图标恒定画在「部位绘制矩形中心」，编辑器里拖出来的 nx/ny 完全被丢弃。
     * 这里在 DrawPart 返回后，把「本次调用刚入队的那条」ArmorCoverToDraw 记录的锚点按 notifyPosition 平移：
     *   offsetPx = notifyPosition * (rectDoll.width / doll.BoundingBox.width)
     * 其中 k 就是 Doll.Fit 的缩放比（BoundingBox → 屏幕），不能用本模组的 dollRect/512。
     * 失败/字段缺失一律静默回退（图标留在原位），绝不抛异常影响宿主绘制。
     */
    internal static class ArmorIconOffsetPatch
    {
        private static bool enabled;
        private static MethodInfo getSourcePixelSize;

        public static void Install(Harmony harmony)
        {
            Assembly asm = typeof(HumanlikeDoll).Assembly;
            Type tr = asm.GetType("NiceHealthTab.DollPartRenderer");
            Type td = asm.GetType("NiceHealthTab.DollDrawer");
            MethodInfo mr = tr == null ? null : AccessTools.Method(tr, "DrawPart");
            MethodInfo md = td == null ? null : AccessTools.Method(td, "DrawPart");

            // R6：若 NHT 将来自己在 DrawPart 里读 notifyPosition，再加偏移就会双重平移 —— 检测到就整体跳过。
            if (HostReadsNotify(mr) || HostReadsNotify(md))
            {
                Log.Message("[NHT armor] host already reads notifyPosition, icon offset patch skipped");
                return;
            }

            getSourcePixelSize = AccessTools.Method(typeof(DollBodyPartDef), "GetSourcePixelSize");
            enabled = true;
            if (mr != null)
            {
                harmony.Patch(mr,
                    new HarmonyMethod(typeof(ArmorIconOffsetPatch).GetMethod("PrefixRenderer", BindingFlags.Static | BindingFlags.NonPublic)),
                    new HarmonyMethod(typeof(ArmorIconOffsetPatch).GetMethod("PostfixRenderer", BindingFlags.Static | BindingFlags.NonPublic)));
            }
            if (md != null)
            {
                harmony.Patch(md,
                    new HarmonyMethod(typeof(ArmorIconOffsetPatch).GetMethod("PrefixDrawer", BindingFlags.Static | BindingFlags.NonPublic)),
                    new HarmonyMethod(typeof(ArmorIconOffsetPatch).GetMethod("PostfixDrawer", BindingFlags.Static | BindingFlags.NonPublic)));
            }
            if (mr == null && md == null) enabled = false;
            Log.Message("[NHT armor] icon offset patch " + (enabled ? "installed" : "skipped (no DrawPart)")
                + " renderer=" + (mr != null) + " drawer=" + (md != null));
        }

        // 两处 DrawPart 都是 static，签名不同 ⇒ 用位置注入（__0/__1/...）而不是形参名。
        private static void PrefixRenderer(DollRenderContext __0, out int __state)
        {
            __state = (__0 != null && __0.ArmorCoverToDraw != null) ? __0.ArmorCoverToDraw.Count : -1;
        }

        private static void PostfixRenderer(DollRenderContext __0, DollBodyPartDef __1, Doll __2, Rect __3, int __state)
        {
            if (__0 != null) Shift(__0.ArmorCoverToDraw, __state, __1, __2, __3);
        }

        private static void PrefixDrawer(out int __state)
        {
            __state = DollDrawer.ArmorCoverToDraw == null ? -1 : DollDrawer.ArmorCoverToDraw.Count;
        }

        private static void PostfixDrawer(DollBodyPartDef __1, Doll __3, Rect __4, int __state)
        {
            Shift(DollDrawer.ArmorCoverToDraw, __state, __1, __3, __4);
        }

        private static void Shift(List<ValueTuple<Vector2, int, float, BodyPartRecord>> list,
            int before, DollBodyPartDef part, Doll doll, Rect rectDoll)
        {
            try
            {
                if (!enabled || list == null || part == null || doll == null) return;
                if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.armorIconOffset) return;
                if (before < 0 || list.Count != before + 1) return;

                Vector2 n = part.notifyPosition;
                if (float.IsNaN(n.x) || float.IsNaN(n.y)) return;
                if (n.x == 0f && n.y == 0f) return;
                if (IsResolveDefault(part, n)) return;   // R1：PrepareBodyPart 用默认值填过 NaN，不能当作者偏移
                // t52c：灰色副本（_NHTCD_Gray）与彩件共用同一个 ArmorCover 槽位，宿主对彩件的 Postfix 已经
                string graySuffixName = "_NHTCD_Gray";
                if (part.defName != null && part.defName.EndsWith(graySuffixName, StringComparison.OrdinalIgnoreCase))
                {
                    string baseDefName = part.defName.Substring(0, part.defName.Length - graySuffixName.Length);
                    if (Dolls.ArmorDrawn.ContainsKey(baseDefName)) return;
                }

                Rect bb = doll.BoundingBox;
                if (bb.width <= 0.01f || bb.height <= 0.01f) return;
                float kx = rectDoll.width / bb.width;
                float ky = rectDoll.height / bb.height;
                if (float.IsNaN(kx) || float.IsInfinity(kx) || kx <= 0f) return;
                if (float.IsNaN(ky) || float.IsInfinity(ky) || ky <= 0f) return;

                int i = list.Count - 1;
                ValueTuple<Vector2, int, float, BodyPartRecord> item = list[i];
                Vector2 anchor0 = item.Item1;
                // t51：宿主锚点 = rectDoll.center + (position - BoundingBox.center) * k，与贴图尺寸无关。
                Vector2 expect = new Vector2(
                    rectDoll.center.x + (part.position.x - bb.center.x) * kx,
                    rectDoll.center.y + (part.position.y - bb.center.y) * ky);
                Vector2 off = new Vector2(n.x * kx, n.y * ky);
                // t52b：锚点必须用「宿主真正画这个部位时」的 position —— PartPostfix 里读 def 可能已被
                // RestoreColorVariant 还原（实测镜像态 host anchor=372.1 而 def.position 已回到 -65 ⇒ 317.0）。
                Vector3 snap = new Vector3(part.position.x, part.position.y, part.width);
                float drawW = part.width;
                float drawH = part.height;
                if (part.defName != null && Dolls.ArmorDrawn.TryGetValue(part.defName, out snap))
                {
                    expect = new Vector2(
                        rectDoll.center.x + (snap.x - bb.center.x) * kx,
                        rectDoll.center.y + (snap.y - bb.center.y) * ky);
                    drawW = snap.z;
                }
                // t52：快照里的 width 符号就是宿主绘制时的符号；仍保留 bodyPartId 记录作兜底。
                int ownId = PartBodyPartId(part);
                bool mirrorX = drawW < 0f
                    || (Dolls.ArmorMirrorBodyPart >= 0 && ownId == Dolls.ArmorMirrorBodyPart);
                if (mirrorX) off.x = -off.x;
                if (drawH < 0f) off.y = -off.y;
                item.Item1 = expect + off;
                list[i] = item;

                if (Dolls.DebugOn)
                {
                    Dolls.LogDebug("armor:" + part.defName + ":" + n.x.ToString("F1") + ":" + n.y.ToString("F1"), "[NHT armor] icon offset part=" + part.defName + " notify=(" + n.x.ToString("F2") + "," + n.y.ToString("F2")
                        + ") k=" + kx.ToString("F3") + " px=(" + off.x.ToString("F1") + "," + off.y.ToString("F1") + ")"
                        + " expect=(" + expect.x.ToString("F1") + "," + expect.y.ToString("F1") + ")"
                        + " base=(" + anchor0.x.ToString("F1") + "," + anchor0.y.ToString("F1") + ")"
                        + " final=(" + item.Item1.x.ToString("F1") + "," + item.Item1.y.ToString("F1") + ")"
                        + " pos=(" + part.position.x.ToString("F1") + "," + part.position.y.ToString("F1") + ")"
                        + " draw=(" + (snap.x).ToString("F1") + "," + (snap.y).ToString("F1") + "," + drawW.ToString("F2") + ")"
                        + " mirrorX=" + (mirrorX ? "1" : "0")
                        + " wh=(" + part.width.ToString("F2") + "," + part.height.ToString("F2") + ")"
                        + " dollRect=(" + rectDoll.x.ToString("F1") + "," + rectDoll.y.ToString("F1") + "," + rectDoll.width.ToString("F1") + "," + rectDoll.height.ToString("F1") + ")"
                        + " bb=" + bb.width.ToString("F1") + " count=" + list.Count);
                }
            }
            catch (Exception) { }
        }

        private static FieldInfo bodyPartIdField;

        private static int PartBodyPartId(DollBodyPartDef p)
        {
            try
            {
                if (bodyPartIdField == null)
                    bodyPartIdField = typeof(DollBodyPartDef).GetField("bodyPartId", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                return bodyPartIdField == null || p == null ? -1 : Convert.ToInt32(bodyPartIdField.GetValue(p));
            }
            catch (Exception) { return -1; }
        }

        // 不排除的话，所有没写 notifyPosition 的老部位都会整体被推偏（本补丁最大事故点）。
        private static bool IsResolveDefault(DollBodyPartDef p, Vector2 n)
        {
            try
            {
                if (getSourcePixelSize == null) return false;
                Vector2 sz = (Vector2)getSourcePixelSize.Invoke(p, null);
                if (sz.x <= 0f) return false;
                float dx = (p.width > 0f ? sz.x : -sz.x) * 0.7f * Mathf.Abs(p.width);
                return Mathf.Abs(n.x - dx) < 0.05f && Mathf.Abs(n.y) < 0.05f;
            }
            catch (Exception) { return false; }
        }

        // R6 版本探测：在方法 IL 里找 ldfld/ldflda DollBodyPartDef::notifyPosition
        private static bool HostReadsNotify(MethodInfo m)
        {
            if (m == null) return false;
            try
            {
                MethodBody body = m.GetMethodBody();
                if (body == null) return false;
                byte[] il = body.GetILAsByteArray();
                if (il == null) return false;
                Module mod = m.Module;
                for (int i = 0; i + 4 < il.Length; i++)
                {
                    if (il[i] != 0x7B && il[i] != 0x7C) continue;   // ldfld / ldflda
                    try
                    {
                        FieldInfo f = mod.ResolveField(BitConverter.ToInt32(il, i + 1));
                        if (f != null && f.Name == "notifyPosition") return true;
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception) { }
            return false;
        }
    }
}
