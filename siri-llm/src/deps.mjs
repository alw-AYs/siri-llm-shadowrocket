import { $app } from "@nsnanocat/util/lib/app.mjs";
import { Storage as BaseStorage } from "@nsnanocat/util/polyfill/Storage.mjs";
import { fetch as baseFetch } from "@nsnanocat/util/polyfill/fetch.mjs";
import { APP } from "./platform.mjs";

/**
 * 统一从 util（@nsnanocat/util）取用工具，业务代码不直接写 util 的深层路径。
 *
 * 注意：故意不用包入口 `@nsnanocat/util`（index.mjs）。
 * 包入口会在 import 时执行 lib/argument.mjs：
 * - 它在 LogLevel 为 DEBUG 时会把整个 `$argument`（含 API 密钥）打进日志；
 * - 它用的 qs 解析会截断含 `=` 的值，遇到单独的 `%` 还会直接抛错，不适合装密钥和提示词。
 * 所以参数由 src/config.mjs 自己解析，这里只按需引入具体模块。
 */
export { $app };
export { done } from "@nsnanocat/util/lib/done.mjs";
export { time } from "@nsnanocat/util/lib/time.mjs";
export { wait } from "@nsnanocat/util/lib/wait.mjs";
export { Console } from "@nsnanocat/util/polyfill/Console.mjs";

/**
 * util 的 Storage 在 Loon、Stash、Shadowrocket 上删不掉键。
 * Loon 写 undefined 就是删除；Stash、Shadowrocket 的 $persistentStore.write 只认字符串，只能写成空串（读取的地方都认空值）。
 */
export class Storage extends BaseStorage {
	static removeItem(keyName) {
		if (keyName.startsWith("@")) return super.removeItem(keyName);
		if (APP === "Loon") return globalThis.$persistentStore.write(undefined, keyName);
		if (APP === "Stash" || APP === "Shadowrocket") return globalThis.$persistentStore.write("", keyName);
		return super.removeItem(keyName);
	}
}

/** util 的 fetch；Quantumult X 要字节（binary-mode）时它会丢掉 bodyBytes，这里直接调 $task.fetch 取 */
export function fetch(request) {
	if (APP !== "Quantumult X" || !request["binary-mode"]) return fetchNative(request);
	return Promise.race([
		globalThis.$task.fetch({ url: request.url, method: request.method ?? "GET", headers: request.headers, ...(request.policy && { opts: { policy: request.policy } }) }).then(
			response => ({ ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode, headers: response.headers, bodyBytes: new Uint8Array(response.bodyBytes ?? 0) }),
			reason => Promise.reject(reason?.error ?? reason),
		),
		new Promise((_, reject) => setTimeout(() => reject(new Error("请求超时")), (request.timeout ?? 5) * 1000)),
	]);
}

/**
 * util 的 fetch（Surge / Loon / Stash / Shadowrocket 都走它）。
 * Shadowrocket 的 $httpClient 出错时 error 可能是字符串；这里统一包成 Error，失败说明里不会出现 [object Object]。
 */
function fetchNative(request) {
	const result = baseFetch(request);
	if (APP !== "Shadowrocket") return result;
	return result.catch(error => {
		if (error instanceof Error) throw error;
		const text = typeof error === "string" ? error : (error?.error ?? error?.message ?? "网络请求失败");
		throw new Error(String(text));
	});
}
