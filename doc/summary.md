# @kne/remote-ssr

纯 Node 环境加载浏览器版远程组件并输出静态 HTML 与 CSS 的 SSR 渲染器。基于 jsdom + vm 执行 CDN 上的 `remoteEntry.js`，复用 `@kne/remote-loader` 原包完成 token 解析与缓存预热，宿主注入 React / antd 单例，无需修改远程组件、无需启动无头浏览器。
