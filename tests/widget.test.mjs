import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { deflateSync } from "node:zlib";

const bundle = await build({
  entryPoints: ["lib/chat-widget.ts"],
  platform: "node",
  format: "cjs",
  bundle: true,
  write: false,
});
const mod = { exports: {} };
new Function("module", bundle.outputFiles[0].text)(mod);
const { widgetData, widgetHtml } = mod.exports;
const today = "2026-12-13";
const parent = {
  id: "parent",
  title: "Очень длинный проект ".repeat(10),
  priority: 2,
  createdAt: "01",
  dueDate: today,
};
const step = {
  id: "step",
  parentId: parent.id,
  title: "<img> Прочитать",
  createdAt: "02",
  priority: 2,
  estimateMinutes: 10,
  resumeNote: "стр. 12",
};
const live = [parent, step];

function element() {
  return {
    children: [],
    value: "",
    set textContent(value) {
      this.value = value;
      this.children = [];
    },
    get textContent() {
      return this.value;
    },
    appendChild(child) {
      this.children.push(child);
    },
  };
}
function mount(chatData) {
  const nodes = Object.fromEntries(
    ["items", "controls", "title", "again"].map((k) => [k, element()]),
  );
  const document = {
    getElementById: (id) => nodes[id],
    createElement: element,
  };
  const requests = [];
  const api = {
    chatData,
    ready() {
      this.displayed = true;
    },
    onEvent(name, f) {
      this[name] = f;
    },
    request(action) {
      return new Promise((resolve, reject) =>
        requests.push({ action, resolve, reject }),
      );
    },
  };
  new Function(
    "TelegramWidget",
    "document",
    widgetHtml.split("<script>")[1].split("</script>")[0],
  )(api, document);
  return { api, nodes, requests };
}

test("initial panel works without a round trip and keeps the current step visible", async () => {
  const { nodes, requests, api } = mount(widgetData(live, today, 0));
  assert.ok(api.displayed);
  assert.equal(requests.length, 0);
  assert.match(nodes.items.children[0].textContent, /› <img> Прочитать/);
  assert.doesNotMatch(widgetHtml, /<img>|innerHTML/);
  nodes.controls.children[0].onclick();
  assert.equal(requests[0].action, "pick:10");
  requests[0].resolve({ result: widgetData(live, today, 10) });
  await Promise.resolve();
  assert.equal(nodes.items.children[1].textContent, "стр. 12");
  nodes.controls.children[1].onclick();
  nodes.controls.children[1].onclick();
  assert.equal(requests[1].action, "pause:step");
  assert.equal(requests.length, 2);
  requests[1].reject({ code: "TIMEOUT" });
  await Promise.resolve();
  assert.match(nodes.title.textContent, /Обнови/);
  assert.equal(nodes.items.children[1].textContent, "стр. 12");
});
test("old snapshots refresh once, handle malformed replies and stay usable", async () => {
  const data = JSON.stringify({
    ...JSON.parse(widgetData([], today, 0, true)),
    at: 1,
  });
  const { api, nodes, requests } = mount(data);
  api.activated();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].action, "refresh");
  requests[0].resolve({ result: "invalid" });
  await Promise.resolve();
  assert.match(nodes.title.textContent, /refresh/);
  nodes.controls.children[2].onclick();
  assert.equal(requests[1].action, "pick:60");
});
test("compressed script, emoji-heavy payload and callback bytes fit Telegram limits", () => {
  const tasks = Array.from({ length: 20 }, (_, i) => ({
    ...parent,
    id: crypto.randomUUID(),
    title: "📘".repeat(100),
    createdAt: String(i),
  }));
  assert.ok(Buffer.byteLength(widgetHtml) <= 32768);
  assert.ok(deflateSync(widgetHtml, { level: 9 }).length <= 4096);
  const data = widgetData(tasks, today, 0);
  assert.ok(Buffer.byteLength(data) <= 1024);
  const rows = JSON.parse(data).rows;
  assert.ok(rows.length >= 2);
  assert.ok(rows.every(([id]) => Buffer.byteLength("pause:" + id) <= 64));
});
