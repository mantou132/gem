# 更多设置

GemBook 允许在 Markdown 文件的开头添加 `yaml` 格式（称为 `FrontMatter`）的数据，
以设置文档在侧边栏和导航栏中的显示方式。例如：

<!-- biome-ignore format: frontmatter in embedded md is not parsed -->

```md
---
title: 侧边栏标题
description: 页面的描述 # 默认使用第一段文字
sidebarIgnore: true # 不在侧边栏中显示
llmsIgnore: true # 不输出到 llms.txt 和 llms-full.txt

isNav: true # 显示到顶部导航栏
navTitle: 顶部导航栏标题
navOrder: 2 # 顶部导航栏位置

redirect: ./new.md # 如果文档移动或者重命名，可以使用重定向防止链接失效
---

# 标题
```

## 首页 {#home}

启用 [`homeMode`](../002-cli.md#homemode) 后，GemBook 将文档根目录的 `index.md` 或 `README.md` 渲染成首页。
`hero` 设置标题、简介和操作按钮，`features` 设置功能卡片。

为卡片设置 `link` 后，点击整张卡片都能跳转。和 `hero.actions` 一样，`link` 可以是相对首页的 Markdown 路径、
站内路径或外部 URL。相对路径支持锚点，并保留当前文档版本和语言。省略 `link` 时卡片只展示内容。

<gbp-raw src="docs/zh/README.md" range="1-21"></gbp-raw>

## 文件夹设置 {#dir}

对 Markdown 的设置同样适用于文件夹，只需在文件夹中添加 `config.yml` 即可，例如：

<gbp-raw src="docs/zh/guide/config.yml"></gbp-raw>

另外，文件夹还有两个特殊的设置：
- `reverse`：反向[排序](./001-sort.md)，这在写博客时很有用
- `groups`：在不修改目录结构的情况下在侧边栏中将多个文件放在一个组内，没有 `title` 的组直接显示其中的文件

`isNav` 的文件夹是独立的一部分文档，只显示在导航栏中，当前页面在其中时侧边栏只显示该文件夹的文档。

## 完整定义

<gbp-raw src="app/lib/frontmatter.ts"></gbp-raw>
