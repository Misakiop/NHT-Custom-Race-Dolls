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
    internal struct PartDrawState
    {
        public DollBodyPartDef def;
        public float scale;
        public bool tuned;
        public Vector2 pos;
        public float w, h;
    }

    internal static class HitboxOffsetContext
    {
        private static readonly List<PartDrawState> stack = new List<PartDrawState>();

        public static DollBodyPartDef CurrentDef
        {
            get
            {
                if (stack.Count == 0) return null;
                if (CustomDollsMod.Settings != null && !CustomDollsMod.Settings.enableHitboxOffset) return null;
                return stack[stack.Count - 1].def;
            }
        }

        public static float CurrentScale
        {
            get { return stack.Count == 0 ? 1f : stack[stack.Count - 1].scale; }
        }

        // t167：DollDrawer.DrawPart 内部还会调 DollPartRenderer.DrawPart；同一个 def 在外层已经加过偏移/缩放，内层不能再加一次
        public static bool IsTuning(DollBodyPartDef def)
        {
            if (def == null) return false;
            for (int i = stack.Count - 1; i >= 0; i--)
            {
                if (stack[i].tuned && stack[i].def == def) return true;
            }
            return false;
        }

        public static void Push(PartDrawState p) { stack.Add(p); }

        public static PartDrawState Pop()
        {
            if (stack.Count == 0) return default(PartDrawState);
            PartDrawState p = stack[stack.Count - 1];
            stack.RemoveAt(stack.Count - 1);
            return p;
        }

        // 帧边界安全清理：防异常遗留的 PartDrawState 跨帧污染全局 GenUI.ContractedBy
        public static void ClearIfDangling()
        {
            if (stack.Count == 0) return;
            for (int i = stack.Count - 1; i >= 0; i--)
            {
                PartDrawState st = stack[i];
                if (st.tuned && st.def != null)
                {
                    try
                    {
                        st.def.position = st.pos;
                        st.def.width = st.w;
                        st.def.height = st.h;
                    }
                    catch (Exception) { }
                }
            }
            stack.Clear();
        }

        public static Vector2? Current
        {
            get
            {
                DollBodyPartDef p = CurrentDef;
                if (p == null) return null;
                HitboxOffsetExtension e = p.GetModExtension<HitboxOffsetExtension>();
                if (e == null || (e.x == 0f && e.y == 0f)) return null;
                return new Vector2(e.x, e.y);
            }
        }
    }

    internal static class HitboxOffsetPatch
    {
        private struct HitboxMeta
        {
            public HitboxRectExtension rectExt;
            public HitboxOffsetExtension offExt;
            public bool hasRect;
            public bool hasOff;
        }

        private static readonly Dictionary<DollBodyPartDef, HitboxMeta> hitboxMetaCache =
            new Dictionary<DollBodyPartDef, HitboxMeta>();

        public static void Install(Harmony harmony)
        {
            Assembly asm = typeof(HumanlikeDoll).Assembly;
            MethodInfo prefix = typeof(HitboxOffsetPatch).GetMethod("Prefix", BindingFlags.Static | BindingFlags.NonPublic);
            MethodInfo finalizer = typeof(HitboxOffsetPatch).GetMethod("Finalizer", BindingFlags.Static | BindingFlags.NonPublic);
            string[] types = { "NiceHealthTab.DollDrawer", "NiceHealthTab.DollPartRenderer" };
            for (int i = 0; i < types.Length; i++)
            {
                Type t = asm.GetType(types[i]);
                if (t == null)
                {
                    if (Dolls.DebugOn)
                        Dolls.LogDebug("part:install:miss:" + types[i], "[NHTCD part] type not found: " + types[i] + " asm=" + asm.GetName().Name);
                    continue;
                }
                // t166：DrawPart 有多个重载，AccessTools.Method 按名字取会歧义/取空；这里逐个重载都挂上，前缀用 object[] __args 自适应参数表；t168：两个 DrawPart 都是 static（ECMA-335 签名 calling convention 无 HASTHIS），
                // 只给 Instance 的 GetMethods 返回 0 个，日志是 "patched DrawPart x0"。必须带 Static
                int patched = 0;
                MethodInfo[] methods = t.GetMethods(BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                for (int k = 0; k < methods.Length; k++)
                {
                    MethodInfo m = methods[k];
                    if (m.Name != "DrawPart" || m.IsAbstract) continue;
                    HarmonyMethod hmPre = new HarmonyMethod(prefix);
                    hmPre.priority = Priority.HigherThanNormal;
                    harmony.Patch(m, hmPre, null, null, new HarmonyMethod(finalizer));
                    patched++;
                }
                if (Dolls.DebugOn)
                    Dolls.LogDebug("part:install:" + t.Name, "[NHTCD part] patched DrawPart x" + patched + " on " + t.Name);
            }
            MethodInfo contracted = AccessTools.Method(typeof(GenUI), "ContractedBy", new Type[] { typeof(Rect), typeof(float), typeof(float) });
            if (contracted != null)
            {
                MethodInfo cp = typeof(HitboxOffsetPatch).GetMethod("ContractedPostfix", BindingFlags.Static | BindingFlags.NonPublic);
                harmony.Patch(contracted, null, new HarmonyMethod(cp));
            }
        }

        private static readonly Dictionary<Type, PropertyInfo> pawnProps = new Dictionary<Type, PropertyInfo>();
        private static readonly Dictionary<Type, FieldInfo> pawnFields = new Dictionary<Type, FieldInfo>();

        // t169：DollRenderContext.Pawn 在宿主里是「字段」不是属性（IL: ldfld DollRenderContext::Pawn），
        // 所以先直接匹配 DollRenderContext / Pawn，再兜底反射属性与字段
        private static Pawn FindPawn(object[] args)
        {
            if (args == null) return null;
            for (int i = 0; i < args.Length; i++)
            {
                object a = args[i];
                if (a == null) continue;
                Pawn direct = a as Pawn;
                if (direct != null) return direct;
                DollRenderContext drc = a as DollRenderContext;
                if (drc != null) return drc.Pawn;
                Type t = a.GetType();
                PropertyInfo pi;
                if (!pawnProps.TryGetValue(t, out pi))
                {
                    pi = t.GetProperty("Pawn", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    pawnProps[t] = pi;
                }
                if (pi != null && typeof(Pawn).IsAssignableFrom(pi.PropertyType))
                {
                    try { return pi.GetValue(a, null) as Pawn; }
                    catch (Exception) { }
                }
                FieldInfo fi;
                if (!pawnFields.TryGetValue(t, out fi))
                {
                    fi = t.GetField("Pawn", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                    pawnFields[t] = fi;
                }
                if (fi != null && typeof(Pawn).IsAssignableFrom(fi.FieldType))
                {
                    try { return fi.GetValue(a) as Pawn; }
                    catch (Exception) { }
                }
            }
            return null;
        }

        private static int partPrefixLogged;

        // t166：不再声明 __1（DrawPart 有多个重载时 Harmony 只按参数名绑定会漏）；统一从 __args 里找 DollBodyPartDef / Pawn，所有重载共用同一个前缀
        private static void Prefix(object[] __args)
        {
            PartDrawState st = new PartDrawState();
            DollBodyPartDef def = FindDef(__args);
            st.def = def;
            st.scale = 1f;
            Pawn pawn = FindPawn(__args);
            if (Dolls.DebugOn && partPrefixLogged < 20)
            {
                partPrefixLogged++;
                PartTuning.Ensure();
                Dolls.LogDebug("part:pfx:" + partPrefixLogged,
                    "[NHTCD part] prefix def=" + (def != null ? def.defName : "null")
                    + " pawn=" + (pawn != null ? pawn.thingIDNumber.ToString() : "null")
                    + " hasPos=" + PartTuning.HasPos + " wf=" + (PartTuning.Wf != null) + " hf=" + (PartTuning.Hf != null));
            }
            try
            {
                float ts = 1f, tox = 0f, toy = 0f;
                bool tuned = def != null && pawn != null && !HitboxOffsetContext.IsTuning(def)
                    && PartTuning.TryGet(pawn, def, out ts, out tox, out toy);
                if (def != null && tuned)
                {
                    st.pos = def.position;
                    st.w = def.width;
                    st.h = def.height;
                    def.position = new Vector2(st.pos.x + tox, st.pos.y + toy);
                    def.width = st.w * ts;
                    def.height = st.h * ts;
                    st.tuned = true;
                    st.scale = ts;
                    if (Dolls.DebugOn)
                        Dolls.LogDebug("part:apply:" + def.defName + ":" + ts.ToString("F2") + ":" + tox.ToString("F1") + ":" + toy.ToString("F1"),
                            "[NHTCD part] apply def=" + def.defName + " s=" + ts.ToString("F2") + " x=" + tox.ToString("F1") + " y=" + toy.ToString("F1"));
                }
            }
            catch (Exception) { }
            HitboxOffsetContext.Push(st);
        }

        private static DollBodyPartDef FindDef(object[] args)
        {
            if (args == null) return null;
            for (int i = 0; i < args.Length; i++)
            {
                DollBodyPartDef d = args[i] as DollBodyPartDef;
                if (d != null) return d;
            }
            return null;
        }

        private static Exception Finalizer(Exception __exception)
        {
            PartDrawState st = HitboxOffsetContext.Pop();
            if (st.tuned && st.def != null)
            {
                try
                {
                    st.def.position = st.pos;
                    st.def.width = st.w;
                    st.def.height = st.h;
                }
                catch (Exception) { }
            }
            return __exception;
        }

        private static HitboxMeta GetHitboxMeta(DollBodyPartDef def)
        {
            HitboxMeta meta;
            if (hitboxMetaCache.TryGetValue(def, out meta)) return meta;
            HitboxRectExtension re = def.GetModExtension<HitboxRectExtension>();
            HitboxOffsetExtension oe = def.GetModExtension<HitboxOffsetExtension>();
            meta.rectExt = re;
            meta.offExt = oe;
            meta.hasRect = re != null && re.w > 0f && re.h > 0f;
            meta.hasOff = oe != null && (oe.x != 0f || oe.y != 0f);
            hitboxMetaCache[def] = meta;
            return meta;
        }

        private static void ContractedPostfix(Rect rect, ref Rect __result)
        {
            DollBodyPartDef def = HitboxOffsetContext.CurrentDef;
            if (def == null) return;
            HitboxMeta meta = GetHitboxMeta(def);
            if (meta.hasRect)
            {
                HitboxRectExtension rectExt = meta.rectExt;
                // t114：编辑器直出「画布单位」的判定框，只按屏上框宽/画布框宽的比值 k 换算。
                Texture2D tex = def.tex;
                float dw = Mathf.Abs(def.width);
                float dh = Mathf.Abs(def.height);
                float boxW = tex != null ? dw * tex.width : 0f;
                float boxH = tex != null ? dh * tex.height : 0f;
                float kx = boxW > 0f ? rect.width / boxW : 1f;
                float ky = boxH > 0f ? rect.height / boxH : 1f;
                // t164：部位整体缩放时，RectExt 的框也跟着缩（否则只缩贴图不缩判定框）
                float ps = HitboxOffsetContext.CurrentScale;
                float w = rectExt.w * kx * ps, h = rectExt.h * ky * ps;
                Vector2 c = rect.center;
                __result = new Rect(c.x + rectExt.dx * kx * ps - w * 0.5f, c.y + rectExt.dy * ky * ps - h * 0.5f, w, h);
                return;
            }
            if (!meta.hasOff) return;
            // 旧路径：偏移是「相对命中框宽/高的比例」（dx / hbox.w），__result 才是收缩后的命中框。
            float bw = __result.width != 0f ? __result.width : rect.width;
            float bh = __result.height != 0f ? __result.height : rect.height;
            __result.x += bw * meta.offExt.x;
            __result.y += bh * meta.offExt.y;
        }
    }

    [StaticConstructorOnStartup]
    internal static class HitboxOffsetBootstrap
    {
        static HitboxOffsetBootstrap()
        {
            try
            {
                Harmony harmony = new Harmony("NHT_CustomDolls.HitboxOffset");
                HitboxOffsetPatch.Install(harmony);
                ArmorIconOffsetPatch.Install(harmony);
                Log.Message("[NHTCD hitbox] offset patch installed");
            }
            catch (Exception e)
            {
                Log.Warning("[NHTCD hitbox] install failed: " + e);
            }
        }
    }
}
