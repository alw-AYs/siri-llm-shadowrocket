import assert from "node:assert/strict";
import { test } from "node:test";
import { ARGUMENTS } from "../src/arguments.mjs";
import { IMAGE_HOST, OAUTH_HOST, PATTERNS, SIRI_HOST } from "../src/constants.mjs";
import { renderModule, renderRocket } from "../src/module.mjs";

const options = { version: "1.2.3", date: "2026-12-16 18:00:00", scriptBase: "https://raw.example.com/me/repo/main/dist" };
const text = renderRocket(options);
const lines = text.split("\n");

test("Shadowrocket 模块：头部字段齐全，带 #!arguments / #!arguments-desc", () => {
	for (const key of ["#!name", "#!desc", "#!author", "#!category", "#!date", "#!icon", "#!version", "#!arguments", "#!arguments-desc"]) {
		assert.ok(lines.some(line => line.startsWith(`${key} = `)), `缺少 ${key}`);
	}
	const args = lines.find(l => l.startsWith("#!arguments = "));
	for (const { name, value } of ARGUMENTS) assert.ok(args.includes(`${name}:"${value}"`), `参数 ${name} 的默认值没对上`);
});

test("Shadowrocket 模块：不出现 Surge 专有的 engine=webview / [Panel] / type=generic", () => {
	assert.ok(!text.includes("engine=webview"));
	assert.ok(!text.includes("[Panel]"));
	assert.ok(!text.includes("type=generic"));
	assert.ok(!lines.some(line => /SiriLLM\.panel/.test(line)));
});

test("Shadowrocket 模块：[Script] 段有四个拦截点，pattern 与常量一致，argument 用 {{{名称}}} 占位", () => {
	const start = lines.indexOf("[Script]");
	const end = lines.indexOf("[MITM]");
	const block = lines.slice(start + 1, end).filter(Boolean);
	assert.equal(block.length, 4);
	const names = block.map(line => line.split("=")[0].trim());
	assert.deepEqual(names, ["SiriLLM.request", "SiriLLM.account", "SiriLLM.image", "SiriLLM.web"]);
	const request = block[0];
	assert.ok(request.includes(`pattern=${PATTERNS.request}`));
	assert.ok(request.includes("requires-body=1"));
	assert.ok(request.includes("max-size=4194304"));
	assert.ok(request.includes("timeout=120"));
	assert.ok(request.includes(`script-path=${options.scriptBase}/SiriLLM.request.js`));
	assert.ok(request.includes('argument=Provider="{{{Provider}}}"&GrokKey="{{{GrokKey}}}"'));
	const image = block[2];
	assert.ok(image.includes("binary-body-mode=1"));
	assert.ok(image.includes('argument=LogLevel="{{{LogLevel}}}"'));
});

test("Shadowrocket 模块：[MITM] 段包含三个主机名", () => {
	const idx = lines.indexOf("[MITM]");
	const hostname = lines[idx + 1];
	assert.ok(hostname.startsWith("hostname = %APPEND% "));
	for (const host of [SIRI_HOST, OAUTH_HOST, IMAGE_HOST]) assert.ok(hostname.includes(host), `缺少 ${host}`);
});

test("Shadowrocket 模块：和 Surge 模块是同一套 pattern 与参数表，只是没有 Surge 专有项", () => {
	const surge = renderModule(options);
	const pick = t => t.split("\n").filter(l => l.startsWith("SiriLLM.") && !l.startsWith("SiriLLM.panel")).map(l => l.replace(/, engine=webview/, ""));
	const rocketLines = text.split("\n").filter(l => l.startsWith("SiriLLM."));
	assert.deepEqual(rocketLines, pick(surge));
	assert.ok(surge.includes("[Panel]"));
});
