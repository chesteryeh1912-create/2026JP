const { GoogleGenAI } = require('@google/genai');

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

/**
 * Analyze an Instagram Reel (caption, title, or URL)
 * and extract structured travel spot cards.
 */
async function analyzeReelToSpots({ url, title = '', senderId = '' }) {
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in .env');
  }

  const prompt = `
你是一位專業的旅遊規劃資料萃取助手。使用者透過 Instagram 私訊傳來一則 Reels：
- Reels 網址: ${url || '無'}
- 影片標題/貼文說明: ${title || '無'}

請從中辨識所有提到的「旅遊景點、餐廳、咖啡廳、逛街地點或體驗活動」，並拆解成 JSON 陣列。
每個物件必須包含以下欄位：
- name: string (景點名稱，繁體中文)
- area: string (所屬生活圈/區域，例如 "淺草/押上"、"澀谷/原宿")
- category: "必訪景點" | "美食咖啡" | "購物逛街" | "夜景體驗"
- duration: number (建議停留小時數，例如 1.5)
- bestTime: "上午" | "下午" | "傍晚" | "晚上"
- note: string (一句話亮點或注意事項)
- lat: number (預估緯度)
- lng: number (預估經度)
- source: string (固定格式: "IG Reels 自動匯入")

僅回傳合法 JSON 陣列，不要加任何 Markdown 標記。
  `.trim();

  const modelName = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  const response = await ai.models.generateContent({
    model: modelName,
    contents: prompt,
    config: {
      responseMimeType: 'application/json'
    }
  });

  const text = response.text || '[]';
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [];
}

module.exports = { analyzeReelToSpots };
