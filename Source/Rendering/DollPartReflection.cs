using System;
using System.Collections.Generic;
using System.Reflection;
using HarmonyLib;
using NiceHealthTab;
using UnityEngine;

namespace NHT_CustomDolls
{
    /// <summary>
    /// 缓存上游 NiceHealthTab 部位/娃娃反射句柄，供渲染管线各子系统共享（零热路径反射）。
    /// </summary>
    internal static class DollPartReflection
    {
        internal const string GraySuffix = "_NHTCD_Gray";

        private static bool dpFieldsLooked;
        internal static FieldInfo ImgF, TexF, AtlasPathF, AtlasTexF, PosF, WF, HF, BidF;

        private static readonly Dictionary<Type, FieldInfo> texFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, FieldInfo> defNameFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, PropertyInfo> defNamePropByType = new Dictionary<Type, PropertyInfo>();
        private static readonly Dictionary<Type, FieldInfo> layerFieldByType = new Dictionary<Type, FieldInfo>();
        private static readonly Dictionary<Type, PropertyInfo> layerPropByType = new Dictionary<Type, PropertyInfo>();
        private static readonly Dictionary<Type, FieldInfo> bidFieldByType = new Dictionary<Type, FieldInfo>();
        private static FieldInfo imagePathField;

        internal static void EnsureDpFields()
        {
            if (dpFieldsLooked) return;
            dpFieldsLooked = true;
            BindingFlags bf = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            ImgF = typeof(DollBodyPartDef).GetField("imagePath", bf);
            TexF = typeof(DollBodyPartDef).GetField("tex", bf);
            AtlasPathF = typeof(DollBodyPartDef).GetField("atlasPath", bf);
            AtlasTexF = typeof(DollBodyPartDef).GetField("atlasTex", bf);
            PosF = typeof(DollBodyPartDef).GetField("position", bf);
            WF = typeof(DollBodyPartDef).GetField("width", bf);
            HF = typeof(DollBodyPartDef).GetField("height", bf);
            BidF = typeof(DollBodyPartDef).GetField("bodyPartId", bf);
        }

        internal static FieldInfo CachedField(Dictionary<Type, FieldInfo> cache, Type t, string name)
        {
            if (t == null) return null;
            FieldInfo f;
            if (cache.TryGetValue(t, out f)) return f;
            f = AccessTools.Field(t, name);
            cache[t] = f;
            return f;
        }

        internal static PropertyInfo CachedProp(Dictionary<Type, PropertyInfo> cache, Type t, string name)
        {
            if (t == null) return null;
            PropertyInfo p;
            if (cache.TryGetValue(t, out p)) return p;
            p = t.GetProperty(name, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            cache[t] = p;
            return p;
        }

        internal static object GetMember(object o, string name)
        {
            if (o == null) return null;
            try
            {
                Type t = o.GetType();
                FieldInfo f = t.GetField(name, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (f != null) return f.GetValue(o);
                PropertyInfo p = t.GetProperty(name, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (p != null && p.CanRead) return p.GetValue(o, null);
            }
            catch (Exception) { }
            return null;
        }

        internal static FieldInfo TexFieldOf(object part)
        {
            if (part == null) return null;
            if (part is DollBodyPartDef)
            {
                EnsureDpFields();
                if (TexF != null) return TexF;
            }
            try
            {
                Type origT = part.GetType();
                FieldInfo cached;
                if (texFieldByType.TryGetValue(origT, out cached)) return cached;
                FieldInfo found = null;
                Type t = origT;
                while (t != null)
                {
                    FieldInfo f = t.GetField("tex", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly);
                    if (f != null && f.FieldType == typeof(Texture2D)) { found = f; break; }
                    t = t.BaseType;
                }
                texFieldByType[origT] = found;
                return found;
            }
            catch (Exception) { }
            return null;
        }

        // t114：部位蒙版的路径来源（缓存 FieldInfo，避免每帧反射）
        internal static string ImagePathOf(object partObj)
        {
            if (partObj == null) return "";
            try
            {
                if (imagePathField == null)
                {
                    FieldInfo f = partObj.GetType().GetField("imagePath", BindingFlags.Instance | BindingFlags.Public);
                    if (f == null) f = partObj.GetType().GetField("imagePath", BindingFlags.Instance | BindingFlags.NonPublic);
                    imagePathField = f;
                }
                return imagePathField == null ? "" : ((imagePathField.GetValue(partObj) as string) ?? "");
            }
            catch (Exception) { return ""; }
        }

        internal static int LayerOfArg(object a)
        {
            if (a == null) return -1;
            Type t = a.GetType();
            FieldInfo f = CachedField(layerFieldByType, t, "layer");
            if (f != null && f.FieldType == typeof(int)) { try { return (int)f.GetValue(a); } catch (Exception) { } }
            PropertyInfo p2 = CachedProp(layerPropByType, t, "layer");
            if (p2 != null && p2.PropertyType == typeof(int)) { try { return (int)p2.GetValue(a, null); } catch (Exception) { } }
            return -1;
        }

        internal static int PartIdOfArgs(object[] args)
        {
            if (args == null) return -1;
            for (int i = 0; i < args.Length; i++)
            {
                object a = args[i];
                if (a == null || a is string) continue;
                DollBodyPartDef dp = a as DollBodyPartDef;
                if (dp != null) return dp.bodyPartId;
                Type t = a.GetType();
                if (t.IsPrimitive) continue;
                FieldInfo f = CachedField(bidFieldByType, t, "bodyPartId");
                if (f == null || f.FieldType != typeof(int)) continue;
                try { return (int)f.GetValue(a); } catch (Exception) { }
            }
            return -1;
        }

        internal static string DefNameOf(object o)
        {
            if (o == null) return null;
            DollBodyPartDef dp = o as DollBodyPartDef;
            if (dp != null) return dp.defName;
            Type t = o.GetType();
            FieldInfo f = CachedField(defNameFieldByType, t, "defName");
            if (f != null && f.FieldType == typeof(string))
            {
                try { return (string)f.GetValue(o); } catch (Exception) { }
            }
            PropertyInfo p = CachedProp(defNamePropByType, t, "defName");
            if (p != null && p.PropertyType == typeof(string))
            {
                try { return (string)p.GetValue(o, null); } catch (Exception) { }
            }
            return null;
        }

        internal static object PartDefOfArgs(object[] args)
        {
            if (args == null) return null;
            for (int i = 0; i < args.Length; i++)
            {
                object a = args[i];
                if (a is DollBodyPartDef) return a;
            }
            for (int i = 0; i < args.Length; i++)
            {
                object a = args[i];
                if (a == null || a is string) continue;
                if (TexFieldOf(a) != null) return a;
            }
            return null;
        }

        internal static Doll DollOfArgs(object[] args)
        {
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    Doll d = args[i] as Doll;
                    if (d != null) return d;
                }
            }
            return MissingPartRuntime.CurMainDoll;
        }
    }
}
