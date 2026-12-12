import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

function testDatabase() {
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
  return { db, DB };
}

test("private Telegram webhook, D1 migrations, interactive steps and recovery", async () => {
  const { db, DB } = testDatabase();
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
    TELEGRAM_BOT_ID: "42",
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
  const start = await send(1, "/start");
  assert.equal(requests[0].reply_markup.is_persistent, true);
  assert.equal(requests.length, 1);
  assert.match(start.text, /Пока свободно/);
  assert.equal(
    (
      await send(24, "/app")
    ).reply_markup.inline_keyboard[0][0].web_app.url.startsWith("https://"),
    true,
  );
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
  assert.equal(widget.allow_queries, true);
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
  const replyToCard = (message_id, text, bot = 42) =>
    post({
      message: {
        message_id,
        text,
        chat,
        from,
        reply_to_message: {
          message_id: 23,
          from: { id: bot },
          reply_markup: first.reply_markup,
        },
      },
    });
  assert.match((await replyToCard(25, "20/30")).text, /20 \/ 30/);
  assert.match(
    (await replyToCard(26, "заметка: продолжить с таблицы")).text,
    /продолжить с таблицы/,
  );
  assert.match((await replyToCard(27, "на завтра")).text, /Перенести/);
  await replyToCard(28, "24/30", 41);
  assert.equal(
    db.prepare("select units_done n from tasks where id=?").get(id).n,
    20,
  );
  const firstStep = db
    .prepare("select id from tasks where parent_id=? order by created_at")
    .get(id).id;
  const resultStep = await tap("d:done:" + firstStep);
  assert.match(resultStep.text, /Дальше · Подпись/);
  db.close();
});

async function loadWorker(path, env, mock) {
  const output = await build({
    entryPoints: [path],
    platform: "node",
    bundle: true,
    write: false,
    format: "cjs",
    external: ["cloudflare:workers"],
  });
  const mod = { exports: {} };
  new Function("module", "require", "fetch", output.outputFiles[0].text)(
    mod,
    () => ({ env }),
    mock,
  );
  return mod.exports;
}

test("scheduler keeps custom commands and makes the in-chat menu the entry point", async () => {
  const calls = {};
  const results = {
    getWebhookInfo: { allowed_updates: ["message", "inline_query"] },
    getMyCommands: [{ command: "custom", description: "Owner command" }],
    getChatMenuButton: {
      type: "web_app",
      web_app: {
        url: "https://telegram-zadachi-vlad-2026.vladongold.chatgpt.site/",
      },
    },
    getMyDescription: { description: "Owner intro" },
  };
  const mock = async (url, options) => {
    const method = url.split("/").at(-1);
    calls[method] = options ? JSON.parse(options.body) : {};
    return Response.json({ ok: true, result: results[method] ?? true });
  };
  const { ensureCallbackUpdates } = await loadWorker(
    "lib/telegram-webhook.ts",
    { TELEGRAM_BOT_TOKEN: "test", TELEGRAM_WEBHOOK_SECRET: "test" },
    mock,
  );
  await ensureCallbackUpdates();
  assert.deepEqual(calls.setWebhook.allowed_updates, [
    "message",
    "inline_query",
    "callback_query",
    "widget_query",
  ]);
  assert.deepEqual(calls.setChatMenuButton.menu_button, { type: "commands" });
  const names = calls.setMyCommands.commands.map((c) => c.command);
  for (const cmd of ["custom", "panel", "app", "today", "next", "all", "menu"])
    assert.ok(names.includes(cmd));
  assert.ok(!calls.setMyDescription);
});

test("reminder contains next step and progress, honors opt-out, and is sent only once", async () => {
  const { db, DB } = testDatabase();
  const messages = [];
  const { processReminders } = await loadWorker(
    "lib/reminders.ts",
    { DB, TELEGRAM_BOT_TOKEN: "test" },
    async (_, options) => {
      messages.push(JSON.parse(options.body));
      return Response.json({ ok: true });
    },
  );
  db.exec(`
 INSERT INTO reminder_settings(user_id, scope, lead_minutes,updated_at) VALUES ('tg:2','all',30,'2026'),('tg:3','off',30,'2026');
 INSERT INTO chat_preferences(user_id, language) VALUES ('tg:2','en');
 INSERT INTO tasks(id,user_id,title,due_date,due_time,created_at,units_done,units_total,resume_note)
 VALUES ('p','tg:2','Project <A>','2026-12-13','12:00','1',12,30,'Part & two'),
 ('off','tg:3','Never','2026-12-13','12:00','2',null,null,null);
 INSERT INTO tasks(id,user_id,title,parent_id,created_at,completed) VALUES
 ('s1','tg:2','Skip','p','1',1),('s2','tg:2','Polish','p','2',0);
 `);
  const now = new Date("2026-12-13T08:31:00Z");
  assert.deepEqual(await processReminders(now), { sent: 1, failed: 0 });
  assert.deepEqual(await processReminders(now), { sent: 0, failed: 0 });
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /Project &lt;A&gt;/);
  assert.match(messages[0].text, /Due in 29 min/);
  assert.match(messages[0].text, /Next · Polish/);
  assert.match(messages[0].text, /12 \/ 30/);
  assert.match(messages[0].text, /Part &amp; two/);
  assert.equal(
    messages[0].reply_markup.inline_keyboard[0][1].callback_data,
    "d:when:p",
  );
  db.close();
});
