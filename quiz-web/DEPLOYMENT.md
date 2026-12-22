# 上线到 www.ytotsys.xyz/quiz/

目标：**不新增域名、不改 DNS**，继续使用唯一的 `www.ytotsys.xyz`。主站保持原样，答题应用挂在同一个域名的 `/quiz/` 路径下。

最终访问地址：

- 总入口：`https://www.ytotsys.xyz/`（新增「答题现场」方块）
- 答题应用首页：`https://www.ytotsys.xyz/quiz/`
- 主持人登录：`https://www.ytotsys.xyz/quiz/login/`
- 答题者：`https://www.ytotsys.xyz/quiz/play/`

## 原理

```
www.ytotsys.xyz/          ── 现有 Vercel 项目（仓库根目录）──> index.html 门户
www.ytotsys.xyz/quiz/*    ── 根项目的 rewrite 代理 ──> 第二个 Vercel 项目（仓库的 quiz-web/ 目录）
```

- Next.js 需要 Vercel 运行服务端功能（主持人登录、Server Actions），**不能只用 GitHub Pages 静态托管**，所以要在 Vercel 再建一个项目。
- 第二个项目和主站使用**同一个 GitHub 仓库**，只是 Root Directory 设为 `quiz-web`。
- 答题应用已配置 `basePath: '/quiz'`，内部链接、JS/CSS、Server Action 都会自动带 `/quiz/` 前缀。
- 主站根的 `vercel.json` 增加 rewrite，把 `/quiz/*` 代理到第二个项目的 `/quiz/*`。浏览器地址栏始终是 `www.ytotsys.xyz/quiz/...`。

## 1. 上传代码到 GitHub

推荐用 **GitHub Desktop**，比网页逐个上传 50 个文件可靠：

1. 在 GitHub Desktop 选择 **File → Clone repository**，克隆 `jerozsc/attendance`。
2. 本地克隆目录里保留原来的 `gift/`、`houjiao/`、`kq/`、`machine/`、`index.html`、`style.css` 等文件。
3. 把本机的 `quiz-web/` **整个文件夹**复制到克隆目录的根目录，使路径变成 `attendance/quiz-web/`（不要多套一层 `答题/quiz-web`）。
4. 用本机已经改好的 `index.html` 覆盖克隆目录根部的 `index.html`（新增了「答题现场」方块，链接指向 `quiz/`）。
5. 根目录的 `vercel.json` 在本次准备的文件里已经加好 `/quiz` 的 rewrite。等下面第 2 步确认答题项目的 Production URL 后，再核对目标域名（见第 3 步）；如果实际域名不同，替换目标里的 `attendance-quiz.vercel.app`。如果先用了错误的目标域名，原有主站仍能打开，只有 `/quiz/` 暂时不能访问。
6. 确认 **不要上传** `quiz-web/.env.local`、`quiz-web/node_modules`、`quiz-web/.next`、`quiz-web/.npm-cache`、`quiz-web/.artifacts`。`.env.local` 里是真实密钥，绝对不能进 GitHub。`quiz-web/.gitignore` 已经忽略它们，但网页上传方式不会管 `.gitignore`，请自己检查。
7. GitHub Desktop 填写提交说明（如 `Add quiz web app`）→ **Commit to main** → **Push origin**。

网页上传不是不行，但要一个一个建文件夹/上传 50 个文件；只上传 `quiz-web` 和 `index.html` 的改动即可，不要上传 `.env.local`。

## 2. 在 Vercel 建第二个项目（答题应用）

1. 打开 Vercel Dashboard → **Add New → Project**。
2. 选择同一个仓库 `jerozsc/attendance` → Import。
3. **Project Name** 填写 `attendance-quiz`（名字可以不同，后面用它的 Production URL）。
4. 展开 **Root Directory** → 点击 Edit → 选择仓库下的 **`quiz-web`** 文件夹（必须选它）。
5. Framework Preset 应该自动识别为 **Next.js**；Build Command、Output Directory、Install Command 都保留默认值。
6. Node.js Version 选 **22.x**（项目要求 Node.js ≥ 20.9）。
7. 展开 **Environment Variables**，把本机 `quiz-web/.env.local` 中下面 **6 个变量**原样逐个添加（建议 Production 和 Preview 都加）：

   | 变量名 | 值从哪里来 |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | 本机 `quiz-web/.env.local` 的同名行 |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 同名行 |
   | `ADMIN_USERNAME` | 同名行（本机是 `122620`） |
   | `ADMIN_PASSWORD_HASH` | 同名行（点分隔的 scrypt 哈希） |
   | `SESSION_SECRET` | 同名行 |
   | `HOST_DB_SECRET` | 同名行（必须和数据库里 `_is_host` 的 SHA-256 匹配，不要换值） |

   只填等号右边的内容；不要加引号，不要带 `NEXT_PUBLIC_` 到 `SESSION_SECRET` 等密钥上。可以把字段值从 `.env.local` 复制出来，但**不要把 `.env.local` 上传到 GitHub**。
8. 点击 **Deploy**，等构建完成。
9. 在项目页面复制 **Production URL**，例如 `https://attendance-quiz-xxxx.vercel.app`（后面称 `<QUIZ_URL>`，不要在末尾加 `/`）。
10. 先验证第二个项目的独立地址：
   - `https://<QUIZ_URL>/quiz/` 能打开答题应用首页
   - `https://<QUIZ_URL>/quiz/login/` 能打开主持人登录
   - `https://<QUIZ_URL>/quiz/play/` 能打开答题者页面

## 3. 让 www.ytotsys.xyz/quiz/ 代理到第二个项目

在 GitHub 仓库**根目录**编辑 `vercel.json`，改成下面这样。目标项目当前的 Production 域名是 `https://attendance-quiz.vercel.app`；如果你的 Vercel 项目域名不同，把三处 `attendance-quiz.vercel.app` 都换成实际域名（只留域名部分，不要带路径）：

```json
{
  "trailingSlash": true,
  "rewrites": [
    {
      "source": "/quiz",
      "destination": "https://attendance-quiz.vercel.app/quiz/"
    },
    {
      "source": "/quiz/",
      "destination": "https://attendance-quiz.vercel.app/quiz/"
    },
    {
      "source": "/quiz/(.*)",
      "destination": "https://attendance-quiz.vercel.app/quiz/$1"
    }
  ]
}
```

> 需要显式匹配带结尾斜杠的 `/quiz/` 和 `/quiz/login/`：主站启用了 `trailingSlash: true`，只写 `/quiz/:path*` 时不会匹配这些页面地址（会返回主站 Vercel 404）；静态文件 `/quiz/icon.svg` 反而能匹配。上面三条规则覆盖了无斜杠、根路径和任意子路径。

提交并 Push 到 `main`。现有的主站 Vercel 项目会自动重新部署（如果没有自动部署，进现有项目 → Deployments → 最新一次部署右侧菜单 → Redeploy）。

验证：

1. 打开 `https://www.ytotsys.xyz/`，原有内容不变，多出「答题现场」方块。
2. 点击「答题现场」→ 地址变成 `https://www.ytotsys.xyz/quiz/` → 进入答题主页。
3. 电脑主持人：`https://www.ytotsys.xyz/quiz/login/`。
4. 手机答题者：`https://www.ytotsys.xyz/quiz/play/`。
5. 不要混用 `ytotsys.xyz`（没有 www）和 `www.ytotsys.xyz`，主持人登录 Cookie 是主域名绑定的；统一使用 `www.ytotsys.xyz/quiz/...`。

## 4. Supabase 补丁

上线前在 Supabase SQL Editor 运行最新的数据库补丁：

- [20261221009000_prize_gate_and_question_edit.txt](./supabase/migrations/20261221009000_prize_gate_and_question_edit.txt)

这是包含之前全部函数的聚合补丁，重复运行安全。没有这一步，主持人点击「结算本轮」等新按钮会提示缺函数。

## 5. 手机端测试建议

1. 手机和电脑连同一个网络（或都用 4G/5G）打开 `https://www.ytotsys.xyz/quiz/`。
2. 手机点「我是答题者」→ 填部门/姓名/工号 → 进入答题现场。
3. 电脑打开 `https://www.ytotsys.xyz/quiz/login/` → 登录主持人。
4. 主持人添加 2 道题 → 发布 → 手机选择选项 → 公布 → 再发布第二题 → 结算本轮。
5. 检查手机选项是否立即高亮、结算弹窗是否自动弹出且彩带/礼花仍播放、手机横竖屏是否溢出。

## 常见问题

| 现象 | 检查 |
|---|---|
| `www.ytotsys.xyz/quiz/` 404、但 `/quiz/icon.svg` 能开 | 根 rewrite 的 `source` 没匹配带结尾斜杠的页面；改成 `/quiz`、`/quiz/`、`/quiz/(.*)` 三条规则并重新部署主站 |
| `www.ytotsys.xyz/quiz/` 404、静态文件也 404 | 根目录 `vercel.json` 的 rewrite 没提交、目标域名写错、或主站项目没重新部署 |
| 第二个项目 `/quiz/` 白屏/静态资源 404 | Root Directory 是否确实选了 `quiz-web`；确认最新代码里的 `next.config.ts` 有 `basePath: '/quiz'` 和 `trailingSlash: true` |
| 页面能开但提示缺 Supabase 配置 | 第二个 Vercel 项目少加了环境变量；加好后需要 Redeploy |
| 提示数据库尚未初始化/缺函数 | 在 Supabase SQL Editor 运行最新 09000 `.txt` 补丁；新版页面依赖 `prize_configured` 和 `host_update_question` 等新字段/函数，必须先运行它 |
| 登录后跳回首页或跳到 `/login` | 确认部署的是最新代码；旧版硬编码链接已改为遵守 `/quiz` basePath 的写法 |
| 手机端与电脑端地址不同 | 两端都使用 `https://www.ytotsys.xyz/quiz/...`，或者都先用第二个项目的 `https://<QUIZ_URL>/quiz/...` 验证 |
| 主站其他页面坏了 | 只需恢复根 `vercel.json` 的 rewrite 配置并重新部署，`quiz-web/` 是独立目录不会动原有文件 |

## 本次代码改了什么

- 根 `index.html`：新增紫色「答题现场」方块，点击 `quiz/`。
- `next.config.ts`：`basePath: '/quiz'`、`trailingSlash: true`。
- 主持人错误页的硬编码链接改用 `next/link`（自动带 basePath）。
- 答题者退出后的刷新不再跳 `/play`，改为刷新当前地址（保留 `/quiz/play/`）。
- 部署说明已写入本文件，便于以后维护。
