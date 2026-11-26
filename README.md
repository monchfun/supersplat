# SuperSplat Editor（Monch 定制版）

[![上游版本](https://img.shields.io/github/v/release/playcanvas/supersplat)](https://github.com/playcanvas/supersplat/releases)
[![许可证](https://img.shields.io/github/license/monchfun/supersplat)](https://github.com/monchfun/supersplat/blob/main/LICENSE)

这是基于 [PlayCanvas SuperSplat](https://github.com/playcanvas/supersplat) 修改的 3D Gaussian Splat（高斯泼溅）场景查看、编辑、优化与发布工具。项目遵循上游 MIT 许可证；本仓库在保留上游编辑器能力的基础上，增加了面向场景标注与辅助查看的定制功能。

在线体验上游版本：[superspl.at/editor](https://superspl.at/editor)

## 本分支的定制功能

- **场景标注**：在场景中放置持久化标注，并通过侧栏列表查看、定位和管理标注。
- **参考图片叠加**：导入图片作为场景参考，可调整显示状态、透明度和缩放，并随项目保存。
- **相机视角收藏**：保存、应用和删除常用相机视角，便于重复检查场景。
- **扩展相机信息控件**：在相机信息区域提供额外的视图辅助操作。

上述数据会随 `.ssproj` 场景项目序列化保存。该版本是在上游源码基础上维护的独立 fork；上游更新不会自动覆盖此仓库，但手动合并上游更新时，若上游同时修改了相机、文档序列化、工具栏或场景侧栏等相关文件，可能需要解决冲突并重新验证这些功能。

## 本地开发

需要 Node.js 20.19 或更高版本。

```sh
git clone https://github.com/monchfun/supersplat.git
cd supersplat
npm install
npm run develop
```

打开 <http://localhost:3000>。源码变化后会自动重新构建，刷新浏览器即可查看。

常用检查命令：

```sh
npm run lint
npm run lint:locales
npm test
```

## 上游项目

- 上游仓库：[playcanvas/supersplat](https://github.com/playcanvas/supersplat)
- 用户指南：[SuperSplat 使用指南](https://developer.playcanvas.com/user-manual/gaussian-splatting/editing/supersplat/)
- WebMCP 接口说明：[docs/webmcp.md](docs/webmcp.md)
- 开源许可证：[MIT License](LICENSE)

本 fork 与上游保持独立。要同步上游时，先获取 `upstream/main`，再检查冲突并测试后合并；请勿直接强制覆盖本分支。
