'use strict';

const express = require('express');
const axios = require('axios');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Cookie': 'CONSENT=YES+1; SOCS=CAI'
};

const cache = new Map();
const CACHE_MS = 5 * 60 * 1000;

function text(o) {
    if (!o) return '';
    if (typeof o === 'string') return o.trim();
    if (typeof o.simpleText === 'string') return o.simpleText.trim();
    if (Array.isArray(o.runs)) return o.runs.map(r => r?.text || '').join('').trim();
    return '';
}

function initialData(html) {
    const patterns = [
        /var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/,
        /window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});\s*<\/script>/,
        /ytInitialData\s*=\s*(\{[\s\S]*?\});/
    ];
    for (const re of patterns) {
        const m = html.match(re);
        if (m?.[1]) {
            try { return JSON.parse(m[1]); } catch (_) {}
        }
    }
    return null;
}

function collect(node, acc, seen) {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
        node.forEach(n => collect(n, acc, seen));
        return;
    }
    if (node.videoRenderer && typeof node.videoRenderer === 'object') acc.push(node.videoRenderer);
    Object.keys(node).forEach(k => collect(node[k], acc, seen));
}

function parse(vr) {
    const videoId = typeof vr?.videoId === 'string' ? vr.videoId : '';
    if (!videoId) return null;
    return {
        videoId,
        title: text(vr.title),
        duration: text(vr.lengthText),
        views: text(vr.viewCountText) || text(vr.shortViewCountText),
        uploadedAt: text(vr.publishedTimeText),
        channelName: text(vr.ownerText) || text(vr.longBylineText),
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${videoId}`
    };
}

async function searchYouTube(query) {
    const res = await axios.get(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        { headers: HEADERS, timeout: 20000, validateStatus: () => true }
    );
    if (res.status < 200 || res.status >= 300 || typeof res.data !== 'string') {
        throw new Error(`Gagal mengambil YouTube (HTTP ${res.status})`);
    }

    const data = initialData(res.data);
    const renderers = [];
    if (data) collect(data, renderers, new Set());

    const map = new Map();
    for (const vr of renderers) {
        const p = parse(vr);
        if (p && !map.has(p.videoId)) map.set(p.videoId, p);
    }
    return Array.from(map.values());
}

app.get('/api/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.status(400).json({ status: 400, error: 'Parameter q wajib diisi' });

    const hit = cache.get(q.toLowerCase());
    if (hit && Date.now() - hit.t < CACHE_MS) {
        return res.json({ status: 200, query: q, total: hit.d.length, items: hit.d });
    }

    try {
        const items = await searchYouTube(q);
        cache.set(q.toLowerCase(), { t: Date.now(), d: items });
        res.json({ status: 200, query: q, total: items.length, items });
    } catch (e) {
        res.status(500).json({ status: 500, error: e.message || 'Terjadi kesalahan' });
    }
});

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => console.log(`Server jalan di http://localhost:${PORT}`));
