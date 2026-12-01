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

// Serve the frontend web app (public/index.html)
app.use(express.static(path.join(__dirname, 'public')));

// Keep rawBody for Meta X-Hub-Signature-256 verification
app.use(
  express.json({
    verify: (req, res, buf) => {
      req.rawBody = buf;
    }
  })
);

const DATA_FILE = path.join(__dirname, 'data.json');

function loadDb() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    }
  } catch (e) {}
  return {
    items: [],
    days: [
      { id: 'day_1', label: '東京・大宮', spots: [] },
      { id: 'day_2', label: '東京・淺草／澀谷', spots: [] },
      { id: 'day_3', label: '越後湯澤', spots: [] },
      { id: 'day_4', label: '札幌', spots: [] }
    ],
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

// 1. Meta Webhook Verification Endpoint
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

// 2. Meta Webhook Receiver (triggered when user shares a Reel via paper airplane)
app.post('/api/webhooks/instagram', async (req, res) => {
  if (!verifyMetaSignature(req)) {
    return res.sendStatus(401);
  }

  // Always respond 200 OK quickly to Meta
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

          try {
            const extractedSpots = await analyzeReelToSpots({
              url: reelUrl,
              title: reelTitle,
              senderId
            });

            const stamped = extractedSpots.map((sp) => ({
              id: 'spot_' + crypto.randomUUID().slice(0, 8),
              status: 'want',
              title: sp.name || sp.title || '未命名景點',
              source: 'Instagram 小飛機自動匯入',
              reelUrl,
              area: sp.area || '精選區域',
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
          } catch (err) {
            console.error('[Webhook] Failed to analyze Reel:', err.message);
          }
        }
      }
    }
  }
});

// 3. Frontend Sync APIs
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

app.post('/api/spots/analyze', async (req, res) => {
  try {
    const { url, title } = req.body;
    const spots = await analyzeReelToSpots({ url, title });
    const stamped = spots.map((sp) => ({
      id: 'spot_' + crypto.randomUUID().slice(0, 8),
      status: 'want',
      title: sp.name || sp.title,
      source: 'Instagram Reel 分析',
      reelUrl: url || '#',
      area: sp.area || '精選區域',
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
    res.status(500).json({ error: err.message });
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
