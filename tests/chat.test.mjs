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
  assert.deepEqual(start.reply_markup, {remove_keyboard:true});
  assert.match(start.text, /Задачи.*рядом с полем ввода/);
  assert.deepEqual(requests[0], {menu_button: {
    type: "web_app", text: "Задачи",
    web_app: {url: "https://telegram-zadachi-vlad-2026.vladongold.chatgpt.site/"},
  }});
  assert.deepEqual(requests[1], {chat_id:7, menu_button:{type:"default"}});
  assert.deepEqual((await send(30, "/menu")).reply_markup, {remove_keyboard:true});
  assert.match(start.text, /Перешли задание/);
  assert.doesNotMatch(start.text, /\/menu|\/panel|\/en/);
  assert.equal(
    (
      await send(24, "/app")
    ).reply_markup.inline_keyboard[0][0].web_app.url.startsWith("https://"),
    true,
  );
  assert.deepEqual(requests.slice(-2), requests.slice(0, 2));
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
  assert.ok(buttons.length <= 5);
  assert.ok(buttons.includes("d:all"));
  const budget = await send(29, "Что дальше?");
  assert.deepEqual(
    budget.reply_markup.inline_keyboard.flat().map((b) => b.text),
    ["10 мин", "30 мин", "60 мин"],
  );
  assert.equal((await tap("d:panel")).method, "editMessageText");
  assert.match((await send(14, "/en")).text, /English/);
  const settings = await send(15, "/settings");
  assert.match(settings.text, /Reminders/);
  assert.equal(settings.reply_markup.inline_keyboard.flat().length, 3);
  assert.match((await tap("reminders:choose")).text, /Which tasks/);
  assert.match((await send(16, "Call tomorrow at 19:00")).text, /19:00/);
  assert.match((await send(17, "/ru")).text, /русский/);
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

test("scheduler prunes legacy suggestions and restores the direct Mini App button", async () => {
  const calls = {};
  const results = {
    getWebhookInfo: { allowed_updates: ["message", "inline_query"] },
    getMyCommands: [
      { command: "custom", description: "Owner command" },
      ...[
        "start",
        "today",
        "all",
        "menu",
        "settings",
        "en",
        "ru",
        "app",
        "widget",
        "panel",
        "next",
        "week",
      ].map((command) => ({ command, description: "Old" })),
    ],
    getChatMenuButton: { type: "web_app", text:"Задачи", web_app:{url:"https://old.invalid/"} },
    getMyDescription: { description: "Owner intro" },
  };
  const mock = async (url, options) => {
    const method = url.split("/").at(-1);
    calls[method] = options ? JSON.parse(options.body) : {};
    if (method === "setMyCommands")
      results.getMyCommands = calls[method].commands;
    if (method === "setChatMenuButton")
      results.getChatMenuButton = calls[method].menu_button;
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
  assert.deepEqual(calls.setChatMenuButton.menu_button, {
    type: "web_app",
    text: "Задачи",
    web_app: {
      url: "https://telegram-zadachi-vlad-2026.vladongold.chatgpt.site/",
    },
  });
  const names = calls.setMyCommands.commands.map((c) => c.command);
  assert.deepEqual(names, ["menu", "settings", "custom"]);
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

test("one task message gets one short reply, including on an existing v36 chat", async () => {
  const { db, DB } = testDatabase();
  const calls = [];
  const { POST } = await loadWorker(
    "app/api/telegram/webhook/route.ts",
    {
      DB,
      TELEGRAM_BOT_ID: "42",
      TELEGRAM_WEBHOOK_SECRET: "test",
      TELEGRAM_BOT_TOKEN: "mock",
    },
    async (url, options) => {
      calls.push([url.split("/").at(-1), JSON.parse(options.body)]);
      return Response.json({ ok: true, result: { message_id: 333 } });
    },
  );
  const chat = { id: 6, type: "private" },
    from = { id: 6 };
  const post = async (payload) => {
    const res = await POST(
      new Request("https://test.invalid", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": "test" },
        body: JSON.stringify(payload),
      }),
    );
    assert.equal(res.status, 200);
    const content = await res.text();
    return content ? JSON.parse(content) : null;
  };
  const send = (message_id, text, reply) =>
    post({
      message: { message_id, text, from, chat, reply_to_message: reply },
    });
  const tap = (data) =>
    post({
      callback_query: {
        id: "c",
        message: { message_id: 29, chat },
        data,
        from,
      },
    });
  const keys = (m) => m.reply_markup.inline_keyboard.flat();
  const labels = (m) => keys(m).map((b) => b.text);
  db.exec(
    "insert into chat_preferences (user_id, menu_version, language) values ('tg:6',4,'ru')",
  );
  const input = "Мне надо сдать дз по английскому";
  const reply = await send(1, input);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1].reply_markup, {remove_keyboard:true});
  assert.equal(reply.text, "✅ Задача добавлена\nСдать ДЗ по английскому\nКогда сдавать?");
  assert.deepEqual(labels(reply), ["Сегодня", "Завтра", "Другая дата", "Без срока"]);
  assert.equal(
    db.prepare("select source_text from tasks").get().source_text,
    input,
  );
  assert.equal(db.prepare("select due_date from tasks").get().due_date, null);
  const dated = await send(2, "Мне нужно отправить письмо завтра в 17");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1].reply_markup, {remove_keyboard:true});
  assert.match(dated.text, /Отправить письмо\nЗавтра · 17:00/);
  assert.deepEqual(labels(dated), ["Изменить", "Открыть задачи"]);
  const changed = await tap(keys(reply)[1].callback_data);
  assert.equal(changed.method, "editMessageText");
  assert.deepEqual(labels(changed), ["Изменить", "Открыть задачи"]);
  assert.match(changed.text, /Завтра/);
  const details = await tap(keys(changed)[0].callback_data);
  assert.equal(labels(details)[0], "Отметить выполненной");
  const more = await tap(keys(details)[2].callback_data);
  assert.ok(labels(more).includes("Прогресс"));
  const undated = await send(3, "Купить молоко");
  const card = await send(4, "Сегодня", {
    message_id: 32,
    from: { id: 42 },
    reply_markup: undated.reply_markup,
  });
  assert.match(card.text, /Купить молоко\nСегодня/);
  assert.equal(db.prepare("select count(*) n from tasks").get().n, 3);
  const other = await send(5, "Сходить в музей");
  await tap(keys(other)[2].callback_data);
  assert.equal(calls.at(-1)[1].reply_markup.force_reply, true);
  assert.match(
    (await send(6, "Завтра в 14:30", { message_id: 333 })).text,
    /Завтра · 14:30/,
  );
  assert.equal(db.prepare("select count(*) n from tasks").get().n, 4);
  for (const [index, title] of ["Контрольная по истории", "Контрольная по английскому 4й модуль", "Без даты"].entries()) {
    const added = await send(100 + index, title);
    const result = await tap(keys(added)[index === 2 ? 3 : 1].callback_data);
    assert.match(result.text, /Задача сохранена/);
    assert.ok(keys(result)[1].web_app.url.startsWith("https://"));
    assert.ok(!keys(result).some(button => button.callback_data?.startsWith("d:done:")));
    const row = db.prepare("select completed, due_date from tasks where title=?").get(title);
    assert.equal(row.completed, 0);
    assert.equal(row.due_date, index === 2 ? null : new Date(Date.now() + 27 * 3600000).toISOString().slice(0, 10));
  }
  const menu = await send(7, "/menu");
  assert.deepEqual(menu.reply_markup, {remove_keyboard:true});
  assert.equal(
    db
      .prepare(
        "select menu_version v from chat_preferences where user_id='tg:6'",
      )
      .get().v,
    5,
  );
  const en = await send(8, "/en");
  assert.deepEqual(en.reply_markup, {remove_keyboard:true});
  assert.equal(
    (await send(10, "Open tasks")).reply_markup.inline_keyboard[0][0].text,
    "Open tasks",
  );
  assert.deepEqual(labels(await send(9, "I need to buy milk")), [
    "Today",
    "Tomorrow",
    "Other date",
    "No deadline",
  ]);
  db.close();
});

test("v37 navigation removes the legacy keyboard without capturing a task", async () => {
  const { db, DB } = testDatabase();
  const { POST } = await loadWorker(
    "app/api/telegram/webhook/route.ts",
    { DB, TELEGRAM_WEBHOOK_SECRET: "test", TELEGRAM_BOT_TOKEN: "mock" },
    () => assert.fail("Unexpected extra message"),
  );
  async function post(id, fields) {
    const res = await POST(
      new Request("https://test.invalid", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": "test" },
        body: JSON.stringify({
          message: {
            message_id: 5,
            chat: { type: "private", id },
            from: { id },
            ...fields,
          },
        }),
      }),
    );
    const body = await res.text();
    return body ? JSON.parse(body) : null;
  }

  for (const [id, text] of [
    "Обзор",
    "Что дальше?",
    "Up next",
    "What's next?",
  ].entries()) {
    const chat = id + 101;
    db.prepare(
      "insert into chat_preferences (user_id, menu_version, language) values (?,3,?)",
    ).run("tg:" + chat, id < 2 ? "ru" : "en");
    const { reply_markup: markup } = await post(chat, { text });
    assert.deepEqual(markup, {remove_keyboard:true});
    const { reply_markup: next } = await post(chat, { text: "/next" });
    assert.equal(next.inline_keyboard.flat().length, 3);
  }

  const action = { web_app_data: { data: "doonext:open" } };
  const signedLaunch = await post(101, action);
  assert.equal(signedLaunch.chat_id, 101);
  assert.equal(
    signedLaunch.reply_markup.inline_keyboard[0][0].web_app.url,
    "https://telegram-zadachi-vlad-2026.vladongold.chatgpt.site/",
  );
  assert.equal(await post(101, { ...action, from: { id: 102 } }), null);
  assert.equal(
    await post(101, { ...action, forward_origin: { type: "user" } }),
    null,
  );
  assert.equal(
    await post(101, { web_app_data: { data: "tg:102" }, text: "Task" }),
    null,
  );
  assert.equal(db.prepare("select count(*) n from tasks").get().n, 0);
  db.close();
});

test("keyboard launches require a matching authenticated account, including after switching users", async () => {
  const token = "mock-token";
  const env = { TELEGRAM_BOT_TOKEN: token, TELEGRAM_BOT_ID: "42" };
  const { keyboardTag, keyboardCookie, createSession, sessionCookie } =
    await loadWorker("lib/telegram-session.ts", env);
  const { telegramUserId } = await loadWorker("lib/telegram-auth.ts", env);
  const tag = await keyboardTag("tg:123", token);
  const cookie = await keyboardCookie("tg:123", token);
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const key = cookie.split(";")[0];
  const browser = sessionCookie(await createSession("321", token)).split(
    ";",
  )[0];
  const auth = (cookie = "", id, init = "") =>
    telegramUserId(
      new Request("https://test.invalid/api/tasks", {
        headers: {
          cookie,
          ...(id !== undefined ? { "x-doonext-keyboard": id } : {}),
          "x-telegram-init-data": init,
        },
      }),
    );
  assert.equal(await auth(key, tag), "tg:123");
  assert.equal(await auth(browser + "; " + key, tag), "tg:123");
  assert.equal(await auth(browser + "; " + key), "tg:321");
  await assert.rejects(auth(key));
  await assert.rejects(auth("", tag));
  await assert.rejects(auth(browser, tag));
  await assert.rejects(auth(browser + "; " + key, ""));
  await assert.rejects(auth(key + "0", tag));
  await assert.rejects(auth(key, await keyboardTag("tg:321", token)));
  await assert.rejects(auth(key, tag, "user=forged"));
  await assert.rejects(
    auth(key.replace("__Host-doonext_keyboard=", "doonext_session=")),
  );
  const { GET } = await loadWorker("app/api/tasks/route.ts", env);
  const rejected = await GET(
    new Request("https://test.invalid/api/tasks", {
      headers: { "x-doonext-keyboard": tag },
    }),
  );
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.has("Set-Cookie"), false);
  const { POST } = await loadWorker(
    "app/api/auth/telegram/logout/route.ts",
    env,
  );
  const cleared = POST().headers.getSetCookie();
  assert.equal(cleared.length, 2);
  assert.ok(cleared.every((value) => value.includes("Max-Age=0")));
});
