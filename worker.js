/* 0교시 시험 트래커 — Cloudflare Worker
   KV 네임스페이스를 KV 라는 이름으로 연결하세요.

   GET  /load?room=exam-tracker      → { rev, data }
   GET  /load?room=...&since=REV     → 같으면 { rev, same:true } 만
   POST /sync  { room, rev, data }   → rev 가 더 큰 쪽만 저장
   POST /img   { data: dataURL }     → { ok, id }   (답지 사진 · 시간표 그림)
   GET  /img?id=...                  → 그림 파일
*/

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };
    const json = (o, s = 200) => new Response(JSON.stringify(o), {
      status: s, headers: { ...cors, 'Content-Type': 'application/json' }
    });

    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

    if (url.pathname === '/load') {
      const room = url.searchParams.get('room');
      if (!room) return json({ error: 'room 없음' }, 400);
      const raw = await env.KV.get('room:' + room);
      const cur = raw ? JSON.parse(raw) : { rev: 0, data: null };
      // 앱이 가진 것과 같은 버전이면 내용은 빼고 '같음'만 보냄 (폰 데이터 절약)
      const since = url.searchParams.get('since');
      if (since !== null && Number(since) === (cur.rev || 0)) return json({ rev: cur.rev || 0, same: true });
      return json(cur);
    }

    if (url.pathname === '/sync' && req.method === 'POST') {
      let body;
      try { body = await req.json(); } catch (e) { return json({ error: '본문 오류' }, 400); }
      const { room, rev, data } = body || {};
      if (!room) return json({ error: 'room 없음' }, 400);

      const raw = await env.KV.get('room:' + room);
      const cur = raw ? JSON.parse(raw) : { rev: 0, data: null };

      // rev 가 더 큰 쪽만 저장 — 오래된 화면이 최신 기록을 덮어쓰는 사고를 막음
      if ((rev || 0) > (cur.rev || 0)) {
        await env.KV.put('room:' + room, JSON.stringify({ rev, data }));
        return json({ ok: true, rev });
      }
      return json({ ok: false, rev: cur.rev, data: cur.data });
    }

    if (url.pathname === '/img' && req.method === 'POST') {
      let body;
      try { body = await req.json(); } catch (e) { return json({ error: '본문 오류' }, 400); }
      const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec((body && body.data) || '');
      if (!m) return json({ error: '그림 형식이 아니에요' }, 400);
      if (m[2].length > 8000000) return json({ error: '그림이 너무 커요' }, 413);
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await env.KV.put('img:' + id, m[2], { metadata: { type: m[1] } });
      return json({ ok: true, id });
    }

    if (url.pathname === '/img' && req.method === 'GET') {
      const id = url.searchParams.get('id') || '';
      // 예전 Worker가 저장한 사진(원본 그대로 / dataURL)과 새 방식(base64)을 모두 읽음
      const { value, metadata } = await env.KV.getWithMetadata('img:' + id, 'arrayBuffer');
      if (!value) return json({ error: '그림 없음' }, 404);
      let bin = new Uint8Array(value);
      let type = metadata && metadata.type;
      const head = new TextDecoder().decode(bin.slice(0, 40));
      try {
        if (head.startsWith('data:')) {
          const s = new TextDecoder().decode(bin);
          const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(s);
          type = type || m[1];
          bin = m[2] ? Uint8Array.from(atob(m[3]), c => c.charCodeAt(0))
                     : new TextEncoder().encode(decodeURIComponent(m[3]));
        } else if (/^[A-Za-z0-9+/=\r\n]+$/.test(head)) {
          const s = new TextDecoder().decode(bin).replace(/\s/g, '');
          bin = Uint8Array.from(atob(s), c => c.charCodeAt(0));
        }
      } catch (e) { bin = new Uint8Array(value); }
      if (!type) type = (bin[0] === 0x89 && bin[1] === 0x50) ? 'image/png'
                      : (bin[0] === 0x52 && bin[1] === 0x49) ? 'image/webp' : 'image/jpeg';
      return new Response(bin, { headers: { ...cors, 'Content-Type': type,
        'Cache-Control': 'public, max-age=31536000, immutable' } });
    }

    return json({ ok: true, msg: '0교시 시험 트래커 worker' });
  }
};
