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
    // ------------------------------------------------------------------ settings
    public class CustomDollsSettings : ModSettings
    {
        // key = "race|gender|bodytype" (any part may be "*"), value = HumanlikeDoll defName
        public Dictionary<string, string> rules = new Dictionary<string, string>();
        // 骨骼 / 器官视图里是否显示 HAR 头发（默认关闭）
        public bool showHairInXray = false;
        // 调试模式：输出启动信息、诊断日志、缺图警告等（默认关闭）
        public bool debug = false;
        // t43：调试日志同时写入 Config/NHTCD_Debug.log（默认开；关闭后只写 Player.log）
        public bool debugLogToFile = true;
        // 把所有发型类 addon 全画出来（默认关闭：只画主发 + 后发，避免多个发型叠在头上）
        public bool drawAllHairLayers = false;
        // 部位颜色总开关（默认开 = 正常显示）；关闭时，编辑器里标记过的部位会按灰度绘制
        public bool desatColorsOn = true;
        // 非 HAR 发型按发色重绘（默认开）：控制原版 HairDef 种族是否补画彩色发型
        public bool tintVanillaHair = true;
        // 非 HAR 发型使用编辑器/游戏内坐标（默认关 = 保持 NHT 原版几何）
        public bool vanillaHairUseEditor = false;
        // HAR 发型使用游戏内坐标（默认开
        public bool harHairUseEditor = true;
        // HAR 发色显示（默认开）：关掉 = HAR 头发不按发色染色
        public bool harHairTint = true;
        // 自动校正发型错位（默认开
        public bool autoFixHair = true;
        // 自动校正缓存： "race|shiftFrac"
        public List<string> hairAutoFix = new List<string>();
        // 旧版白名单（已废弃，仅保留用于一次性迁移到 hairUnsyncPawns）
        public List<string> hairSyncPawns = new List<string>();
        // 关闭了「与全族同步」的独立小人（thingID）；不在列表内的小人默认开启与全族同步
        public List<string> hairUnsyncPawns = new List<string>();
        // 一次性迁移——「与全族同步」改为默认开启时，将已有个人覆盖且原未勾选同步的老小人记入 hairUnsyncPawns
        public bool syncDefaultOnV1;
        // 手动拖动过滑条的小人（自动校正用更宽的阈值）
        public List<string> hairManualPawns = new List<string>();
        // 按小人的开关状态： "id:0/1"（1=开）
        public List<string> pawnCustom = new List<string>();
        public List<string> pawnColor = new List<string>();
        // 按种族「与全族同步」组的开关状态： "key:0/1"（仅影响开启了与全族同步的小人，不污染全局/未同步小人）
        public List<string> raceSyncCustom = new List<string>();
        public List<string> raceSyncColor = new List<string>();
        // 按小人保存的坐标调整： "pawnID|scale|ox|oy"
        public List<string> hairPawnOverrides = new List<string>();
        // 按种族强制关闭「色彩显示」（默认空；需要灰显的种族由玩家在设置页手动添加）
        public List<string> colorOffRaces = new List<string>();
        // v6：编辑器「默认开色彩」开关导出的种族；每个种族只迁移一次，之后玩家手动开关不被覆盖
        public List<string> colorDefaultOnDone = new List<string>();
        // v5：Monolyn / Epona Unicorn 默认开色彩，只有它们的发型不乘发色
        // （由 Dolls.HairTintOffRace 单独处理）
        public bool colorDefaultsV5;
        // 旧版每次读档都把 Mincho_ThingDef 强塞进 colorOffRaces（导致「色彩显示」永远回不到开）：
        // 用这个一次性标记做迁移，之后不再强制加回
        public bool minchoColorFixV1;
        // 旧版齿轮窗把「本人」的色彩状态写成了全局 desatColorsOn / tintVanillaHair，一旦落盘
        public bool colorFixV2;
        // 关掉坐标的种族：key = race defName
        public List<string> vanillaHairOff = new List<string>();
        // 游戏内实时调整过的值： "race|scale|offX|offY"（覆盖编辑器导出的值）
        public List<string> hairOverrides = new List<string>();
        // 单独关掉颜色的部位：key = "doll#bodyPartId"
        public List<string> desatOff = new List<string>();
        // 单独开启颜色的部位（覆盖 XML 中 <defaultOff>true</defaultOff> 的默认去色）
        public List<string> desatOn = new List<string>();
        // 形态别名后缀：例如 _YR_Bote → 复用去后缀的形态（Mincho RJW 附加形态共用主形态画布）
        public List<string> bodyAliasSuffixes = new List<string> { "_YR_Bote" };
        // 原版发型补画层（Mincho 等原版 HairDef 种族，按发色补画一次；关闭后不再补画）
        public bool enableHairTintOverlay = true;
        // HAR bodyAddon 跟随（光环/呆毛等按实际 addon 贴图和颜色绘制）
        public bool enableAddonFollow = true;
        // 命中框偏移（编辑器导出的 HitboxOffsetExtension
        public bool enableHitboxOffset = true;
        // t182：自动变化部位（光环/耳朵/尾巴等 AddonFollow）的运行时位置矫正（默认关闭）
        public bool autoCorrectFollowParts = false;
        // t189：一次修复——旧 bug 把发型 scale 写进了部位条目，这里统一把部位缩放改回 1.0
        public bool partScaleFixV1 = false;
        // t189：已自动矫正过的部位 key（<base>#part:<defName>），避免重复自动触发
        public List<string> autoCorrectedParts = new List<string>();
        // 护甲图标位置（消费编辑器导出的 notifyPosition；关闭后图标回到 NHT 默认的部位矩形中心）
        public bool armorIconOffset = true;
        // 异种/基因/状态颜色变体（ColorVariantDef
        public bool enableColorVariants = true;
        // 非HAR发型阴影：开（默认）= 关色彩时由本模组按灰度画（保留贴图明暗）；
        public bool nonHarHairShadow = true;
        // 并让 LFS 等自绘列也能应用部位状态（同时检测到 LFS InspectorTabs + RJW Genitalia 时首次自动开启）。
        public bool rjwLayoutAdapt = false;
        // 一次性标记：已自动开启过或用户手动切换过 rjwLayoutAdapt，避免覆盖玩家手动选择。
        public bool rjwLayoutAutoOnDone = false;
        // 内置补丁：RJW 的胸部/乳头画在头发层之下，让长发盖住它们（关闭 = RJW 原样，胸盖头发）。
        public bool rjwHairOverChest = true;
        // 缺失部位显示白色轮廓剪影（默认开；关闭后断头等部位缺失时不显示白色轮廓剪影，直接隐藏）
        public bool showMissingOutline = true;
        // NHT 原版骨骼（脊柱 / 肋骨胸骨 / 骨盆）安装植入物后在身体视图浮现显示（默认开启，保持原版方案）
        public bool showVanillaImplantedBonesOnBody = true;
        // 非 NHT 原版骨骼（颅骨 / 下颌 / 锁骨 / 肱骨 / 桡骨 / 手骨 / 股骨 / 胫骨 / 脚骨等）安装植入物后在身体视图浮现显示（默认关闭）
        public bool showCustomImplantedBonesOnBody = false;
        // NHT 原版器官（心脏 / 肺 / 肾 / 肝 / 胃 / 大脑 / 鼻子）安装植入物后在身体视图浮现显示（默认开启，保持原版方案）
        public bool showVanillaImplantedOrgansOnBody = true;
        // 非 NHT 原版新增器官安装植入物后在身体视图浮现显示（默认关闭）
        public bool showCustomImplantedOrgansOnBody = false;
        // t141：一次性迁移——自动锚定已移除，清掉它当年写进「按小人」的个人发型校准
        public bool hairAnchorCleanupV1;
        // 一次性迁移——修复 HumanlikeDoll.headPart 被含 "Head" 子部位覆盖后，清空旧 hairAutoFix 缓存重新按真实头部计算
        public bool headPartAutoFixCleanupV1;

        /* t141：自动锚定已整个移除。它当年通过 HairTuning.MarkManual/Set 往 hairManualPawns 和
           hairPawnOverrides（"p<id>|scale|ox|oy"）里写过按小人的校准值；这些残留在重置/换发型后
           仍会覆盖种族默认值。这里做一次性迁移：清空按小人的校准与 manual 标记，只保留按种族的。 */
        public void CleanupAnchorLeftovers()
        {
            if (hairAnchorCleanupV1) return;
            hairAnchorCleanupV1 = true;
            int removed = 0;
            try
            {
                if (hairPawnOverrides != null) { removed = hairPawnOverrides.Count; hairPawnOverrides.Clear(); }
                if (hairManualPawns != null) hairManualPawns.Clear();
            }
            catch (Exception) { }
            HairTuning.InvalidateIndex();
            Write();
            Log.Message("[NHT Custom Dolls] cleared " + removed + " per-pawn hair calibration(s) left by the removed auto-anchor.");
        }

        private static bool IsPackageActive(string packageId)
        {
            if (string.IsNullOrEmpty(packageId)) return false;
            try
            {
                List<ModContentPack> mods = LoadedModManager.RunningModsListForReading;
                for (int i = 0; mods != null && i < mods.Count; i++)
                {
                    if (mods[i] != null && string.Equals(mods[i].PackageId, packageId, StringComparison.OrdinalIgnoreCase))
                        return true;
                }
            }
            catch (Exception) { }
            try { return ModsConfig.IsActive(packageId); }
            catch (Exception) { return false; }
        }

        /// <summary>同时检测到 [LFS] UI Rethemed - Inspector Tabs 与 Nice Health Tab - RJW Genitalia 时自动开启一次布局适配，且不覆盖玩家后续手动关闭。</summary>
        public void AutoEnableRjwLayoutIfNeeded()
        {
            if (rjwLayoutAutoOnDone) return;
            if (!IsPackageActive("zoc2k.nicehealthtab.rjwgenitalia")) return;
            if (!IsPackageActive("LazyFridayStudio.UIRethemed.InspectorTabs")) return;
            rjwLayoutAutoOnDone = true;
            if (!rjwLayoutAdapt)
            {
                rjwLayoutAdapt = true;
                Log.Message("[NHT Custom Dolls] auto-enabled rjwLayoutAdapt ([LFS] UI Rethemed - Inspector Tabs + Nice Health Tab - RJW Genitalia detected).");
            }
            Write();
        }

        /// <summary>将全部模组开关恢复默认值，并清空所有覆盖/缓存列表后落盘。</summary>
        public void ResetToDefaults()
        {
            rules = new Dictionary<string, string>();
            hairAutoFix = new List<string>();
            hairSyncPawns = new List<string>();
            hairUnsyncPawns = new List<string>();
            hairManualPawns = new List<string>();
            pawnCustom = new List<string>();
            pawnColor = new List<string>();
            raceSyncCustom = new List<string>();
            raceSyncColor = new List<string>();
            hairPawnOverrides = new List<string>();
            colorOffRaces = new List<string>();
            colorDefaultOnDone = new List<string>();
            vanillaHairOff = new List<string>();
            hairOverrides = new List<string>();
            desatOff = new List<string>();
            desatOn = new List<string>();
            autoCorrectedParts = new List<string>();
            bodyAliasSuffixes = new List<string> { "_YR_Bote" };

            showHairInXray = false;
            debug = false;
            debugLogToFile = true;
            drawAllHairLayers = false;
            desatColorsOn = true;
            tintVanillaHair = true;
            vanillaHairUseEditor = false;
            harHairUseEditor = true;
            harHairTint = true;
            autoFixHair = true;
            enableHairTintOverlay = true;
            enableAddonFollow = true;
            enableHitboxOffset = true;
            autoCorrectFollowParts = false;
            armorIconOffset = true;
            enableColorVariants = true;
            nonHarHairShadow = true;
            rjwLayoutAdapt = false;
            rjwLayoutAutoOnDone = false;
            rjwHairOverChest = true;
            showMissingOutline = true;
            showVanillaImplantedBonesOnBody = true;
            showCustomImplantedBonesOnBody = false;
            showVanillaImplantedOrgansOnBody = true;
            showCustomImplantedOrgansOnBody = false;

            colorDefaultsV5 = true;
            minchoColorFixV1 = true;
            colorFixV2 = true;
            hairAnchorCleanupV1 = true;
            partScaleFixV1 = true;
            headPartAutoFixCleanupV1 = true;
            syncDefaultOnV1 = true;

            HairTuning.InvalidateIndex();
            Desat.InvalidateOverrides();
            Dolls.InvalidateBodyCaches();
            Write();
            AutoEnableRjwLayoutIfNeeded();
        }

        private void MigrateUnsyncPawnsV1()
        {
            try
            {
                Dictionary<string, bool> oldSynced = new Dictionary<string, bool>(StringComparer.Ordinal);
                if (hairSyncPawns != null)
                {
                    for (int i = 0; i < hairSyncPawns.Count; i++)
                    {
                        string s = hairSyncPawns[i];
                        if (!string.IsNullOrEmpty(s)) oldSynced[s] = true;
                    }
                }
                Dictionary<string, bool> unsynced = new Dictionary<string, bool>(StringComparer.Ordinal);
                if (hairUnsyncPawns == null) hairUnsyncPawns = new List<string>();
                for (int i = 0; i < hairUnsyncPawns.Count; i++)
                {
                    string s = hairUnsyncPawns[i];
                    if (!string.IsNullOrEmpty(s)) unsynced[s] = true;
                }
                CollectFlagPawnIdsForUnsync(pawnColor, oldSynced, unsynced);
                CollectFlagPawnIdsForUnsync(pawnCustom, oldSynced, unsynced);
                if (hairPawnOverrides != null)
                {
                    for (int i = 0; i < hairPawnOverrides.Count; i++)
                    {
                        string e = hairPawnOverrides[i];
                        if (string.IsNullOrEmpty(e) || e.Length < 2 || e[0] != 'p') continue;
                        int end = e.IndexOf('#');
                        int bar = e.IndexOf('|');
                        if (end < 0 || (bar >= 0 && bar < end)) end = bar;
                        if (end <= 1) continue;
                        string idStr = e.Substring(1, end - 1);
                        int id;
                        if (int.TryParse(idStr, out id) && !oldSynced.ContainsKey(idStr) && !unsynced.ContainsKey(idStr))
                        {
                            unsynced[idStr] = true;
                            hairUnsyncPawns.Add(idStr);
                        }
                    }
                }
            }
            catch (Exception) { }
        }

        private void CollectFlagPawnIdsForUnsync(List<string> list, Dictionary<string, bool> oldSynced, Dictionary<string, bool> unsynced)
        {
            if (list == null) return;
            for (int i = 0; i < list.Count; i++)
            {
                string e = list[i];
                if (string.IsNullOrEmpty(e)) continue;
                int colon = e.IndexOf(':');
                if (colon <= 0) continue;
                string idStr = e.Substring(0, colon);
                int id;
                if (int.TryParse(idStr, out id) && !oldSynced.ContainsKey(idStr) && !unsynced.ContainsKey(idStr))
                {
                    unsynced[idStr] = true;
                    hairUnsyncPawns.Add(idStr);
                }
            }
        }

        public override void ExposeData()
        {
            Scribe_Collections.Look(ref rules, "rules", LookMode.Value, LookMode.Value);
            Scribe_Values.Look(ref showHairInXray, "showHairInXray", false);
            Scribe_Values.Look(ref debug, "debug", false);
            Scribe_Values.Look(ref debugLogToFile, "debugLogToFile", true);
            Scribe_Values.Look(ref drawAllHairLayers, "drawAllHairLayers", false);
            Scribe_Values.Look(ref desatColorsOn, "desatColorsOn", true);
            Scribe_Values.Look(ref enableHairTintOverlay, "enableHairTintOverlay", true);
            Scribe_Values.Look(ref enableAddonFollow, "enableAddonFollow", true);
            Scribe_Values.Look(ref enableHitboxOffset, "enableHitboxOffset", true);
            Scribe_Values.Look(ref autoCorrectFollowParts, "autoCorrectFollowParts", false);
            Scribe_Values.Look(ref partScaleFixV1, "partScaleFixV1", false);
            Scribe_Collections.Look(ref autoCorrectedParts, "autoCorrectedParts", LookMode.Value);
            if (Scribe.mode == LoadSaveMode.PostLoadInit && autoCorrectedParts == null) autoCorrectedParts = new List<string>();
            Scribe_Values.Look(ref armorIconOffset, "armorIconOffset", true);
            Scribe_Values.Look(ref enableColorVariants, "enableColorVariants", true);
            Scribe_Values.Look(ref nonHarHairShadow, "nonHarHairShadow", true);
            Scribe_Values.Look(ref rjwLayoutAdapt, "rjwLayoutAdapt", false);
            Scribe_Values.Look(ref rjwLayoutAutoOnDone, "rjwLayoutAutoOnDone", false);
            Scribe_Values.Look(ref rjwHairOverChest, "rjwHairOverChest", true);
            Scribe_Values.Look(ref showMissingOutline, "showMissingOutline", true);
            Scribe_Values.Look(ref showVanillaImplantedBonesOnBody, "showVanillaImplantedBonesOnBody", true);
            Scribe_Values.Look(ref showCustomImplantedBonesOnBody, "showCustomImplantedBonesOnBody", false);
            Scribe_Values.Look(ref showVanillaImplantedOrgansOnBody, "showVanillaImplantedOrgansOnBody", true);
            Scribe_Values.Look(ref showCustomImplantedOrgansOnBody, "showCustomImplantedOrgansOnBody", false);
            Scribe_Values.Look(ref hairAnchorCleanupV1, "hairAnchorCleanupV1", false);
            Scribe_Values.Look(ref tintVanillaHair, "tintVanillaHair", true);
            Scribe_Values.Look(ref harHairUseEditor, "harHairUseEditor", true);
            Scribe_Values.Look(ref harHairTint, "harHairTint", true);
            Scribe_Collections.Look(ref hairSyncPawns, "hairSyncPawns", LookMode.Value);
            Scribe_Collections.Look(ref hairUnsyncPawns, "hairUnsyncPawns", LookMode.Value);
            Scribe_Values.Look(ref syncDefaultOnV1, "syncDefaultOnV1", false);
            Scribe_Collections.Look(ref hairManualPawns, "hairManualPawns", LookMode.Value);
            Scribe_Collections.Look(ref pawnCustom, "pawnCustom", LookMode.Value);
            Scribe_Collections.Look(ref pawnColor, "pawnColor", LookMode.Value);
            Scribe_Collections.Look(ref raceSyncCustom, "raceSyncCustom", LookMode.Value);
            Scribe_Collections.Look(ref raceSyncColor, "raceSyncColor", LookMode.Value);
            if (Scribe.mode == LoadSaveMode.PostLoadInit && pawnCustom == null) pawnCustom = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && pawnColor == null) pawnColor = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && raceSyncCustom == null) raceSyncCustom = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && raceSyncColor == null) raceSyncColor = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && hairManualPawns == null) hairManualPawns = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && hairSyncPawns == null) hairSyncPawns = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && hairUnsyncPawns == null) hairUnsyncPawns = new List<string>();
            Scribe_Collections.Look(ref hairPawnOverrides, "hairPawnOverrides", LookMode.Value);
            if (Scribe.mode == LoadSaveMode.PostLoadInit && hairPawnOverrides == null) hairPawnOverrides = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && !syncDefaultOnV1)
            {
                syncDefaultOnV1 = true;
                MigrateUnsyncPawnsV1();
            }
            Scribe_Values.Look(ref autoFixHair, "autoFixHair", true);
            Scribe_Collections.Look(ref hairAutoFix, "hairAutoFix", LookMode.Value);
            Scribe_Values.Look(ref headPartAutoFixCleanupV1, "headPartAutoFixCleanupV1", false);
            if (Scribe.mode == LoadSaveMode.PostLoadInit && hairAutoFix == null) hairAutoFix = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && !headPartAutoFixCleanupV1)
            {
                headPartAutoFixCleanupV1 = true;
                if (hairAutoFix.Count > 0) hairAutoFix.Clear();
            }
            Scribe_Collections.Look(ref colorOffRaces, "colorOffRaces", LookMode.Value);
            Scribe_Values.Look(ref colorDefaultsV5, "colorDefaultsV5", false);
            Scribe_Collections.Look(ref colorDefaultOnDone, "colorDefaultOnDone", LookMode.Value);
            Scribe_Values.Look(ref minchoColorFixV1, "minchoColorFixV1", false);
            Scribe_Values.Look(ref colorFixV2, "colorFixV2", false);
            if (Scribe.mode == LoadSaveMode.PostLoadInit)
            {
                if (colorOffRaces == null) colorOffRaces = new List<string>();
                if (colorDefaultOnDone == null) colorDefaultOnDone = new List<string>();
                // 旧版 bug：每次 PostLoadInit 都无条件把 Mincho_ThingDef 加进 colorOffRaces，
                // 使得 ColorOff(Mincho) 恒真、「色彩显示」永远回不到开。这里只改内存、不 Write()
                if (!minchoColorFixV1)
                {
                    minchoColorFixV1 = true;
                    colorOffRaces.Remove("Mincho_ThingDef");
                }
                // 同样只改内存、不 Write()，标记/开关随下次正常保存一起落盘。
                if (!colorFixV2)
                {
                    colorFixV2 = true;
                    if (!desatColorsOn && !tintVanillaHair)
                    {
                        desatColorsOn = true;
                        tintVanillaHair = true;
                        // t43：一次性提示，同时落一份到调试文件
                        // t47-F5：此刻 Settings 仍为 null，LogDebug 会 return；置标记由 Bootstrap 补发
                        Dolls.PendingColorRestore = true;
                        Dolls.LogDebug("color:restore", "[NHT color] restore desatColorsOn=true (legacy)");
                    }
                }
                // 旧默认表曾把这两族整族写进 colorOffRaces（连身体一起灰），
                // 这里一次性移出；之后玩家手动开关不会被覆盖
                if (!colorDefaultsV5)
                {
                    colorDefaultsV5 = true;
                    colorOffRaces.Remove("Alien_Unicorn");
                    colorOffRaces.Remove("MNRace");
                    colorOffRaces.Remove("Monolyn");
                }
            }
            Scribe_Collections.Look(ref vanillaHairOff, "vanillaHairOff", LookMode.Value);
            Scribe_Collections.Look(ref hairOverrides, "hairOverrides", LookMode.Value);
            if (Scribe.mode == LoadSaveMode.PostLoadInit && vanillaHairOff == null) vanillaHairOff = new List<string>();
            if (Scribe.mode == LoadSaveMode.PostLoadInit && hairOverrides == null) hairOverrides = new List<string>();
            Scribe_Collections.Look(ref desatOff, "desatOff", LookMode.Value);
            Scribe_Collections.Look(ref desatOn, "desatOn", LookMode.Value);
            Scribe_Collections.Look(ref bodyAliasSuffixes, "bodyAliasSuffixes", LookMode.Value);
            if (Scribe.mode == LoadSaveMode.PostLoadInit && (bodyAliasSuffixes == null || bodyAliasSuffixes.Count == 0))
            {
                bodyAliasSuffixes = new List<string> { "_YR_Bote" };
            }
            if (Scribe.mode == LoadSaveMode.PostLoadInit && rules == null)
            {
                rules = new Dictionary<string, string>();
            }
            if (Scribe.mode == LoadSaveMode.PostLoadInit && desatOff == null)
            {
                desatOff = new List<string>();
            }
            if (Scribe.mode == LoadSaveMode.PostLoadInit && desatOn == null)
            {
                desatOn = new List<string>();
            }
            if (Scribe.mode == LoadSaveMode.PostLoadInit)
            {
                HairTuning.InvalidateIndex();
                Desat.InvalidateOverrides();
                Dolls.InvalidateBodyCaches();
            }
            // t43：读档/存档是低频事件，顺手把调试日志缓冲落盘（不依赖 0.5s 节流，
            if ((Scribe.mode == LoadSaveMode.PostLoadInit || Scribe.mode == LoadSaveMode.Saving)
                && Dolls.DbgFile.Enabled)
            {
                try { Dolls.DbgFile.Flush(); }
                catch (Exception) { }
            }
        }
    }
}
