import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { bundleOptions } from "../bundle-options.mjs";
import { ENTRY_PATH, OAUTH_HOST, PANEL_PATH, SIRI_HOST } from "../src/constants.mjs";
import { argString, composeBody, fakePng, joinDeltas, parseFrames, reply, siriBody, startFakeProvider, startUpstream, visionBody } from "./helpers.mjs";
import { createShadowrocket } from "./shadowrocket-env.mjs";

/**
 * 在 Shadowrocket 的模拟环境里跑最终打包出来的脚本（用发布的 dist 文件，不用源码）。
 * 模拟环境只有 Shadowrocket 的全局变量（$rocket、$httpClient、$persistentStore、$notification、$done、$request、$argument），
 * 没有 $environment / $script / $loon / $task。验证的是脚本和 Shadowrocket 脚本接口对得上，不等于真机验证。
 */
const { outputFiles } = await build({ ...bundleOptions, write: false, logLevel: "silent" });
const code = Object.fromEntries(outputFiles.map(file => [basename(file.path), file.text]));

const SIRI_URL = `https://${SIRI_HOST}/v1/sessions/responses`;
const ask = JSON.stringify(siriBody([{ type: "text", text: "嘿Siri你好" }]));
const openaiReply = content => ({ choices: [{ message: { content } }] });
const toolCall = args => ({ choices: [{ message: { content: null, tool_calls: [{ type: "function", function: { name: "generate_image", arguments: JSON.stringify(args) } }] } }] });

/** 在沙盒里跑一个打包文件，返回 $done 收到的参数 */
function run(env, file, { argument, body, url = SIRI_URL, headers = {}, method = "POST", trigger } = {}) {
	env.done.length = 0;
	const sandbox = { ...env.globals, console: { log() {} }, $argument: argument, $trigger: trigger, $request: { url, method, headers, body } };
	vm.createContext(sandbox);
	vm.runInContext(code[file], sandbox, { filename: file });
	return env.waitDone();
}

const saveSettings = (env, settings) => env.store.set("SiriLLMSettings", JSON.stringify(settings));
const relaySettings = up => ({ Provider: "relay", RelayURL: `${up.url}/v1`, RelayModel: "m", RelayKey: "k" });
/** 模块参数：Shadowrocket 的 argument= 是 `Key="{{{Key}}}"&...` 的查询串，$argument 就是这个字符串 */
const moduleArg = values => argString(values);

test("Shadowrocket：请求脚本走通一次 Siri 请求，交给 $done 的是 { response } 形状，设置和状态都在 $persistentStore 里", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自小火箭的回答")));
	t.after(() => up.close());
	const sr = createShadowrocket({ allowExternal: false });
	sr.route = url => url.replace(/^https:\/\/[^/]+/, up.url);
	const out = await run(sr, "SiriLLM.request.js", { argument: moduleArg({ Provider: "relay", RelayURL: `${up.url}/v1`, RelayModel: "m", RelayKey: "k" }), body: ask });
	assert.equal(sr.done.length, 1);
	assert.ok(out && out.response, "Shadowrocket 的 $done 传 { response: { status, headers, body } }");
	assert.equal(out.response.status, 200);
	assert.match(out.response.headers["Content-Type"], /text\/event-stream/);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自小火箭的回答");
	assert.equal(JSON.parse(sr.store.get("SiriLLM")).ok, 1);
	assert.equal(up.requests[0].headers.authorization, "Bearer k");
});

test("Shadowrocket：配置没填好时提示去模块参数补；$argument 缺省（旧版或手动试跑）不报错", async () => {
	const sr = createShadowrocket();
	const out = await run(sr, "SiriLLM.request.js", { body: ask });
	assert.equal(out.response.status, 200);
	const text = joinDeltas(parseFrames(out.response.body)).json.content;
	assert.match(text, /还没配置好/);
	assert.match(text, /Shadowrocket 的模块参数/);
});

test("Shadowrocket：模块参数经 $argument 传入，设置面板里保存的项优先", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("ok")));
	t.after(() => up.close());
	const sr = createShadowrocket();
	const arg = moduleArg({ Provider: "relay", RelayURL: `${up.url}/v1`, RelayModel: "m", RelayKey: "k", Timeout: "30" });
	saveSettings(sr, { Timeout: "45" });
	const out = await run(sr, "SiriLLM.request.js", { argument: arg, body: ask });
	assert.equal(out.response.status, 200);
	assert.equal(up.requests[0].headers.authorization, "Bearer k");
});

test("Shadowrocket：接管开关关掉时原样放行（$done({})）；看不懂的请求放行并弹通知", async () => {
	const sr = createShadowrocket();
	saveSettings(sr, { EnableChat: "0" });
	const pass = await run(sr, "SiriLLM.request.js", { body: ask });
	assert.deepEqual({ ...pass }, {}, "放行 = $done({})，让 Shadowrocket 把请求交给原服务器");
	assert.equal(sr.notifications.length, 0);
	sr.done.length = 0;
	const bad = await run(sr, "SiriLLM.request.js", { body: JSON.stringify({ hello: 1 }) });
	assert.deepEqual({ ...bad }, {});
	assert.equal(sr.notifications.length, 1);
	assert.equal(sr.notifications[0].subtitle, "请求格式看不懂，已交给千问");
});

test("Shadowrocket：上游报错时把原因显示在 Siri 的回答里（$httpClient 的字符串错误包成 Error）", async t => {
	const up = await startUpstream((_, res) => {
		res.writeHead(500, { "content-type": "application/json" });
		res.end(JSON.stringify({ error: { message: "boom" } }));
	});
	t.after(() => up.close());
	const sr = createShadowrocket();
	const out = await run(sr, "SiriLLM.request.js", { argument: moduleArg({ Provider: "relay", RelayURL: `${up.url}/v1`, RelayModel: "m", RelayKey: "k", Timeout: "20" }), body: ask });
	const text = joinDeltas(parseFrames(out.response.body)).json.content;
	assert.match(text, /请求失败/);
	assert.doesNotMatch(text, /\[object Object\]/);
});

test("Shadowrocket：视觉智能和写作工具按 User-Agent 分别接管", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("视觉回答")));
	t.after(() => up.close());
	const sr = createShadowrocket();
	const arg = moduleArg({ Provider: "relay", RelayURL: `${up.url}/v1`, RelayModel: "m", RelayKey: "k" });
	const vis = await run(sr, "SiriLLM.request.js", { argument: arg, body: JSON.stringify(visionBody([{ type: "text", text: "这是什么" }])), headers: { "User-Agent": "VisualIntelligence (iPhone - Version 27.3.0)" } });
	assert.equal(vis.response.status, 200);
	assert.match(joinDeltas(parseFrames(vis.response.body)).json.content, /视觉回答/);

	const comp = await run(sr, "SiriLLM.request.js", { argument: arg, body: JSON.stringify(composeBody("帮我写一句祝福")), headers: { "User-Agent": "WritingTools (iPhone - Version 27.3.0)" } });
	assert.equal(comp.response.status, 200);
});

test("Shadowrocket：画图——下载图片字节存在 $persistentStore，图片脚本再原样交回", async t => {
	const png = fakePng(640, 480, 2000);
	const holder = {};
	const up = await startFakeProvider({
		chat: () => ({ body: toolCall({ prompt: "a penguin", caption: "一只企鹅" }) }),
		image: () => ({ body: { data: [{ url: `${holder.url}/files/a.png` }] } }),
		file: () => ({ bytes: png, type: "image/png" }),
	});
	holder.url = up.url;
	t.after(() => up.close());
	const sr = createShadowrocket();
	saveSettings(sr, { ...relaySettings(up), ImageProvider: "relay", ImageModel: "img" });
	const out = await run(sr, "SiriLLM.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "嘿Siri让千问画一只企鹅" }])) });
	const frames = parseFrames(out.response.body);
	assert.equal(joinDeltas(frames).json.content, "一只企鹅");
	const url = frames.find(f => f.event.endsWith("images[].added")).data["session.response.choices[].items[].image_generator_call.images[].added"].image.url;

	const served = await run(sr, "SiriLLM.image.js", { url, method: "GET" });
	assert.equal(served.response.status, 200);
	assert.equal(served.response.headers["Content-Type"], "image/png");
	const body = served.response.body;
	const bytes = body instanceof Uint8Array ? body : new Uint8Array(body instanceof ArrayBuffer ? body : body.buffer ?? []);
	assert.ok(Buffer.from(bytes).equals(Buffer.from(png)), "图片字节一个不差");
});

test("Shadowrocket：账号信息脚本返回 JSON 账号名，账号名是模块参数算出来的", async () => {
	const sr = createShadowrocket();
	const out = await run(sr, "SiriLLM.account.js", {
		url: `https://${OAUTH_HOST}/gateway/oauth2/me`,
		method: "GET",
		argument: moduleArg({ Provider: "relay", RelayURL: "https://example.com/v1", RelayModel: "my-model", RelayKey: "k", AccountText: "{model}" }),
		headers: { Authorization: "Bearer x.eyJzdWIiOiI0MiJ9.y" },
	});
	assert.equal(out.response.status, 200);
	const json = JSON.parse(out.response.body);
	assert.equal(json.name, "my-model");
});

test("Shadowrocket：设置面板——「反馈与申诉」跳到面板，页面带着 Shadowrocket 的名字，接口能存设置", async () => {
	const sr = createShadowrocket();
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(sr, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	assert.equal(entry.response.status, 302);
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	assert.match(token, /^[0-9a-f]{32}$/);

	const page = await run(sr, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}?t=${token}`, method: "GET" });
	assert.equal(page.response.status, 200);
	assert.ok(page.response.body.includes('"app":"Shadowrocket"'));

	const post = (action, body) =>
		run(sr, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/${action}`, headers: { "x-siri-token": token, "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
	const state = JSON.parse((await post("state", {})).response.body);
	assert.equal(state.ok, true);
	const saved = JSON.parse((await post("save", { set: { Timeout: "45" } })).response.body);
	assert.equal(saved.ok, true);
	assert.equal(JSON.parse(sr.store.get("SiriLLMSettings")).Timeout, "45");
});
