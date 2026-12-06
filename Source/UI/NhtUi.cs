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
[StaticConstructorOnStartup]
internal static class NhtUi
{
    public static readonly Color Accent = new Color(1f, 0.62f, 0.14f);
    public static readonly Color AccentSoft = new Color(1f, 0.62f, 0.14f, 0.14f);
    public static readonly Color RowHover = new Color(1f, 1f, 1f, 0.06f);
    public static readonly Color Divider = new Color(1f, 1f, 1f, 0.12f);
    public static readonly Color Dim = new Color(0.70f, 0.72f, 0.76f);

    private static Texture2D round;
    private static Texture2D Round
    {
        get
        {
            if (round == null) round = MakeRound(32, 10);
            return round;
        }
    }

    private static Texture2D MakeRound(int size, int radius)
    {
        Texture2D t = new Texture2D(size, size, TextureFormat.ARGB32, false);
        Color[] px = new Color[size * size];
        for (int y = 0; y < size; y++)
        {
            for (int x = 0; x < size; x++)
            {
                float dx = 0f, dy = 0f;
                if (x < radius) dx = radius - x - 0.5f;
                else if (x >= size - radius) dx = x - (size - radius) + 0.5f;
                if (y < radius) dy = radius - y - 0.5f;
                else if (y >= size - radius) dy = y - (size - radius) + 0.5f;
                float d = Mathf.Sqrt(dx * dx + dy * dy);
                px[y * size + x] = new Color(1f, 1f, 1f, Mathf.Clamp01(radius - d + 0.5f));
            }
        }
        t.SetPixels(px);
        t.Apply();
        t.wrapMode = TextureWrapMode.Clamp;
        return t;
    }

    public static void Fill(Rect r, Color c)
    {
        Color old = GUI.color;
        GUI.color = c;
        GUI.DrawTexture(r, Round, ScaleMode.StretchToFill, true, 0f, c, 10f, 0f);
        GUI.color = old;
    }

    public static void Header(Rect r)
    {
        Fill(r, AccentSoft);
        Widgets.DrawBoxSolid(new Rect(r.x + 8f, r.yMax - 1f, r.width - 16f, 1f), Divider);
    }

    public static void Section(Rect r, string key)
    {
        Text.Font = GameFont.Tiny;
        Text.Anchor = TextAnchor.MiddleLeft;
        Color old = GUI.color;
        GUI.color = Dim;
        Widgets.Label(new Rect(r.x + 2f, r.y, r.width - 4f, r.height), Translator.Translate(key).ToString());
        GUI.color = old;
        Text.Anchor = TextAnchor.UpperLeft;
        Text.Font = GameFont.Small;
    }

    public static bool Toggle(Rect r, string label, bool on)
    {
        if (Mouse.IsOver(r)) Widgets.DrawBoxSolid(r, RowHover);
        Rect cb = new Rect(r.x + 2f, r.y + (r.height - 22f) * 0.5f, 22f, 22f);
        // t107：Checkbox 自己会处理点击；再叠加整行 ButtonInvisible 会「点两下 = 没变」，
        // 所以这里只画不点，输入统一交给整行
        Widgets.CheckboxDraw(cb.x, cb.y, on, false, 22f);
        Text.Anchor = TextAnchor.MiddleLeft;
        Widgets.Label(new Rect(cb.xMax + 6f, r.y, r.width - cb.width - 8f, r.height), label);
        Text.Anchor = TextAnchor.UpperLeft;
        if (Widgets.ButtonInvisible(r)) return !on;
        return on;
    }

    public static void Value(Rect r, string text)
    {
        Text.Anchor = TextAnchor.MiddleRight;
        Widgets.Label(r, text);
        Text.Anchor = TextAnchor.UpperLeft;
    }
}
}
