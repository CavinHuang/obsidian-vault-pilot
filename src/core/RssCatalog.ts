export interface CuratedFeedEntry {
  id: string;
  title: string;
  url: string;
  category: "zh-blog" | "zh-media" | "wechat" | "podcast-zh" | "global-ai";
  desc: string;
}

/**
 * Curated direct Chinese RSS feeds (zero external backend required).
 */
export const CURATED_DIRECT_CHINESE_FEEDS: CuratedFeedEntry[] = [
  {
    id: "ruanyifeng",
    title: "阮一峰的网络日志",
    url: "https://www.ruanyifeng.com/blog/atom.xml",
    category: "zh-blog",
    desc: "科技爱好者周刊与技术长文，长期稳定更新",
  },
  {
    id: "sspai",
    title: "少数派",
    url: "https://sspai.com/feed",
    category: "zh-media",
    desc: "数字生活、效率工具、工作流与高质量评测",
  },
  {
    id: "kexuefm-direct",
    title: "科学空间 (直连)",
    url: "https://kexue.fm/feed",
    category: "zh-blog",
    desc: "苏剑林大模型、数学推导与深度学习深度笔记",
  },
  {
    id: "zhangxinxu",
    title: "张鑫旭的博客",
    url: "https://www.zhangxinxu.com/wordpress/feed/",
    category: "zh-blog",
    desc: "CSS、Web 前端规范与浏览器渲染细节研究",
  },
  {
    id: "cloudwu",
    title: "云风的 BLOG",
    url: "https://blog.codingnow.com/atom.xml",
    category: "zh-blog",
    desc: "游戏引擎架构、C/Lua 系统编程与工程思考",
  },
  {
    id: "meituan-tech",
    title: "美团技术团队",
    url: "https://tech.meituan.com/feed/",
    category: "zh-blog",
    desc: "大规模分布式架构、算法工程与大模型实践",
  },
  {
    id: "coolshell",
    title: "酷壳 CoolShell",
    url: "https://coolshell.cn/feed",
    category: "zh-blog",
    desc: "陈皓系统工程、并发架构与程序员成长经典文库",
  },
  {
    id: "diygod",
    title: "DIYgod",
    url: "https://diygod.cc/feed",
    category: "zh-blog",
    desc: "RSSHub / Follow 作者，独立开发与产品工程",
  },
  {
    id: "appinn",
    title: "小众软件",
    url: "https://feeds.appinn.com/appinns/",
    category: "zh-media",
    desc: "实用独立软件、效率插件与小工具发现",
  },
  {
    id: "douchi",
    title: "椒盐豆豉",
    url: "https://blog.douchi.space/index.xml",
    category: "zh-blog",
    desc: "个人知识管理、效率工具与数字生活随笔",
  },
  {
    id: "36kr",
    title: "36氪",
    url: "https://36kr.com/feed",
    category: "zh-media",
    desc: "科技商业、AI 创投与产业动态快讯",
  },
  {
    id: "ifanr",
    title: "爱范儿",
    url: "https://www.ifanr.com/feed",
    category: "zh-media",
    desc: "消费电子、AI 硬件与数字文化观察",
  },
  {
    id: "gcores",
    title: "机核 GCORES",
    url: "https://www.gcores.com/rss",
    category: "zh-media",
    desc: "游戏设计、数字内容与播客图文专题",
  },
  {
    id: "geekpark",
    title: "极客公园",
    url: "https://www.geekpark.net/rss",
    category: "zh-media",
    desc: "AI 产品观察、创业访谈与前沿硬件动向",
  },
  {
    id: "huxiu",
    title: "虎嗅网",
    url: "https://www.huxiu.com/rss/0.xml",
    category: "zh-media",
    desc: "互联网商业评论与消费科技深度报道",
  },
  {
    id: "v2ex-hot",
    title: "V2EX 最热讨论",
    url: "https://www.v2ex.com/index.xml",
    category: "zh-media",
    desc: "中文开发者社区每日高热技术与工具讨论",
  },
];

/**
 * Curated WeChat Official Accounts & Chinese AI Podcast digests accessed via
 * public read-only catalog (`qiaomu://source/<id>`).
 */
export const CURATED_WECHAT_AND_PODCAST_PRESETS: CuratedFeedEntry[] = [
  {
    id: "wechat-latepost",
    title: "晚点LatePost",
    url: "qiaomu://source/wechat-latepost",
    category: "wechat",
    desc: "微信公众号 · 深度科技商业与 AI 产业一线报道",
  },
  {
    id: "wechat-xinzhiyuan",
    title: "新智元",
    url: "qiaomu://source/wechat-xinzhiyuan",
    category: "wechat",
    desc: "微信公众号 · 每日全球 AI 论文与大模型工业界前沿",
  },
  {
    id: "wechat-kazike",
    title: "数字生命卡兹克",
    url: "qiaomu://source/wechat-kazike",
    category: "wechat",
    desc: "微信公众号 · AIGC、AI Agent 产品实测与创作观察",
  },
  {
    id: "wechat-cyberzen",
    title: "赛博禅心",
    url: "qiaomu://source/wechat-cyberzen",
    category: "wechat",
    desc: "微信公众号 · AI 工具流、提示词工程与技术产品拆解",
  },
  {
    id: "wechat-agentju",
    title: "AGENT橘",
    url: "qiaomu://source/wechat-agentju",
    category: "wechat",
    desc: "微信公众号 · Agentic 工作流与海外一线 AI 实践译介",
  },
  {
    id: "wechat-qiaomu",
    title: "向阳乔木推荐看",
    url: "qiaomu://source/wechat-qiaomu",
    category: "wechat",
    desc: "微信公众号 · 产品设计、AI 编程与信息筛选精选",
  },
  {
    id: "wechat-elsewhere",
    title: "elsewhere别处发生",
    url: "qiaomu://source/wechat-elsewhere",
    category: "wechat",
    desc: "微信公众号 · 数字时代观察、长文思辨与海外文化",
  },
  {
    id: "wechat-zangai",
    title: "葬AI",
    url: "qiaomu://source/wechat-zangai",
    category: "wechat",
    desc: "微信公众号 · AI 行业锐评与产品产品力复盘",
  },
  {
    id: "yuanchaofa",
    title: "袁超发技术博客",
    url: "qiaomu://source/yuanchaofa",
    category: "zh-blog",
    desc: "大模型算法、推理优化与基础设施工程实践",
  },
  {
    id: "lex-zh",
    title: "Lex Fridman · 中文精读",
    url: "qiaomu://source/lex-zh",
    category: "podcast-zh",
    desc: "中文播客精读 · 顶尖 AI 科学家与创始人长谈中文精译",
  },
  {
    id: "allin-zh",
    title: "All-In · 中文精读",
    url: "qiaomu://source/allin-zh",
    category: "podcast-zh",
    desc: "中文播客精读 · 硅谷风险投资与 AI 商业趋势周谈",
  },
  {
    id: "nopriors-zh",
    title: "No Priors · 中文精读",
    url: "qiaomu://source/nopriors-zh",
    category: "podcast-zh",
    desc: "中文播客精读 · Sarah Guo 对话一线 AI 创业公司创始人",
  },
];
