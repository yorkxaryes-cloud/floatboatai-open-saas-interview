# SEO 自动化技术方案（内容发布流水线）

> 目标：**文章发布后自动更新 sitemap、metadata、canonical**，实现"写完即上线、上线即 SEO 就绪"的内容发布流水线。
>
> 适用技术栈：Astro + Starlight（内容站点 / 文档站 / 博客）。
> 前置项：媒体资产治理见 [MEDIA_ASSET_STRATEGY.md](./MEDIA_ASSET_STRATEGY.md)（二者解耦，可独立实施）。

---

## 0. 现状分析：当前系统 SEO 处理方式

### 0.1 系统现状盘点

当前系统由**两套技术体系**组成，SEO 处理能力严重不对称：

**A. 主应用（Wasp 全栈 SPA）**

| 维度 | 现状 | 评价 |
|---|---|---|
| 全局 title/meta | `head.wasp.ts` 静态数组统一输出，**全站占位符**（`Your Open SaaS App`、`your-saas-app.com`） | ❌ 未上线可用 |
| 页面级 SEO | **无任何机制**（无 `useHead`/`document.title`/按页 meta）——登录、注册、账户、演示应用等页面全部继承全局占位符 | ❌ 空白 |
| 预渲染 | `/` 与 `/pricing` 配置 `prerender: true`（构建时生成静态 HTML），但渲染内容同样来自全局占位 head | ⚠️ 机制有、内容无 |
| JSON-LD | 仅落地页内嵌 `SchemaMarkup.tsx`（SoftwareApplication + WebSite），**占位符** | ⚠️ 只有落地页 |
| robots / llms.txt | `robots.txt`（Disallow /account、/admin）、`llms.txt` 已配置 | ✅ 已有 |
| 分析 | Plausible 脚本占位 | ⚠️ 待填 |

**B. 博客/文档站（Astro + Starlight）**

| 维度 | 现状 | 评价 |
|---|---|---|
| title/description | Starlight 内置：由 frontmatter + `site` 自动生成 | ✅ 已有 |
| canonical | Starlight 内置：`site` + 路径自动生成 | ✅ 已有 |
| sitemap | Starlight 内置生成（依赖 `site` 配置，未显式集成 `@astrojs/sitemap`，`lastmod` 为构建期值） | ⚠️ 有但不可定制 |
| OG/Twitter | 自定义 `HeadWithOGImage.astro`：按文章 slug 自动匹配 banner 图生成 og:image（1200×630） | ✅ 较强 |
| keywords / article:tag | 由 frontmatter `keywords`/`tags` 自动生成 meta | ✅ 已有 |
| JSON-LD | 自定义 `BlogPostSchema.astro`：BlogPosting（title/description/date/tags/authors/last_update） | ✅ 已有 |
| 媒体资产 | 视频/动图大文件直接进 Git 仓库（约 81 MB） | ❌ 见 MEDIA_ASSET_STRATEGY |
| 分析/验证 | Plausible + google-site-verification 已配置 | ✅ 已有 |

### 0.2 现状与目标能力的差距

| 目标能力 | 博客现状 | 主应用现状 | 差距结论 |
|---|---|---|---|
| sitemap 自动更新 | ✅ 内置（不可定制 lastmod/过滤） | ❌ 无 sitemap.xml 产物 | 需显式集成 + 定制 + 一致性门禁 |
| metadata 自动更新 | ✅ 已有（frontmatter → meta/OG/JSON-LD） | ❌ 全站占位符 | 博客补强校验；主应用需从零建立 |
| canonical 自动更新 | ✅ Starlight 内置 | ❌ 无 | 主应用需要；博客做一致性校验 |
| 发布流水线 | ❌ 无 CI 门禁 | ❌ 无 | 统一建设 |
| 质量门禁 | ❌ 无（长度/sitemap 数/引用校验） | ❌ 无 | 统一建设 |

> **关键结论**：博客端约 60% 能力已具备，自动化方案是**查漏补缺 + 强校验 + 门禁 + CI**；主应用端几乎空白，方案要**建立整套机制**。

### 0.3 方案结合点：如何结合现状、确保解决问题

方案对现状资产采取"**保留 → 增强 → 新建**"三层策略，逐项对照确保每个问题都被覆盖：

| 现状资产 | 处理策略 | 方案中对应的解决措施（章节） |
|---|---|---|
| Starlight 内置 title/description/canonical | **保留** | §3 在其上补 Schema 强校验；§6 canonical 做一致性校验 |
| Starlight 内置 sitemap | **增强** | §4 显式接入 `@astrojs/sitemap`：可定制过滤、`lastmod` 取 git 时间、补充非 Astro 路由 |
| `HeadWithOGImage.astro` / `BlogPostSchema.astro` | **保留** | §5 统一为 `SEO.astro` 入口，能力迁移，零功能回退 |
| 落地页 `SchemaMarkup.tsx`（主应用） | **增强** | §5 纳入统一配置管理，替换占位符为真实品牌数据 |
| 全局占位 head（主应用 `head.wasp.ts`） | **新建替代** | §5 各页面独立 metadata；占位符替换为真实品牌信息 |
| 主应用无页面级 SEO / 无 sitemap | **新建** | §4/§5/§6 建立按页 title/meta/canonical 机制 |
| robots.txt / llms.txt | **保留** | §8 纳入 CI 一致性检查（不因构建产物变化而丢失） |
| 无 CI 门禁 / 无发布流水线 | **新建** | §7 发布流水线 + §8 四个质量门禁 |

**确保解决问题的闭环机制**（三层保障）：

```
① 源头：frontmatter Schema 强校验 —— 文章不合格连构建都过不了
② 过程：构建期自动生成 sitemap/metadata/canonical —— 无需任何人手工维护
③ 出口：CI 质量门禁 —— sitemap 数量、canonical 规范、资源引用、产物校验，
        任一不符即阻断发布，问题在线上前被拦截
```

> 一句话：**不改变现有技术栈、不推翻已有成果**；在现状基础上补齐缺口，用"强校验 + 自动生成 + 发布门禁"三层保障把"发布后自动更新"固化为工程能力。

---

## 1. 方案目标

1. **元数据单一数据源**：文章 frontmatter 是 title/description/keywords/canonical 的唯一来源，Schema 强校验
2. **构建期自动化**：构建时自动生成 `sitemap.xml`、每页 `metadata`（含 OG/Twitter/JSON-LD）、`canonical`
3. **发布即生效**：文章合并到主干 → CI 构建 → 自动产出全部 SEO 产物 → 部署上线
4. **质量门禁**：sitemap 与内容一致性校验、canonical 校验、外部资源引用校验，不合格阻断发布

## 2. 架构总览

```
┌──────────────┐   ┌───────────────────────────┐   ┌───────────────────────┐
│  内容创作层    │   │        构建层（Astro）       │   │       发布/验证层       │
│              │   │                           │   │                       │
│ 文章 .mdx     │──▶│ frontmatter Schema 校验    │──▶│ 部署到静态托管/CDN     │
│ frontmatter  │   │ metadata 生成 (SEO 组件)    │   │ sitemap.xml 校验       │
│ (title/desc/ │   │ canonical 生成 (site+slug)  │   │ canonical 一致性检查    │
│  keywords)   │   │ sitemap.xml 自动生成        │   │ 外链/资源引用检查        │
│              │   │ JSON-LD 注入                │   │ 构建产物体积审计        │
└──────────────┘   └───────────────────────────┘   └───────────────────────┘
```

## 3. 元数据规范：frontmatter 单一数据源

文章（`.mdx`）的 frontmatter 是全部 SEO 元数据的唯一输入，扩展内容集合 Schema 做强校验（构建即校验，不合格直接失败）：

```ts
// src/content/config.ts 扩展 docs 集合
const blogSchemaResult = blogSchema(context);
return z.object({
  ...blogSchemaResult.shape,
  title: z.string().min(1).max(70),                    // 标题长度门禁（SEO 建议 ≤ 70 字符）
  description: z.string().min(50).max(160),            // 描述长度门禁（50~160 字符）
  keywords: z.array(z.string()).max(10).optional(),    // 关键词数组（≤ 10 个）
  canonical: z.string().url().optional(),              // 显式 canonical 覆盖（缺省自动生成）
  ogImage: z.string().url().optional(),                // 分享图（缺省用站点默认图）
  draft: z.boolean().optional(),                       // 草稿（不参与 sitemap/发布）
  hideFromSitemap: z.boolean().optional(),             // 可选：从 sitemap 排除
});
```

> 效果：从源头保证 metadata 质量，避免"发布后才发现 description 截断/缺失"。

## 4. sitemap 自动生成

接入官方集成 `@astrojs/sitemap`，构建时自动遍历全部路由生成 `sitemap.xml`：

```ts
// astro.config.mjs
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  site: "https://example.com",          // 必须配置：sitemap 与 canonical 的基准
  trailingSlash: "always",              // 与 canonical 策略保持一致
  integrations: [sitemap({
    filter: (page) => !page.includes("/404") && !page.includes("/admin"),
    customPages: [                       // 非 Astro 路由（如登录页）可手动补充
      "https://example.com/login",
    ],
    lastmod: (page) => gitLastModified(page),  // 取文章 git 最后提交时间，而非构建时间
  })],
});
```

**要点**：

- `lastmod` 从 `git log -1 --format=%cI <源文件>` 取真实修改时间，比固定构建时间可信
- 草稿（`draft: true`）与 `hideFromSitemap` 页面构建时排除
- 仅公开页面进 sitemap；需要登录的页面（账户、后台）一律排除
- 多语言站点需配合 `xhtml:link` 生成 hreflang 替代关系（Astro 官方支持）

## 5. metadata 自动生成

Starlight 已基于 frontmatter 生成基础 meta；在此基础上做统一增强，抽一个 SEO 布局组件 `SEO.astro`，在页面 Layout 中一次性注入：

```astro
---
// src/components/SEO.astro —— 接收 frontmatter 派生数据
const { title, description, keywords, canonical, ogImage, jsonLd } = Astro.props;
---
<title>{title}</title>
<meta name="description" content={description} />
<meta name="keywords" content={keywords?.join(",")} />
<link rel="canonical" href={canonical} />

<meta property="og:type" content="article" />
<meta property="og:title" content={title} />
<meta property="og:description" content={description} />
<meta property="og:url" content={canonical} />
<meta property="og:image" content={ogImage} />

<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content={title} />
<meta name="twitter:description" content={description} />
<meta name="twitter:image" content={ogImage} />

<script type="application/ld+json" set:html={JSON.stringify(jsonLd)} />
```

**JSON-LD 结构化数据**（`BlogPosting`，由 frontmatter 自动生成）：

```json
{
  "@context": "https://schema.org",
  "@type": "BlogPosting",
  "headline": "<title>",
  "description": "<description>",
  "datePublished": "<frontmatter.date>",
  "dateModified": "<git 最后提交时间>",
  "author": { "@type": "Person", "name": "<frontmatter.author>" },
  "mainEntityOfPage": "<canonical>",
  "image": "<ogImage>"
}
```

**要点**：

- `datePublished` 取 frontmatter 发布日期；`dateModified` 取 git 提交时间，均自动
- 全站统一 `SEO.astro`，新增文章**零额外工作**获得完整 metadata
- 站点级 JSON-LD（`WebSite` + `SearchAction`）在根 Layout 注入一次，全局生效

## 6. canonical 自动生成

策略：**无参、无 hash、纯站点路径**，保证同一内容只有一个权威 URL：

```ts
// src/utils/canonical.ts
export function buildCanonical(pathname: string, override?: string): string {
  if (override) return override;                       // 显式覆盖优先（如转载原文链接）
  const SITE = "https://example.com";
  const clean = pathname.split("?")[0].split("#")[0];  // 去查询参数与 hash
  const path = clean === "/" ? "/" : clean.replace(/\/+$/, "") + "/"; // 与 trailingSlash: always 一致
  return `${SITE}${path}`;
}
```

**一致性要求（纳入 CI 校验）**：

- 协议统一 `https`、域名统一无 `www`；站点内链接/OG 全部使用同一规范
- `trailingSlash` 全站一致（本项目已配置 `always`）
- 历史旧路径用 Astro `redirects` 或 CDN 规则做 301 到 canonical
- URL 变体（`?utm_*`、`#anchor`、大小写差异）一律不产生独立 canonical

## 7. 发布流水线（CI/CD）

GitHub Actions 一条流水线，从合并到上线全自动：

```yaml
# .github/workflows/publish.yml
name: Publish Blog
on:
  push:
    branches: [main]
    paths: ["blog/**", ".github/**"]

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0          # 需要 git 历史以计算 lastmod
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci && npm run build   # 构建：frontmatter 校验 + sitemap + metadata + canonical + JSON-LD
      # ── 质量门禁（任一失败即阻断发布）──
      - run: node scripts/verify-sitemap.mjs      # sitemap URL 数 == 公开文章数 + 静态页数
      - run: node scripts/verify-canonical.mjs    # 全站 canonical 无重复、无参数、与 site 一致
      - run: node scripts/verify-assets.mjs       # 文章引用的媒体全部指向 CDN，且 HEAD 200
      - run: npx astro check                      # 类型/内容集合校验
      # ── 部署 ──
      - run: npm run deploy                        # 静态托管（Vercel/Netlify/Cloudflare Pages/S3+CF）
      # ── 通知与复核 ──
      - run: node scripts/notify.mjs               # 通知发布成功 + 输出 sitemap 摘要
```

**配套机制**：

- **PR 预览**：每次 PR 自动生成预览站（Vercel/Netlify/Cloudflare Pages 原生支持），编辑在合并前即可检查 metadata/canonical 效果
- **分支门禁**：main 分支保护要求 PR 通过全部检查才能合并
- **调度兜底**：可选每日 cron 检查线上 sitemap 与仓库内容一致性，防止部署异常静默失败

## 8. 质量门禁汇总

| 门禁 | 检查内容 | 失败动作 |
|---|---|---|
| frontmatter Schema | title/description 长度、keywords 数量、字段缺失 | 构建失败 |
| sitemap 一致性 | `sitemap.xml` URL 数 == 公开文章数 + 静态页数 | 阻断发布 |
| canonical 校验 | 无重复 canonical、无参数污染、协议/域名/trailing slash 规范 | 阻断发布 |
| 资源引用校验 | 全部媒体引用为 CDN URL 且可达（HEAD 200） | 阻断发布 |
| astro check | 内容集合、组件类型正确 | 阻断发布 |

## 9. 实施步骤（分阶段）

| 阶段 | 内容 | 产出 |
|---|---|---|
| **P1 元数据规范** | 扩展 content Schema（长度/必填校验）；新建 `SEO.astro` 统一注入 | 全站 metadata 由 frontmatter 驱动 |
| **P2 sitemap/canonical** | 接入 `@astrojs/sitemap`；`buildCanonical` 工具；trailing slash/域名策略统一 | `sitemap.xml` 与 canonical 全自动 |
| **P3 流水线** | GitHub Actions 发布流水线 + PR 预览 + 分支保护 | 合并即上线，上线即 SEO 就绪 |
| **P4 门禁与监控** | 验证脚本接入 CI；可选 cron 巡检 | 质量问题发布前拦截 |

## 10. 验收标准

1. 新增一篇文章（仅写 `.mdx` + 提交），无需任何手工操作：
   - `sitemap.xml` 自动包含该文章（含正确 `lastmod`）
   - 文章页自动出现正确的 `<title>` / `<meta description>` / `<meta keywords>` / OG / Twitter / JSON-LD
   - 页面 `<link rel="canonical">` 与站点规范 URL 一致
2. 修改文章内容后重新发布，`lastmod` / `dateModified` 自动更新
3. 错误场景被拦截：description 超长 / sitemap 数量不符 / 引用本地大文件 → 发布被阻断并报错
4. 全站 sitemap 与 canonical 无重复、无参数污染，抽查 URL 全部 200

## 11. 风险与注意事项

- **域名依赖**：sitemap/canonical 全部依赖 `site` 域名配置；域名变更时需全局复核并做好 301
- **CDN 缓存**：页面发布后旧缓存可能短暂存在，需配置合理的 Cache-Control 与 CDN 刷新策略
- **历史 redirect**：旧 URL 的 301 映射需要持续维护，避免死链累积
- **门禁误伤**：sitemap 数量校验在"删除文章"场景也要正确（以源文件清单为准，而非线上状态）
