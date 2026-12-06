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
public class HairWarnWindow : Window
{
    public bool harMode;
    public bool partMode;           // t180：部位目标下也显示警告条与「全部重置
    public HairAdjustWindow owner;   // t178
    private bool resetArmed;
    private int resetArmedAt;
    public float WinHeight { get { return partMode ? 78f : (harMode ? 92f : 140f); } }

    public override Vector2 InitialSize { get { return new Vector2(288f, WinHeight); } }

    protected override float Margin { get { return 0f; } }

    public HairWarnWindow()
    {
        forcePause = false;
        absorbInputAroundWindow = false;
        closeOnCancel = false;
        doCloseX = false;
        draggable = false;
        drawShadow = false;
    }

    public override void DoWindowContents(Rect inRect)
    {
        // 失去主窗口就自己关掉，避免“主窗口关了警告还在且关不掉
        bool ownerAlive = false;
        foreach (Window w in Find.WindowStack.Windows) if (w is HairAdjustWindow) { ownerAlive = true; break; }
        if (!ownerAlive) { Close(); return; }

        Text.Font = GameFont.Tiny;
        GUI.color = new Color(1f, 0.85f, 0.55f);
        string syncLine = Translator.Translate("NHTCD_WarnSync1").ToString() + " " + Translator.Translate("NHTCD_WarnSync2").ToString();
        string moreLine = Translator.Translate("NHTCD_WarnMore").ToString();
        // t180：发型/部位共用同一套排版；句子之间保留空格，交给 Widgets.Label 自动折行。
        string txt;
        if (partMode)
        {
            txt = Translator.Translate("NHTCD_WarnPart").ToString();
        }
        else if (harMode)
        {
            txt = syncLine + " " + moreLine;
        }
        else
        {
            txt = Translator.Translate("NHTCD_WarnCurrent").ToString()
                + " " + Translator.Translate("NHTCD_WarnNonHar").ToString()
                + " " + syncLine + " " + moreLine;
        }
        Widgets.Label(new Rect(4f, 2f, inRect.width - 8f, inRect.height - 28f), txt);
        GUI.color = Color.white;
        Text.Font = GameFont.Small;

        // t178：右下角「全部重置」——第一次点击进入确认态，3 秒内再点才执行；
        // 只清当前作用域（race 或 p<id>）下的所有部位条目，发型条目不动
        if (owner != null)
        {
            if (resetArmed && Find.TickManager.TicksGame - resetArmedAt > 180) resetArmed = false;
            Rect btn = new Rect(inRect.width - 120f, inRect.height - 24f, 116f, 22f);
            // t184：只有开启「自动变化部位位置矫正」且当前选中的是部位时才显示「矫正」按钮；
            // 按钮只做一次性滑条 set，不参与绘制。
            if (AutoCorrect.Enabled && owner.CanRecorrect)
            {
                Rect fix = new Rect(btn.x - 92f, btn.y, 88f, 22f);
                if (Widgets.ButtonText(fix, Translator.Translate("NHTCD_WinRecorrect").ToString()))
                {
                    owner.RecorrectNow();
                    resetArmed = false;
                }
            }
            string btnLabel = resetArmed
                ? Translator.Translate("NHTCD_WinResetAllConfirm").ToString()
                : Translator.Translate("NHTCD_WinResetAll").ToString();
            // t196：二次确认态按钮变红，提示这一下会真的重置。
            if (resetArmed) Widgets.DrawBoxSolid(btn, new Color(0.55f, 0.08f, 0.08f, 0.95f));
            if (Widgets.ButtonText(btn, btnLabel, !resetArmed))
            {
                if (!resetArmed) { resetArmed = true; resetArmedAt = Find.TickManager.TicksGame; }
                else { resetArmed = false; owner.ResetAllParts(); }
            }
        }
    }
}
}
