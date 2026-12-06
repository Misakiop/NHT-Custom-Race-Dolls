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
    // 编辑器生成的形态映射：fromBody（附加形态）→ toBody（本画布主形态）
    public class BodyAliasDef : Def
    {
        public string race = "*";
        public string fromBody = "";
        public string toBody = "";
    }

    /* t148：编辑器画布的「整体缩放」。RJW 的部位不在我们导出的 DollBodyPart 里，
       运行时按这个值把它们围绕身体中心一起缩放，保证与我们的部位对齐。 */
    public class DollScaleDef : Def
    {
        public string race = "";
        public float scale = 1f;
    }

    public class NhtHandPartOverride : Def
    {
        public string race;
        public string doll;
        public string part;
        public string imagePath;
        public float x = float.NaN;
        public float y = float.NaN;
        public float width = float.NaN;
        public float height = float.NaN;
        public int bodyPartId = -1;
        public bool isDecor = false;
        public bool showTooltip = false;
        public string decorLabel;
        public string decorLabelEn;
        public bool followDamage = false;
        public int followPartId = -1;
        public bool hideWhenTargetMissing = false;
        public int hideTargetPartId = -1;

        public string PickDecorLabel(DollBodyPartDef def)
        {
            bool zh = false;
            try
            {
                if (LanguageDatabase.activeLanguage != null && LanguageDatabase.activeLanguage.folderName != null)
                    zh = LanguageDatabase.activeLanguage.folderName.IndexOf("Chinese", StringComparison.OrdinalIgnoreCase) >= 0;
            }
            catch (Exception) { }
            string v = zh
                ? (!string.IsNullOrEmpty(decorLabel) ? decorLabel : decorLabelEn)
                : (!string.IsNullOrEmpty(decorLabelEn) ? decorLabelEn : decorLabel);
            if (string.IsNullOrEmpty(v) && def != null) v = def.label;
            if (string.IsNullOrEmpty(v) && def != null) v = def.defName;
            return v ?? "";
        }
    }

    /// <summary>t70：把某个种族的娃娃映射到另一个种族（同一模组内共享画布/贴图）。</summary>
    public class RaceAliasDef : Def
    {
        public string from;
        public string to;
    }

    /// <summary>t95：种族标记。补丁文件里「守卫之外」永远注入的一条小 Def，供设置页列出所有内置种族补丁。</summary>
    public class RaceMarkerDef : Def
    {
        public string race;
    }
}
