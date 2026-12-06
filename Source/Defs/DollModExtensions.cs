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
    /* 编辑器画布的整体导出偏移与缩放（挂在 HumanlikeDoll 上，让背景轮廓图 Outline 同步偏移/缩放） */
    public class DollOutlineExtension : DefModExtension
    {
        public float offsetX = 0f;
        public float offsetY = 0f;
        public float scale = 1f;
        public float scaleX = 0f;
        public float scaleY = 0f;
    }

    /* 编辑器画布的适用体型（Male / Female / Fat / Hulk / Kid）与设为默认画布配置 */
    public class DollScopeExtension : DefModExtension
    {
        public bool isDefault = false;
        public bool alwaysShowEyes = false;
        public List<string> bodyScopes = new List<string>();

        public bool HasScope(string bucket)
        {
            if (bodyScopes == null || bodyScopes.Count == 0) return true;
            if (string.IsNullOrEmpty(bucket)) return true;
            for (int i = 0; i < bodyScopes.Count; i++)
            {
                if (string.Equals(bodyScopes[i], bucket, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        public int ScopeCount()
        {
            return (bodyScopes == null || bodyScopes.Count == 0) ? 5 : bodyScopes.Count;
        }
    }

    /* ---------- hitbox offset ---------- */
    // Editor writes <x>/<y> as a fraction of the part's visual width/height.
    public class HitboxOffsetExtension : DefModExtension
    {
        public float x = 0f;
        public float y = 0f;
    }

    /*
     * t114：编辑器直出判定框（画布单位）。
     * 宿主 GetRect 的 width/height 是「位图尺寸的倍数」，x = |width| × 贴图像素宽、
     * y = |height| × 贴图像素高；编辑器里的 hbox 是 512 画布单位，两者基准不同，
     * 用 hitboxScale 乘来乘去会随 UI 缩放/贴图尺寸漂移。这里直接按画布单位写死
     * 宽度/高度和相对部位框中心的偏移，运行时只按 k = 屏上框宽 / 画布框宽 换算。
     */
    public class HitboxRectExtension : DefModExtension
    {
        public float w = 0f;
        public float h = 0f;
        public float dx = 0f;
        public float dy = 0f;
    }

    // t172：编辑器把部位的中英文名一起写进补丁，健康面板下拉框按当前语言显示；不再回落到 defName / 贴图 id。labelCn / labelEn 都为空时仍退回 Def.label
    public class PartNameExtension : DefModExtension
    {
        // t175：Keyed 翻译键；有它时优先走 Translator，语言补丁可直接改译名
        public string key = null;
        public string labelCn = null;
        public string labelEn = null;

        public string Pick()
        {
            bool en = false;
            try
            {
                LoadedLanguage al = LanguageDatabase.activeLanguage;
                en = al != null && !string.IsNullOrEmpty(al.folderName)
                    && al.folderName.StartsWith("English", StringComparison.OrdinalIgnoreCase);
            }
            catch { }
            string v = en ? labelEn : labelCn;
            if (string.IsNullOrEmpty(v)) v = en ? labelCn : labelEn;
            return v;
        }
    }

    // t173：被 IsBasePart 过滤掉的部位，可在编辑器里单独勾选加入健康面板下
    public class PanelAdjustExtension : DefModExtension
    {
        public bool enabled = false;
    }

    // 装饰贴纸 / 虚拟部位扩展：支持按外形/器官/骨骼三视图隔离、纯贴纸穿透或虚拟部位悬停显名、按需开关跟随指定部位伤情
    public class DecorPartExtension : DefModExtension
    {
        public bool isDecor = true;
        public bool showTooltip = false;
        public string decorLabel = "";
        public string decorLabelEn = "";
        public bool followDamage = false;
        public int followPartId = -1;

        public string PickLabel(DollBodyPartDef def)
        {
            bool en = false;
            try
            {
                LoadedLanguage al = LanguageDatabase.activeLanguage;
                en = al != null && !string.IsNullOrEmpty(al.folderName)
                    && al.folderName.StartsWith("English", StringComparison.OrdinalIgnoreCase);
            }
            catch { }
            string v = en ? decorLabelEn : decorLabel;
            if (string.IsNullOrEmpty(v)) v = en ? decorLabel : decorLabelEn;
            if (string.IsNullOrEmpty(v) && def != null)
            {
                PartNameExtension pne = def.GetModExtension<PartNameExtension>();
                if (pne != null) v = pne.Pick();
            }
            if (string.IsNullOrEmpty(v) && def != null) v = def.label;
            if (string.IsNullOrEmpty(v) && def != null) v = def.defName;
            return v ?? "";
        }
    }

    // 部位缺失联动扩展：控制部位是否随头部缺失变白色轮廓剪影/隐藏，或当指定目标部位缺失时直接隐藏
    public class PartMissingExtension : DefModExtension
    {
        // 0 = 自动（头部区域部位默认随头部缺失联动），1 = 强制随头部缺失联动，-1 = 不随头部缺失联动
        public int followHeadMissing = 0;
        // 目标部位缺失时直接隐藏（不留白色轮廓剪影）
        public bool hideWhenTargetMissing = false;
        // 隐藏判定依赖的目标部位 NHT 槽位 ID（<0 表示自动：跟随伤情装饰用 followPartId，其余用头部）
        public int hideTargetPartId = -1;
    }
}
