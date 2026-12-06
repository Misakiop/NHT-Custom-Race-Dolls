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
    // 编辑器生成的按条件切换贴图：颜色变体 / 异种 / 基因 / 头型 / 子型号 / 优先
    public class ColorVariantDef : Def
    {
        public string race = "*";
        public string bodyType = "*";
        public string hediff = "";
        public string xenotype = "";
        public string headType = "";
        public List<string> races = new List<string>();
        public List<string> genes = new List<string>();
        public List<string> notGenes = new List<string>();
        public int priority = 0;
        public List<ColorVariantPart> parts = new List<ColorVariantPart>();
    }

    public class ColorVariantPart
    {
        public string part = "";
        public string imagePath = "";
        public string grayPath = "";
        public float x = float.NaN;
        public float y = float.NaN;
        public float width = float.NaN;
        public float height = float.NaN;
        public bool hide = false;
    }

    // 异种/条件专属部位扩展：贴在 DollBodyPart / DollOrgan / DollBone 上，仅当小人满足指定条件时才绘制与悬停
    public class VariantOnlyExtension : DefModExtension
    {
        public string race = "*";
        public string bodyType = "*";
        public string hediff = "";
        public string xenotype = "";
        public string headType = "";
        public List<string> races = new List<string>();
        public List<string> genes = new List<string>();
        public List<string> notGenes = new List<string>();
    }
}
