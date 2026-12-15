'use strict';
const { createHash } = require('node:crypto');
const { fail, roleOf } = require('./identity');

const uuid = /^[a-f0-9-]{36}$/;
const kinds = new Set(['begin', 'edit', 'submit', 'result', 'hint', 'row', 'answers', 'reference', 'compare', 'simulate', 'review', 'gap']);
const valid = ok => { if (!ok) fail(400, 'INVALID_PRACTICE', '练习数据不完整或格式不正确。'); };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function bounded(value, max) {
  if (Buffer.byteLength(JSON.stringify(value)) > max) fail(413, 'PRACTICE_TOO_LARGE', '本次练习内容过大，请精简题目或代码后重试。');
}

// A session covers one definition in ONE class, including repeat visits. Each
// visit has its own run ID. Immutable rows make an uncertain write retryable.
function createPractice({ store, now, rateLimit, ownedClass, memberOf }) {
  const time = () => new Date(now()).toISOString();
  async function append(key, payload) {
    const row = { ...payload, received: time() };
    if (await store.put('practice', key, row, null)) return row;
    const saved = await store.get('practice', key);
    if (!saved) fail(503, 'BUSY', '请重试保存练习。');
    const { received, ...prior } = saved.value;
    if (digest(prior) !== digest(payload)) fail(409, 'EVENT_CONFLICT', '练习编号重复，已保留原记录。');
    return saved.value;
  }
  async function page(prefix, query, size) {
    const cursor = query.get('cursor') || null;
    valid(!cursor || (cursor.startsWith(prefix) && cursor.length < 400));
    return store.scan('practice', prefix, cursor, size);
  }
  return async function practice({ path, method, user, data, query }) {
    const write = /^\/api\/account\/practice\/sessions(?:\/([a-f0-9]{64})\/events)?$/.exec(path);
    const read = /^\/api\/account\/classes\/([a-f0-9-]{36})\/students\/([a-f0-9-]{36})\/practice(?:\/([a-f0-9]{64}))?$/.exec(path);
    if (write && method === 'POST') {
      if (roleOf(user) !== 'student') fail(403, 'FORBIDDEN', '仅学生可以提交班级练习。');
      valid(typeof data.classId === 'string' && uuid.test(data.classId));
      const scope = data.classId + ':' + user.id + ':';
      await memberOf(data.classId, user.id);
      const group = await store.get('classes', 'c:' + data.classId);
      if (!group || group.value.archived) fail(403, 'CLASS_INACTIVE', '该班级已归档或不再可用。');
      await rateLimit('practice', user.id, 240, 60000);
      if (!write[1]) {
        const { definition, title } = data;
        valid(typeof title === 'string' && title.length > 0 && title.length <= 150 &&
          definition && typeof definition.type === 'string' && definition.type.length <= 32);
        bounded(definition, 256 * 1024);
        const id = digest(definition);
        const source = await append('d:' + scope + id, { id, definition });
        // The index contains no code, snapshots or answers.
        const session = { id, title, type: definition.type, started: source.received };
        await store.put('practice', 's:' + scope + String(9999999999999 - Date.parse(source.received)).padStart(13, '0') + ':' + id, session, null);
        return { id };
      }
      const id = write[1];
      if (!await store.get('practice', 'd:' + scope + id)) fail(404, 'PRACTICE_NOT_FOUND', '未找到本班练习。');
      const event = data.event;
      valid(event && kinds.has(event.kind) && ['table', 'code', 'wave'].includes(event.area) &&
        typeof event.id === 'string' && /^\d{13}-[a-f0-9-]{36}$/.test(event.id) &&
        typeof event.run === 'string' && uuid.test(event.run) && Number.isSafeInteger(event.seq) && event.seq > 0 &&
        typeof event.at === 'string' && Number.isFinite(Date.parse(event.at)) &&
        typeof event.message === 'string' && event.message.length <= 12000);
      if (event.kind === 'result') valid(['pass','fail','error','compiled','pending'].includes(event.status));
      if (['submit','result'].includes(event.kind)) valid(typeof event.submission === 'string' && uuid.test(event.submission));
      bounded(event, 256 * 1024);
      const saved = await append('e:' + scope + id + ':' + event.id, { event });
      return { id: event.id, received: saved.received };
    }
    if (read && method === 'GET') {
      const [, classId, studentId, id] = read;
      await ownedClass(user, classId);
      const member = await memberOf(classId, studentId);
      const scope = classId + ':' + studentId + ':';
      if (!id) {
        const { rows, cursor } = await page('s:' + scope, query, 20);
        return { name: member.value.name, sessions: rows.map(row => row.value), cursor };
      }
      const source = await store.get('practice', 'd:' + scope + id);
      if (!source) fail(404, 'PRACTICE_NOT_FOUND', '未找到本班练习。');
      const { rows, cursor } = await page('e:' + scope + id + ':', query, 10);
      return { definition: query.get('cursor') ? undefined : source.value.definition, events: rows.map(row => row.value), cursor };
    }
    return null;
  };
}
module.exports = { createPractice };
