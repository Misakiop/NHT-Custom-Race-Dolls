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
    public static partial class Dolls
    {
        /* t43：独立调试日志文件 Config/NHTCD_Debug.log。
           背景：Player.log 被其它模组的每帧异常栈挤爆，启动约 61 秒就触发 240k 行上限，
           NHTCD 的调试证据随之全丢。这里再开一条文件通道：
           - 启动时文件 >8MB ⇒ 删除旧 .old、把当前文件改名为 NHTCD_Debug.old.log（滚动一代）
           - 运行期累计 >16MB ⇒ 停止写入并追加一条 cap 提示（本会话不再写）
           - StringBuilder 缓冲：>=8KB 或距上次落盘 >=0.5s 才 File.AppendAllText
           - 所有 IO 异常一律吞掉（只 Log.Warning 一次），绝不影响游戏 */
        public static class DbgFile
        {
            private const long RotateBytes = 8L * 1024 * 1024;
            private const long CapBytes = 16L * 1024 * 1024;
            private const int FlushBytes = 8 * 1024;
            private const float FlushInterval = 0.5f;

            private static readonly object Gate = new object();
            private static readonly StringBuilder Buffer = new StringBuilder(16 * 1024);
            private static string filePath;
            private static bool initTried;
            private static bool stopped;      // 写失败 / 超上限 → 本会话不再写
            private static bool capped;
            private static long bytesOnDisk;
            private static float lastFlushAt;

            /* t47-B1：只有 debug 与 debugLogToFile 同时打开才允许碰磁盘。
               之前 CurrentPath / Flush 会先触发 EnsureInit，默认配置（debug=false）下也会建出
               Config/NHTCD_Debug.log，与「debug 关闭不建文件」的承诺矛盾。 */
            public static bool Enabled
            {
                get
                {
                    CustomDollsSettings s = Settings;
                    return s != null && s.debug && s.debugLogToFile;
                }
            }

            // t47-B1：纯路径计算，不再触发 EnsureInit（落盘副作用只应来自 Write/Flush）
            public static string CurrentPath
            {
                get { return System.IO.Path.Combine(GenFilePaths.ConfigFolderPath, "NHTCD_Debug.log"); }
            }

            public static void Write(string line)
            {
                // t47-B1：未启用时直接返回，且不触发 EnsureInit（InitTried 留给真正启用后的第一次写
                if (!Enabled) return;
                if (stopped || line == null) return;
                try
                {
                    lock (Gate)
                    {
                        EnsureInit();
                        if (stopped) return;
                        Buffer.Append(DateTime.Now.ToString("HH:mm:ss.fff")).Append(' ').Append(line).Append('\n');
                        // 8KB 攒批 + 0.5s 节流：每帧调用也只是一次 Append，落盘频率上限 2 次/秒
                        if (Buffer.Length >= FlushBytes || Time.realtimeSinceStartup - lastFlushAt >= FlushInterval)
                            FlushLocked();
                    }
                }
                catch (Exception) { stopped = true; }
            }

            public static void Flush()
            {
                // t47-B1：未启用（或本次会话从未初始化过文件）时直接返回，绝不建文件
                if (!Enabled || !initTried) return;
                try { lock (Gate) { EnsureInit(); FlushLocked(); } }
                catch (Exception) { }
            }

            private static void EnsureInit()
            {
                // t47-B1：未启用就不初始化（不创建/轮转文件、不写 header）
                if (!Enabled) return;
                if (initTried) return;
                initTried = true;
                try
                {
                    filePath = System.IO.Path.Combine(GenFilePaths.ConfigFolderPath, "NHTCD_Debug.log");
                    string old = System.IO.Path.Combine(GenFilePaths.ConfigFolderPath, "NHTCD_Debug.old.log");
                    long len = 0L;
                    if (System.IO.File.Exists(filePath)) len = new System.IO.FileInfo(filePath).Length;
                    if (len > RotateBytes)
                    {
                        try { if (System.IO.File.Exists(old)) System.IO.File.Delete(old); }
                        catch (Exception) { }
                        try { System.IO.File.Move(filePath, old); len = 0L; }
                        catch (Exception) { }
                    }
                    bytesOnDisk = len;
                    lastFlushAt = Time.realtimeSinceStartup;
                    Buffer.Length = 0;
                    CustomDollsSettings s = Settings;
                    // t47-F4：header 打印真实开关状态，不再硬编码 debug=true
                    Buffer.Append("=== NHTCD debug session ").Append(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"))
                        .Append(" debug=").Append(s != null && s.debug)
                        .Append(" debugLogToFile=").Append(s != null && s.debugLogToFile)
                        .Append(" ===\n");
                    Buffer.Append("[NHTCD] settings desatColorsOn=").Append(s == null || s.desatColorsOn)
                        .Append(" tintVanillaHair=").Append(s == null || s.tintVanillaHair)
                        .Append(" harHairTint=").Append(s == null || s.harHairTint)
                        .Append(" nonHarHairShadow=").Append(s == null || s.nonHarHairShadow)
                        .Append(" armorIconOffset=").Append(s == null || s.armorIconOffset)
                        .Append(" showHairInXray=").Append(s != null && s.showHairInXray)
                        .Append(" enableHairTintOverlay=").Append(s == null || s.enableHairTintOverlay)
                        .Append(" enableAddonFollow=").Append(s == null || s.enableAddonFollow)
                        .Append(" enableColorVariants=").Append(s == null || s.enableColorVariants)
                        .Append('\n');
                    FlushLocked();
                }
                catch (Exception e)
                {
                    stopped = true;
                    Log.Warning("[NHTCD] debug file init failed: " + e.GetType().Name + " " + e.Message);
                }
            }

            private static void FlushLocked()
            {
                if (stopped) return;
                lastFlushAt = Time.realtimeSinceStartup;
                if (Buffer.Length == 0) return;
                string text = Buffer.ToString();
                Buffer.Length = 0;
                if (bytesOnDisk >= CapBytes)
                {
                    if (!capped)
                    {
                        capped = true;
                        try
                        {
                            System.IO.File.AppendAllText(filePath, "[NHTCD] debug log cap reached (16MB), stop writing for this session\n");
                        }
                        catch (Exception) { }
                    }
                    stopped = true;
                    return;
                }
                try
                {
                    System.IO.File.AppendAllText(filePath, text);
                    bytesOnDisk += Encoding.UTF8.GetByteCount(text);
                }
                catch (Exception)
                {
                    stopped = true;
                    Log.Warning("[NHTCD] debug file write failed, stop writing for this session");
                }
            }
        }
    }
}
