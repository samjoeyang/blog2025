/*
 * 一次性清理 utterances 的陈旧登录态
 *
 * 背景：utterances 把登录态加密后存进 localStorage['utterances-session']，
 * 客户端再 POST 到 api.utteranc.es/token 换取 GitHub token。若服务端的加密密钥
 * （STATE_PASSWORD）被轮换，旧 session 就无法解密，接口返回 400 "state is invalid"，
 * 表现为控制台每页一条报错，且「Sign in with GitHub」拿不到有效 token。
 *
 * 评论的「读取」不依赖该 token（公开仓库可匿名读），所以清掉它不影响已有评论显示。
 * 清理后读者点一次「Sign in with GitHub」即可拿到新 session。
 *
 * 用 FLAG 保证每个浏览器只执行一次：首次访问即打标，之后不再清除，
 * 避免读者刚登录就被登出。
 */
(function () {
  var SESSION_KEY = 'utterances-session';
  var FLAG_KEY = 'utterances-session-reset-v1';
  try {
    if (localStorage.getItem(FLAG_KEY)) {
      return;
    }
    localStorage.removeItem(SESSION_KEY);
    localStorage.setItem(FLAG_KEY, '1');
  } catch (e) {
    /* 隐私模式 / 禁用存储等场景，忽略即可 */
  }
})();
