# 隐形战争 v1.1.0 · 3D 沙盘版

一台 Windows 10/11 x64 电脑做主机，三位玩家用浏览器加入。游戏规则和十回合流程沿用上一版。原作 **isin ，R**。

## 下载与开局

- **[下载安装版 EXE](https://github.com/jiangheliushang23/invisible-war/releases/download/v1.1.0/invisible-war-v1.1.0-win-x64-setup.exe)**，按中文向导安装后，从开始菜单的「隐形战争」打开。仅为当前用户安装。
- **[下载免安装 ZIP](https://github.com/jiangheliushang23/invisible-war/releases/download/v1.1.0/invisible-war-v1.1.0-win-x64.zip)**，完整解压后双击对应的 `.cmd` 文件。

两种版本都自带运行环境。同一 Wi-Fi 或热点选「局域网开局」，不同网络选「异地开局」。一人建房，把同一访问地址和六位房间码发给另外两人。请保持主机窗口打开。异地入口依赖 Cloudflare 临时隧道，网址可能变化。

## 新地图怎么玩

- 点雪山、城堡、市集、峡谷或水车湾，也可直接点地名，所选战区的分兵框会移到最前面。
- 旗色跟随公告，十回合结束后可以切换「最后公告」和「真实结果」。
- 可随时切到平面图。设备无法加载 3D 时会自动切换，已经填好的分兵数会保留。
- 一个人也能打开「3D 沙盘预览」试分兵和查看示例终局，离线可用，不读写存档。

## 从 v1.0.0 升级

在旧主机窗口输入 `Q` 并回车，等它退出。备份旧目录的整个 `data` 文件夹，在新主机首次开局前复制到新游戏目录。安装版可从开始菜单的「隐形战争 · 游戏目录」打开。卸载安装版会保留 `data`。恢复浏览器身份仍需使用原设备、浏览器和访问地址。

安装程序未做代码签名。请从本仓库下载，可用 `SHA256SUMS` 核对安装版、免安装版和独立源码包。实际测试范围见 [Windows 验收记录](https://github.com/jiangheliushang23/invisible-war/blob/v1.1.0/docs/PORTABLE-VALIDATION.md)。

自有代码采用 PolyForm Noncommercial 1.0.0。3D 地形改制自 Kay Lousberg 的 KayKit Medieval Hexagon Pack 1.0（CC0）。完整许可和署名见 `LICENSE`、`NOTICE` 和 `third-party`。
