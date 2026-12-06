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
    // 编辑器自动识别：这些部位跟随小人当前发色（HAR bodyAddon colorChannel=hair
    public class HairTintDef : Def
    {
        public string race = "*";
        public string doll = "*";
        public List<string> parts = new List<string>();
    }

    // 编辑器标记：这些部位跟随小人当前肤色（pawn.story.SkinColor，自动兼容 Biotech skinColorOverride / VEF 毛皮随肤色 / HAR 肤色）
    public class SkinTintDef : Def
    {
        public string race = "*";
        public string doll = "*";
        public List<string> parts = new List<string>();
    }

    // 编辑器自动识别：这些部位跟随小人身上实际 HAR bodyAddon 的贴图 / 颜色 / 旋转
    public class AddonFollowPart
    {
        public string part;
        public string addon;
        public string path;
        public float rot;
    }
    public class AddonFollowDef : Def
    {
        public string race = "*";
        public string doll = "*";
        public List<AddonFollowPart> parts = new List<AddonFollowPart>();
    }

public class DesatPartRef
{
    /// <summary>部位 Def 的 defName（精确匹配用；旧数据可能没有）</summary>
    public string part;
    public int id;
    public string label;
    /// <summary>true = 该部位默认不显示颜色（按灰度绘制），玩家可在模组设置中单独打开</summary>
    public bool defaultOff;
}

    public class TopPartRef
    {
        public string part;
        public int level = 1;
        /// <summary>true = 只在「非 HAR 发型按发色重绘」打开时才置顶</summary>
        public bool vanilla;
    }

    public class DesatPartsDef : Def
    {
        /// <summary>种族 defName（优先按它匹配）</summary>
        public string race = "*";
        /// <summary>NHT 娃娃名（兜底匹配）</summary>
        public string doll = "*";
        public List<DesatPartRef> parts = new List<DesatPartRef>();
    }

    public class HairFitDef : Def
    {
        public string race = "*";
        public float scale = 0.78f;
        public float offsetX = 0f;
        public float offsetY = -0.21f;
        public bool front = true;
        public float layer = 29f;
        public bool showInXray = false;
        public List<string> aboveParts = new List<string>();
        public List<TopPartRef> topParts = new List<TopPartRef>();
        /// <summary>非 HAR 发型在 NHT 原版几何上的微调（1 / 0 / 0 = 不改变）</summary>
        public float vanillaScale = 1f;
        public float vanillaOffsetX = 0f;
        public float vanillaOffsetY = 0f;
    }

    /// <summary>编辑器的「默认开色彩、发型不乘发色」开关：开启后该种族像 Monolyn / Epona Unicorn
    /// 一样默认显示彩色（启动时从 colorOffRaces 移出一次），但发型贴图保留原色、不乘发色。</summary>
    public class HairColorModeDef : Def
    {
        public string race = "";
        public bool defaultColorOn = true;
        public bool tintOff = true;
    }

    /// <summary>nativeFront=true 时不画 front，交给游戏原本的 HairDef 画正面。</summary>
    public class HairLayerDef : Def
    {
        public string race = "";
        public string doll = "";
        public bool fixedForDoll = false;
        public string hairDef = "";
        public string addon = "";
        public bool nativeFront = false;
        public float scale = 1.15f;
        public float offsetX = 0f;
        public float offsetY = 0f;
        public List<string> front = new List<string>();
        public List<string> back = new List<string>();
    }
}
