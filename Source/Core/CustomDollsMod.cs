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
    public class CustomDollsMod : Verse.Mod
    {
        public static CustomDollsSettings Settings;

        public CustomDollsMod(ModContentPack content) : base(content)
        {
            Settings = GetSettings<CustomDollsSettings>();
            try { Settings.CleanupAnchorLeftovers(); } catch (Exception) { }
            // t121：仅 1.7（Waylith/无 Unity）需要；1.6 是 Mono+Unity，不走这个守卫。
            #if !NHT_16
            ShaderLoadGuard.Install();
#endif
        }

        public override string SettingsCategory()
        {
            return Translator.Translate("NHTCD_SettingsCategory").ToString();
        }

        public override void DoSettingsWindowContents(Rect inRect)
        {
            DollSettingsUI.Draw(inRect);
        }
    }
}
