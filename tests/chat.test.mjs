import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

test("private Telegram webhook, D1 migrations, interactive steps and recovery", async () => {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync("drizzle")
    .filter((n) => n.endsWith(".sql"))
    .sort())
    db.exec(readFileSync("drizzle/" + file, "utf8"));
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          const statement = db.prepare(sql);
          return {
            raw: async () =>
              statement.all(...args).map((row) => Object.values(row)),
            run: async () => ({ results: [], meta: statement.run(...args) }),
          };
        },
      };
    },
    batch: async (rows) => Promise.all(rows.map((r) => r.run())),
  };
  const code = await build({
    entryPoints: ["app/api/telegram/webhook/route.ts"],
    platform: "node",
    bundle: true,
    write: false,
    format: "cjs",
    external: ["cloudflare:workers"],
  });
  const mod = { exports: {} },
    requests = [];
  let rejectWidget = false;
  const mock = async (url, options) => {
    if (rejectWidget && url.endsWith("/sendWidget"))
      return Response.json({ ok: false }, { status: 400 });
    requests.push(JSON.parse(options.body));
    return Response.json({
      ok: true,
      result: { message_id: requests.length + 100 },
    });
  };
  const env = {
    DB,
    TELEGRAM_WEBHOOK_SECRET: "test",
    TELEGRAM_BOT_TOKEN: "mock",
  };
  new Function("module", "require", "fetch", code.outputFiles[0].text)(
    mod,
    () => ({ env }),
    mock,
  );
  async function post(body, secret = "test") {
    const r = await mod.exports.POST(
      new Request("https://test.invalid", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "x-telegram-bot-api-secret-token": secret },
      }),
    );
    if (!r.ok) return r.status;
    const result = await r.text();
    return result ? JSON.parse(result) : null;
  }
  const chat = { type: "private", id: 7 },
    from = { id: 7 };
  const send = (message_id, text, reply) =>
    post({
      message: {
        message_id,
        text,
        chat,
        from,
        reply_to_message: reply ? { message_id: reply } : undefined,
      },
    });
  const tap = (data, id = 7) =>
    post({
      callback_query: {
        id: "abc",
        from: { id },
        message: { chat: { ...chat, id }, message_id: 90 },
        data,
      },
    });
  assert.equal(await post({}, "wrong"), 403);
  await send(1, "/start");
  assert.equal(requests[0].reply_markup.is_persistent, true);
  assert.equal(requests[1].allow_queries, true);
  const first = await send(2, "Завтра в 17 созвон 30 мин");
  assert.match(first.text, /17:00/);
  await send(3, "Письмо");
  await send(2, "Завтра в 17 созвон 30 мин");
  assert.equal(db.prepare("select count(*) n from tasks").get().n, 2);
  const id = db.prepare("select id from tasks where title='созвон'").get().id;
  assert.doesNotMatch((await tap("d:open:" + id, 8)).text, /созвон/);
  const act = (key) => tap("d:" + key + ":" + id);
  await act("go");
  await act("pause");
  await act("note");
  const note = await send(4, "Обсудили бюджет", requests.length + 100);
  assert.match(note.text, /Обсудили бюджет/);
  assert.match((await act("go")).text, /Обсудили бюджет/);
  await act("steps");
  const reply = requests.length + 100;
  await send(5, "Смета\nПодпись", reply);
  await send(5, "Смета\nПодпись", reply);
  assert.match((await act("done")).text, /незавершённые/);
  assert.match((await act("open")).text, /0 из 2/);
  await act("count");
  assert.match((await send(6, "12/30", requests.length + 100)).text, /12 . 30/);
  await send(7, "/widget");
  const widget = requests.at(-1);
  assert.ok(deflateSync(widget.html).length < 4096);
  assert.ok(Buffer.byteLength(widget.chat_data) <= 1024);
  const answer = await post({
    widget_query: { from, chat, id: "q", data: "pick:30" },
  });
  assert.equal(answer.method, "answerWidgetQuery");
  assert.ok(Buffer.byteLength(answer.data) <= 1024);
  assert.equal(
    await post({
      widget_query: {
        from,
        chat: { ...chat, id: 8 },
        id: "q",
        data: "refresh",
      },
    }),
    null,
  );
  const query = (data) => post({ widget_query: { from, chat, id: "q", data } });
  const cardData = JSON.parse(answer.data);
  assert.ok(cardData.rows.length);
  const picked = cardData.rows[0][0];
  const opened = await query("open:" + picked);
  assert.match(opened.data, /чат/);
  assert.equal(requests.at(-1).chat_id, 7);
  await query("pause:" + picked);
  assert.ok(
    db.prepare("select paused_until p from tasks where id=?").get(picked).p,
  );
  const foreign = await post({
    widget_query: {
      from: { id: 8 },
      chat: { ...chat, id: 8 },
      id: "q",
      data: "done:" + picked,
    },
  });
  assert.doesNotMatch(foreign.data, /созвон|Письмо/);
  assert.equal(
    db.prepare("select completed c from tasks where id=?").get(picked).c,
    0,
  );
  const reschedule = await send(9, "Перенеси созвон на пятницу в 13:05");
  const confirm = reschedule.reply_markup.inline_keyboard[0][0].callback_data;
  assert.ok(confirm.startsWith("d:set:"));
  assert.ok(confirm.length <= 64);
  assert.equal(
    db.prepare("select due_time t from tasks where id=?").get(id).t,
    "17:00",
  );
  assert.match((await tap(confirm)).text, /13:05/);
  assert.match((await send(10, "Есть 30 минут")).text, /мин/);
  const range = await send(11, "Линал задачи 3–5");
  const preview = range.reply_markup.inline_keyboard[0][0].callback_data;
  const proposal = await tap(preview);
  assert.match(proposal.text, /№ 5/);
  const accept = proposal.reply_markup.inline_keyboard[0][0].callback_data;
  await tap(accept);
  await tap(accept);
  assert.match((await tap(preview)).text, /0 из 3/);
  await post({
    message: { message_id: 12, voice: { duration: 20 }, chat, from },
  });
  const voiceId = db
    .prepare("select id from tasks where capture_key='tg:7:12'")
    .get().id;
  await tap("d:original:" + voiceId);
  assert.equal(requests.at(-1).message_id, 12);
  assert.equal(requests.at(-1).from_chat_id, 7);
  rejectWidget = true;
  const fallback = await send(13, "/widget");
  assert.equal(fallback.method, "sendMessage");
  assert.match(fallback.text, /Ближайшие дела/);
  const buttons = fallback.reply_markup.inline_keyboard
    .flat()
    .map((b) => b.callback_data);
  for (const m of [10, 30, 60])
    assert.ok(buttons.includes("d:pick:" + m + ":0"));
  assert.equal((await tap("d:panel")).method, "editMessageText");
  assert.match((await send(14, "/en")).text, /Today/);
  assert.match((await send(15, "/settings")).text, /Which tasks/);
  assert.match((await send(16, "Call tomorrow at 19:00")).text, /19:00/);
  assert.match((await send(17, "/ru")).text, /Сегодня/);
  const forwarded = await post({
    message: {
      message_id: 18,
      text: "Сегодня",
      forward_origin: { type: "user" },
      chat,
      from,
    },
  });
  assert.match(forwarded.text, /Сегодня/);
  const firstPage = await send(19, "/all");
  assert.ok(firstPage.reply_markup.inline_keyboard.length <= 7);
  assert.equal(
    await post({
      message: {
        message_id: 20,
        text: "secret",
        chat: { ...chat, type: "group" },
        from,
      },
    }),
    null,
  );
  assert.equal(
    db.prepare("select count(*) n from tasks where title='secret'").get().n,
    0,
  );
  await act("note");
  const cancelled = requests.length + 100;
  await send(21, "/cancel");
  const result = await send(22, "stale", cancelled);
  assert.doesNotMatch(result.text, /stale/);
  assert.equal(
    db.prepare("select resume_note n from tasks where id=?").get(id).n,
    "Обсудили бюджет",
  );
  db.close();
});
