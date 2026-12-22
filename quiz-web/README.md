# 答题现场 · 实时互动问答（网页版）

把原微信小程序「问答系统」的业务逻辑复刻成可在手机浏览器和电脑上使用的 Web 应用：**主持人单账号登录、出题、发布并控制倒计时、公布答案；答题者填写部门/姓名/工号，实时收题、抢答、复活卡、答题记录。**

项目独立放在 `quiz-web/`，原小程序在 `../miniprogram-1/`，未改动。数据库使用 **Supabase Postgres + Auth + Realtime**，应用为 **Next.js 16（App Router）+ TypeScript**，无需常驻 Node 服务或额外 WebSocket 服务器，可直接部署到 Vercel。

## 当前状态（重要）

| 项目 | 状态 |
|---|---|
| 页面、主持人登录、答题流程、数据库函数代码 | 已完成 |
| 规则测试、管理员鉴权测试、数据库函数测试（嵌入式 Postgres） | 全部通过 |
| 桌面/平板/手机 390、320 宽度 UI 验收、倒计时与弹窗交互 | 通过 |
| 主持人登录真实浏览器验收（固定账号 + HttpOnly 会话） | 通过 |
| 把迁移应用到 **你的 Supabase 云项目** | 初始迁移已执行；**还需运行最新 `.txt` 补丁 `20261221008000_device_resume_registration_window_groups.txt`** |
| 开启 Supabase `Anonymous Sign-Ins` | 已开启（`anonymous_users = true`） |
| Vercel 部署 / GitHub 推送 | 代码和步骤已准备，按你的要求未推送、未改动线上 |

云端数据库表和匿名登录已经就绪。最新补丁新增设备自动进入（登记一次后下次免登记）、新一轮开始后关闭新登记（未登记者只读观赛）、题库分组和同组逐题公布限制；同时保留全部通关含复活卡通过者、平分本轮金额、结算广播、初始化重置等全部规则。不会清空题库。

## Supabase 配置与规则更新

### 1. 在 Supabase SQL Editor 运行/更新迁移

打开 Supabase 控制台 → 你的项目 → **SQL Editor** → New query → 把对应文件的**全部内容**粘贴进去并 Run：

- **已经建过表的库（你现在的情况）**：直接运行最新的 [20261221008000_device_resume_registration_window_groups.txt](supabase/migrations/20261221008000_device_resume_registration_window_groups.txt)。这是包含全部最新函数定义的聚合补丁（已含 01000～07000 的最终版）。**必须先运行它再使用新版页面**；旧题会自动归入「默认题组」。文件是 `.txt` 纯文本，整段复制到 SQL Editor 运行即可；重复运行安全。
- **全新数据库**：先运行基础结构 [20261221000000_quiz_schema.sql](supabase/migrations/20261221000000_quiz_schema.sql)，再运行最新的 [20261221008000_device_resume_registration_window_groups.txt](supabase/migrations/20261221008000_device_resume_registration_window_groups.txt)（最新补丁已包含 01000～07000 的最终函数）。

> 首次给旧库添加 `published_at` 字段时，会把当时已有的题目标记为「已发布」（无法追溯历史）；**初始化一次活动后这些标记就会全部清除**，之后所有题库题目都可以重新发布。以后新增的 SQL 补丁统一用 `.txt` 方便复制。

迁移可重复运行（`if not exists` / `create or replace`），不会清空已有数据。完整的首个迁移会创建 5 张表、索引、RLS、Realtime 发布和全部数据库函数。文件里的 `_is_host` 校验值是本机 `.env.local` 中 `HOST_DB_SECRET` 的 SHA-256 摘要，**与当前本机密钥匹配，不要删改**。若你更换密钥，需要同步换成新密钥的摘要：

```powershell
node -e "const c=require('crypto'); console.log(c.createHash('sha256').update(process.argv[1]).digest('hex'))" "<新的HOST_DB_SECRET>"
```

### 2. 匿名登录（已开启，保持开启即可）

Supabase 控制台 → **Authentication → Sign In / Providers**（新版界面在 **Authentication → Providers**）→ 找到 **Anonymous Sign-Ins** → 开启并保存。

这一步只是给「答题者」建立无需手机号/邮箱的 Supabase 会话；**主持人账号不使用 Supabase 邮箱**，仍由应用自己的固定账号和密码登录。不要为此开启任何公开的主持人注册入口。

迁移里的 `notify pgrst, 'reload schema'` 会让新函数立即生效；若仍提示找不到函数，等几秒刷新重试。

## 已实现功能

### 主持人端 `/quiz/host/`（需登录）

- 固定单管理员账号密码登录，**不开放注册**；会话为 HttpOnly、SameSite=Lax 的 HMAC 签名 Cookie，8 小时过期。
- 题库与题组：右侧「题库」按钮打开题库管理，可新建/选择/删除空题组、把题目移动到其他题组、向当前题组添加题目；下方题目列表只显示当前选中的题组，旧题自动归入默认题组。一轮开始后题组归属不可移动，初始化后再调整。
- 添加题目：题目内容 + A–D 四个选项，空选项自动剔除，至少一个有效选项；正确答案必须来自已填写的选项。工具栏「添加题目」会添加到当前选中的题组。
- 删除题目（当前题目使用中禁用，避免活动指向不存在的题）；删除会同时清掉该题答题记录，有确认弹窗。
- 发布题目：**同一时间仅一道当前题、一场全局活动**；发布后数据库按 `now() + duration_seconds` 写入截止时间。**同一轮内每道题只能发布一次**：公布答案后仍不能重复发布，并显示「已发布」标记；**初始化活动后所有已发布标记清空，题库里的题下一轮可以重新发布**。
- 同组逐题公布：每个题组内按题目创建顺序进行。只有该组最靠前的未发布题目可以发布；上一道已发布但尚未公布答案时下一道按钮禁用，公布答案后才开放。数据库同样拒绝跳题发布。
- 题序按**本轮发布顺序**计算：本轮第一道发布的题是第 1 题，第二道是第 2 题；初始化结束后下一轮重新从第 1 题开始，不沿用上一轮的序号。例如题库顺序第 4 题在本轮最先发布，页面也显示第 1 题。
- 设置答题时间：5–120 秒，预设 5/10/15/20/30/60；答题过程中修改只影响下一题。
- 设置本轮金额：输入 0–1,000,000 元（最多两位小数）；本轮任意时候都可以修改，初始化后金额清零，下一轮开始前需重新设置。
- 公布答案：切换到 `reviewing`，答题者才拿到正确答案、各选项人数与占比；同时一次性结算本题复活卡与淘汰状态。
- 按工号设置复活卡：预设 1–5 张或自定义 1–100 张，可给尚未登记的工号预先发放；对已被淘汰的工号发卡会恢复其本轮资格。
- 初始化本场活动：清空本场答题记录和结果，回到等待状态，恢复全部答题者的资格，保留题库、当前时间设置和每人剩余复活卡。
- 结算本轮：初始化按钮右侧的「结算本轮」会写入本轮结算时间，并**向所有答题端实时广播同一个结算弹窗**（之后刷新或进入的答题端也会看到；答题者关闭后仅本机不再显示，主持人再次结算会重新弹出）。只显示**本轮全部通关**的答题者人数以及这些人的部门、姓名、工号。全部通关包括：每题都答对；或某题答错/未作答但使用复活卡通过并坚持到本轮结束。被淘汰、从未参与、或只完成部分题目的人不会出现。弹窗显示本轮金额和每人平分后的金额，带彩带与礼花庆祝动画（anime.js）。初始化或发布下一题会关闭结算弹窗。
- 卡片上显示已作答人数、答对人数、正确率；当前题倒计时大号显示。

### 答题端 `/quiz/play/`

- 匿名会话 + 填写**部门、姓名、工号**（与原小程序一致，不要求邮箱/手机号）。
- 设备自动进入：首次登记时浏览器会保存设备凭证（数据库只存 SHA-256 摘要）。以后刷新、关闭重开、甚至匿名登录过期，只要本机还在会自动恢复原身份，**不用再填一次登记表**。旧版已登记浏览器升级后仍登录着时会自动补发设备凭证。
- 登记窗口：`waiting` 且本轮尚无已发布题目时开放登记；本轮一旦发布题目，未登记访客自动进入**观赛模式**，只能看题/答案/结算，不能作答也不能新登记。主持人初始化开启下一轮后，未登记访客重新可以登记；已登记人员靠设备凭证恢复，不占新登记名额。
- 已登记但换了设备或清过浏览器数据的人：观赛页可点「已登记过？恢复身份」，填写原来的工号、部门、姓名；数据库核对到已登记记录才放行并重新发放设备凭证，全新工号本轮仍会被拒绝（返回观赛等待下一轮）。
- 同一设备如需换另一位答题者，可点右上角「切换答题者」：会清除本机登记和设备凭证并退出当前身份，下一位需重新登记。普通关闭页面不等于切换，下次打开会自动进入当前身份。新设备/清过缓存的旧参与者可在登记开放时用原工号、部门、姓名恢复；开赛后未登记的新访客只能观赛。
- 通过 Supabase Realtime 监听 `activities` 行更新，自动进入答题；实时连接断开时自动切到 2.5 秒轮询，恢复可见时也会刷新。
- **选中即保存且不卡顿**：点击选项后界面**立即高亮并允许继续改选**，保存请求在后台按顺序发送；连续快速点击只保留最后一次，最终数据库草稿与界面一致，刷新页面也不会丢。点「确认提交」则立即把当前选项定为最终答案。
- **到点自动交卷**：只选了选项但没点提交，倒计时到 0 时页面会调用数据库函数，把最后选中的选项自动转为最终答案，并显示「答案已提交」。如果页面当时不在线，主持人公布答案时也会先把所有已保存的草稿转为最终答案。真正「一个选项都没选」才算未作答。
- 每题只能提交一次；提交或自动交卷后只显示「答案已提交」，**公布前不会知道对错**。
- 倒计时以数据库时间为准（服务端时间 + 前端校准展示），到 0 自动锁定提交按钮；服务端同样拒绝超时提交。
- 公布后：正确选项高亮、自己的错选高亮、未选的正确项正常显示；显示人数/百分比进度条；显示本题总人数与答对人数。
- 复活卡规则：每题公布时，**只有答对的人不扣卡**；**答错、或真正未作答（一个选项都没选），都按「未答对」自动扣 1 张复活卡**。如果公布结算时已经没有复活卡，就持久化 `eliminated = true`，失去后续提交资格。只选不提交会在倒计时结束时自动交卷，不算未作答。扣卡和淘汰都在数据库公布答案时一次性完成，刷新页面不会重复扣；答对不扣卡；还有卡的人下一题可以继续作答。主持人预先发给尚未登记工号的复活卡，不会被登记前的公布结算扣走。**使用复活卡通过某题会记入通关记录：结算时该题视同通关，仍可成为全部通关者并参与平分本轮金额。**
- 答题记录弹窗：显示每题选择的选项文本、公布前「等待主持人公布」、公布后对/错；按提交时间排序。

### 安全与一致性（相对原小程序的关键改动）

- **正确答案与题目分离**：`question_keys` 表无任何 RLS 对外可读策略；答题接口在 `reviewing` 之前不返回正确选项或 `is_correct`。
- **发布/公布/重置/发复活卡只经数据库函数**：`host_*` 函数需要 `HOST_DB_SECRET`；该密钥仅存在服务端环境变量，数据库只保存 SHA-256 摘要，不保存原始密钥。
- **答题者不能直接读写表**：只有 `activities` 的 SELECT 授权给 authenticated（Realtime 需要），其余业务表关闭直接权限；答题者只能调用 4 个 RPC。
- **服务端权威判定**：是否超时、是否已提交、是否被淘汰、选项是否有效、是否重复提交，全部在数据库函数内校验；前端隐藏按钮不算权限。
- **并发保护**：活动行锁 + `answers (question_id, participant_id)` 唯一键 + 原子复活卡扣减，防止连点、刷新重复提交和并发公布钻空子。
- **提交后不可知对错**：`my_answer.is_correct` 在公布前返回 `null`；`answers` 表不公开。
- **不用 service_role key**：重操作全部通过带密钥校验的 RPC 完成；Vercel 无需保存 service_role。
- **密码哈希**：管理员密码用 Node `scrypt`（N=32768, r=8, p=1，随机盐）存进 `ADMIN_PASSWORD_HASH`，不保存明文。登录失败有按 IP 的内存限流（5 次/10 分钟，Vercel 多实例下为尽力而为）和固定延迟。

> **关于「项目链接和 key 加密」**：`NEXT_PUBLIC_SUPABASE_URL` 和 `sb_publishable_...` 是 Supabase 给浏览器使用的**公开客户端配置**，必须原样到达浏览器才能工作，哈希/加密后 API 就无法调用；它们本身不是管理密钥。项目里它们只放在被 `.gitignore` 忽略的 `.env.local` / Vercel 环境变量中，没有写进任何会提交的源码。真正敏感的是 `SESSION_SECRET`、`HOST_DB_SECRET`、管理员密码：管理员密码仅以 `scrypt` 哈希存在；`HOST_DB_SECRET` 只以 SHA-256 摘要写入 SQL，原文只在本地 `.env.local` 和你之后配置的 Vercel 环境变量里。绝不提交 `.env.local`。

## 本地运行

要求：Node.js **>= 20.9**（本机开发使用 24.14.1），npm。

依赖已安装，本机 `quiz-web/.env.local` 已生成（包含 Supabase 公开配置、管理员账号 `122620` 的 `scrypt` 密码哈希、随机会话密钥和随机主持人桥接密钥，与 SQL 中的摘要匹配）。**该文件不进入 Git。**

```powershell
cd quiz-web
npm install
npm run dev          # http://localhost:3000/quiz/
```

生产模式：

```powershell
npm run build
npm run start        # http://localhost:3000/quiz/
```

主持人入口：`/quiz/login/`（账号 `122620`，密码为你约定的密码；仓库里不保存明文）。答题者入口：`/quiz/play/`。

### 环境变量说明（`.env.example` 有模板）

| 变量 | 是否保密 | 用途 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | 否（公开配置） | Supabase 项目 URL，客户端需要 |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 否（公开配置） | Supabase 可发布 key；受 RLS/RPC 保护 |
| `ADMIN_USERNAME` | 建议不公开 | 固定主持人账号，本机为 `122620` |
| `ADMIN_PASSWORD_HASH` | 是 | `npm run hash-password -- '密码'` 生成，点分隔 `scrypt.32768.8.1.盐.哈希` |
| `SESSION_SECRET` | **是** | 主持人 Cookie HMAC 签名密钥，≥32 字符随机串 |
| `HOST_DB_SECRET` | **是** | Next.js 服务端调用 `host_*` RPC 的桥接密钥；数据库里只有它的 SHA-256 |

> 密码哈希刻意用**点分隔**而非 `$`：Next.js 会展开 `.env` 中的 `$`，`$` 分隔哈希会损坏（开发中已踩到并修复）。

## 部署到 Vercel（同域名 `/quiz/` 路径）

最终访问 `https://www.ytotsys.xyz/quiz/`，不新增域名、不改 DNS：

- 现有主站项目保持仓库根目录，只把根 `vercel.json` 增加 `/quiz` 的 rewrite；因为主站启用了 `trailingSlash`，规则要显式覆盖 `/quiz`、`/quiz/` 和 `/quiz/(.*)`。
- 用**同一个 GitHub 仓库**再建一个 Vercel 项目，Root Directory 设为 `quiz-web`，部署 Next.js 答题应用。
- 把本机 `.env.local` 中 **6 个变量**加到第二个项目；`.env.local` 绝不上传 GitHub。
- 第二个项目部署成功后，把它的 Production URL 填进根 `vercel.json` 的 rewrite 目标。

完整的复制、GitHub Desktop 上传、Vercel 环境变量、rewrite、手机验收步骤见 **[DEPLOYMENT.md](DEPLOYMENT.md)**。

- `NEXT_PUBLIC_*` 会被打包到浏览器，这是设计使然；**不要**把它们「加密」。
- `SESSION_SECRET`、`HOST_DB_SECRET`、`ADMIN_PASSWORD_HASH` 只配置在服务端，不要加 `NEXT_PUBLIC_` 前缀。
- 如更换 `HOST_DB_SECRET` 或 `SESSION_SECRET`，所有旧会话/主持人桥接失效：前者还要同步更新 SQL 中 `_is_host` 的哈希。
- 在中国大陆访问 Vercel/Supabase 的速度未实测；正式活动前请用实际网络跑一遍双端联调。
- 这次没有改动你的 Vercel、域名或 GitHub 远端配置；按 DEPLOYMENT.md 操作即可。

## 数据库结构

| 表 | 用途 |
|---|---|
| `questions` | 题目与选项（不含正确答案）；`group_id` 所属题组；`published_at` 记录本轮是否已发布，初始化活动时清空 |
| `question_groups` | 题库分组：名称、排序位置；每道题必须属于一个题组 |
| `question_keys` | 每题正确答案，独立 RLS 保护 |
| `activities` | 全局唯一一行（`id = 1`）：`status` waiting/counting/reviewing、当前题、截止时间、时长、公布时间 |
| `participants` | 答题者：`auth_user_id`、工号、部门、姓名、剩余复活卡、是否失去资格 `eliminated` |
| `answers` | 每人每题唯一一条答题记录：选择、对错（未公布不能读）、提交时间、公布时间 |
| `answer_drafts` | 每人每题当前保存的选项草稿（未点提交前）；倒计时结束或公布时转入 `answers` |
| `revive_uses` | 每题每人用复活卡通过的记录，用于结算与通关判断 |
| `participant_devices` | 设备自动进入凭证的 SHA-256 摘要 → 对应答题者；不保存可复用凭证原文 |

对外可调用的数据库函数：

- 答题者（登录态）：`get_play_state()`、`register_participant(..., device_token)`、`resume_participant(device_token)`、`remember_participant(device_token)`、`save_selection(question_id, option)`、`submit_answer(question_id, option)`、`finalize_expired_answer()`、`get_my_history()`
- 服务端主持人桥接：`host_dashboard()`、`host_create_question(..., group_id)`、`host_create_group()`、`host_delete_group()`、`host_set_question_group()`、`host_delete_question()`、`host_publish_question()`、`host_reveal_answer()`、`host_reset_activity()`、`host_set_duration()`、`host_set_revive_cards()`、`host_set_prize_pool()`、`host_settle_round()`

## 测试与验收

```powershell
cd quiz-web
npm test             # 规则(10) + 管理员鉴权 + 数据库规则/权限端到端(7 组，嵌入式 PostgreSQL)
npm run typecheck    # tsc --noEmit
npm run build        # Next 生产构建
```

- `tests/rules.test.mjs`：题目/选项/时间/复活卡边界、倒计时取整、百分比、本轮金额校验与格式化。
- `tests/auth.test.mjs`：scrypt 管理员鉴权、Cookie 会话签名、篡改/过期/换密钥拒绝。
- `tests/database.test.mjs`：使用 `@electric-sql/pglite` 在内存 PostgreSQL 里运行**同一份迁移与 RPC**，覆盖发布/提交/超时/公布/复活卡/淘汰/恢复/重置/换设备重登记/直接越权读取被拒等流程；另覆盖「选中覆盖、到点自动交卷、公布兜底交卷、同一轮已发布不可重发、初始化后清除标记并可重发、题序在新一轮重新从 1 开始、结算只返回全部通关者（含用复活卡通过者）、平分本轮金额、结算状态会广播给答题端、设备凭证自动恢复且只存摘要、开赛后禁止新登记只可观赛、初始化后重新开放登记、题组顺序发布与跳题拦截、同组下一题等上一题公布、结算重置清除结算、旧库升级标记并归入默认题组」等新规则。**这是数据库规则已在 PostgreSQL 语义下验证的依据，但它不是你的云端 Supabase 实例。**
- 使用真实 Chrome（`playwright-core` + 本机 Chrome）的 UI 验收已完成：首页/登录在 1440、390 宽度无横向溢出；主持人、答题中、公布结果在 1440/768/390/320 宽度无溢出、无页面报错；弹窗焦点、Esc 关闭、表单校验、倒计时递减、选项选中/提交按钮启停、统计高亮等交互通过。用网络模拟还验证了「结算状态刷新后答题端自动弹出、关闭后同一结算不重复弹出、主持人再次结算会重新弹出、系统开启减少动态效果时彩带和礼花仍播放」「保存延迟 750ms 时选项仍立即高亮且可继续选择，连续两次点击最终只保存最后一次」「无设备凭证的访客开赛后显示只读观赛页、无登记表单和作答按钮、仍可看题看答案和结算」「有效设备凭证自动恢复原身份不显示登记页」「首次登记自动生成并发送设备凭证」「旧版已登录浏览器自动补发设备凭证」「主持人舞台缩短、右侧题库按钮打开分组管理、切换题组只显示该组题目、后一道题按钮在上一题公布前禁用、桌面和手机弹窗不溢出」。临时夹具页面已从仓库删除，不包含在正式路由里。
- 可选冒烟：`node tests/ui-smoke.mjs`（先 `npm run start -- -p 3100`，并设置 `SMOKE_ADMIN_USERNAME`、`SMOKE_ADMIN_PASSWORD`；不设置则跳过登录部分，不会在仓库里硬编码密码）。

## 与原小程序的差异 / 未迁移

- 原 README 提到但**实际代码里不存在**的功能没有加：点击正确选项查看答对用户列表、编辑已保存题目等。按实际代码为准。
- 原小程序云开发数据不迁移（原计划就是新活动用干净数据库）；微信 OpenID 无法在网页复用，答题者改为匿名 Supabase 会话 + 信息登记。
- 原小程序发题端无鉴权、正确答案提前下发、倒计时/资格前端控制、可重复提交、复活卡并发扣减等问题，网页版都改成数据库端权威校验；这是有意的安全改动，不改变约定业务规则。
- 原 `readyToNextQuestion` / `isActive` 等未真正使用的字段不再保留；网页版用持久化的 `eliminated` 表达资格。
- 原小程序「点击正确选项可查看答对用户列表」在网页版未实现；如你需要名单导出，可以再提。
- 已知限制：答题者身份是**自报**部门/姓名/工号，知道同一组信息的人可在新浏览器接回原记录（仅适合低风险的内部活动）；若用于有奖/高价值场景，需要额外员工身份验证。主持人只能有一个，不支持多管理员并发登录同一账号以外的细粒度权限。

## 目录

```
quiz-web/
├── app/
│   ├── page.tsx              首页（入口、角色选择、说明）
│   ├── login/                主持人登录页 + Server Action
│   ├── host/                 主持人控制台、弹窗、Server Actions
│   ├── play/                 答题端（匿名会话、登记、答题、记录、退出）
│   ├── globals.css           全站样式（响应式、弹窗、Toast 等）
│   └── layout.tsx / icon.svg
├── components/               Brand / Modal / Toast
├── lib/
│   ├── admin.ts             服务端 host_* RPC 客户端
│   ├── admin-core.ts        scrypt 鉴权与签名会话（可单测）
│   ├── admin-auth.ts        server-only Cookie 读取封装
│   ├── rules.ts             纯规则校验与倒计时数学
│   ├── supabase-browser.ts  浏览器 Supabase 客户端
│   ├── types.ts / errors.ts / use-clock.ts
├── supabase/migrations/     数据库迁移（上线前必须在云端执行一次）
├── scripts/hash-password.mjs
├── tests/
└── .env.example
```

## 验收下一步

1. 你（或给我一个有 SQL 权限的入口）在 Supabase 执行迁移并开启 Anonymous Sign-Ins。
2. 在本地用主持人 `122620` 登录 → 添加 2 道题 → 设置复活卡/时间 → 发布 → 用手机/另一个浏览器打开 `/quiz/play/` 登记并答题 → 公布 → 验证统计、答错或未作答自动扣卡、淘汰和刷新持久化 → 初始化。
3. 确认无误后再推 GitHub、在 Vercel 加 6 个环境变量并部署。
