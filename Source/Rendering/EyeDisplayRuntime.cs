using System;
using System.Collections.Generic;
using System.Reflection;
using NiceHealthTab;
using UnityEngine;
using Verse;

namespace NHT_CustomDolls
{
    /// <summary>
    /// 控制画布「始终显示眼睛（DollScopeExtension.alwaysShowEyes）」与 DollEye 缺贴图兜底。
    /// </summary>
    internal static class EyeDisplayRuntime
    {
        private static FieldInfo eyeFemaleTexF, eyeVanillaTexF, eyeFemaleVanillaTexF;
        private static bool eyeFieldsLooked;
        private static readonly Dictionary<Doll, bool> dollAlwaysShowEyesCache = new Dictionary<Doll, bool>();
        private static readonly Dictionary<DollEye, bool> eyeTexFallbackDone = new Dictionary<DollEye, bool>();
        private static readonly Dictionary<Doll, bool> eyeShowLogged = new Dictionary<Doll, bool>();
        private static bool eyeShowOverrideActive;

        internal static void ResetFrame()
        {
            eyeShowOverrideActive = false;
        }

        internal static void ResetCache()
        {
            dollAlwaysShowEyesCache.Clear();
            eyeTexFallbackDone.Clear();
            eyeShowLogged.Clear();
        }

        private static void EnsureFields()
        {
            if (eyeFieldsLooked) return;
            eyeFieldsLooked = true;
            try
            {
                BindingFlags bf = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
                eyeFemaleTexF = typeof(DollEye).GetField("femaleTex", bf);
                eyeVanillaTexF = typeof(DollEye).GetField("texVanilla", bf);
                eyeFemaleVanillaTexF = typeof(DollEye).GetField("texFemaleVanilla", bf);
            }
            catch (Exception) { }
        }

        internal static void ShowEyesPostfix(ref bool __result)
        {
            if (eyeShowOverrideActive) __result = true;
        }

        internal static bool DollAlwaysShowEyes(Doll doll)
        {
            if (doll == null) return false;
            bool hit;
            if (dollAlwaysShowEyesCache.TryGetValue(doll, out hit)) return hit;
            bool show = false;
            try
            {
                HumanlikeDoll hd = doll as HumanlikeDoll;
                if (hd != null)
                {
                    DollScopeExtension ext = hd.GetModExtension<DollScopeExtension>();
                    if (ext != null && ext.alwaysShowEyes) show = true;
                }
            }
            catch (Exception) { }
            dollAlwaysShowEyesCache[doll] = show;
            return show;
        }

        private static void EnsureDollEyeTexFallback(DollEye eye)
        {
            if (eye == null || eyeTexFallbackDone.ContainsKey(eye)) return;
            eyeTexFallbackDone[eye] = true;
            try
            {
                DollPartReflection.EnsureDpFields();
                EnsureFields();
                Texture2D baseTex = DollPartReflection.TexF != null ? (DollPartReflection.TexF.GetValue(eye) as Texture2D) : null;
                if (baseTex == null) return;
                if (eyeFemaleTexF != null && eyeFemaleTexF.GetValue(eye) == null) eyeFemaleTexF.SetValue(eye, baseTex);
                if (eyeVanillaTexF != null && eyeVanillaTexF.GetValue(eye) == null) eyeVanillaTexF.SetValue(eye, baseTex);
                if (eyeFemaleVanillaTexF != null && eyeFemaleVanillaTexF.GetValue(eye) == null) eyeFemaleVanillaTexF.SetValue(eye, baseTex);
            }
            catch (Exception) { }
        }

        internal static void Apply(object[] args)
        {
            eyeShowOverrideActive = false;
            if (args == null) return;
            DollEye eye = DollPartReflection.PartDefOfArgs(args) as DollEye;
            if (eye == null) return;
            EnsureDollEyeTexFallback(eye);
            Doll doll = DollPartReflection.DollOfArgs(args) ?? MissingPartRuntime.CurMainDoll;
            if (!DollAlwaysShowEyes(doll)) return;
            eyeShowOverrideActive = true;
            if (Dolls.DebugOn && doll != null && !eyeShowLogged.ContainsKey(doll))
            {
                eyeShowLogged[doll] = true;
                Log.Message("[NHT eye] alwaysShowEyes active doll=" + doll.defName + " part=" + eye.defName);
            }
        }

        internal static void Restore()
        {
            eyeShowOverrideActive = false;
        }
    }
}
