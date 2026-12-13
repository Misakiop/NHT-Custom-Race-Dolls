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
public class HairAdjustWindow : Window
{
    private readonly string race;
    private readonly string colorKey;
    private readonly bool isHar;
    /* t23-C4：坐标单位（画布 vs 像素）与「是否 HAR」解耦：
       颜色口径继续用 isHar（harHairTint vs tintVanillaHair），滑块/默认值/文案走 canvasUnits。 */
    private bool canvasUnits;
    private readonly int pawnId;
    private bool RaceWide { get { return HairTuning.SyncPawn(pawnId); } }
    private float scale, ox, oy;
    private bool colorOnState;
    private string partTarget;   // t164：非空 = 滑块控制该部位；null = 发型
    private float partBaseScale = 1f;   // t190：部位在补丁里的默认缩放（width），滑条按绝对值显示
    private HairWarnWindow warn;
    private float lastScale = -999f, lastOx = -999f, lastOy = -999f;

    public override Vector2 InitialSize
    {
        get { return new Vector2(288f, 234f); }
    }

    private float NudgeBtn(Rect r, string label, float v, float step, float min, float max)
    {
        if (Widgets.ButtonText(r, label)) return Mathf.Clamp(v + step, min, max);
        return v;
    }

    public string Race { get { return race; } }

    public override void WindowUpdate()
    {
        base.WindowUpdate();
        try
        {
            if (Event.current == null || Event.current.type != EventType.MouseDown || Event.current.button != 0) return;
            Vector2 mp = Event.current.mousePosition;
            bool inWin = windowRect.Contains(mp);
            bool inWarn = warn != null && warn.windowRect.Contains(mp);
            if (!inWin && !inWarn)
            {
                    // 必须用全局鼠标坐标比较，否则「点在齿轮上」永远判定不到 → 关掉又被同帧重开。
                    if (Bootstrap.GearUnderMouseUI()) return;   // t107：让 DrawHairGear 负责 toggle
                    Close();
                }
        }
        catch (Exception) { }
    }

    public override void PostClose()
    {
        base.PostClose();
        // t23-B：关闭若发生在「齿轮点击」这一帧，记下来，供 DrawHairGear 抑制同帧重开
        try
        {
            if (Event.current != null && Event.current.type == EventType.MouseDown
                && Event.current.button == 0
                && Bootstrap.GearUnderMouseUI())
            {
                Bootstrap.gearCloseFrame = Time.frameCount;
                Bootstrap.gearCloseInGear = true;
            }
        }
        catch (Exception) { }
        if (warn != null) { warn.Close(); warn = null; }
    }

    public override void PostOpen()
    {
        base.PostOpen();
        // t79：窗口跟在齿轮右侧，左下角与齿轮底边对齐，且不遮挡齿
        Rect gLocal = Bootstrap.HairGearRect;
        Rect g = Bootstrap.HairGearScreenUI;
        if (g.width <= 1f || g.height <= 1f) g = Bootstrap.GearInScreen(gLocal);   // 兜底：老路
        if (g.width <= 1f || g.height <= 1f) return;
        float w = windowRect.width, h = windowRect.height;
        float x = g.xMax + 6f;
        float y = g.yMax - h;
        if (x + w > UI.screenWidth) x = g.xMin - 6f - w;   // 右侧放不下就翻到左侧
        if (x < 0f) x = 0f;
        if (y < 0f) y = 0f;
        if (y + h > UI.screenHeight) y = UI.screenHeight - h;
        windowRect = new Rect(x, y, w, h);
        if (Dolls.DebugOn) Log.Message("[NHT gear] window placed gearLocal=" + gLocal + " gearScreen=" + g + " -> " + windowRect + " screen=" + UI.screenWidth + "x" + UI.screenHeight);
    }

    private string Key
    {
        get
        {
            string k = RaceWide || pawnId < 0 ? race : ("p" + pawnId);
            return string.IsNullOrEmpty(partTarget) ? k : (k + "#part:" + partTarget);
        }
    }

    // t185：只有「自动变换」部位（在 AddonFollowDef 里登记过的）才显示「矫正」按钮。
    public bool CanRecorrect
    {
        get { return !string.IsNullOrEmpty(partTarget) && AutoCorrect.HasFollow(partTarget); }
    }

    public HairAdjustWindow(string race, bool isHar, int pawnId)
    {
        this.race = race;
        this.isHar = isHar;
        this.pawnId = pawnId;
        string ck = HairTuning.ColorKey(PawnById(pawnId), race);
        this.colorKey = string.IsNullOrEmpty(ck) ? race : ck;
        // t23-C4：由种族/异种判据算单位，而不是沿用调用方传进来的 isHar
        try { canvasUnits = Bootstrap.CanvasRace(race, PawnById(pawnId)); }
        catch (Exception) { canvasUnits = isHar; }
        forcePause = false;
        absorbInputAroundWindow = false;
        closeOnClickedOutside = true;
        closeOnCancel = true;
        doCloseX = false;
        draggable = true;
        // t189：修掉旧 bug 写进部位条目的发型 scale；开启自动矫正时首次打开自动矫正一次
        try
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st != null && !st.partScaleFixV1)
            {
                st.partScaleFixV1 = true;
                HairTuning.FixPartScalesV1();
                st.Write();
            }
            AutoCorrectFirstOpen();
        }
        catch (Exception) { }
        LoadValues();
    }

    private HairFitDef FindFit()
    {
        // t79：优先按当前娃娃 defName（如 Ratkin_New）查专属 HairFitDef，再回退目标种族/原始种族
        string dollKey = null;
        try
        {
            Pawn p = PawnById(pawnId);
            HumanlikeDoll pd = p != null ? Dolls.Pick(p) : null;
            if (pd != null && !string.IsNullOrEmpty(pd.defName)) dollKey = pd.defName;
        }
        catch (Exception) { }
        string target = Dolls.AliasRace(race);
        string[] keys = new string[] { dollKey, target, race };
        for (int ki = 0; ki < keys.Length; ki++)
        {
            string k = keys[ki];
            if (string.IsNullOrEmpty(k)) continue;
            HairFitDef fallback = null;
            string prim = "NHTCD_HairFit_" + k;
            foreach (HairFitDef f in DefDatabase<HairFitDef>.AllDefsListForReading)
            {
                if (f == null || !string.Equals(f.race, k, StringComparison.OrdinalIgnoreCase)) continue;
                if (string.Equals(f.defName, prim, StringComparison.OrdinalIgnoreCase)) return f;
                if (fallback == null) fallback = f;
            }
            if (fallback != null) return fallback;
        }
        return null;
    }

    private static Pawn PawnById(int id)
    {
        if (id < 0) return null;
        try
        {
            foreach (Pawn p in PawnsFinder.AllMapsWorldAndTemporary_Alive)
                if (p != null && p.thingIDNumber == id) return p;
        }
        catch (Exception) { }
        return null;
    }

    // 代码里对 NivarianHair_LongStraightA 的默认纵向偏移；窗口显示/重置都用它，
    // 保证「没拖过滑条」时显示 -0.23，拖过之后以保存的覆盖值为准（滑块不被锁死）
    private float HairDefDefaultOy(float fallback)
    {
        try
        {
            Pawn p = PawnById(pawnId);
            if (p != null && p.story != null && p.story.hairDef != null
                && p.story.hairDef.defName == "NivarianHair_LongStraightA") return -0.23f;
        }
        catch (Exception) { }
        return fallback;
    }

    private static bool HasOtherSyncedPawnOfRace(string targetRace, int excludePawnId)
    {
        if (string.IsNullOrEmpty(targetRace)) return false;
        try
        {
            foreach (Pawn p in PawnsFinder.AllMapsWorldAndTemporary_Alive)
            {
                if (p == null || p.thingIDNumber == excludePawnId || p.def == null) continue;
                string pk = Dolls.EffectiveRaceKey(p);
                if (!string.Equals(pk, targetRace, StringComparison.Ordinal)) continue;
                if (HairTuning.SyncPawn(p.thingIDNumber)) return true;
            }
        }
        catch (Exception) { }
        return false;
    }

    private static bool HasOtherSyncedPawnOfColorKey(string targetColorKey, int excludePawnId)
    {
        if (string.IsNullOrEmpty(targetColorKey)) return false;
        try
        {
            foreach (Pawn p in PawnsFinder.AllMapsWorldAndTemporary_Alive)
            {
                if (p == null || p.thingIDNumber == excludePawnId || p.def == null) continue;
                if (!HairTuning.SyncPawn(p.thingIDNumber)) continue;
                if (string.Equals(HairTuning.ColorKey(p, p.def.defName), targetColorKey, StringComparison.Ordinal))
                    return true;
            }
        }
        catch (Exception) { }
        return false;
    }

    private void LoadValues()
    {
        float s0, x0, y0;
        bool isPart = !string.IsNullOrEmpty(partTarget);
        if (isPart)
        {
            // 同步与个人严格隔离：未开启「与全族同步」时不回退读取种族同步组覆盖
            bool gotP = HairTuning.TryGet(Key, out s0, out x0, out y0);
            scale = gotP ? s0 : 1f;
            ox = gotP ? x0 : 0f;
            oy = gotP ? y0 : 0f;
            lastScale = scale; lastOx = ox; lastOy = oy;
            partBaseScale = PartTuning.BaseWidth(DefDatabase<DollBodyPartDef>.GetNamedSilentFail(partTarget));
        }
        else
        {
            bool got = HairTuning.TryGet(Key, out s0, out x0, out y0);
            // t23-C4：画布种族的旧 px 残留（|ox|>2 或 scale 越界）不读进滑块，直接清掉回落 Def 值
            if (got && canvasUnits && !HairTuning.ValidHarValues(s0, x0, y0))
            {
                HairTuning.Clear(Key);
                got = false;
                if (Dolls.DebugOn) Log.Message("[NHT hair] dropped invalid override " + Key);
            }
            if (got) { scale = s0; ox = x0; oy = y0; }
            else
            {
                HairFitDef f = FindFit();
                if (canvasUnits)
                {
                    scale = f == null ? 0.78f : f.scale;
                    ox = f == null ? 0f : f.offsetX;
                    oy = HairDefDefaultOy(f == null ? -0.21f : f.offsetY);
                }
                else
                {
                    scale = f == null ? 1f : f.vanillaScale;
                    ox = f == null ? 0f : f.vanillaOffsetX;
                    oy = f == null ? 0f : f.vanillaOffsetY;
                }
            }
            lastScale = scale; lastOx = ox; lastOy = oy;
        }
        // 设置小窗口每次换小人时同步「色彩显示」勾选状态，与 HairTuning.EffectiveColorOn 保持完全同源
        try
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            bool globalDesat = st == null || st.desatColorsOn;
            bool baseOn = !HairTuning.ColorOff(colorKey);
            colorOnState = globalDesat && (RaceWide
                ? HairTuning.GetRaceSyncColor(colorKey, baseOn)
                : HairTuning.GetPawnFlag(st == null ? null : st.pawnColor, pawnId, baseOn));
        }
        catch (Exception) { }
    }

    private void ClearAutoFix()
    {
        try
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st == null || st.hairAutoFix == null) return;
            string dollName = null;
            try
            {
                Pawn pw = PawnById(pawnId);
                HumanlikeDoll pd = pw != null ? Dolls.Pick(pw) : null;
                if (pd != null && !string.IsNullOrEmpty(pd.defName)) dollName = pd.defName;
            }
            catch (Exception) { }
            for (int i = st.hairAutoFix.Count - 1; i >= 0; i--)
            {
                string[] p = (st.hairAutoFix[i] ?? "").Split('|');
                if (p.Length >= 2)
                {
                    string k = p[0] ?? "";
                    bool match = k == race || k.StartsWith(race + "#")
                        || (!string.IsNullOrEmpty(dollName) && (k == dollName || k.StartsWith(dollName + "#")));
                    if (match) st.hairAutoFix.RemoveAt(i);
                }
            }
            st.Write();
        }
        catch (Exception) { }
    }

    private void Flush()
    {
        bool scaleChanged = Mathf.Abs(scale - lastScale) >= 1e-4f;
        bool offChanged = Mathf.Abs(ox - lastOx) >= 1e-4f || Mathf.Abs(oy - lastOy) >= 1e-4f;
        if (!scaleChanged && !offChanged) return;
        lastScale = scale; lastOx = ox; lastOy = oy;
        // t189：部位只拖 X/Y 时不要覆盖缩放；只有缩放滑条动了才写 scale
        if (!string.IsNullOrEmpty(partTarget) && !scaleChanged)
            HairTuning.SetOffset(Key, ox, oy);
        else
            HairTuning.Set(Key, scale, ox, oy);
        if (!string.IsNullOrEmpty(partTarget))
        {
            Dolls.LogDebug("part:flush:" + Key + ":" + scale.ToString("F2") + ":" + ox.ToString("F1") + ":" + oy.ToString("F1"),
                "[NHTCD part] flush key=" + Key + " s=" + scale.ToString("F2") + " x=" + ox.ToString("F1") + " y=" + oy.ToString("F1"));
            float rs, rx, ry;
            bool rb = HairTuning.TryGet(Key, out rs, out rx, out ry);
            int cnt = CustomDollsMod.Settings != null && CustomDollsMod.Settings.hairPawnOverrides != null
                ? CustomDollsMod.Settings.hairPawnOverrides.Count : -1;
            Dolls.LogDebug("part:rb:" + Key + ":" + rb + ":" + cnt,
                "[NHTCD part] readback key=" + Key + " ok=" + rb + " count=" + cnt + " s=" + rs.ToString("F2"));
        }
        if (string.IsNullOrEmpty(partTarget))
        {
            Bootstrap.ResetFitCache();   // 让非 HAR 立即用新值重
            if (pawnId >= 0) HairTuning.MarkManual(pawnId);
            ClearAutoFix();
        }
    }

    // t178：警告窗「全部重置」——只清部位条目（hairOverrides / hairPawnOverrides 里的 <key>#part:），
    // 发型条目保留（发型有单独的「重置」）。清完刷新当前窗口与所有娃娃
    public void ResetAllParts()
    {
        string baseKey = RaceWide || pawnId < 0 ? race : ("p" + pawnId);
        // t195：全部重置 = 发型 + 部位，重置值 = 画布默认值。
        // 同步模式清种族同步组，本人模式只清本人条目（两者已彻底隔离，不会互串）。
        if (RaceWide || pawnId < 0)
        {
            HairTuning.Clear(race);
            HairTuning.ClearPartPrefix(race);
        }
        else
        {
            HairTuning.Clear("p" + pawnId);
            HairTuning.ClearPartPrefix("p" + pawnId);
        }
        if (pawnId >= 0) HairTuning.ClearManual(pawnId);
        ClearAutoFix();
        try
        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st != null && st.autoCorrectedParts != null)
            {
                int m = st.autoCorrectedParts.RemoveAll(s => s != null &&
                    (s.StartsWith(baseKey + "#part:", StringComparison.Ordinal) ||
                     s.StartsWith(race + "#part:", StringComparison.Ordinal)));
                if (m > 0) st.Write();
            }
        }
        catch (Exception) { }
        LoadValues();
        Dolls.Invalidate();
        if (Dolls.DebugOn) Log.Message("[NHTCD part] reset all key=" + baseKey);
    }

    // t184：警告窗「矫正」按钮 = 一次性把当前部位的滑条设成「目标位置 − 基准位置」，
    // 之后绘制只做 base + 滑条，不再叠加任何 live 矫正。重复点同体型幂等（set，不是 add）。
    public void RecorrectNow()
    {
        if (string.IsNullOrEmpty(partTarget)) return;
        try
        {
            Pawn p = PawnById(pawnId);
            if (p == null) return;
            HumanlikeDoll d = Dolls.Pick(p);
            if (d == null) return;
            DollBodyPartDef def = DefDatabase<DollBodyPartDef>.GetNamedSilentFail(partTarget);
            if (def == null) return;
            Vector2 target;
            if (!AutoCorrect.TryTarget(p, def, d, out target)) return;
            PartTuning.Ensure();
            Vector2 basePos = PartTuning.GetPos(def);
            // t190：矫正 = 位置写入 X/Y，同时把缩放重置为部位默认 1.00（不是发型默认）。
            HairTuning.Set(Key, 1f, target.x - basePos.x, target.y - basePos.y);
            CustomDollsSettings st = CustomDollsMod.Settings;
            if (st != null && st.autoCorrectedParts != null && !st.autoCorrectedParts.Contains(Key))
            {
                st.autoCorrectedParts.Add(Key);
                st.Write();
            }
            LoadValues();
            Dolls.Invalidate();
        }
        catch (Exception) { }
    }

    // t189：开启「自动变化部位位置矫正」后，首次打开面板自动矫正一次；已矫正过的部位标记后不再自动触发。
    // t190：自动矫正同样把缩放重置为部位默认 1.00；全部重置会清标记，下次打开重新矫正。
    private void AutoCorrectFirstOpen()
    {
        if (!AutoCorrect.Enabled) return;
        CustomDollsSettings st = CustomDollsMod.Settings;
        if (st == null || st.autoCorrectedParts == null) return;
        Pawn p = PawnById(pawnId);
        if (p == null) return;
        HumanlikeDoll d = Dolls.Pick(p);
        if (d == null) return;
        string baseKey = RaceWide || pawnId < 0 ? race : ("p" + pawnId);
        int n = 0;
        List<DollBodyPartDef> parts = PartList();
        for (int i = 0; i < parts.Count; i++)
        {
            DollBodyPartDef def = parts[i];
            if (def == null || !AutoCorrect.HasFollow(def.defName)) continue;
            string key = baseKey + "#part:" + def.defName;
            if (st.autoCorrectedParts.Contains(key)) continue;
            Vector2 target;
            if (!AutoCorrect.TryTarget(p, def, d, out target)) continue;
            PartTuning.Ensure();
            Vector2 bp = PartTuning.GetPos(def);
            HairTuning.Set(key, 1f, target.x - bp.x, target.y - bp.y);
            st.autoCorrectedParts.Add(key);
            n++;
        }
        if (n > 0) st.Write();
    }

    // t164：部位下拉。宿主 Doll 没有公开 parts，这里用 DefDatabase 按 defName 前缀 <doll>_ 归到当前娃娃；再按贴图名过滤掉头/身/器官/骨骼/四肢等基础部位，保留翅膀/尾巴/耳朵/光环/角/触角
    private string DollName()
    {
        try
        {
            Pawn p = PawnById(pawnId);
            HumanlikeDoll d = p != null ? Dolls.Pick(p) : null;
            if (d == null)
            {
                List<HumanlikeDoll> list = Dolls.ForRace(race);
                if (list != null && list.Count > 0) d = list[0];
            }
            return d != null ? d.defName : null;
        }
        catch (Exception) { return null; }
    }

    private static readonly string[] vanillaBasePrefixes = { "Female", "Male", "Thin", "Fat", "Hulk", "Kid", "Child", "Baby" };
    private static readonly string[] vanillaBaseSuffixes =
    {
        "Torso", "Head", "Neck", "ShoulderLeft", "ShoulderRight",
        "ArmLeft", "ArmRight", "HandLeft", "HandRight",
        "LegLeft", "LegRight", "FeetLeft", "FeetRight", "FootLeft", "FootRight",
        "Pelvis", "Spine", "Ribcage", "Brain", "EyeLeft", "EyeRight",
        "EarLeft", "EarRight", "Nose", "Jaw", "Heart",
        "LungLeft", "LungRight", "KidneyLeft", "KidneyRight", "Liver", "Stomach"
    };

    private static bool IsVanillaBaseDefSuffix(string defName)
    {
        if (string.IsNullOrEmpty(defName)) return false;
        int idx = defName.LastIndexOf('_');
        string tail = idx >= 0 ? defName.Substring(idx + 1) : defName;
        for (int i = 0; i < vanillaBasePrefixes.Length; i++)
        {
            string pre = vanillaBasePrefixes[i];
            if (!tail.StartsWith(pre, StringComparison.Ordinal)) continue;
            string rest = tail.Substring(pre.Length);
            for (int j = 0; j < vanillaBaseSuffixes.Length; j++)
            {
                if (rest == vanillaBaseSuffixes[j]) return true;
            }
        }
        return false;
    }

    // t165：只保留可调整的非基础部位（翅膀/尾巴/耳朵/光环/角/呆毛/触角/头发）；基础器官、骨骼、头/身/四肢默认不列出；灰色副本（_NHTCD_Gray）直接排除
    private static bool IsBasePart(DollBodyPartDef d)
    {
        if (d == null) return true;
        if (!string.IsNullOrEmpty(d.defName) && d.defName.EndsWith("_NHTCD_Gray", StringComparison.OrdinalIgnoreCase)) return true;
        if (d is DollBone || d is DollOrgan) return true;
        if (IsVanillaBaseDefSuffix(d.defName)) return true;
        string n = (PartTuning.TexName(d) ?? d.defName ?? "").ToLowerInvariant();
        // t166：黑名单。只藏器官/头身/四肢/基础耳；翅膀/尾巴/光环/角/呆毛/触角/头发
        // 以及没有这些关键字的自定义装饰全部保留，避免把合法装饰误藏
        if (n.Contains("ear") && !n.Contains("left") && !n.Contains("right")) return true;
        string[] hide = { "head", "torso", "body", "eye", "nose", "brain", "skull", "jaw", "organ", "bone",
                          "arm", "leg", "hand", "foot", "feet", "neck", "pelvis", "kidney", "liver", "lung",
                          "rib", "shoulder", "spine", "stomach", "heart", "intestine" };
        for (int i = 0; i < hide.Length; i++)
            if (n.Contains(hide[i])) return true;
        return false;
    }

    // 面板可控双向覆盖：PanelAdjustExtension.enabled=true 强制加入，false 强制隐藏，未配置时回退默认 !IsBasePart
    private static bool IsPanelSelectable(DollBodyPartDef d)
    {
        if (d == null) return false;
        if (!string.IsNullOrEmpty(d.defName) && d.defName.EndsWith("_NHTCD_Gray", StringComparison.OrdinalIgnoreCase)) return false;
        PanelAdjustExtension e = d.GetModExtension<PanelAdjustExtension>();
        if (e != null) return e.enabled;
        return !IsBasePart(d);
    }

    private List<DollBodyPartDef> PartList()
    {
        List<DollBodyPartDef> list = CollectParts(DollName());
        if (list.Count == 0)
        {
            // 体型/变体娃娃的 defName 可能与部位前缀不同，按种族把所有娃娃再试一次
            List<HumanlikeDoll> all = Dolls.ForRace(race);
            if (all != null)
            {
                for (int i = 0; i < all.Count && list.Count == 0; i++)
                    list = CollectParts(all[i] != null ? all[i].defName : null);
            }
        }
        return list;
    }

    private static List<DollBodyPartDef> CollectParts(string doll)
    {
        List<DollBodyPartDef> list = new List<DollBodyPartDef>();
        if (string.IsNullOrEmpty(doll)) return list;
        string prefix = doll + "_";
        foreach (DollBodyPartDef d in DefDatabase<DollBodyPartDef>.AllDefsListForReading)
        {
            if (d == null || string.IsNullOrEmpty(d.defName)) continue;
            DollBodyPart bp = d as DollBodyPart;
            string partDoll = bp != null ? bp.dollName : null;
            if (!string.IsNullOrEmpty(partDoll))
            {
                if (!string.Equals(partDoll, doll, StringComparison.OrdinalIgnoreCase)) continue;
            }
            else if (!d.defName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
            if (!IsPanelSelectable(d)) continue;
            list.Add(d);
        }
        // t174：按面板里实际显示的名称排序（中文按拼音），同名再按 defName
        // t176：排序键去掉左/右前缀，显示名不变，让左翼/右翼按“翼”挨在一起
        Dictionary<DollBodyPartDef, string> labels = new Dictionary<DollBodyPartDef, string>();
        Dictionary<DollBodyPartDef, string> sortKeys = new Dictionary<DollBodyPartDef, string>();
        for (int i = 0; i < list.Count; i++)
        {
            DollBodyPartDef d = list[i];
            string lb = PartLabel(d.defName);
            labels[d] = string.IsNullOrEmpty(lb) ? (d.defName ?? "") : lb.Trim();
            sortKeys[d] = PartSortKey(labels[d]);
        }
        list.Sort(delegate(DollBodyPartDef a, DollBodyPartDef b)
        {
            string la, lb, ka, kb;
            if (!labels.TryGetValue(a, out la)) la = a.defName ?? "";
            if (!labels.TryGetValue(b, out lb)) lb = b.defName ?? "";
            if (!sortKeys.TryGetValue(a, out ka)) ka = la;
            if (!sortKeys.TryGetValue(b, out kb)) kb = lb;
            int c = string.Compare(ka, kb, StringComparison.CurrentCultureIgnoreCase);
            if (c != 0) return c;
            c = string.Compare(la, lb, StringComparison.CurrentCultureIgnoreCase);
            return c != 0 ? c : string.Compare(a.defName, b.defName, StringComparison.OrdinalIgnoreCase);
        });
        return list;
    }

    // t176：排序用；只去掉显示名开头的左/右（或 Left/Right），不改显示文本
    private static string PartSortKey(string label)
    {
        if (string.IsNullOrEmpty(label)) return "";
        string s = label.Trim();
        if (s.StartsWith("左", StringComparison.Ordinal) || s.StartsWith("右", StringComparison.Ordinal))
            s = s.Substring(1).Trim();
        else if (s.StartsWith("Left ", StringComparison.OrdinalIgnoreCase))
            s = s.Substring(5).Trim();
        else if (s.StartsWith("Right ", StringComparison.OrdinalIgnoreCase))
            s = s.Substring(6).Trim();
        return s;
    }

    // t165：下拉框显示游戏语言名称，不显示 defName / 贴图 id
    private static string PartLabel(string defName)
    {
        DollBodyPartDef d = DefDatabase<DollBodyPartDef>.GetNamedSilentFail(defName);
        // t172：编辑器导出的中/英文名（PartNameExtension）优先，按当前语言取；
        // 其次才用 Def.label（t170 的单一语言回填），最后按贴图关键字猜
        if (d != null)
        {
            PartNameExtension pne = d.GetModExtension<PartNameExtension>();
            if (pne != null)
            {
                // t175：优先 Keyed 翻译（语言补丁可覆盖），失败再回退补丁内嵌的中/英文
                if (!string.IsNullOrEmpty(pne.key))
                {
                    TaggedString tr;
                    if (Translator.TryTranslate(pne.key, out tr) && !string.IsNullOrEmpty(tr.RawText)) return tr.RawText;
                }
                string picked = pne.Pick();
                if (!string.IsNullOrEmpty(picked)) return picked;
            }
            string dl = d.label;
            if (!string.IsNullOrEmpty(dl) && !string.Equals(dl, d.defName, StringComparison.OrdinalIgnoreCase))
                return dl;
        }
        string tex = d != null ? PartTuning.TexName(d) : null;
        string t = (string.IsNullOrEmpty(tex) ? defName : tex) ?? "";
        t = t.ToLowerInvariant();
        if (t.Contains("ear"))
            return T(t.Contains("left") ? "NHTCD_PartEarL" : t.Contains("right") ? "NHTCD_PartEarR" : "NHTCD_PartEar");
        if (t.Contains("wing"))
            return T(t.Contains("left") ? "NHTCD_PartWingL" : t.Contains("right") ? "NHTCD_PartWingR" : "NHTCD_PartWing");
        if (t.Contains("tail")) return T("NHTCD_PartTail");
        if (t.Contains("halo")) return T("NHTCD_PartHalo");
        if (t.Contains("horn")) return T("NHTCD_PartHorn");
        if (t.Contains("ahoge")) return T("NHTCD_PartAhoge");
        if (t.Contains("antenna")) return T("NHTCD_PartAntenna");
        if (t.Contains("hair")) return T("NHTCD_PartHair");
        string n = string.IsNullOrEmpty(tex) ? defName : tex;
        n = n.Replace("Crop_", "");
        string[] dirs = { "_south", "_north", "_east", "_west" };
        for (int i = 0; i < dirs.Length; i++)
            if (n.EndsWith(dirs[i], StringComparison.OrdinalIgnoreCase)) n = n.Substring(0, n.Length - dirs[i].Length);
        return n;
    }

    private static string T(string key)
    {
        return Translator.Translate(key).ToString();
    }

    private void OpenPartMenu()
    {
        List<FloatMenuOption> opts = new List<FloatMenuOption>();
        opts.Add(new FloatMenuOption(Translator.Translate("NHTCD_WinHair").ToString(), delegate
        {
            partTarget = null;
            LoadValues();
        }));
        List<DollBodyPartDef> parts = PartList();
        for (int i = 0; i < parts.Count; i++)
        {
            string def = parts[i].defName;
            string label = PartLabel(def);
            opts.Add(new FloatMenuOption(label, delegate
            {
                partTarget = def;
                LoadValues();
                Dolls.LogDebug("part:sel:" + def + ":" + Key, "[NHTCD part] select " + def + " key=" + Key);
            }));
        }
        Find.WindowStack.Add(new FloatMenu(opts));
    }

    public override void DoWindowContents(Rect inRect)
    {
        Text.Font = GameFont.Small;
        // t85：贴近原版 —— 标题行（左标题、右重置）+ 一条分隔线；不做分区、不精简内容
        // t164：左边目标按钮（发型/部位），中间「位置」，右边重置
        string targetLabel = string.IsNullOrEmpty(partTarget)
            ? Translator.Translate("NHTCD_WinHair").ToString()
            : PartLabel(partTarget);
        // t165：按钮宽度贴合文字，不再固定 112
        float bw = Mathf.Clamp(Text.CalcSize(targetLabel + " ▾").x + 14f, 48f, Mathf.Max(48f, inRect.width - 120f));
        if (Widgets.ButtonText(new Rect(0f, 0f, bw, 22f), targetLabel + " ▾"))
            OpenPartMenu();
        // t177：按钮旁的文字用 Tiny，避免和「位置」标签抢宽度
        GameFont prevFont = Text.Font;
        Text.Font = GameFont.Tiny;
        Widgets.Label(new Rect(bw + 6f, 3f, Mathf.Max(40f, inRect.width - bw - 6f - 58f), 18f),
            Translator.Translate("NHTCD_WinPos").ToString() + " · " + race);
        Text.Font = prevFont;
        if (Widgets.ButtonText(new Rect(inRect.width - 58f, 2f, 52f, 20f), Translator.Translate("NHTCD_WinReset").ToString()))
        {
            if (!string.IsNullOrEmpty(partTarget))
            {
                HairTuning.Clear(Key);
                LoadValues();
                Dolls.Invalidate();
            }
            else
            {
                if (RaceWide || pawnId < 0)
                    HairTuning.Clear(race);
                else
                    HairTuning.Clear("p" + pawnId);
                if (pawnId >= 0) HairTuning.ClearManual(pawnId);
                ClearAutoFix();
                LoadValues();
                Dolls.Invalidate();
            }
        }
        Widgets.DrawLineHorizontal(0f, 26f, inRect.width);
        float y = 32f;

        {
            CustomDollsSettings st0 = CustomDollsMod.Settings;
            bool globalMaster = st0 == null || (canvasUnits ? st0.harHairUseEditor : st0.vanillaHairUseEditor);
            bool master = RaceWide
                ? HairTuning.GetRaceSyncCustom(race, globalMaster)
                : HairTuning.GetPawnFlag(st0 == null ? null : st0.pawnCustom, pawnId, globalMaster);
            bool nm = master;
            nm = NhtUi.Toggle(new Rect(0f, y, inRect.width, 22f), Translator.Translate("NHTCD_WinMaster").ToString(), nm);
            if (nm != master && st0 != null)
            {
                // 同步模式只写本种族同步组 raceSyncCustom，绝不改写全局 harHairUseEditor / vanillaHairUseEditor
                if (RaceWide) HairTuning.SetRaceSyncCustom(race, nm);
                else HairTuning.SetPawnFlag(st0.pawnCustom, pawnId, nm);
                Dolls.Invalidate();
            }
            y += 26f;

            bool rn = RaceWide;
            rn = NhtUi.Toggle(new Rect(0f, y, inRect.width, 22f), Translator.Translate("NHTCD_WinSync").ToString(), rn);
            if (rn != RaceWide)
            {
                CustomDollsSettings stS = CustomDollsMod.Settings;
                if (rn)
                {
                    // 独立 -> 加入「与全族同步」：
                    // 若该种族尚无其他同步成员，则把本人的显式修改（在同步组对应项未设时）平滑提升为同步组值；
                    // 若已有其他同步成员，则直接加入并采纳同步组当前值，不反客为主覆写同步组。
                    if (pawnId >= 0)
                    {
                        bool otherRaceSynced = HasOtherSyncedPawnOfRace(race, pawnId);
                        if (!otherRaceSynced)
                        {
                            float ps, px, py, rs, rx, ry;
                            if (!HairTuning.TryGet(race, out rs, out rx, out ry)
                                && HairTuning.TryGet("p" + pawnId, out ps, out px, out py))
                            {
                                HairTuning.Set(race, ps, px, py);
                            }
                            HairTuning.CopyPartOverrides("p" + pawnId, race, false);
                            bool pCustom, rCustom;
                            if (stS != null && !HairTuning.TryGetRaceSyncCustom(race, out rCustom)
                                && HairTuning.TryGetPawnFlag(stS.pawnCustom, pawnId, out pCustom))
                            {
                                HairTuning.SetRaceSyncCustom(race, pCustom);
                            }
                        }
                        bool otherColorSynced = HasOtherSyncedPawnOfColorKey(colorKey, pawnId);
                        if (!otherColorSynced)
                        {
                            bool pColor, rColor;
                            if (stS != null && !HairTuning.TryGetRaceSyncColor(colorKey, out rColor)
                                && HairTuning.TryGetPawnFlag(stS.pawnColor, pawnId, out pColor))
                            {
                                HairTuning.SetRaceSyncColor(colorKey, pColor);
                            }
                        }
                    }
                    HairTuning.SetSyncPawn(pawnId, true);
                }
                else
                {
                    // 「与全族同步」 -> 退出同步（独立）：
                    // 将当前同步组正在显示的状态快照给本人（仅在需要避免跳变时写入），
                    // 保证脱离瞬间外观零跳变，且此后彻底独立互不干扰。
                    if (pawnId >= 0)
                    {
                        float rs, rx, ry, ps, px, py;
                        if (HairTuning.TryGet(race, out rs, out rx, out ry))
                            HairTuning.Set("p" + pawnId, rs, rx, ry);
                        else if (HairTuning.TryGet("p" + pawnId, out ps, out px, out py))
                            HairTuning.Clear("p" + pawnId);

                        HairTuning.ClearPartPrefix("p" + pawnId);
                        HairTuning.CopyPartOverrides(race, "p" + pawnId, true);

                        if (stS != null)
                        {
                            bool curCustom = HairTuning.GetRaceSyncCustom(race, globalMaster);
                            bool oldPCustom;
                            bool hasPCustom = HairTuning.TryGetPawnFlag(stS.pawnCustom, pawnId, out oldPCustom);
                            if (hasPCustom ? oldPCustom != curCustom : curCustom != globalMaster)
                                HairTuning.SetPawnFlag(stS.pawnCustom, pawnId, curCustom);

                            bool baseColor = !HairTuning.ColorOff(colorKey);
                            bool curColor = HairTuning.GetRaceSyncColor(colorKey, baseColor);
                            bool oldPColor;
                            bool hasPColor = HairTuning.TryGetPawnFlag(stS.pawnColor, pawnId, out oldPColor);
                            if (hasPColor ? oldPColor != curColor : curColor != baseColor)
                                HairTuning.SetPawnFlag(stS.pawnColor, pawnId, curColor);
                        }
                    }
                    HairTuning.SetSyncPawn(pawnId, false);
                }
                LoadValues();
                Dolls.Invalidate();
            }
            y += 26f;
        }

        {
            CustomDollsSettings st = CustomDollsMod.Settings;
            bool globalDesat = st == null || st.desatColorsOn;
            bool baseOn = !HairTuning.ColorOff(colorKey);
            bool colorOn = globalDesat && (RaceWide
                ? HairTuning.GetRaceSyncColor(colorKey, baseOn)
                : HairTuning.GetPawnFlag(st == null ? null : st.pawnColor, pawnId, baseOn));
            bool nc = colorOn;
            this.colorOnState = colorOn;
            nc = NhtUi.Toggle(new Rect(0f, y, inRect.width, 22f), Translator.Translate("NHTCD_WinColor").ToString(), nc);
            if (nc != colorOn && st != null)
            {
                this.colorOnState = nc;
                // 同步模式只写 raceSyncColor（仅影响开启了与全族同步的小人），绝不改写 colorOffRaces 影响未同步小人
                if (RaceWide) HairTuning.SetRaceSyncColor(colorKey, nc);
                else HairTuning.SetPawnFlag(st.pawnColor, pawnId, nc);
                if (nc && !st.desatColorsOn)
                {
                    st.desatColorsOn = true;
                    st.Write();
                }
                Dolls.Invalidate();
            }
            y += 26f;
        }

        y += 6f;
        float sw = inRect.width - 144f;
        // t63：细调。滑块负责粗调，右侧 − / + 每点一次走一个最小刻度；
        // 画布单位步进 0.01，像素单位步进 1px。
        bool isPart = !string.IsNullOrEmpty(partTarget);
        float stepS = 0.01f;
        float stepO = isPart ? 0.5f : (canvasUnits ? 0.01f : 1f);
        // t23-C4：画布单位用 HairFitDef 的合法区间（与 HairTuning.ValidHarValues 一致），
        // t190：部位滑条显示绝对缩放（补丁 width × 倍率），重置为补丁里的默认值。
        float scMin = isPart ? 0.1f : (canvasUnits ? 0.05f : 0.5f);
        float scMax = isPart ? 4f : (canvasUnits ? 3f : 1.8f);
        float ofMin = isPart ? -200f : (canvasUnits ? -2f : -80f);
        float ofMax = isPart ? 200f : (canvasUnits ? 2f : 80f);
        Widgets.Label(new Rect(0f, y, 52f, 20f), Translator.Translate("NHTCD_WinScale").ToString());
        Rect srect = new Rect(54f, y + 2f, sw, 18f);
        float partBase = isPart ? partBaseScale : 1f;
        float shown = isPart ? scale * partBase : scale;
        bool scaleEdited = false;
        if (canvasUnits && !isPart)
        {
            // 画布用对数刻度：0.36 大约在滑块 40% 的位置（线性刻度会紧贴最左边）
            float lr = Mathf.Log(scMax / scMin);
            float t = lr > 0.0001f ? Mathf.Log(Mathf.Clamp(scale, scMin, scMax) / scMin) / lr : 0f;
            float t2 = Widgets.HorizontalSlider(srect, t, 0f, 1f);
            if (Mathf.Abs(t2 - t) > 0.0001f)
            {
                scale = Mathf.Round(scMin * Mathf.Pow(scMax / scMin, t2) * 100f) / 100f;
                shown = scale;
                scaleEdited = true;
            }
        }
        else
        {
            float s2 = Widgets.HorizontalSlider(srect, shown, scMin, scMax);
            if (Mathf.Abs(s2 - shown) > 1e-5f)
            {
                shown = Mathf.Round(s2 * 100f) / 100f;
                scaleEdited = true;
            }
        }
        float nudgedS = NudgeBtn(new Rect(srect.xMax + 2f, y + 2f, 16f, 18f), "-", shown, -stepS, scMin, scMax);
        if (Mathf.Abs(nudgedS - shown) > 1e-6f) { shown = Mathf.Round(nudgedS * 100f) / 100f; scaleEdited = true; }
        nudgedS = NudgeBtn(new Rect(srect.xMax + 20f, y + 2f, 16f, 18f), "+", shown, stepS, scMin, scMax);
        if (Mathf.Abs(nudgedS - shown) > 1e-6f) { shown = Mathf.Round(nudgedS * 100f) / 100f; scaleEdited = true; }
        if (scaleEdited)
        {
            if (isPart) scale = shown / partBase;
            else scale = shown;
        }
        NhtUi.Value(new Rect(inRect.width - 50f, y, 50f, 20f), shown.ToString("F2"));
        y += 26f;

        Widgets.Label(new Rect(0f, y, 52f, 20f), Translator.Translate("NHTCD_WinX").ToString());
        srect = new Rect(54f, y + 2f, sw, 18f);
        float ox2 = Widgets.HorizontalSlider(srect, ox, ofMin, ofMax);
        if (Mathf.Abs(ox2 - ox) > 1e-5f) ox = Mathf.Round(ox2 * 100f) / 100f;
        float oxN = NudgeBtn(new Rect(srect.xMax + 2f, y + 2f, 16f, 18f), "-", ox, -stepO, ofMin, ofMax);
        if (Mathf.Abs(oxN - ox) > 1e-6f) ox = Mathf.Round(oxN * 100f) / 100f;
        oxN = NudgeBtn(new Rect(srect.xMax + 20f, y + 2f, 16f, 18f), "+", ox, stepO, ofMin, ofMax);
        if (Mathf.Abs(oxN - ox) > 1e-6f) ox = Mathf.Round(oxN * 100f) / 100f;
        NhtUi.Value(new Rect(inRect.width - 50f, y, 50f, 20f), isPart ? ox.ToString("F1") : (canvasUnits ? ox.ToString("F2") : (ox.ToString("F0") + "px")));
        y += 26f;

        Widgets.Label(new Rect(0f, y, 52f, 20f), Translator.Translate("NHTCD_WinY").ToString());
        srect = new Rect(54f, y + 2f, sw, 18f);
        float oy2 = Widgets.HorizontalSlider(srect, oy, ofMin, ofMax);
        if (Mathf.Abs(oy2 - oy) > 1e-5f) oy = Mathf.Round(oy2 * 100f) / 100f;
        float oyN = NudgeBtn(new Rect(srect.xMax + 2f, y + 2f, 16f, 18f), "-", oy, -stepO, ofMin, ofMax);
        if (Mathf.Abs(oyN - oy) > 1e-6f) oy = Mathf.Round(oyN * 100f) / 100f;
        oyN = NudgeBtn(new Rect(srect.xMax + 20f, y + 2f, 16f, 18f), "+", oy, stepO, ofMin, ofMax);
        if (Mathf.Abs(oyN - oy) > 1e-6f) oy = Mathf.Round(oyN * 100f) / 100f;
        NhtUi.Value(new Rect(inRect.width - 50f, y, 50f, 20f), isPart ? oy.ToString("F1") : (canvasUnits ? oy.ToString("F2") : (oy.ToString("F0") + "px")));
        y += 26f;

        Flush();

        // t180：警告条在「部位」目标下也保留（用户需要右下角的全部重置）
        if (warn != null && warn.harMode != canvasUnits) { warn.Close(); warn = null; }
        if (warn == null)
        {
            warn = new HairWarnWindow();
            warn.harMode = canvasUnits;
            warn.owner = this;            // t178：全部重置要拿到当前作用域的 key
            Find.WindowStack.Add(warn);
        }
        if (warn != null)
        {
            warn.harMode = canvasUnits;
            warn.partMode = !string.IsNullOrEmpty(partTarget);
            warn.windowRect = new Rect(windowRect.x, windowRect.yMax - 1f, windowRect.width, warn.WinHeight);
        }
    }
}
}
