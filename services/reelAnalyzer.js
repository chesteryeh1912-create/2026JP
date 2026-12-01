const { GoogleGenAI } = require('@google/genai');

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err) {
  const msg = String(err && (err.message || err.status || err));
  return msg.includes('503') || msg.includes('429') || msg.includes('UNAVAILABLE') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('overloaded');
}

/**
 * Analyze an Instagram Reel with up to 20 automatic retries on 503/429 high-demand errors.
 */
async function analyzeReelToSpots({ url, title = '', senderId = '' }, maxRetries = 20) {
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in .env');
  }

  const prompt = `
你是一位專業的日本旅遊規劃資料萃取助手。使用者透過 Instagram 私訊傳來一則 Reels：
- Reels 網址: ${url || '無'}
- 影片標題/貼文說明: ${title || '無'}

請從中辨識所有提到的「旅遊景點、餐廳、咖啡廳、逛街地點或體驗活動」，並拆解成 JSON 陣列。
每個物件必須包含以下欄位，務必把影片中有提到的細節與攻略寫清楚：
- name: string (景點名稱，繁體中文)
- city: string (所屬城市，例如 "東京"、"越後湯澤"、"札幌"、"函館"、"青森")
- area: string (所屬生活圈/區域，例如 "東京・淺草"、"澀谷・原宿"、"札幌"、"函館")
- address: string (詳細地址，例如 "東京都台東区浅草2-3-1")
- category: "必訪景點" | "美食咖啡" | "購物逛街" | "夜景體驗"
- duration: number (建議停留小時數，例如 1.5)
- bestTime: "上午" | "下午" | "傍晚" | "晚上"
- openHours: string (營業時間或建議時段，例如 "08:30–17:00")
- transitTip: string (交通方式，例如 "地鐵銀座線淺草站 1 號出口步行 5 分鐘")
- tips: string[] (Reels 提到的詳細攻略重點，2~4 條，例如必吃品項、拍照機位、避坑或預約提醒)
- note: string (一句話總結亮點)
- lat: number (預估緯度)
- lng: number (預估經度)
- source: string (固定格式: "IG Reels 自動匯入")

僅回傳合法 JSON 陣列，不要加任何 Markdown 標記。
  `.trim();

  const modelName = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  let lastError = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: { responseMimeType: 'application/json' }
      });

      const text = response.text || '[]';
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableError(err)) {
        const delayMs = Math.min(3000 + attempt * 1000, 10000);
        console.warn(`[Gemini] Attempt ${attempt}/${maxRetries} hit temporary 503/429. Retrying in ${delayMs}ms...`);
        await sleep(delayMs);
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

module.exports = { analyzeReelToSpots };
