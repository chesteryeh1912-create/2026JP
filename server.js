require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const { analyzeReelToSpots } = require('./services/reelAnalyzer');
const { recommendDayForSpot } = require('./services/itineraryRecommender');

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

app.use(
  express.json({
    verify: (req, res, buf) => {
      req.rawBody = buf;
    }
  })
);

const DATA_FILE = path.join(__dirname, 'data.json');

const DEFAULT_12_DAYS = [
  { id: 'day_1', city: '東京', label: '東京・大宮', lat: 35.6812, lng: 139.7671, spots: [] },
  { id: 'day_2', city: '東京', label: '東京・大宮', lat: 35.6812, lng: 139.7671, spots: [] },
  { id: 'day_3', city: '越後湯澤', label: '越後湯澤', lat: 36.9358, lng: 138.8094, spots: [] },
  { id: 'day_4', city: '札幌', label: '札幌', lat: 43.0618, lng: 141.3545, spots: [] },
  { id: 'day_5', city: '札幌', label: '札幌', lat: 43.0618, lng: 141.3545, spots: [] },
  { id: 'day_6', city: '函館', label: '函館', lat: 41.7687, lng: 140.7288, spots: [] },
  { id: 'day_7', city: '函館', label: '函館', lat: 41.7687, lng: 140.7288, spots: [] },
  { id: 'day_8', city: '青森', label: '青森', lat: 40.8222, lng: 140.7474, spots: [] },
  { id: 'day_9', city: '東京', label: '東京', lat: 35.6812, lng: 139.7671, spots: [] },
  { id: 'day_10', city: '東京', label: '東京', lat: 35.6812, lng: 139.7671, spots: [] },
  { id: 'day_11', city: '東京', label: '東京', lat: 35.6812, lng: 139.7671, spots: [] },
  { id: 'day_12', city: '東京', label: '東京', lat: 35.6812, lng: 139.7671, spots: [] }
];

function loadDb() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.days) && parsed.days.length >= 12) {
        return parsed;
      }
    }
  } catch (e) {}
  return {
    items: [],
    days: JSON.parse(JSON.stringify(DEFAULT_12_DAYS)),
    recentWebhooks: []
  };
}

let db = loadDb();

function saveDb() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch (e) {}
}

function verifyMetaSignature(req) {
  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret) return true;
  const signature = req.headers['x-hub-signature-256'];
  if (!signature) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch (e) {
    return false;
  }
}

async function sendIgReply(recipientIgsid, text) {
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token || !recipientIgsid) return;
  try {
    await fetch('https://graph.instagram.com/v21.0/me/messages', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        recipient: { id: recipientIgsid },
        message: { text }
      })
    });
  } catch (e) {
    console.error('[IG Reply] Failed:', e.message);
  }
}

// 1. Meta Webhook Verification
app.get('/api/webhooks/instagram', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.META_VERIFY_TOKEN) {
    console.log('[Webhook] Verified successfully.');
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// 2. Meta Webhook Receiver: save pending card first -> retry Gemini up to 20 times -> replace with spot cards
app.post('/api/webhooks/instagram', async (req, res) => {
  if (!verifyMetaSignature(req)) {
    return res.sendStatus(401);
  }
  res.sendStatus(200);

  const body = req.body;
  if (body.object !== 'instagram' || !Array.isArray(body.entry)) return;

  for (const entry of body.entry) {
    const events = entry.messaging || [];
    for (const event of events) {
      const senderId = event.sender?.id;
      const attachments = event.message?.attachments || [];

      for (const att of attachments) {
        if (['ig_reel', 'ig_post', 'share'].includes(att.type)) {
          const reelUrl = att.payload?.url || '';
          const reelTitle = att.payload?.title || '';
          console.log(`[Webhook] Received ${att.type} from ${senderId}: ${reelUrl}`);

          // Step A: Immediately save as "待辨認的 Reel" so it's never lost
          const pendingId = 'pending_' + crypto.randomUUID().slice(0, 8);
          const pendingCard = {
            id: pendingId,
            status: 'pending',
            title: '待辨認的 Reel（IG 小飛機剛傳入）',
            source: 'Instagram 私訊自動收件',
            caption: reelTitle || '已收到小飛機分享，AI 正在排隊分析影片景點...',
            reelUrl,
            city: '東京',
            area: '待辨認',
            category: '必訪景點',
            duration: 1.5,
            bestTime: '下午'
          };
          db.items.unshift(pendingCard);
          saveDb();

          // Step B: Analyze with up to 20 retries
          try {
            const extractedSpots = await analyzeReelToSpots(
              { url: reelUrl, title: reelTitle, senderId },
              20
            );

            if (extractedSpots.length > 0) {
              db.items = db.items.filter((i) => i.id !== pendingId);
              const stamped = extractedSpots.map((sp) => ({
                id: 'spot_' + crypto.randomUUID().slice(0, 8),
                status: 'want',
                title: sp.name || sp.title || '未命名景點',
                source: 'Instagram 小飛機自動匯入',
                reelUrl,
                city: sp.city || '東京',
                area: sp.area || '精選區域',
                address: sp.address || '',
                category: sp.category || '必訪景點',
                duration: Number(sp.duration) || 1.5,
                bestTime: sp.bestTime || '下午',
                lat: sp.lat,
                lng: sp.lng,
                note: sp.note || ''
              }));

              db.items.unshift(...stamped);
              db.recentWebhooks.unshift({
                receivedAt: new Date().toISOString(),
                senderId,
                type: att.type,
                reelUrl,
                spotsCount: stamped.length
              });
              saveDb();

              await sendIgReply(
                senderId,
                `已收到你傳來的 Reels！AI 已自動拆解出 ${stamped.length} 張景點小卡並匯入「旅拾手帖」囉。`
              );
            }
          } catch (err) {
            console.error('[Webhook] Failed after 20 retries, kept as pending card:', err.message);
            await sendIgReply(
              senderId,
              '已收到你傳來的 Reels 並存成「待辨認的 Reel」小卡！目前 AI 較忙碌，稍後可在手帖上點「現在分析」再試一次。'
            );
          }
        }
      }
    }
  }
});

// 3. Frontend Sync & On-Demand Pending Analysis APIs
app.get('/api/state', (req, res) => {
  res.json(db);
});

app.post('/api/state', (req, res) => {
  const { items, days } = req.body || {};
  if (Array.isArray(items)) db.items = items;
  if (Array.isArray(days)) db.days = days;
  saveDb();
  res.json({ ok: true });
});

app.post('/api/spots/analyze-pending/:id', async (req, res) => {
  const pendingId = req.params.id;
  const item = db.items.find((i) => i.id === pendingId);
  if (!item) return res.status(404).json({ error: 'Pending item not found' });

  try {
    const spots = await analyzeReelToSpots({ url: item.reelUrl, title: item.caption }, 5);
    db.items = db.items.filter((i) => i.id !== pendingId);
    const stamped = spots.map((sp) => ({
      id: 'spot_' + crypto.randomUUID().slice(0, 8),
      status: 'want',
      title: sp.name || sp.title || '未命名景點',
      source: item.source || 'Instagram Reel 分析',
      reelUrl: item.reelUrl || '#',
      city: sp.city || '東京',
      area: sp.area || '精選區域',
                address: sp.address || '',
      category: sp.category || '必訪景點',
      duration: Number(sp.duration) || 1.5,
      bestTime: sp.bestTime || '下午',
      lat: sp.lat,
      lng: sp.lng,
      note: sp.note || ''
    }));
    db.items.unshift(...stamped);
    saveDb();
    res.json({ spots: stamped });
  } catch (err) {
    res.status(503).json({ error: err.message });
  }
});

app.post('/api/itinerary/recommend', (req, res) => {
  const { spot } = req.body;
  if (!spot) return res.status(400).json({ error: 'Missing spot' });
  const recommendations = recommendDayForSpot(spot, db.days);
  res.json({ recommendations });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`ReelsTrip AI Server running on port ${PORT}`);
});
