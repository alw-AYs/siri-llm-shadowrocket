import { createSurge } from "./surge-env.mjs";

/**
 * 一个最小的 Shadowrocket 脚本环境，用来在 Node 里跑打包后的脚本。
 * 和 Surge 环境的不同之处（依据 @nsnanocat/util、BiliSR、service-check 等社区实现的用法）：
 * - 没有 $environment、$script；只有 `$rocket`（视为 true，和社区脚本里的 `typeof $rocket !== "undefined"` 一致）；
 * - $httpClient 回调出错时 error 是字符串（不是对象）；
 * - $persistentStore.write 只能写字符串（写 undefined 当失败），删除靠写空串；
 * - $notification.post 存在；
 * - $done(payload) 的返回形状和 Surge 一样：{ response: { status, headers, body } } 或 {}（Siri 认为「放行」）；
 * - 没有 $argument 时返回 undefined。
 * @param {{allowExternal?:boolean}} [options]
 * @returns {object} 同 createSurge
 */
export function createShadowrocket({ allowExternal = false } = {}) {
	const base = createSurge({ allowExternal });
	// Shadowrocket 没有 $environment / $script，模拟时去掉，换成 $rocket
	delete base.globals.$environment;
	delete base.globals.$script;
	base.globals.$rocket = true;
	// Shadowrocket 的 $persistentStore.write 只接受字符串（undefined / null 写不进去）
	base.globals.$persistentStore = {
		read: key => base.store.get(key) ?? null,
		write: (data, key) => {
			if (data === null || typeof data === "undefined") return false;
			base.store.set(key, String(data));
			return true;
		},
	};
	return base;
}
