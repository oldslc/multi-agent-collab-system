/**
 * Intent Classifier - 三路意图分类 (direct / task / chat)
 * Extracted from server.js for modularity
 *
 * 分类规则:
 * - "direct": 明确指令，要求立即执行具体操作
 * - "task": 需要多人协作的复杂项目级任务
 * - "chat": 提问、闲聊、征求意见、讨论
 */

// 分类结果缓存 (LRU, 最近100条)
const classificationCache = new Map();
const CACHE_MAX = 100;

/**
 * 兜底正则分类（AI 分类失败时使用）
 * 增强版：覆盖更多场景，减少误判
 */
function fallbackClassify(text) {
  const lower = text.toLowerCase().trim();

  // === 明确的 direct 指令模式 ===
  const directPatterns = [
    // 祈使句开头
    /^(停|暂停|继续|取消|重启|刷新|清空|删除|移除|关闭|打开|切换|停止)/,
    /^(帮我|给我|请|麻烦|劳驾)\s*(看|查|改|删|停|重启|打开|关闭|执行|运行|测试|检查|修复|调试)/,
    // 操作类动词开头
    /^(执行|运行|启动|重启|停止|部署|安装|配置|更新|升级|回滚|备份|恢复|清理|构建|编译)/,
    // 文件/代码操作
    /^(读取|打开|创建|新建|写入|修改|编辑|重命名|移动|复制|粘贴|保存|导出|导入)/,
    // 以感叹号或斜杠开头
    /^[!\/]/,
    // 直接的代码指令
    /^(git|npm|yarn|pip|docker|kubectl|curl|wget|ssh|scp)\s/,
    // 明确要求做某事
    /^(现在|立刻|马上|赶紧|快)\s*(去|来|把|将|给|帮)/,
  ];

  for (const pattern of directPatterns) {
    if (pattern.test(lower)) return 'direct';
  }

  // === 明确的 task 模式 ===
  const taskPatterns = [
    // 项目级描述
    /(开发|搭建|构建|设计|实现|创建).{0,10}(系统|平台|项目|应用|工具|服务|接口|网站|小程序|后台)/,
    /(做一个|写一个|搞一个|整一个|弄一个).{5,}/,
    // 多步骤任务
    /(第一步|首先|然后|接着|最后|步骤)/,
    // 需求描述
    /(需求|功能|模块|组件|页面).{0,10}(要|需要|应该|可以)/,
    // 完整项目
    /(完整的|全套的|从零|从头开始|端到端)/,
  ];

  for (const pattern of taskPatterns) {
    if (pattern.test(text)) return 'task';
  }

  // === 默认走 chat ===
  return 'chat';
}

/**
 * AI 意图分类：判断用户消息是 direct / task / chat
 * 带缓存：相同消息文本直接返回缓存结果
 */
async function classifyUserIntent(text, getAdapterChain, getRecentMessages) {
  // 检查缓存（按文本 hash）
  const cacheKey = text.substring(0, 200).trim().toLowerCase();
  if (classificationCache.has(cacheKey)) {
    return classificationCache.get(cacheKey);
  }

  const recentMsgs = (getRecentMessages(5) || [])
    .map(m => `[${m.agentId}]: ${(m.text || '').substring(0, 100)}`)
    .join('\n');

  const prompt = `你是 Hermes 系统的消息分类器。判断用户消息的意图类型。

最近聊天记录：
${recentMsgs}

用户消息：${text}

返回 JSON（只返回JSON）：
{"intent": "direct"|"task"|"chat", "reason": "一句话理由"}

分类规则：
- "direct"：用户给 Hermes 下达明确指令、要求立即执行具体操作。如"停一下"、"把标题改成红色"、"帮我看看日志"、"重启服务"、"删掉那个文件"、"现在去写xxx"、任何以感叹号开头的指令、任何明确要求 Hermes 做某件事的语句
- "task"：用户提出一个需要多人协作的复杂项目级任务。如"开发一个完整的用户管理系统"、"做一个爬虫项目"、"从零搭建一个xxx平台"
- "chat"：用户在提问、闲聊、征求意见、讨论。如"你们觉得怎么样"、"下一步做什么"、"有什么建议"`;

  try {
    const chain = getAdapterChain();
    if (!chain || chain.adapters.length === 0) return fallbackClassify(text);
    const result = await chain.send(prompt, { maxTokens: 100, temperature: 0, timeout: 30000 });
    const output = result.output || '';
    const jsonMatch = output.match(/\{[\s\S]*?\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (['direct', 'task', 'chat'].includes(parsed.intent)) {
        console.log(`[Intent] 分类结果: ${parsed.intent} (${parsed.reason})`);
        // 写入缓存
        if (classificationCache.size >= CACHE_MAX) {
          const firstKey = classificationCache.keys().next().value;
          classificationCache.delete(firstKey);
        }
        classificationCache.set(cacheKey, parsed.intent);
        return parsed.intent;
      }
    }
  } catch (e) {
    console.error('[Intent] AI分类失败，使用兜底:', e.message);
  }
  return fallbackClassify(text);
}

module.exports = { classifyUserIntent, fallbackClassify };
